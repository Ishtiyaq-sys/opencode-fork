import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const Candidate = Schema.Struct({
  kind: Schema.Literals(["skill", "mcp", "plugin", "theme", "agent", "command", "library"]),
  name: Schema.String,
  description: Schema.String,
  source: Schema.Literals([
    "mcp-registry",
    "github",
    "npm",
    "skills-sh",
    "smithery",
    "claude-marketplace",
    "awesome-list",
    "local",
  ]),
  sourceUrl: Schema.String,
  version: Schema.optional(Schema.String),
  stars: Schema.optional(Schema.Number),
  license: Schema.optional(Schema.String),
  lastPush: Schema.optional(Schema.String),
  archived: Schema.Boolean,
  installSpec: Schema.String,
  /** What the registry says about running an MCP entry. Handed back unchanged to prepare a card. */
  mcp: Schema.optional(
    Schema.Struct({
      package: Schema.optional(
        Schema.Struct({ type: Schema.String, identifier: Schema.String, version: Schema.optional(Schema.String) }),
      ),
      remote: Schema.optional(Schema.Struct({ type: Schema.String, url: Schema.String })),
      environment: Schema.Array(Schema.String),
    }),
  ),
  /** For an MCP registry entry the server can run: the config entry it would need. Nothing has been written. */
  mcpPlan: Schema.optional(
    Schema.Struct({
      name: Schema.String,
      config: Schema.Struct({
        type: Schema.Literals(["local", "remote"]),
        command: Schema.optional(Schema.Array(Schema.String)),
        url: Schema.optional(Schema.String),
      }),
      environment: Schema.Array(Schema.String),
    }),
  ),
}).annotate({ identifier: "Find.Candidate" })

export const Outcome = Schema.Struct({
  source: Schema.String,
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
  rateLimited: Schema.optional(Schema.Boolean),
  fromCache: Schema.Boolean,
  stale: Schema.Boolean,
}).annotate({ identifier: "Find.Outcome" })

export const Result = Schema.Struct({
  candidates: Schema.Array(Candidate),
  outcomes: Schema.Array(Outcome),
}).annotate({ identifier: "Find.Result" })

export const Finding = Schema.Struct({
  severity: Schema.Literals(["block", "warn"]),
  kind: Schema.String,
  detail: Schema.String,
}).annotate({ identifier: "Find.Finding" })

export const Card = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["skill", "mcp", "plugin"]),
  name: Schema.String,
  source: Schema.String,
  sourceUrl: Schema.String,
  /** A skill: the commit read and the hash of its SKILL.md. An MCP server: the config entry and the variables it reads. */
  plan: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("skill"),
      commit: Schema.String,
      sha256: Schema.String,
      bytes: Schema.Number,
      files: Schema.Array(Schema.String),
      digest: Schema.String,
      version: Schema.optional(Schema.String),
      runtime: Schema.optional(Schema.Literals(["python", "node"])),
    }),
    Schema.Struct({
      type: Schema.Literal("mcp"),
      config: Schema.Struct({
        type: Schema.Literals(["local", "remote"]),
        command: Schema.optional(Schema.Array(Schema.String)),
        url: Schema.optional(Schema.String),
      }),
      environment: Schema.Array(Schema.String),
    }),
    Schema.Struct({ type: Schema.Literal("plugin"), spec: Schema.String }),
  ]),
  findings: Schema.Array(Finding),
  tokens: Schema.Number,
  blocked: Schema.Boolean,
  notes: Schema.Array(Schema.String),
}).annotate({ identifier: "Find.Card" })

export const Placed = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["skill", "mcp", "plugin"]),
  name: Schema.String,
  path: Schema.String,
}).annotate({
  identifier: "Find.Placed",
})

export const TryOutcome = Schema.Struct({
  ok: Schema.Boolean,
  tools: Schema.Array(Schema.String),
  detail: Schema.String,
}).annotate({
  identifier: "Find.TryOutcome",
})

