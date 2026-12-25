import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const VersionEntry = Schema.Struct({
  id: Schema.String,
  parent: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["code", "skill", "mcp", "plugin", "config", "flag", "rollback"]),
  what: Schema.String,
  why: Schema.String,
  madeBy: Schema.String,
  snapshot: Schema.NullOr(Schema.String),
  scoreBefore: Schema.NullOr(Schema.Number),
  scoreAfter: Schema.NullOr(Schema.Number),
  status: Schema.Literals(["trial", "kept", "rolled_back", "quarantined"]),
  timeCreated: Schema.Number,
}).annotate({ identifier: "Versions.Entry" })

export const VersionPreview = Schema.Struct({
  id: Schema.String,
  ok: Schema.Boolean,
  commit: Schema.optional(Schema.String),
  files: Schema.optional(Schema.Int),
  config: Schema.Array(Schema.String),
  problems: Schema.Array(Schema.String),
}).annotate({ identifier: "Versions.Preview" })

export const VersionRollback = Schema.Struct({
  id: Schema.String,
  ok: Schema.Boolean,
  commit: Schema.optional(Schema.String),
  restored: Schema.optional(Schema.Int),
  recorded: Schema.optional(Schema.String),
  problems: Schema.Array(Schema.String),
}).annotate({ identifier: "Versions.Rollback" })

export const VersionStatus = Schema.Struct({
  running: Schema.optional(Schema.String),
  knownGood: Schema.optional(Schema.String),
  safeBoot: Schema.optional(
    Schema.Struct({ at: Schema.Number, version: Schema.String, exit: Schema.Int, crash: Schema.String }),
  ),
}).annotate({ identifier: "Versions.Status" })

/** `V5`: the harness version record, and rolling back to one of its entries. */
export const VersionsGroup = HttpApiGroup.make("server.versions")
  .add(
    HttpApiEndpoint.get("versions.list", "/api/experimental/versions", {
      query: Schema.Struct({ limit: Schema.optional(Schema.NumberFromString) }),
      success: Schema.Struct({ data: Schema.Array(VersionEntry) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.versions.list",
        summary: "List harness versions",
        description: `Every recorded change to the harness, newest first. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("versions.status", "/api/experimental/versions-status", {
      success: VersionStatus,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.versions.status",
        summary: "Show the running and known-good harness version",
        description: `The running version, the last known-good version, and the crash that triggered a safe boot, if one happened. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("versions.preview", "/api/experimental/versions/:versionID/rollback", {
      params: { versionID: Schema.String },
      success: VersionPreview,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.versions.preview",
        summary: "Preview a rollback",
        description: `Verify a version and say whether rolling back to it can run. \`factory\` means hv_0000. Changes nothing. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("versions.rollback", "/api/experimental/versions/:versionID/rollback", {
      params: { versionID: Schema.String },
      success: VersionRollback,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.versions.rollback",
        summary: "Roll back to a version",
        description: `Restore the version's config and home and make its code the live slot; the server keeps running the old code until it restarts. Sessions, memory and chain folders are not touched. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "versions" }))
