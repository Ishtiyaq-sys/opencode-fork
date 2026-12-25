import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

export const TokenScope = Schema.Literals(["full", "read-only", "trigger"]).annotate({ identifier: "ServerToken.Scope" })

export const ServerToken = Schema.Struct({
  token: Schema.String,
  scope: TokenScope,
  expires_in: Schema.Int,
}).annotate({ identifier: "ServerToken" })

export const AuthGroup = HttpApiGroup.make("server.auth")
  .add(
    HttpApiEndpoint.post("auth.token", "/api/experimental/auth/token", {
      payload: Schema.Struct({
        scope: TokenScope,
        ttl_seconds: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
      }),
      success: ServerToken,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.auth.token",
        summary: "Create a scoped token",
        description:
          "Mint a signed token to use as the password. A read-only token may only make requests that read (GET, HEAD, OPTIONS). It lasts a day unless ttl_seconds says otherwise (at most 30 days) and stops working when the server password changes. Experimental: may change without compatibility guarantees.",
        transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }),
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "auth" }))
