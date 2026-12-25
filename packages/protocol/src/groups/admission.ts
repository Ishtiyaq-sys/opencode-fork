import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const AdmissionKind = Schema.Literals(["mcp", "skill", "plugin"]).annotate({ identifier: "Admission.Kind" })

export const Admission = Schema.Struct({
  /** SHA-256 of the manifest, so a card can show what an admission changes. */
  hash: Schema.String,
  mcp: Schema.Array(Schema.String),
  skill: Schema.Array(Schema.String),
  plugin: Schema.Array(Schema.String),
}).annotate({ identifier: "Admission" })

export const ProjectPlugins = Schema.Struct({
  ask: Schema.Boolean,
  waiting: Schema.Array(Schema.Struct({ target: Schema.String, digest: Schema.String })),
}).annotate({ identifier: "Admission.ProjectPlugins" })

export const AdmissionGroup = HttpApiGroup.make("server.admission")
  .add(
    HttpApiEndpoint.get("admission.get", "/api/experimental/admission", {
      success: Admission,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.admission.get",
        summary: "Read the extension manifest",
        description: `The MCP servers, skills and plugins that were reviewed and admitted, with the manifest hash. They are enforced only while the admission flag is on. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("admission.admit", "/api/experimental/admission", {
      payload: Schema.Struct({ kind: AdmissionKind, name: Schema.NonEmptyString }),
      success: Schema.Struct({ before: Schema.String, after: Schema.String, admitted: Schema.Boolean }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.admission.admit",
        summary: "Admit an extension",
        description: `Add one MCP server, skill or plugin to the manifest and record it in the append-only ledger. It applies the next time extensions load. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("admission.project.get", "/api/experimental/admission/project", {
      query: Schema.Struct({ directory: Schema.String }),
      success: ProjectPlugins,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.admission.project.get",
        summary: "Read which project plugins wait",
        description: `Whether a project's own plugins wait for the person's approval, and the ones in a folder that wait now. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("admission.project.update", "/api/experimental/admission/project", {
      payload: Schema.Struct({ ask: Schema.optionalKey(Schema.Boolean), approve: Schema.optionalKey(Schema.String) }),
      success: Schema.Struct({ ask: Schema.Boolean, approved: Schema.Boolean }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.admission.project.update",
        summary: "Approve a project plugin",
        description: `Approve a waiting plugin by the digest it waits with, or turn the question on or off for every project. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "admission" }))
