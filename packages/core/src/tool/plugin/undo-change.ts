export * as UndoChangeTool from "./undo-change.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { ChangeRecord } from "../../change/record.js"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Flag } from "../../flag.js"
import { Permission } from "../../permission.js"

export const name = "undo_change"

export const Input = Schema.Struct({
  changeID: Schema.optionalKey(Schema.String).annotate({
    description: "The change to undo. Leave out to undo this session's latest recorded change.",
  }),
})

const DESCRIPTION =
  "Puts the files of one recorded change back as they were before it. A file edited again since is left alone and listed as skipped, so later work is never thrown away."

/** `H5`: the change record's undo, as a tool. */
export const Plugin = {
  id: "opencode.tool.undo-change",
  effect: Effect.fn("UndoChangeTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const config = yield* Config.Service
    const changes = yield* ChangeRecord.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.resolve(loaded.entries).change_record.enabled) return
        editor.add({
          name,
          options: { codemode: false },
          description: DESCRIPTION,
          input: Input,
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              const changeID = input.changeID ?? (yield* changes.forSession(context.sessionID, 1))[0]?.id
              if (!changeID) return { output: "No recorded change to undo." }
              yield* permission.assert({ action: name, resources: [changeID], ...Permission.invocation(context) })
              const result = yield* changes.undo(changeID)
              if (!result) return { output: `No recorded change ${changeID}.` }
              return { output: render(changeID, result) }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error }))),
        })
      })
      .pipe(Effect.orDie)
  }),
}

export const render = (changeID: string, result: { readonly restored: ReadonlyArray<string>; readonly skipped: ReadonlyArray<string> }) =>
  [
    `Undid ${changeID}: ${result.restored.length} restored, ${result.skipped.length} skipped.`,
    result.restored.length > 0 && `restored: ${result.restored.join(", ")}`,
    result.skipped.length > 0 && `skipped (edited again since): ${result.skipped.join(", ")}`,
  ]
    .filter(Boolean)
    .join("\n")
