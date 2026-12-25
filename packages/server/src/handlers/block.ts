import { SessionBlock } from "@opencode/core/session/block"
import { SessionExecution } from "@opencode/core/session/execution"
import { PermissionSaved } from "@opencode/core/permission/saved"
import { SessionStore } from "@opencode/core/session/store"
import { SessionInbox } from "@opencode/core/session/inbox"
import { BlockNotFoundError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const BlockHandler = HttpApiBuilder.group(Api, "server.block", (handlers) =>
  Effect.gen(function* () {
    const blocks = yield* SessionBlock.Service
    const inbox = yield* SessionInbox.Service
    const execution = yield* SessionExecution.Service
    const saved = yield* PermissionSaved.Service
    const sessions = yield* SessionStore.Service
    return handlers
      .handle(
        "block.list",
        Effect.fn("server.block.list")(function* (ctx) {
          return yield* blocks.list({ sessionID: ctx.query.sessionID, open: ctx.query.open === "true" })
        }),
      )
      .handle(
        "block.answer",
        Effect.fn("server.block.answer")(function* (ctx) {
          const answered = yield* SessionBlock.answer(
            {
              blocks,
              inbox,
              execution,
              grant: (block, permission) =>
                sessions.get(block.sessionID).pipe(
                  Effect.flatMap((session) =>
                    session ? saved.add({ projectID: session.projectID, ...permission }) : Effect.void,
                  ),
                ),
            },
            ctx.params.blockID,
            ctx.payload.outcome,
          )
          if (answered === undefined)
            return yield* new BlockNotFoundError({ blockID: ctx.params.blockID, message: "No such block" })
          return answered
        }),
      )
  }),
)
