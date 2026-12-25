import { HarnessSnapshot } from "@opencode/schema/harness-snapshot"
import { Location } from "@opencode/schema/location"
import { SessionID } from "@opencode/schema/session-id"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const HarnessGroup = HttpApiGroup.make("server.harness")
  .add(
    HttpApiEndpoint.get("harness.snapshot", "/api/experimental/harness/snapshot", {
      query: Schema.Struct({ ...LocationQuery.fields, sessionID: SessionID }),
      success: Location.response(HarnessSnapshot.Info),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.harness.snapshot",
          summary: "Get a session's harness snapshot",
          description:
            "Experimental: may change without compatibility guarantees. One revisioned view of a session (status, activity, children, progress, context, cost, checkpoint, pending asks, route) that every screen reads. A `harness.updated` event announces each new revision.",
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("harness.asks", "/api/experimental/harness/asks", {
      query: Schema.Struct({ ...LocationQuery.fields, sessionID: Schema.optional(SessionID) }),
      success: Location.response(Schema.Array(HarnessSnapshot.Ask)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.harness.asks",
          summary: "List the questions waiting for a person",
          description:
            "Experimental: may change without compatibility guarantees. Every permission, blocked call and form waiting for an answer, oldest first: one session's, or with no sessionID all of them, including the global ones an MCP server asked. A question disappears the moment it is answered anywhere.",
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "harness",
      description: "Experimental harness routes.",
    }),
  )
