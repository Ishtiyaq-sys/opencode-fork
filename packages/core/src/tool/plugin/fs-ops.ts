/**
 * Move, copy and trash for files outside a git repository (`CH-42`). In git a mistake is a checkout away, so the tool is
 * not offered there and models use the shell as before. Elsewhere a delete would be permanent, so `trash` moves the file
 * into `.opencode/trash/<time>/` in the Location, and a change asks for one edit approval that covers both paths it touches (`CH-43`).
 */
export * as FsOpsTool from "./fs-ops.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { ToolFailure } from "@opencode/ai/effect"
import path from "path"
import { Effect, Schema } from "effect"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { FileWrite } from "../../file-write.js"
import { Flag } from "../../flag.js"
import { Location } from "../../location.js"

export const name = "fs_ops"

export const Input = Schema.Struct({
  action: Schema.Literals(["move", "copy", "trash"]).annotate({
    description: "move renames a file, copy duplicates it, trash moves it to .opencode/trash instead of deleting it.",
  }),
  from: Schema.String.annotate({ description: "The existing file." }),
  to: Schema.optional(Schema.String).annotate({ description: "For move and copy: the new path. Must not exist." }),
})

export const Output = Schema.String

const DESCRIPTION =
  "Moves, copies or trashes one file. Use it instead of shell mv, cp or rm: nothing is overwritten, and a trashed file can be put back from .opencode/trash. For several files, call it once per file."

export const Plugin = {
  id: "opencode.tool.fs-ops",
  effect: Effect.fn("FsOpsTool.Plugin")(function* (ctx: Context) {
    const fileWrite = yield* FileWrite.Service
    const location = yield* Location.Service
    const config = yield* Config.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) => {
        if (location.vcs?.type === "git" || !flags.resolve(loaded.entries).fs_ops.enabled) return
        editor.add({
          name,
          options: { codemode: false, permission: "edit" },
          description: DESCRIPTION,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const source = yield* fileWrite.target(input.from, context)
              const files = source.environment.files
              if ((yield* files.stat(source.absolute)).type !== "file")
                return yield* new ToolFailure({ message: `${input.from} is not a regular file` })
              const trash = input.action === "trash"
              if (!trash && !input.to) return yield* new ToolFailure({ message: `${input.action} needs "to"` })
              const destination = trash
                ? yield* fileWrite.target(
                    path.join(
                      location.directory,
                      ".opencode",
                      "trash",
                      new Date().toISOString().replace(/[:.]/g, "-"),
                      path.relative(location.directory, source.absolute).replaceAll("..", "_"),
                    ),
                    context,
                  )
                : yield* fileWrite.target(input.to!, context)
              if (yield* files.stat(destination.absolute).pipe(Effect.as(true), Effect.orElseSucceed(() => false)))
                return yield* new ToolFailure({ message: `${destination.resource} already exists, so nothing was changed` })
              yield* fileWrite.authorizeAll([source, destination], context)
              yield* files.mkdir(path.dirname(destination.absolute))
              const before = new Bun.CryptoHasher("sha256").update((yield* files.read(source.absolute)).bytes).digest("hex")
              if (input.action === "copy") {
                const read = yield* files.read(source.absolute)
                yield* fileWrite.journaled(destination, files.write(destination.absolute, read.bytes))
              } else {
                yield* fileWrite.journaled(source, fileWrite.journaled(destination, files.move(source.absolute, destination.absolute)))
              }
              // The bytes that arrived are the bytes that left (`CH-48`): a copy or move that changed content is reported, not hidden.
              const after = new Bun.CryptoHasher("sha256").update((yield* files.read(destination.absolute)).bytes).digest("hex")
              if (after !== before)
                return yield* new ToolFailure({ message: `${destination.resource} does not match ${source.resource} after the ${input.action} (sha256 ${after.slice(0, 12)} vs ${before.slice(0, 12)}); check both files` })
              return {
                output:
                  input.action === "trash"
                    ? `Moved ${source.resource} to ${destination.resource}. Move it back to restore it.`
                    : `${input.action === "copy" ? "Copied" : "Moved"} ${source.resource} to ${destination.resource}`,
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure ? error : new ToolFailure({ message: `Unable to ${input.action} ${input.from}`, error }),
              ),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