export const InstalledEntry = Schema.Struct({
  kind: Schema.Literals(["skill", "mcp", "plugin"]),
  name: Schema.String,
  path: Schema.String,
  at: Schema.Number,
  by: Schema.String,
  sourceUrl: Schema.optional(Schema.String),
}).annotate({ identifier: "Find.Installed" })

export const UpdateReport = Schema.Struct({
  kind: Schema.Literals(["skill", "mcp", "plugin"]),
  name: Schema.String,
  status: Schema.Literals(["current", "newer", "unknown"]),
  detail: Schema.String,
}).annotate({ identifier: "Find.UpdateReport" })

export const FindGroup = HttpApiGroup.make("server.find")
  .add(
    HttpApiEndpoint.get("find.search", "/api/experimental/find", {
      query: Schema.Struct({ query: Schema.String.check(Schema.isMinLength(2)) }),
      success: Result,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.search",
        summary: "Search for skills, MCP servers and plugins",
        description: `Searches the public registries at once. Sources that fail or are rate limited are reported, and a cached answer is served when a source is offline. Nothing is installed. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("find.prepare", "/api/experimental/find/prepare", {
      payload: Schema.Struct({ candidate: Candidate }),
      success: Card,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.prepare",
        summary: "Quarantine a found item and make its card",
        description: `Reads a found skill or MCP server into quarantine, scans it, and returns the card to review. Nothing is placed or admitted. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("find.ask", "/api/experimental/find/ask", {
      payload: Schema.Struct({
        candidate: Candidate,
        question: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)),
      }),
      success: Schema.Struct({ answer: Schema.String }),
      error: [InvalidRequestError, ServiceUnavailableError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.ask",
        summary: "Ask about a found item",
        description: `Answers a question about a found item from its own SKILL.md or README, with the default model and no tools. Nothing is installed. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("find.install", "/api/experimental/find/install", {
      payload: Schema.Struct({
        id: Schema.String,
        /** Values for the variables an MCP server reads, by name. They go to owner-only files and are never returned. */
        secrets: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      }),
      success: Placed,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.install",
        summary: "Place a reviewed card",
        description: `Places the quarantined copy a card describes, admits it in the manifest and records it. A card with a blocking finding is refused, and nothing is overwritten. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("find.try", "/api/experimental/find/try", {
      payload: Schema.Struct({ id: Schema.String }),
      success: TryOutcome,
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.try",
        summary: "Try a quarantined MCP server once",
        description: `Starts a card's local MCP server once inside a bubblewrap sandbox with an empty home and environment, asks it for its tools, and stops it. Nothing is installed. Refused where bubblewrap cannot start. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("find.installed", "/api/experimental/find/installed", {
      success: Schema.Struct({ data: Schema.Array(InstalledEntry) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.installed",
        summary: "List what find installed",
        description: `Skills, MCP servers and plugins placed through the find installer and not removed since. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("find.uninstall", "/api/experimental/find/uninstall", {
      payload: Schema.Struct({ kind: Schema.Literals(["skill", "mcp", "plugin"]), name: Schema.String }),
      success: Schema.Struct({ archive: Schema.String }),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.uninstall",
        summary: "Uninstall something find installed",
        description: `Removes it from the manifest and from where it loads, moving the skill folder, the removed config entry and its secrets to the archive. Only things placed through find can be removed here. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("find.rollback", "/api/experimental/find/rollback", {
      payload: Schema.Struct({ name: Schema.String }),
      success: Schema.Struct({ archive: Schema.String, restored: Schema.Boolean }),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.rollback",
        summary: "Roll an installed skill back",
        description: `Puts back the version the last install replaced, or removes the skill when it was the first. The version that leaves is archived. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("find.updates", "/api/experimental/find/updates", {
      success: Schema.Struct({ data: Schema.Array(UpdateReport) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.find.updates",
        summary: "Report newer versions of what find installed",
        description: `Compares each installed skill's commit and each pinned npm package with where it came from. Reports only; nothing is changed. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
