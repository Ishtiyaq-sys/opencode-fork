import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const MemoryEntry = Schema.Struct({
  scope: Schema.String,
  key: Schema.String,
  value: Schema.String,
  source: Schema.String,
  timeUpdated: Schema.Number,
}).annotate({ identifier: "Memory.Entry" })

/** `X5`: the one memory store. */
export const MemoryGroup = HttpApiGroup.make("server.memory")
  .add(
    HttpApiEndpoint.get("memory.list", "/api/experimental/memory", {
      query: Schema.Struct({ scope: Schema.optional(Schema.String) }),
      success: Schema.Struct({ data: Schema.Array(MemoryEntry) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.memory.list",
        summary: "List memory",
        description: `Every memory entry with its scope and source, optionally for one scope. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("memory.import", "/api/experimental/memory/import", {
      payload: Schema.Struct({ repo: Schema.optional(Schema.String) }),
      success: Schema.Struct({ added: Schema.Record(Schema.String, Schema.Number) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.memory.import",
        summary: "Import legacy memory",
        description: `Copy laptop notes, home memory and, for a repository, its learned lessons and distilled heuristics into the store, once per source. Old files are left as they are. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )

export const SetupBundle = Schema.Struct({
  version: Schema.Literal(1),
  exportedAt: Schema.String,
  credentialsIncluded: Schema.Literal(false),
  config: Schema.Record(Schema.String, Schema.Unknown),
  skills: Schema.Array(Schema.Struct({ name: Schema.String, sourceUrl: Schema.optional(Schema.String), sha256: Schema.String })),
  recipes: Schema.Array(Schema.Struct({ name: Schema.String, markdown: Schema.String })),
  memoryNotes: Schema.Array(Schema.Struct({ key: Schema.String, scope: Schema.String, content: Schema.String })),
}).annotate({ identifier: "Setup.Bundle" })

/** `E7`: move a setup to another machine without credentials. */
export const SetupGroup = HttpApiGroup.make("server.setup")
  .add(
    HttpApiEndpoint.get("setup.export", "/api/experimental/setup/export", {
      success: SetupBundle,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.setup.export",
        summary: "Export the setup",
        description: `Global config with secrets removed, the active skills by name and hash, and the memory store. Credentials are never included. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("setup.import", "/api/experimental/setup/import", {
      payload: SetupBundle,
      success: Schema.Struct({
        memoryAdded: Schema.Number,
        skillsToScan: Schema.Array(Schema.Struct({ name: Schema.String, sourceUrl: Schema.optional(Schema.String), sha256: Schema.String, installed: Schema.Boolean })),
        config: Schema.Record(Schema.String, Schema.Unknown),
      }),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.setup.import",
        summary: "Import a setup",
        description: `Add the bundle's memory entries that are not here yet and list its skills: those the pool lacks must be found and admitted again, so each is scanned. Config is returned for review, not applied. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
