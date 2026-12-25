import { ContextFiles } from "@opencode/schema/context-files"
import { Location } from "@opencode/schema/location"
import { optional } from "@opencode/schema/schema"
import { SessionID } from "@opencode/schema/session-id"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

const ScopeQuery = Schema.Struct({
  ...LocationQuery.fields,
  sessionID: SessionID,
  scope: optional(ContextFiles.ScopeKind),
})

const annotate = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description: `${description} ${EXPERIMENTAL}`, ...tagged })

/** `§6.4`: persistent context files of a session or specialist agent, read projections of the harness's records. */
export const ContextGroup = HttpApiGroup.make("server.context")
  .add(
    HttpApiEndpoint.get("context.inspector", "/api/experimental/context/inspector", {
      query: ScopeQuery,
      success: Location.response(ContextFiles.Inspector),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.context.inspector",
          "Inspect a session's context",
          "The session's or agent's context files with versions and sections, and what is loaded in its prompt, referenced, still available, outdated, pinned and withheld from it, with how to fetch more.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("context.read", "/api/experimental/context/read", {
      query: Schema.Struct({
        ...ScopeQuery.fields,
        file: ContextFiles.FileName,
        section: optional(Schema.String),
        version: optional(Schema.String),
        cursor: optional(Schema.String),
      }),
      success: Location.response(ContextFiles.ReadResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.context.read",
          "Read a context file",
          "One context file or section, generated from the authoritative stores, with each entry's source handle, provenance, validity and pin; pages with nextCursor; outdated when the requested version is no longer current.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("context.export", "/api/experimental/context/export", {
      query: ScopeQuery,
      success: Location.response(Schema.Record(Schema.String, Schema.String)),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.context.export", "Export context files", "Every context file of the session or agent in full, keyed by file name."),
      ),
  )
  .add(
    HttpApiEndpoint.post("context.revise", "/api/experimental/context/revise", {
      query: LocationQuery,
      payload: ContextFiles.ReviseRequest,
      success: Location.response(ContextFiles.ReviseResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.context.revise",
          "Change the mission contract",
          "Adds, changes or removes requirements, or changes the objective or assumptions, as the next revision of the session's mission contract in one transaction. A stale expectedRevision is refused; only the tasks, evidence, artifacts and context files resting on what changed are invalidated.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("context.correct", "/api/experimental/context/correct", {
      query: LocationQuery,
      payload: ContextFiles.CorrectRequest,
      success: Location.response(ContextFiles.CorrectResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.context.correct",
          "Correct a context entry",
          "Writes a correction to the record the entry came from (the mission contract or the Blackboard), never to the generated file. Records of what happened (evidence, failures, operations, artifacts) are refused.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("context.pin", "/api/experimental/context/pin", {
      query: LocationQuery,
      payload: ContextFiles.PinRequest,
      success: Location.response(Schema.Array(ContextFiles.Pin)),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.context.pin", "Pin a context entry", "Pins or unpins an entry or reference so it stays in the session's reconstruction; returns the session's pins."),
      ),
  )
