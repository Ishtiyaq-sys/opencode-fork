import { Knowledge } from "@opencode/schema/knowledge"
import { Location } from "@opencode/schema/location"
import { optional } from "@opencode/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

/** `3.3`: the project knowledge index (SQLite FTS5); reads are open, changes come from the person's interface. */
export const KnowledgeGroup = HttpApiGroup.make("server.knowledge")
  .add(
    HttpApiEndpoint.get("knowledge.status", "/api/experimental/knowledge/status", {
      query: LocationQuery,
      success: Location.response(Knowledge.Status),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.knowledge.status",
          summary: "Get knowledge index health",
          description: `Whether FTS5 is available, each authorized source of the location's project with its scan state and checkpoint, document counts by status, the chunk count, and every file that could not be indexed with the reason. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("knowledge.search", "/api/experimental/knowledge/search", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        query: optional(Schema.String),
        phrase: optional(Schema.String),
        symbol: optional(Schema.String),
        cursor: optional(Schema.String),
      }),
      success: Location.response(Knowledge.SearchResult),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.knowledge.search",
          summary: "Search the knowledge index",
          description: `Keyword, phrase or exact-symbol search over the location's project knowledge: hits with their file, region locator, revision, freshness and provenance, the query refinements tried, related terms, possible contradictions and a cursor for the next page. Hits are retrieved, not verified. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("knowledge.read", "/api/experimental/knowledge/read", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        handle: optional(Schema.String),
        path: optional(Schema.String),
        cursor: optional(Schema.String),
      }),
      success: Location.response(Knowledge.ReadResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.knowledge.read",
          summary: "Read an indexed source region",
          description: `Reads the original region a search hit points at (by its knowledge:// handle) or any indexed file of the project, from the source itself: format, revision, whether it changed since indexing, and a cursor when more remains. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("knowledge.source", "/api/experimental/knowledge/source", {
      query: LocationQuery,
      payload: Knowledge.SourceRequest,
      success: Location.response(Schema.Array(Knowledge.Source)),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.knowledge.source",
          summary: "Reindex, pause or remove a knowledge source",
          description: `From the person's own interface only: schedules a fresh scan of a source, pauses its scan (keeping the checkpoint), or stops indexing it and removes everything it added. Returns the project's sources. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("knowledge.forget", "/api/experimental/knowledge/forget", {
      query: LocationQuery,
      payload: Knowledge.ForgetRequest,
      success: Location.response(Knowledge.ForgetResult),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.knowledge.forget",
          summary: "Forget an indexed document",
          description: `From the person's own interface only: removes a document and every copy of its content from the index, and tombstones its path and hash so it is never indexed again. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
