export * as MissionState from "./mission-state.js"

import { Effect, Schema } from "effect"
import { DerivedChecks } from "../derived-checks.js"
import { KV } from "../kv.js"
import { TodoTool } from "../tool/plugin/todo.js"
import { Instructions } from "../instructions/index.js"
import { SessionBlock } from "./block.js"
import { SessionClause } from "./clause.js"
import type { SessionSchema } from "./schema.js"

/**
 * What the session must not lose track of (`CH-50`): the clauses of the request with their status, and the calls parked
 * on an answer. A session with neither renders nothing, so a simple request pays no tokens for it.
 */
export const source = (
  sessionID: SessionSchema.ID,
  clauses: SessionClause.Interface | undefined,
  blocks: SessionBlock.Interface | undefined,
  directory: string,
  kv?: KV.Interface,
) =>
  Instructions.make({
    key: Instructions.Key.make("core/mission-state"),
    codec: Schema.toCodecJson(Schema.String),
    read: Effect.gen(function* () {
      const state = clauses ? SessionClause.render(yield* clauses.list(sessionID)) : undefined
      const waiting = blocks ? yield* blocks.list({ sessionID, open: true }) : []
      const parked = waiting.length === 0 ? undefined : ["Waiting for an answer:", ...waiting.map((block) => `- ${block.summary}`)].join("\n")
      // Only a mission with clauses is a multi-part one; a single question gets no check list (`CH-69`).
      const checks = state ? DerivedChecks.render(yield* Effect.promise(() => DerivedChecks.derive(directory))) : undefined
      // The model's own plan, when it has made one of two or more steps (a single step is not a plan).
      const todos = kv ? ((yield* kv.get(`plan:${sessionID}`)) as ReadonlyArray<TodoTool.Info> | undefined) : undefined
      const plan =
        todos && todos.length >= 2
          ? ["Plan:", ...todos.map((todo) => `- [${todo.status}] ${todo.content}`)].join("\n")
          : undefined
      const text = [state, plan, checks, parked].filter((part) => part !== undefined).join("\n\n")
      return text === "" ? Instructions.removed : text
    }),
    render: {
      initial: (text) => `Mission state:\n${text}`,
      changed: (_previous, text) => `Mission state is now:\n${text}`,
    },
  })
