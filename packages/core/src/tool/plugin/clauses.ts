export * as ClausesTool from "./clauses.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Flag } from "../../flag.js"
import { SessionClause } from "../../session/clause.js"

export const name = "clauses"

export const Input = Schema.Struct({
  action: Schema.Literals(["declare", "mark", "list"]).annotate({
    description:
      "declare: record the separate parts of the user's request. mark: set one clause's status. list: show every clause.",
  }),
  clauses: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "For declare: one short sentence per separate thing the user asked for, in their words.",
  }),
  id: Schema.optional(Schema.String).annotate({ description: "For mark: the clause id, such as c2." }),
  status: Schema.optional(Schema.Literals(["satisfied", "waived", "open"])).annotate({
    description: "For mark: satisfied needs evidence; waived means you are not doing it (say why in your reply).",
  }),
  evidence: Schema.optional(Schema.String).annotate({
    description:
      "For mark satisfied: what shows it is done, such as a file path, a command and its result, or a tool output hash.",
  }),
})

const DESCRIPTION =
  "Keeps the parts of a multi-part request from being dropped. When the user asks for several separate things, declare each one first. Mark a clause satisfied only with evidence a person can check. A single-step request needs no clauses."

export const Plugin = {
  id: "opencode.tool.clauses",
  effect: Effect.fn("ClausesTool.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const clauses = yield* SessionClause.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.resolve(loaded.entries).mission_state.enabled) return
        editor.add({
          name,
          options: { codemode: false },
          description: DESCRIPTION,
          input: Input,
          output: Schema.Unknown,
          execute: (input, context) =>
            Effect.gen(function* () {
              if (input.action === "declare") {
                const added = yield* clauses.declare(context.sessionID, input.clauses ?? [])
                return { output: added, content: SessionClause.render(yield* clauses.list(context.sessionID)) ?? "No clauses" }
              }
              if (input.action === "mark") {
                if (!input.id || !input.status) return yield* new ToolFailure({ message: "mark needs id and status" })
                const marked = yield* clauses.mark(context.sessionID, input.id, input.status, input.evidence).pipe(
                  Effect.mapError((error) => new ToolFailure({ message: error.message })),
                )
                return { output: marked, content: SessionClause.render(yield* clauses.list(context.sessionID)) ?? "No clauses" }
              }
              const all = yield* clauses.list(context.sessionID)
              return { output: all, content: SessionClause.render(all, Number.MAX_SAFE_INTEGER) ?? "No clauses" }
            }),
        })
      })
      .pipe(Effect.orDie)
  }),
}
