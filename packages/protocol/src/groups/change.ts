import { Session } from "@opencode/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const ChangeEntry = Schema.Struct({
  id: Schema.String,
  sessionID: Schema.String,
  callID: Schema.String,
  tool: Schema.String,
  directory: Schema.String,
  paths: Schema.Array(Schema.String),
  timeCreated: Schema.Number,
}).annotate({ identifier: "Change.Entry" })

export const ChangeUndone = Schema.Struct({
  restored: Schema.Array(Schema.String),
  skipped: Schema.Array(Schema.String),
}).annotate({ identifier: "Change.Undone" })

/** `H5`: the files each tool call changed, and putting one change back. */
export const ChangeGroup = HttpApiGroup.make("server.change")
  .add(
    HttpApiEndpoint.get("change.list", "/api/experimental/change/:sessionID", {
      params: { sessionID: Session.ID },
      query: Schema.Struct({ limit: Schema.optional(Schema.NumberFromString) }),
      success: Schema.Struct({ data: Schema.Array(ChangeEntry) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.change.list",
        summary: "List a session's recorded changes",
        description: `The file changes made by the session's tool calls, newest first. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("change.undo", "/api/experimental/change/:sessionID/:changeID/undo", {
      params: { sessionID: Session.ID, changeID: Schema.String },
      success: ChangeUndone,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.change.undo",
        summary: "Undo one recorded change",
        description: `Put the files of one change back as they were before it. A file edited again since is left alone and listed as skipped. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "change" }))
