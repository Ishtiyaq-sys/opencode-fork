export * as QuarantineTool from "./quarantine.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Permission } from "../../permission.js"
import { Quarantine } from "../../quarantine.js"

export const name = "quarantine_run"

export const Input = Schema.Struct({
  argv: Schema.NonEmptyArray(Schema.String).annotate({ description: "The program and its arguments, not a shell line. Give an absolute path to a script." }),
  timeoutSeconds: Schema.optionalKey(Schema.Number).annotate({ description: "Time limit, 1 to 120. Default 30." }),
})

const DESCRIPTION =
  "Runs an unreviewed command (a skill script or downloaded extension you have not read) with an empty environment, no network, a time limit, and a throwaway home as its working directory and the only place it can write. Credentials are hidden. It does not run where this sandbox is unavailable."

export const Plugin = {
  id: "opencode.tool.quarantine",
  effect: Effect.fn("QuarantineTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name,
          options: { codemode: true },
          description: DESCRIPTION,
          input: Input,
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* permission.assert({ action: name, resources: [input.argv.join(" ")], ...Permission.invocation(context) })
              const result = yield* Effect.tryPromise({
                try: () =>
                  Quarantine.run(input.argv, {
                    timeoutMs: Math.min(120, Math.max(1, input.timeoutSeconds ?? 30)) * 1000,
                  }),
                catch: (error) => (error instanceof Error ? error : new Error(String(error))),
              })
              return { output: render(result) }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error }))),
        })
      })
      .pipe(Effect.orDie)
  }),
}

export const render = (result: Quarantine.Result) =>
  [
    `exit ${result.exitCode ?? "none"}${result.timedOut ? " (timed out)" : ""}`,
    result.stdout.trim() && `stdout:\n${result.stdout.trim()}`,
    result.stderr.trim() && `stderr:\n${result.stderr.trim()}`,
  ]
    .filter(Boolean)
    .join("\n")
