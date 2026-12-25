import { WorkloadPacks } from "@opencode/core/workload-packs"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const PacksHandler = HttpApiBuilder.group(Api, "server.packs", (handlers) =>
  Effect.gen(function* () {
    const packs = yield* WorkloadPacks.Service
    return handlers
      .handle("packs.list", () => packs.list().pipe(Effect.map((data) => ({ data }))))
      .handle(
        "packs.apply",
        Effect.fn(function* (ctx) {
          const applied = yield* packs.apply(ctx.params.packName)
          if (!applied) return yield* new InvalidRequestError({ message: `No workload pack is named ${ctx.params.packName}` })
          return applied
        }),
      )
  }),
)
