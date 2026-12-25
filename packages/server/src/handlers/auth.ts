import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { ServerAuth } from "../auth"

export const AuthHandler = HttpApiBuilder.group(Api, "server.auth", (handlers) =>
  Effect.gen(function* () {
    const auth = yield* ServerAuth.Config
    return handlers.handle(
      "auth.token",
      Effect.fn(function* (ctx) {
        const ttl = ctx.payload.ttl_seconds ?? ServerAuth.TOKEN_TTL_DEFAULT_SECONDS
        const token = ServerAuth.issueToken(auth, ctx.payload.scope, ttl)
        if (token === undefined)
          return yield* new InvalidRequestError({ message: "Scoped tokens need a server password" })
        return { token, scope: ctx.payload.scope, expires_in: Math.min(ttl, ServerAuth.TOKEN_TTL_MAX_SECONDS) }
      }),
    )
  }),
)
