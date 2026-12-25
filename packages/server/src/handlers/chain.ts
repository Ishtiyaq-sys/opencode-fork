import { SessionChainView } from "@opencode/core/session/chain-view"
import { SessionTransfer } from "@opencode/core/session/transfer"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { failedMessageDecode, missingSession } from "./session-error"

export const ChainHandler = HttpApiBuilder.group(Api, "server.chain", (handlers) =>
  Effect.gen(function* () {
    const chain = yield* SessionChainView.Service
    const transfer = yield* SessionTransfer.Service
    return handlers
      .handle(
        "chain.members",
        Effect.fn(function* (ctx) {
          return {
            data: yield* chain
              .members(ctx.params.sessionID)
              .pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
          }
        }),
      )
      .handle(
        "chain.interrupt",
        Effect.fn(function* (ctx) {
          return yield* chain
            .interrupt(ctx.params.sessionID)
            .pipe(Effect.catchTag("Session.NotFoundError", missingSession))
        }),
      )
      .handle(
        "chain.export",
        Effect.fn(function* (ctx) {
          const members = yield* chain
            .members(ctx.params.sessionID)
            .pipe(Effect.catchTag("Session.NotFoundError", missingSession))
          const data = yield* Effect.forEach(members, (member) =>
            transfer.export({ sessionID: member.sessionID, sanitize: ctx.query.sanitize === "true" }),
          ).pipe(
            Effect.catchTag("Session.NotFoundError", missingSession),
            Effect.catchTag("Session.MessageDecodeError", failedMessageDecode),
          )
          return { data }
        }),
      )
  }),
)
