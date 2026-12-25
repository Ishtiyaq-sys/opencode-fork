import { Location } from "@opencode/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const FlagGroup = HttpApiGroup.make("server.flag")
  .add(
    HttpApiEndpoint.get("experimental.flag.get", "/api/experimental/flag", {
      query: LocationQuery,
      success: Location.response(Schema.Record(Schema.String, Schema.Boolean)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.flag.get",
          summary: "Get feature flags",
          description:
            "Experimental. Return the resolved feature flags the location's clients may act on, keyed by flag name. Flags not listed are off.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("experimental.flag.state", "/api/experimental/flag/state", {
      query: LocationQuery,
      success: Location.response(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            enabled: Schema.Boolean,
            source: Schema.Literals(["env", "config", "default", "breaker", "requires"]),
            requires: Schema.Array(Schema.String),
            breaker: Schema.optional(Schema.Struct({ state: Schema.String, reason: Schema.optional(Schema.String) })),
          }),
        ),
      ),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.flag.state",
          summary: "Get feature flag state",
          description:
            "Experimental: may change without compatibility guarantees. Every flag a settings page shows with what decided it, the flags it needs, and its circuit-breaker state. A flag whose need is off reads as off with source requires.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "flag",
      description: "Experimental feature flag routes.",
    }),
  )
