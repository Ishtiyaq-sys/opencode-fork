import { Location } from "@opencode/schema/location"
import { Orchestration } from "@opencode/schema/orchestration"
import { optional } from "@opencode/schema/schema"
import { SessionID } from "@opencode/schema/session-id"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const BoolParam = Schema.Literals(["true", "false"]).pipe(optional)
const IntParam = Schema.FiniteFromString.pipe(optional)

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const OrchestrationGroup = HttpApiGroup.make("server.orchestration")
  .add(
    HttpApiEndpoint.get("orchestration.runs", "/api/experimental/orchestration/runs", {
      query: Schema.Struct({ ...LocationQuery.fields, sessionID: SessionID }),
      success: Location.response(Schema.Array(Orchestration.Manifest)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.runs",
          summary: "List orchestration runs",
          description: `Every orchestration run a session started, newest first, with its nodes and work orders. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.run", "/api/experimental/orchestration/run/:runID", {
      params: { runID: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.NullOr(Orchestration.Manifest)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.run",
          summary: "Get an orchestration run",
          description: `One run with its nodes and work orders, or null when the ledger has no such run. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.svg", "/api/experimental/orchestration/run/:runID/svg", {
      params: { runID: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.NullOr(Schema.Struct({ svg: Schema.String }))),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.svg",
          summary: "Export an orchestration run as SVG",
          description: `A deterministic left-to-right tree of the run's nodes, or null when the run is unknown. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.recovery", "/api/experimental/orchestration/run/:runID/recovery", {
      params: { runID: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.Array(Orchestration.FailureRecord)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.recovery",
          summary: "Get an orchestration run's recovery history",
          description: `The run's typed failure records, newest first: failure kind and class, suspected or confirmed cause, evidence references, attempts with the strategy each took, and how recovery ended (parked for you, reallocated, or irrecoverable) with the preserved sibling outputs and invalidated downstream tasks. Empty for an unknown run. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get(
      "orchestration.recoveryInsight",
      "/api/experimental/orchestration/run/:runID/recovery/insight",
      {
        params: { runID: Schema.String },
        query: LocationQuery,
        success: Location.response(Orchestration.RecoveryInsight),
        error: ServiceUnavailableError,
      },
    )
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.recoveryInsight",
          summary: "Get recovery intelligence for an orchestration run",
          description: `The run's recovery timeline and replayed steps (each failed attempt, the strategy taken after it, and whether the next attempt repeated, changed or resolved the failure), beside process-wide recovery effectiveness per failure kind and strategy, provider health and tool reliability from persisted outcomes, deadlock and lock-contention findings over Kernel tasks, tree locks and the capacity pool, and filed harness-defect issues and advisory skill-refinement proposals. The run-scoped parts are empty for an unknown run. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.node", "/api/experimental/orchestration/node/:nodeID", {
      params: { nodeID: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.NullOr(Orchestration.Node)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.node",
          summary: "Look up an agent registry node",
          description: `One registry row with its template, path and children, or null when the id is unknown. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.blackboard", "/api/experimental/orchestration/blackboard", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        runID: optional(Schema.String),
        scope: optional(Schema.String),
        kind: optional(Orchestration.BlackboardEntryKind),
        status: optional(Orchestration.EpistemicStatus),
        query: optional(Schema.String),
        includeSuperseded: BoolParam,
        limit: IntParam,
        offset: IntParam,
      }),
      success: Location.response(Orchestration.BlackboardListResponse),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.blackboard",
          summary: "List shared blackboard entries",
          description: `Authorized project blackboard entries with category and contradiction counts. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.blackboardHistory", "/api/experimental/orchestration/blackboard/history", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        runID: Schema.String,
        scope: Schema.String,
        key: Schema.String,
      }),
      success: Location.response(Schema.Array(Orchestration.BlackboardItemView)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.blackboardHistory",
          summary: "Get blackboard revision history",
          description: `Full revision and supersession history for one blackboard key. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.artifacts", "/api/experimental/orchestration/artifacts", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        runID: optional(Schema.String),
        sessionID: optional(Schema.String),
        kind: optional(Orchestration.ArtifactKind),
        status: optional(Orchestration.ArtifactStatusDetail),
        query: optional(Schema.String),
        validOnly: BoolParam,
        canonicalOnly: BoolParam,
        limit: IntParam,
        offset: IntParam,
      }),
      success: Location.response(Orchestration.ArtifactListResponse),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.artifacts",
          summary: "List unified artifact registry entries",
          description: `Latest registered artifact versions with SHA-256 checksums, dependency lists, and status counts. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get(
      "orchestration.artifactLineage",
      "/api/experimental/orchestration/artifact/:artifactID/lineage",
      {
        params: { artifactID: Schema.String },
        query: LocationQuery,
        success: Location.response(Schema.NullOr(Orchestration.ArtifactLineageResponse)),
        error: ServiceUnavailableError,
      },
    )
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.artifactLineage",
          summary: "Get artifact dependency lineage and version history",
          description: `Upstream dependencies, direct and transitive downstream dependents, and version history for one artifact. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get(
      "orchestration.artifactPreview",
      "/api/experimental/orchestration/artifact/:artifactID/preview",
      {
        params: { artifactID: Schema.String },
        query: Schema.Struct({
          ...LocationQuery.fields,
          startLine: IntParam,
          endLine: IntParam,
          maxBytes: IntParam,
          query: optional(Schema.String),
        }),
        success: Location.response(Schema.NullOr(Orchestration.ArtifactPreviewResponse)),
        error: ServiceUnavailableError,
      },
    )
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.artifactPreview",
          summary: "Preview registered artifact content safely",
          description: `Bounded safe preview and checksum verification status for a registered artifact. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post(
      "orchestration.artifactVerify",
      "/api/experimental/orchestration/artifact/:artifactID/verify",
      {
        params: { artifactID: Schema.String },
        query: LocationQuery,
        success: Location.response(Schema.NullOr(Orchestration.ArtifactVerifyResponse)),
        error: ServiceUnavailableError,
      },
    )
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.artifactVerify",
          summary: "Verify artifact on-disk SHA-256 checksum",
          description: `Recomputes SHA-256 checksum on disk and transitively invalidates downstream dependents on mismatch or missing file. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post(
      "orchestration.artifactRegenerate",
      "/api/experimental/orchestration/artifact/:artifactID/regenerate",
      {
        params: { artifactID: Schema.String },
        query: LocationQuery,
        payload: Schema.Struct({ reason: optional(Schema.String) }),
        success: Location.response(Schema.NullOr(Orchestration.ArtifactRegenerateResponse)),
        error: ServiceUnavailableError,
      },
    )
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.artifactRegenerate",
          summary: "Request artifact regeneration through orchestrator",
          description: `Marks an artifact and its downstream dependents for regeneration and emits an orchestrator signal. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("orchestration.artifactRemove", "/api/experimental/orchestration/artifact/:artifactID/remove", {
      params: { artifactID: Schema.String },
      query: LocationQuery,
      payload: Schema.Struct({ deleteFile: Schema.Boolean, evenIfChanged: optional(Schema.Boolean) }),
      success: Location.response(Schema.NullOr(Orchestration.ArtifactRemoveResponse)),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.artifactRemove",
          summary: "Take an artifact off the list, or delete its file too",
          description: `Only the person's own interface may ask. A file changed since it was made is deleted only with evenIfChanged. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.diagnostics", "/api/experimental/orchestration/diagnostics", {
      query: LocationQuery,
      success: Location.response(Orchestration.RegistryDiagnostics),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.diagnostics",
          summary: "Run blackboard and artifact registry diagnostics",
          description: `Checks SQLite tables, on-disk checksums, broken references, stale artifacts, and contradictions. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.capabilities", "/api/experimental/orchestration/capabilities", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Orchestration.CapabilityView)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.capabilities",
          summary: "List capabilities with their mode and health",
          description: `Runtimes, MCP servers, skills and packs from the capability registry, with Auto/On/Off mode, probed health and whether each is usable. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.why", "/api/experimental/orchestration/why", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        sessionID: optional(SessionID),
        runID: optional(Schema.String),
        prompt: optional(Schema.String),
      }),
      success: Location.response(Schema.NullOr(Orchestration.ExecutiveWhyView)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.why",
          summary: "Inspect the latest executive decision and contract rationale",
          description: `Returns the recorded ExecutiveDecision, Mode 1–4 rationale, assumptions, allocated skills/models, verification evidence, and context diagnostics. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("orchestration.steer", "/api/experimental/orchestration/why/steer", {
      query: LocationQuery,
      payload: Orchestration.SteerContractRequest,
      success: Location.response(Orchestration.SteerContractResponse),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.steer",
          summary: "Submit a validated live contract revision",
          description: `Revises active assumptions, objective, checks, or execution mode through the Deterministic Kernel with optimistic revision checks and impact analysis. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.context", "/api/experimental/orchestration/context", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        sessionID: optional(SessionID),
      }),
      success: Location.response(Schema.NullOr(Orchestration.ContextDiagnostics)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.context",
          summary: "Inspect adaptive context allocation and retrieval diagnostics",
          description: `Returns measured layer allocation (L0–L5), retrieved and excluded knowledge, detected conflicts, observation masking savings, and capsule restoration status. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.memory", "/api/experimental/orchestration/memory", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        sessionID: optional(SessionID),
        query: optional(Schema.String),
        category: optional(Orchestration.MemoryCategory),
        scope: optional(Schema.String),
        limit: IntParam,
      }),
      success: Location.response(Orchestration.MemorySearchResponse),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.memory",
          summary: "Search scoped project memories, lessons, and shared knowledge",
          description: `Returns relevance-ranked memories, past lessons, blackboard entries, and detected conflicts within authorized project and session scopes. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.tasks", "/api/experimental/orchestration/run/:runID/tasks", {
      params: { runID: Schema.String },
      query: LocationQuery,
      success: Location.response(Schema.Array(Orchestration.TaskView)),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.tasks",
          summary: "List an orchestration run's Kernel tasks",
          description: `Each task of the run from the authoritative task store: its node, state, attempt, goal and acceptance, write scope, the agent holding it, the tasks it depends on, its evidence and its latest state transitions with their reasons. Empty for an unknown run. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.post("orchestration.cancelTask", "/api/experimental/orchestration/task/cancel", {
      query: LocationQuery,
      payload: Orchestration.CancelTaskRequest,
      success: Location.response(Orchestration.TaskView),
      error: [InvalidRequestError, ServiceUnavailableError],
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.cancelTask",
          summary: "Cancel one orchestration task",
          description: `Moves one task to cancelled through the Kernel's state machine, from the person's own interface only; verified sibling work is kept. A task already finished or cancelled is refused. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .add(
    HttpApiEndpoint.get("orchestration.recoveryHistory", "/api/experimental/orchestration/recovery/history", {
      query: Schema.Struct({ ...LocationQuery.fields, limit: IntParam }),
      success: Location.response(Orchestration.RecoveryHistory),
      error: ServiceUnavailableError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        OpenApi.annotations({
          identifier: "experimental.orchestration.recoveryHistory",
          summary: "Get recent recovery history across runs",
          description: `The most recent typed failure records of the last 30 days across every run, newest first, and the filed harness-defect issues and advisory skill-refinement proposals. ${EXPERIMENTAL}`,
          ...tagged,
        }),
      ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "orchestration",
      description:
        "Experimental orchestration routes: runs, nodes, shared blackboard, artifact registry, executive inspector, context intelligence, and diagnostics.",
    }),
  )
