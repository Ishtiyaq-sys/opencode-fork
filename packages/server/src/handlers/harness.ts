import { HarnessSnapshot } from "@opencode/core/harness/snapshot"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"

export const HarnessHandler = HttpApiBuilder.group(Api, "server.harness", (handlers) =>
  Effect.gen(function* () {
    const snapshots = yield* HarnessSnapshot.Service
    return handlers
      .handle(
        "harness.snapshot",
        Effect.fn("server.harness.snapshot")(function* (ctx) {
          return yield* response(snapshots.get(ctx.query.sessionID))
        }),
      )
      .handle(
        "harness.asks",
        Effect.fn("server.harness.asks")(function* (ctx) {
          return yield* response(snapshots.asks(ctx.query.sessionID))
        }),
      )
  }),
)
