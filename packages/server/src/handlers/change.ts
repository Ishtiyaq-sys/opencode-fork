import { ChangeRecord } from "@opencode/core/change/record"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const ChangeHandler = HttpApiBuilder.group(Api, "server.change", (handlers) =>
  Effect.gen(function* () {
    const changes = yield* ChangeRecord.Service
    return handlers
      .handle(
        "change.list",
        Effect.fn(function* (ctx) {
          const rows = yield* changes.forSession(ctx.params.sessionID, Math.min(Math.max(ctx.query.limit ?? 50, 1), 500))
          return {
            data: rows.map((row) => ({
              id: row.id,
              sessionID: row.session_id,
              callID: row.call_id,
              tool: row.tool,
              directory: row.directory,
              paths: row.paths,
              timeCreated: row.time_created,
            })),
          }
        }),
      )
      .handle(
        "change.undo",
        Effect.fn(function* (ctx) {
          const own = (yield* changes.forSession(ctx.params.sessionID, 500)).some((row) => row.id === ctx.params.changeID)
          if (!own) return yield* new InvalidRequestError({ message: "That change does not belong to this session", field: "changeID" })
          const result = yield* changes.undo(ctx.params.changeID)
          if (!result) return yield* new InvalidRequestError({ message: "No such change", field: "changeID" })
          return result
        }),
      )
  }),
)
