import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const PackEntry = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  skills: Schema.Array(
    Schema.Struct({ name: Schema.String, standing: Schema.Literals(["active", "library", "draft", "disabled", "missing"]) }),
  ),
  mcp: Schema.Array(Schema.String),
  ready: Schema.Boolean,
  version: Schema.optional(Schema.String),
  workloads: Schema.optional(Schema.Array(Schema.String)),
  requires: Schema.optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Packs.Entry" })

export const PackApplied = Schema.Struct({
  name: Schema.String,
  activated: Schema.Array(Schema.String),
  alreadyActive: Schema.Array(Schema.String),
  held: Schema.Array(Schema.String),
  missing: Schema.Array(Schema.String),
}).annotate({ identifier: "Packs.Applied" })

/** `I13`: workload packs, a bundle of skills and servers for one kind of work. */
export const PacksGroup = HttpApiGroup.make("server.packs")
  .add(
    HttpApiEndpoint.get("packs.list", "/api/experimental/packs", {
      success: Schema.Struct({ data: Schema.Array(PackEntry) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.packs.list",
        summary: "List workload packs",
        description: `Each pack with the standing of every skill it bundles and whether all of them are active. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("packs.apply", "/api/experimental/packs/:packName/apply", {
      params: { packName: Schema.String },
      success: PackApplied,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.packs.apply",
        summary: "Apply a workload pack",
        description: `Turn on the pack's skills that the pool holds in its library. It installs nothing and does not lift drafts; it lists what is held back or missing. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
