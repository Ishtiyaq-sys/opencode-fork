export * as Orchestration from "./orchestration.js"

import { Effect, Result, Schema, SchemaAST, SchemaIssue } from "effect"
import { durable, ephemeral, inventory } from "./event.js"
import { ascending, descending } from "./identifier.js"
import { NonNegativeInt, optional, PositiveInt, statics } from "./schema.js"
import { SessionID } from "./session-id.js"

export const NodeID = Schema.Trim.pipe(
  Schema.check(Schema.isNonEmpty()),
  Schema.brand("Orchestration.NodeID"),
).annotate({ identifier: "Orchestration.NodeID" })
export type NodeID = typeof NodeID.Type

export const Kind = Schema.Literals([
  "root",
  "major-group-lead",
  "minor-group-lead",
  "broad-occupation-lead",
  "occupation-agent",
  "general-activity",
  "intermediate-activity",
  "detailed-activity",
  "engine-role",
  "extension-lead",
  "extension-agent",
  "verifier",
]).annotate({ identifier: "Orchestration.Kind" })
export type Kind = typeof Kind.Type

export const Level = Schema.Literals([
  "L0",
  "L1",
  "L2",
  "L3",
  "L4",
  "A1",
  "A2",
  "A3",
  "E1",
  "E2",
  "E3",
  "E4",
  "X1",
  "X",
  "LN",
]).annotate({ identifier: "Orchestration.Level" })
export type Level = typeof Level.Type

export const Template = Schema.Literals(["root", "lead", "worker", "verifier", "engine"]).annotate({
  identifier: "Orchestration.Template",
})
export type Template = typeof Template.Type

export const Row = Schema.Struct({
  id: NodeID,
  name: Schema.String,
  kind: Kind,
  level: Level,
  parent: optional(NodeID),
  detail: Schema.String,
  gate: optional(Schema.String),
}).annotate({ identifier: "Orchestration.Row" })
export interface Row extends Schema.Schema.Type<typeof Row> {}

export const Node = Schema.Struct({
  ...Row.fields,
  template: Template,
  path: Schema.Array(NodeID),
  children: Schema.Array(NodeID),
}).annotate({ identifier: "Orchestration.Node" })
export interface Node extends Schema.Schema.Type<typeof Node> {}

export const Route = Schema.Literals(["fast", "hierarchy", "residual"]).annotate({ identifier: "Orchestration.Route" })
export type Route = typeof Route.Type

export const Outcome = Schema.Literals(["passed", "failed", "escalated"]).annotate({
  identifier: "Orchestration.Outcome",
})
export type Outcome = typeof Outcome.Type

export const Contract = Schema.Struct({
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  nodeID: NodeID,
  mission: Schema.String,
  goal: Schema.String,
  acceptance: Schema.Array(Schema.String),
  writeScope: Schema.Array(Schema.String),
  forbidden: Schema.Array(Schema.String),
  amendments: Schema.Array(Schema.String),
  /** Shell commands the harness itself runs after the node finishes; any non-zero exit fails the attempt. */
  checks: optional(Schema.Array(Schema.String)),
  /** The user's own words that started the run, verbatim, so a rewritten mission cannot drift from what was asked. */
  request: optional(Schema.String),
}).annotate({ identifier: "Orchestration.Contract" })
export interface Contract extends Schema.Schema.Type<typeof Contract> {}

export const Escalation = Schema.Struct({ blocker: Schema.String, proposedChange: Schema.String }).annotate({
  identifier: "Orchestration.Escalation",
})
export interface Escalation extends Schema.Schema.Type<typeof Escalation> {}

export const Verdict = Schema.Struct({ pass: Schema.Boolean, findings: Schema.Array(Schema.String) }).annotate({
  identifier: "Orchestration.Verdict",
})
export interface Verdict extends Schema.Schema.Type<typeof Verdict> {}

export const NodeResult = Schema.Struct({
  nodeID: NodeID,
  sessionID: SessionID,
  outcome: Outcome,
  hops: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  attempts: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  contractVersion: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  summary: Schema.String,
  verdict: optional(Verdict),
  escalation: optional(Escalation),
}).annotate({ identifier: "Orchestration.NodeResult" })
export interface NodeResult extends Schema.Schema.Type<typeof NodeResult> {}

export const RunResult = Schema.Struct({
  route: Route,
  hops: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  outcome: Outcome,
  summary: Schema.String,
  results: Schema.Array(NodeResult),
  /** The harness's own record of the workers under a lead: who worked, how each ended, and how many worked at once. */
  workers: optional(Schema.String),
  /** Tokens every node and verifier session of this run used, so cost per task is measured, not guessed. */
  usage: optional(
    Schema.Struct({
      input: Schema.Finite,
      output: Schema.Finite,
      reasoning: Schema.Finite,
      cacheRead: Schema.Finite,
      steps: Schema.Int,
    }),
  ),
}).annotate({ identifier: "Orchestration.RunResult" })
export interface RunResult extends Schema.Schema.Type<typeof RunResult> {}

/** Sessions the spine creates and awaits synchronously. They finish without reporting to or waking their parent. */
export const NODE_SESSION_PREFIX = "ses_orc_"
export const nodeSessionID = () => SessionID.make(`${NODE_SESSION_PREFIX}${descending()}`)
export const isNodeSession = (sessionID: SessionID) => sessionID.startsWith(NODE_SESSION_PREFIX)

export const RunID = Schema.String.check(Schema.isStartingWith("orn_")).pipe(
  Schema.brand("Orchestration.RunID"),
  Schema.annotate({ identifier: "Orchestration.RunID" }),
  statics((schema) => ({
    create: () => schema.make("orn_" + descending()),
  })),
)
export type RunID = typeof RunID.Type

/** `inherit` means the node runs on its caller's model because no model is configured for its tier. */
export const Tier = Schema.Literals(["frontier", "mid", "cheap", "inherit"]).annotate({
  identifier: "Orchestration.Tier",
})
export type Tier = typeof Tier.Type

export const TemplateRole = Schema.Literals(["worker", "lead", "verifier"]).annotate({
  identifier: "Orchestration.TemplateRole",
})
export type TemplateRole = typeof TemplateRole.Type

export const EndReason = Schema.Literals(["completed", "budget", "interrupted", "failed"]).annotate({
  identifier: "Orchestration.EndReason",
})
export type EndReason = typeof EndReason.Type

const ledger = { durable: { aggregate: "runID", version: 1 } } as const

/** `S7`: how a specialist was chosen. `byOverlap` is what the word-overlap router would have picked; `chosen` is what the model picked from the shortlist. */
export const Pick = Schema.Struct({
  chosen: NodeID,
  byOverlap: NodeID,
  shortlist: Schema.Array(NodeID),
  reason: Schema.String,
}).annotate({ identifier: "Orchestration.Pick" })
export type Pick = typeof Pick.Type

const RunStarted = durable({
  type: "orchestration.run.started",
  ...ledger,
  schema: {
    runID: RunID,
    callerSessionID: SessionID,
    mission: Schema.String,
    route: Route,
    /** The repository root, when the run works in one other than the caller's. */
    directory: optional(Schema.String),
    pick: optional(Pick),
  },
})

const NodeStarted = durable({
  type: "orchestration.node.started",
  ...ledger,
  schema: {
    runID: RunID,
    sessionID: SessionID,
    parentSessionID: SessionID,
    nodeID: NodeID,
    template: TemplateRole,
    tier: Tier,
    hops: Schema.Int,
    /** `2.0B`: the one skill Keel allocated to this specialist, and the model it started on (`provider/model`). */
    skill: optional(Schema.String),
    model: optional(Schema.String),
  },
})

export const RecoveryStrategy = Schema.Literals(["retry", "reframe", "stop"]).annotate({
  identifier: "Orchestration.RecoveryStrategy",
})
export type RecoveryStrategy = typeof RecoveryStrategy.Type

/** `2.0B` targeted recovery of one node: why its next attempt runs (or why recovery stopped). */
const NodeRecovered = durable({
  type: "orchestration.node.recovered",
  ...ledger,
  schema: {
    runID: RunID,
    sessionID: SessionID,
    attempt: Schema.Int,
    strategy: RecoveryStrategy,
    reason: Schema.String,
  },
})

const NodePromoted = durable({
  type: "orchestration.node.promoted",
  ...ledger,
  schema: { runID: RunID, sessionID: SessionID, from: Tier, to: Tier, fingerprint: Schema.String },
})

const NodeTainted = durable({
  type: "orchestration.node.tainted",
  ...ledger,
  schema: { runID: RunID, sessionID: SessionID, tool: Schema.String, markers: Schema.Array(Schema.String) },
})

const NodeEnded = durable({
  type: "orchestration.node.ended",
  ...ledger,
  schema: {
    runID: RunID,
    sessionID: SessionID,
    outcome: Outcome,
    attempts: Schema.Int,
    contractVersion: Schema.Int,
    verifierSessionIDs: Schema.Array(SessionID),
    /** The node's result or blocker, truncated and redacted. */
    summary: optional(Schema.String),
  },
})

/** A verifier session started checking one node's claim: what the companion shows as Verification while it runs. */
const VerifierStarted = ephemeral({
  type: "orchestration.verifier.started",
  schema: { runID: RunID, sessionID: SessionID, nodeID: NodeID, parentSessionID: SessionID },
})

/** The verifier finished: `pass` is its verdict, or false when it could not judge (budget, timeout, cancel, no verdict). */
const VerifierEnded = ephemeral({
  type: "orchestration.verifier.ended",
  schema: { runID: RunID, sessionID: SessionID, nodeID: NodeID, pass: Schema.Boolean },
})

const RunEnded = durable({
  type: "orchestration.run.ended",
  ...ledger,
  schema: { runID: RunID, outcome: Outcome, reason: EndReason },
})

const LessonRecorded = durable({
  type: "orchestration.lesson.recorded",
  ...ledger,
  schema: {
    runID: RunID,
    lessonID: Schema.String,
    nodeID: NodeID,
    paths: Schema.Array(Schema.String),
    text: Schema.String,
  },
})

/** Stale, duplicate or surplus lessons removed so the memory stays bounded (`H6.3`); the text is archived in git first. */
const LessonsPruned = durable({
  type: "orchestration.lessons.pruned",
  ...ledger,
  schema: {
    runID: RunID,
    lessonIDs: Schema.Array(Schema.String),
  },
})

export const SignoffDecision = Schema.Literals(["approved", "rejected"]).annotate({
  identifier: "Orchestration.SignoffDecision",
})
export type SignoffDecision = typeof SignoffDecision.Type

const NodeSigned = durable({
  type: "orchestration.node.signed",
  ...ledger,
  schema: {
    runID: RunID,
    nodeID: NodeID,
    gate: Schema.String,
    decision: SignoffDecision,
    callerSessionID: SessionID,
  },
})

const WorkOrderIssued = durable({
  type: "orchestration.work_order.issued",
  ...ledger,
  schema: {
    runID: RunID,
    key: Schema.String,
    sessionID: SessionID,
    nodeID: NodeID,
    title: Schema.String,
    steps: Schema.Array(Schema.String),
    safety: Schema.Array(Schema.String),
  },
})

export const Event = {
  RunStarted,
  NodeStarted,
  NodePromoted,
  NodeRecovered,
  NodeTainted,
  NodeEnded,
  VerifierStarted,
  VerifierEnded,
  RunEnded,
  LessonRecorded,
  LessonsPruned,
  NodeSigned,
  WorkOrderIssued,
  Definitions: inventory(
    RunStarted,
    NodeStarted,
    NodePromoted,
    NodeRecovered,
    NodeTainted,
    NodeEnded,
    VerifierStarted,
    VerifierEnded,
    RunEnded,
    LessonRecorded,
    LessonsPruned,
    NodeSigned,
    WorkOrderIssued,
  ),
}

/** How a run shown to a person was routed; `direct` is a session's own subagents, which no orchestration run holds. */
export const RecordRoute = Schema.Literals([...Route.literals, "direct"]).annotate({
  identifier: "Orchestration.RecordRoute",
})
export type RecordRoute = typeof RecordRoute.Type

/**
 * How shown work ended. `finished` is a subagent that ended well with no verifier: only `passed` was checked independently.
 * `stopped` is a subagent someone stopped: it keeps its conversation and can be continued.
 */
export const RecordOutcome = Schema.Literals([...Outcome.literals, "finished", "stopped"]).annotate({
  identifier: "Orchestration.RecordOutcome",
})
export type RecordOutcome = typeof RecordOutcome.Type

/** Public read model of one run (`experimental.orchestration.*`). */
export const RunRecord = Schema.Struct({
  id: RunID,
  callerSessionID: SessionID,
  mission: Schema.String,
  route: RecordRoute,
  outcome: optional(RecordOutcome),
  reason: optional(EndReason),
  /** The repository root, when the run works in one other than the caller's. */
  directory: optional(Schema.String),
  timeCreated: Schema.Int,
}).annotate({ identifier: "Orchestration.RunRecord" })
export interface RunRecord extends Schema.Schema.Type<typeof RunRecord> {}

export const NodeRecord = Schema.Struct({
  sessionID: SessionID,
  runID: RunID,
  parentSessionID: SessionID,
  nodeID: NodeID,
  template: TemplateRole,
  tier: Tier,
  hops: Schema.Int,
  tainted: Schema.Boolean,
  outcome: optional(RecordOutcome),
  attempts: optional(Schema.Int),
  contractVersion: optional(Schema.Int),
  verifierSessionIDs: Schema.Array(SessionID),
  skill: optional(Schema.String),
  model: optional(Schema.String),
  summary: optional(Schema.String),
  /** The latest targeted-recovery step of this node. */
  recovery: optional(Schema.Struct({ attempt: Schema.Int, strategy: RecoveryStrategy, reason: Schema.String })),
  timeCreated: Schema.Int,
}).annotate({ identifier: "Orchestration.NodeRecord" })
export interface NodeRecord extends Schema.Schema.Type<typeof NodeRecord> {}

export const WorkOrder = Schema.Struct({
  key: Schema.String,
  sessionID: SessionID,
  nodeID: NodeID,
  title: Schema.String,
  steps: Schema.Array(Schema.String),
  safety: Schema.Array(Schema.String),
  timeCreated: Schema.Int,
}).annotate({ identifier: "Orchestration.WorkOrder" })
export interface WorkOrder extends Schema.Schema.Type<typeof WorkOrder> {}

export const Signoff = Schema.Struct({
  nodeID: NodeID,
  gate: Schema.String,
  decision: SignoffDecision,
  timeCreated: Schema.Int,
}).annotate({ identifier: "Orchestration.Signoff" })
export interface Signoff extends Schema.Schema.Type<typeof Signoff> {}

export const Manifest = Schema.Struct({
  run: RunRecord,
  nodes: Schema.Array(NodeRecord),
  workOrders: Schema.Array(WorkOrder),
  signoffs: optional(Schema.Array(Signoff)),
}).annotate({ identifier: "Orchestration.Manifest" })
export interface Manifest extends Schema.Schema.Type<typeof Manifest> {}

/** Outcome of a lead's parallel worktree fan-out (`H6.1.3`, `H2.2`, `H5.1.1`). */
export const FanoutResult = Schema.Struct({
  base: Schema.String,
  merged: Schema.Boolean,
  reason: optional(Schema.String),
  gate: optional(Schema.Struct({ command: Schema.String, exitCode: Schema.Int, output: Schema.String })),
  stateCommit: optional(Schema.String),
  results: Schema.Array(Schema.Struct({ taskID: Schema.String, result: NodeResult })),
}).annotate({ identifier: "Orchestration.FanoutResult" })
export interface FanoutResult extends Schema.Schema.Type<typeof FanoutResult> {}

// ---------------------------------------------------------------------------
// Phase 1.1: Executive Kernel Shared Communication Schemas
// ---------------------------------------------------------------------------

/** Current schema version stamped onto Executive Kernel records; omitted versions decode as 1 for backward compatibility. */
export const CURRENT_SCHEMA_VERSION = 1 as const

const NonEmptyText = Schema.Trim.pipe(Schema.check(Schema.isNonEmpty()))

export const SchemaVersion = PositiveInt.pipe(
  Schema.withDecodingDefault(Effect.succeed(CURRENT_SCHEMA_VERSION)),
).annotate({ identifier: "Orchestration.SchemaVersion" })
export type SchemaVersion = typeof SchemaVersion.Type

export const UnitInterval = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })).annotate({
  identifier: "Orchestration.UnitInterval",
})
export type UnitInterval = typeof UnitInterval.Type

export const Revision = PositiveInt.annotate({ identifier: "Orchestration.Revision" })
export type Revision = typeof Revision.Type

export const Sha256Hex = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)).annotate({
  identifier: "Orchestration.Sha256Hex",
})
export type Sha256Hex = typeof Sha256Hex.Type

export const ExtensibleMetadata = Schema.Record(Schema.String, Schema.Json).annotate({
  identifier: "Orchestration.ExtensibleMetadata",
})
export type ExtensibleMetadata = typeof ExtensibleMetadata.Type

export const ExecutiveDecisionID = Schema.String.check(Schema.isPattern(/^exd_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.ExecutiveDecisionID"),
  Schema.annotate({ identifier: "Orchestration.ExecutiveDecisionID" }),
  statics((schema) => ({ create: () => schema.make("exd_" + ascending()) })),
)
export type ExecutiveDecisionID = typeof ExecutiveDecisionID.Type

export const BlackboardEntryID = Schema.String.check(Schema.isPattern(/^blk_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.BlackboardEntryID"),
  Schema.annotate({ identifier: "Orchestration.BlackboardEntryID" }),
  statics((schema) => ({ create: () => schema.make("blk_" + ascending()) })),
)
export type BlackboardEntryID = typeof BlackboardEntryID.Type

export const ArtifactRecordID = Schema.String.check(Schema.isPattern(/^art_[A-Za-z0-9._-]+$/)).pipe(
  Schema.brand("Orchestration.ArtifactRecordID"),
  Schema.annotate({ identifier: "Orchestration.ArtifactRecordID" }),
  statics((schema) => ({ create: () => schema.make("art_" + ascending()) })),
)
export type ArtifactRecordID = typeof ArtifactRecordID.Type

export const VerificationEvidenceID = Schema.String.check(Schema.isPattern(/^evd_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.VerificationEvidenceID"),
  Schema.annotate({ identifier: "Orchestration.VerificationEvidenceID" }),
  statics((schema) => ({ create: () => schema.make("evd_" + ascending()) })),
)
export type VerificationEvidenceID = typeof VerificationEvidenceID.Type

export const FailureRecordID = Schema.String.check(Schema.isPattern(/^flr_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.FailureRecordID"),
  Schema.annotate({ identifier: "Orchestration.FailureRecordID" }),
  statics((schema) => ({ create: () => schema.make("flr_" + ascending()) })),
)
export type FailureRecordID = typeof FailureRecordID.Type

export const TaskID = Schema.String.check(Schema.isPattern(/^tsk_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.TaskID"),
  Schema.annotate({ identifier: "Orchestration.TaskID" }),
  statics((schema) => ({ create: () => schema.make("tsk_" + ascending()) })),
)
export type TaskID = typeof TaskID.Type

export const TaskTransitionID = Schema.String.check(Schema.isPattern(/^ttr_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.TaskTransitionID"),
  Schema.annotate({ identifier: "Orchestration.TaskTransitionID" }),
  statics((schema) => ({ create: () => schema.make("ttr_" + ascending()) })),
)
export type TaskTransitionID = typeof TaskTransitionID.Type

export const OperationID = Schema.String.check(Schema.isPattern(/^opr_[A-Za-z0-9_-]+$/)).pipe(
  Schema.brand("Orchestration.OperationID"),
  Schema.annotate({ identifier: "Orchestration.OperationID" }),
  statics((schema) => ({ create: () => schema.make("opr_" + ascending()) })),
)
export type OperationID = typeof OperationID.Type

export const IdempotencyKey = NonEmptyText.pipe(
  Schema.brand("Orchestration.IdempotencyKey"),
  Schema.annotate({ identifier: "Orchestration.IdempotencyKey" }),
)
export type IdempotencyKey = typeof IdempotencyKey.Type

/** Zero-copy artifact handle formatted as `artifact://<id>@<sha256>`. */
export const ArtifactRef = Schema.String.check(Schema.isPattern(/^artifact:\/\/[A-Za-z0-9._-]+@[a-f0-9]{64}$/)).pipe(
  Schema.brand("Orchestration.ArtifactRef"),
  Schema.annotate({ identifier: "Orchestration.ArtifactRef" }),
)
export type ArtifactRef = typeof ArtifactRef.Type

/** Zero-copy blackboard handle formatted as `blackboard://<run_id>/<entry_id>`. */
export const BlackboardRef = Schema.String.check(
  Schema.isPattern(/^blackboard:\/\/orn_[A-Za-z0-9_-]+\/blk_[A-Za-z0-9_-]+$/),
).pipe(Schema.brand("Orchestration.BlackboardRef"), Schema.annotate({ identifier: "Orchestration.BlackboardRef" }))
export type BlackboardRef = typeof BlackboardRef.Type

/** Zero-copy blob handle formatted as `blob://<sha256>`. */
export const BlobRef = Schema.String.check(Schema.isPattern(/^blob:\/\/[a-f0-9]{64}$/)).pipe(
  Schema.brand("Orchestration.BlobRef"),
  Schema.annotate({ identifier: "Orchestration.BlobRef" }),
)
export type BlobRef = typeof BlobRef.Type

export const ResourceRef = Schema.Union([ArtifactRef, BlackboardRef, BlobRef]).annotate({
  identifier: "Orchestration.ResourceRef",
})
export type ResourceRef = typeof ResourceRef.Type

export const ExecutiveMode = Schema.Literals(["direct", "specialized", "orchestrated", "quality_first"]).annotate({
  identifier: "Orchestration.ExecutiveMode",
})
export type ExecutiveMode = typeof ExecutiveMode.Type

export const Complexity = Schema.Literals(["trivial", "low", "medium", "high", "critical"]).annotate({
  identifier: "Orchestration.Complexity",
})
export type Complexity = typeof Complexity.Type

export const KeelAllocationTopology = Schema.Literals(["single", "composed", "sequential", "isolated"]).annotate({
  identifier: "Orchestration.KeelAllocationTopology",
})
export type KeelAllocationTopology = typeof KeelAllocationTopology.Type

export const IsolationSandbox = Schema.Literals(["none", "worktree", "bwrap", "container", "e2b"]).annotate({
  identifier: "Orchestration.IsolationSandbox",
})
export type IsolationSandbox = typeof IsolationSandbox.Type

export const VerifierKind = Schema.Literals([
  "deterministic",
  "rubric",
  "citation",
  "formula",
  "render",
  "cad",
  "computer_use",
  "cross_artifact",
]).annotate({ identifier: "Orchestration.VerifierKind" })
export type VerifierKind = typeof VerifierKind.Type

export const Correlation = Schema.Struct({
  runID: optional(RunID),
  sessionID: optional(SessionID),
  nodeID: optional(NodeID),
  taskID: optional(TaskID),
  operationID: optional(OperationID),
  parentOperationID: optional(OperationID),
  causationID: optional(NonEmptyText),
  traceID: optional(NonEmptyText),
}).annotate({ identifier: "Orchestration.Correlation" })
export interface Correlation extends Schema.Schema.Type<typeof Correlation> {}

export const ProvenanceSource = Schema.Literals([
  "user",
  "executive",
  "kernel",
  "specialist",
  "verifier",
  "tool",
  "mcp",
  "system",
]).annotate({ identifier: "Orchestration.ProvenanceSource" })
export type ProvenanceSource = typeof ProvenanceSource.Type

export const Provenance = Schema.Struct({
  source: ProvenanceSource,
  actor: NonEmptyText,
  nodeID: optional(NodeID),
  sessionID: optional(SessionID),
  skillID: optional(NonEmptyText),
  skillVersion: optional(NonEmptyText),
  model: optional(NonEmptyText),
  tool: optional(NonEmptyText),
  causationID: optional(NonEmptyText),
  sourceRefs: optional(Schema.Array(ResourceRef)),
}).annotate({ identifier: "Orchestration.Provenance" })
export interface Provenance extends Schema.Schema.Type<typeof Provenance> {}

export const PermissionScope = Schema.Struct({
  readScopes: Schema.Array(Schema.String),
  writeScopes: Schema.Array(Schema.String),
  allowedTools: optional(Schema.Array(Schema.String)),
  allowedSkills: optional(Schema.Array(Schema.String)),
  network: optional(Schema.Literals(["none", "restricted", "full"])),
  secretScopes: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Orchestration.PermissionScope" })
export interface PermissionScope extends Schema.Schema.Type<typeof PermissionScope> {}

export const IsolationMetadata = Schema.Struct({
  topology: KeelAllocationTopology,
  contextMode: Schema.Literals(["shared", "fresh", "private"]),
  sandbox: IsolationSandbox,
  worktree: optional(NonEmptyText),
  runtime: optional(NonEmptyText),
  loadedSkills: Schema.Array(NonEmptyText),
  excludedSkills: optional(Schema.Array(NonEmptyText)),
  permissionScope: optional(PermissionScope),
}).annotate({ identifier: "Orchestration.IsolationMetadata" })
export interface IsolationMetadata extends Schema.Schema.Type<typeof IsolationMetadata> {}

/** The six original failure classes (item 3.2); every detailed kind maps to one of them for recovery policy. */
export const FailureClass = Schema.Literals([
  "env_missing",
  "tool_error",
  "skill_clash",
  "model_limit",
  "verification_fail",
  "permission_denied",
]).annotate({ identifier: "Orchestration.FailureClass" })
export type FailureClass = typeof FailureClass.Type

/** Literals are only ever added here: persisted records carrying an older kind must still decode. */
export const FailureKind = Schema.Literals([
  ...FailureClass.literals,
  "timeout",
  "process_restart",
  "unknown",
  "provider_outage",
  "rate_limit",
  "auth_failure",
  "credential_expired",
  "context_exhausted",
  "invalid_model_response",
  "build_failed",
  "test_failed",
  "invalid_dependency",
  "incompatible_version",
  "artifact_corrupt",
  "stale_input",
  "invalid_dependency_graph",
  "ownership_conflict",
  "resource_exhausted",
  "deadlock",
  "interrupted",
  "unknown_external_outcome",
  "harness_defect",
]).annotate({ identifier: "Orchestration.FailureKind" })
export type FailureKind = typeof FailureKind.Type

/** The policy class each kind is recovered as. */
export const FAILURE_CLASS: Readonly<Record<FailureKind, FailureClass>> = {
  env_missing: "env_missing",
  tool_error: "tool_error",
  skill_clash: "skill_clash",
  model_limit: "model_limit",
  verification_fail: "verification_fail",
  permission_denied: "permission_denied",
  timeout: "tool_error",
  process_restart: "tool_error",
  unknown: "tool_error",
  provider_outage: "model_limit",
  rate_limit: "model_limit",
  auth_failure: "env_missing",
  credential_expired: "env_missing",
  context_exhausted: "model_limit",
  invalid_model_response: "model_limit",
  build_failed: "verification_fail",
  test_failed: "verification_fail",
  invalid_dependency: "env_missing",
  incompatible_version: "env_missing",
  artifact_corrupt: "verification_fail",
  stale_input: "verification_fail",
  invalid_dependency_graph: "skill_clash",
  ownership_conflict: "skill_clash",
  resource_exhausted: "env_missing",
  deadlock: "skill_clash",
  interrupted: "tool_error",
  unknown_external_outcome: "tool_error",
  harness_defect: "tool_error",
}

export const RecoveryAction = Schema.Literals([
  "retry",
  "replan",
  "switch_model",
  "switch_skill",
  "escalate_mode",
  "rollback",
  "reconcile",
  "resume",
  "backoff",
  "provision",
  "park",
]).annotate({ identifier: "Orchestration.RecoveryAction" })
export type RecoveryAction = typeof RecoveryAction.Type

export const RecoveryMetadata = Schema.Struct({
  action: RecoveryAction,
  failureKind: optional(FailureKind),
  retryCount: NonNegativeInt,
  rollbackRef: optional(NonEmptyText),
  checkpointRef: optional(ResourceRef),
  reconciled: optional(Schema.Boolean),
  escalatedFrom: optional(ExecutiveMode),
  diagnosis: optional(Schema.String),
}).annotate({ identifier: "Orchestration.RecoveryMetadata" })
export interface RecoveryMetadata extends Schema.Schema.Type<typeof RecoveryMetadata> {}

/**
 * A diagnosis of why something failed. `confirmed` needs evidence the verification store issued; a model's proposal
 * without evidence, or any guess, stays `suspected`.
 */
export const FailureCause = Schema.Struct({
  summary: NonEmptyText,
  confidence: UnitInterval,
  status: Schema.Literals(["suspected", "confirmed"]),
  source: Schema.Literals(["classifier", "model"]),
  evidenceIDs: Schema.Array(VerificationEvidenceID),
}).annotate({ identifier: "Orchestration.FailureCause" })
export interface FailureCause extends Schema.Schema.Type<typeof FailureCause> {}

/** One earlier failed attempt of the same work, oldest first. */
export const FailureAttempt = Schema.Struct({
  attempt: PositiveInt,
  kind: FailureKind,
  fingerprint: NonEmptyText,
  strategy: optional(RecoveryAction),
  timestamp: NonNegativeInt,
}).annotate({ identifier: "Orchestration.FailureAttempt" })
export interface FailureAttempt extends Schema.Schema.Type<typeof FailureAttempt> {}

/**
 * How recovery of a failed node ended (`3.2` §5.3–5.5): parked for a person, reallocated to another specialist, or
 * irrecoverable (a circuit breaker opened, or no meaningful alternative was left). It names what was kept and what the
 * failure invalidates, and the external operations reconciled (or left unknown) before any retry.
 */
export const FailureRecovery = Schema.Struct({
  /** `recovered`: the node passed after these failed attempts; kept so recovery effectiveness can be measured. */
  status: Schema.Literals(["needs_you", "reallocated", "irrecoverable", "recovered"]),
  reason: NonEmptyText,
  /** A circuit breaker stopped the branch: the same failure repeated without new evidence or progress. */
  breaker: Schema.Boolean,
  /** Passed sibling outputs kept on the Blackboard (their handles), untouched by this failure. */
  preserved: Schema.Array(NonEmptyText),
  /** Downstream tasks whose inputs this failure invalidates; only these (and the failed node) need to run again. */
  invalidated: Schema.Array(NonEmptyText),
  /** Idempotency keys of external operations reconciled against the ledger, and of those whose outcome stays unknown. */
  reconciled: Schema.Array(IdempotencyKey),
  unknown: Schema.Array(IdempotencyKey),
  /** Successful operations of the node kept as they are (not reversible, or nothing failed because of them). */
  kept: optional(Schema.Array(IdempotencyKey)),
  /** Operations the ledger marked reversible that were compensated after the failure. */
  compensated: optional(Schema.Array(IdempotencyKey)),
  escalatedTo: optional(ExecutiveMode),
}).annotate({ identifier: "Orchestration.FailureRecovery" })
export interface FailureRecovery extends Schema.Schema.Type<typeof FailureRecovery> {}

/** `3.2` typed failure record: what failed, where, how it showed, what it rests on and what was tried. */
export const FailureRecord = Schema.Struct({
  schemaVersion: SchemaVersion,
  id: FailureRecordID,
  runID: RunID,
  nodeID: optional(NodeID),
  taskID: optional(TaskID),
  sessionID: optional(SessionID),
  agent: optional(NonEmptyText),
  model: optional(NonEmptyText),
  skill: optional(NonEmptyText),
  tool: optional(NonEmptyText),
  operation: optional(NonEmptyText),
  kind: FailureKind,
  failureClass: FailureClass,
  symptoms: Schema.Array(NonEmptyText).check(Schema.isMinLength(1)),
  /** Stable across occurrences of the same error, so a recurrence is recognized. */
  fingerprint: NonEmptyText,
  evidenceIDs: Schema.Array(VerificationEvidenceID),
  /** Other references the symptoms rest on: saved check logs, Blackboard or artifact handles, denial logs. */
  evidenceRefs: Schema.Array(NonEmptyText),
  attemptedStrategy: optional(RecoveryAction),
  retryHistory: Schema.Array(FailureAttempt),
  cause: optional(FailureCause),
  recovery: optional(FailureRecovery),
  timestamp: NonNegativeInt,
}).annotate({ identifier: "Orchestration.FailureRecord" })
export interface FailureRecord extends Schema.Schema.Type<typeof FailureRecord> {}

/**
 * `3.2` §5.5: a durable diagnostic issue (a harness defect a task ran into) or an advisory skill-refinement proposal (a
 * skill whose work keeps failing the same way). Both are raised by failure records and never change anything by themselves.
 */
export const RecoveryIssue = Schema.Struct({
  /** One issue per kind, fingerprint (and skill): a recurrence updates it. */
  key: NonEmptyText,
  kind: Schema.Literals(["harness_defect", "skill_refinement"]),
  summary: NonEmptyText,
  /** What a person could change; advisory text the harness never applies. */
  proposal: NonEmptyText,
  failureKind: FailureKind,
  fingerprint: NonEmptyText,
  skill: optional(NonEmptyText),
  occurrences: PositiveInt,
  runIDs: Schema.Array(RunID),
  failureRecordIDs: Schema.Array(FailureRecordID),
  evidenceIDs: Schema.Array(VerificationEvidenceID),
  symptoms: Schema.Array(NonEmptyText),
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Orchestration.RecoveryIssue" })
export interface RecoveryIssue extends Schema.Schema.Type<typeof RecoveryIssue> {}

/** One recovery step replayed from failure records: the strategy taken after an attempt and what the next attempt showed. */
export const RecoveryStep = Schema.Struct({
  failureRecordID: FailureRecordID,
  nodeID: optional(NodeID),
  attempt: PositiveInt,
  kind: FailureKind,
  fingerprint: NonEmptyText,
  strategy: optional(RecoveryAction),
  /** repeated: the next attempt failed identically; changed: it failed differently; resolved: the node then passed. */
  result: Schema.Literals(["repeated", "changed", "resolved", "unresolved"]),
  timestamp: NonNegativeInt,
}).annotate({ identifier: "Orchestration.RecoveryStep" })
export interface RecoveryStep extends Schema.Schema.Type<typeof RecoveryStep> {}

export const RecoveryTimelineEntry = Schema.Struct({
  at: NonNegativeInt,
  type: Schema.Literals(["node_started", "node_ended", "attempt_failed", "recovery_ended", "operation"]),
  nodeID: optional(NodeID),
  summary: NonEmptyText,
  ref: optional(NonEmptyText),
}).annotate({ identifier: "Orchestration.RecoveryTimelineEntry" })
export interface RecoveryTimelineEntry extends Schema.Schema.Type<typeof RecoveryTimelineEntry> {}

export const RecoveryEffectiveness = Schema.Struct({
  kind: FailureKind,
  strategy: RecoveryAction,
  tried: PositiveInt,
  resolved: NonNegativeInt,
  changed: NonNegativeInt,
  repeated: NonNegativeInt,
  rate: UnitInterval,
}).annotate({ identifier: "Orchestration.RecoveryEffectiveness" })
export interface RecoveryEffectiveness extends Schema.Schema.Type<typeof RecoveryEffectiveness> {}

/** Reliability of a provider or tool from persisted outcomes: `score` is the smoothed success share. */
export const ReliabilityScore = Schema.Struct({
  subject: NonEmptyText,
  successes: NonNegativeInt,
  failures: NonNegativeInt,
  score: UnitInterval,
  kinds: Schema.Array(FailureKind),
}).annotate({ identifier: "Orchestration.ReliabilityScore" })
export interface ReliabilityScore extends Schema.Schema.Type<typeof ReliabilityScore> {}

export const LockFinding = Schema.Struct({
  kind: Schema.Literals([
    "dependency_cycle",
    "orphaned_wait",
    "stale_lease",
    "scope_contention",
    "tree_lock",
    "capacity_wait",
  ]),
  summary: NonEmptyText,
  taskIDs: Schema.Array(TaskID),
  subjects: Schema.Array(NonEmptyText),
}).annotate({ identifier: "Orchestration.LockFinding" })
export interface LockFinding extends Schema.Schema.Type<typeof LockFinding> {}

/** `3.2` §5.5 recovery read model: a run's timeline and replayed steps beside process-wide recovery intelligence. */
export const RecoveryInsight = Schema.Struct({
  runID: optional(RunID),
  timeline: Schema.Array(RecoveryTimelineEntry),
  steps: Schema.Array(RecoveryStep),
  effectiveness: Schema.Array(RecoveryEffectiveness),
  providers: Schema.Array(ReliabilityScore),
  tools: Schema.Array(ReliabilityScore),
  locks: Schema.Array(LockFinding),
  issues: Schema.Array(RecoveryIssue),
}).annotate({ identifier: "Orchestration.RecoveryInsight" })
export interface RecoveryInsight extends Schema.Schema.Type<typeof RecoveryInsight> {}

export const AssumptionStatus = Schema.Literals(["unverified", "confirmed", "falsified"]).annotate({
  identifier: "Orchestration.AssumptionStatus",
})
export type AssumptionStatus = typeof AssumptionStatus.Type

export const Assumption = Schema.Struct({
  id: NonEmptyText,
  statement: NonEmptyText,
  confidence: UnitInterval,
  status: AssumptionStatus,
  impact: Schema.Literals(["low", "medium", "high"]),
  evidenceID: optional(VerificationEvidenceID),
}).annotate({ identifier: "Orchestration.Assumption" })
export interface Assumption extends Schema.Schema.Type<typeof Assumption> {}

/** Concise 3-line contract preview emitted for vague or specialized prompts before execution. */
export const ContractPreview = Schema.Struct({
  goal: NonEmptyText,
  assumptions: Schema.Array(Schema.String),
  checks: Schema.Array(Schema.String),
  deliverables: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Orchestration.ContractPreview" })
export interface ContractPreview extends Schema.Schema.Type<typeof ContractPreview> {}

/** Policy overrides allowing future experimental intelligence to integrate without breaking core decision contracts. */
export const ExecutionPolicy = Schema.Struct({
  modelProfile: optional(NonEmptyText),
  maxBudgetUsd: optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  maxLatencyMs: optional(PositiveInt),
  requireIndependentVerifier: optional(Schema.Boolean),
  experimental: optional(ExtensibleMetadata),
}).annotate({ identifier: "Orchestration.ExecutionPolicy" })
export interface ExecutionPolicy extends Schema.Schema.Type<typeof ExecutionPolicy> {}

export const SkillAllocation = Schema.Struct({
  topology: KeelAllocationTopology,
  skills: Schema.Array(NonEmptyText),
  isolation: optional(IsolationMetadata),
}).annotate({ identifier: "Orchestration.SkillAllocation" })
export interface SkillAllocation extends Schema.Schema.Type<typeof SkillAllocation> {}

const ExecutiveDecisionBase = {
  schemaVersion: SchemaVersion,
  id: ExecutiveDecisionID,
  objective: NonEmptyText,
  complexity: Complexity,
  ambiguity: UnitInterval,
  confidence: UnitInterval,
  reasoningSummary: Schema.String,
  assumptions: Schema.Array(Assumption),
  openQuestions: optional(Schema.Array(Schema.String)),
  clarifyingQuestion: optional(Schema.String),
  contractPreview: optional(ContractPreview),
  contract: optional(Contract),
  executionPolicy: optional(ExecutionPolicy),
  correlation: optional(Correlation),
  provenance: optional(Provenance),
  metadata: optional(ExtensibleMetadata),
  timeCreated: NonNegativeInt,
}

export const DirectExecutiveDecision = Schema.Struct({
  ...ExecutiveDecisionBase,
  mode: Schema.tag("direct"),
  fastPathReason: NonEmptyText,
  targetFiles: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Orchestration.DirectExecutiveDecision" })
export interface DirectExecutiveDecision extends Schema.Schema.Type<typeof DirectExecutiveDecision> {}

export const SpecializedExecutiveDecision = Schema.Struct({
  ...ExecutiveDecisionBase,
  mode: Schema.tag("specialized"),
  domain: NonEmptyText,
  skillAllocation: SkillAllocation,
  workloadPack: optional(NonEmptyText),
}).annotate({ identifier: "Orchestration.SpecializedExecutiveDecision" })
export interface SpecializedExecutiveDecision extends Schema.Schema.Type<typeof SpecializedExecutiveDecision> {}

export const OrchestratedExecutiveDecision = Schema.Struct({
  ...ExecutiveDecisionBase,
  mode: Schema.tag("orchestrated"),
  plannedNodes: Schema.Array(NodeID),
  skillAllocation: optional(SkillAllocation),
  parallelism: optional(PositiveInt),
  requiresBlackboard: Schema.Boolean,
}).annotate({ identifier: "Orchestration.OrchestratedExecutiveDecision" })
export interface OrchestratedExecutiveDecision extends Schema.Schema.Type<typeof OrchestratedExecutiveDecision> {}

export const QualityFirstExecutiveDecision = Schema.Struct({
  ...ExecutiveDecisionBase,
  mode: Schema.tag("quality_first"),
  plannedNodes: Schema.Array(NodeID),
  branches: PositiveInt,
  independentVerifierRequired: Schema.Literal(true),
  verificationMethods: Schema.Array(VerifierKind).check(Schema.isMinLength(1)),
  skillAllocation: optional(SkillAllocation),
}).annotate({ identifier: "Orchestration.QualityFirstExecutiveDecision" })
export interface QualityFirstExecutiveDecision extends Schema.Schema.Type<typeof QualityFirstExecutiveDecision> {}

export const ExecutiveDecision = Schema.Union([
  DirectExecutiveDecision,
  SpecializedExecutiveDecision,
  OrchestratedExecutiveDecision,
  QualityFirstExecutiveDecision,
]).pipe(Schema.toTaggedUnion("mode"), Schema.annotate({ identifier: "Orchestration.ExecutiveDecision" }))
export type ExecutiveDecision = typeof ExecutiveDecision.Type

export const BlackboardEntryKind = Schema.Literals([
  "fact",
  "assumption",
  "finding",
  "artifact_ref",
  "decision",
]).annotate({
  identifier: "Orchestration.BlackboardEntryKind",
})
export type BlackboardEntryKind = typeof BlackboardEntryKind.Type

export const EpistemicStatus = Schema.Literals(["unverified", "verified", "disputed", "superseded"]).annotate({
  identifier: "Orchestration.EpistemicStatus",
})
export type EpistemicStatus = typeof EpistemicStatus.Type

export const BlackboardEntry = Schema.Struct({
  schemaVersion: SchemaVersion,
  id: BlackboardEntryID,
  runID: RunID,
  authorNodeID: NodeID,
  kind: BlackboardEntryKind,
  scope: NonEmptyText,
  key: NonEmptyText,
  value: Schema.Json,
  confidence: UnitInterval,
  status: EpistemicStatus,
  verified: Schema.Boolean,
  evidenceID: optional(VerificationEvidenceID),
  artifactRef: optional(ResourceRef),
  revision: Revision,
  previousRevision: optional(NonNegativeInt),
  permissionScope: optional(PermissionScope),
  correlation: optional(Correlation),
  provenance: optional(Provenance),
  metadata: optional(ExtensibleMetadata),
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Orchestration.BlackboardEntry" })
export interface BlackboardEntry extends Schema.Schema.Type<typeof BlackboardEntry> {}

export const ArtifactKind = Schema.Literals([
  "code",
  "pdf",
  "xlsx",
  "pptx",
  "docx",
  "csv",
  "image",
  "video",
  "cad",
  "report",
  "data",
  "other",
]).annotate({ identifier: "Orchestration.ArtifactKind" })
export type ArtifactKind = typeof ArtifactKind.Type

export const ArtifactLifecycle = Schema.Literals(["generated", "tested", "verified", "invalidated"]).annotate({
  identifier: "Orchestration.ArtifactLifecycle",
})
export type ArtifactLifecycle = typeof ArtifactLifecycle.Type

export const ArtifactDependencyRelation = Schema.Literals([
  "derived_from",
  "references",
  "validates",
  "supersedes",
]).annotate({ identifier: "Orchestration.ArtifactDependencyRelation" })
export type ArtifactDependencyRelation = typeof ArtifactDependencyRelation.Type

export const ArtifactDependency = Schema.Struct({
  artifactID: ArtifactRecordID,
  uri: optional(ArtifactRef),
  sha256: optional(Sha256Hex),
  relation: ArtifactDependencyRelation,
}).annotate({ identifier: "Orchestration.ArtifactDependency" })
export interface ArtifactDependency extends Schema.Schema.Type<typeof ArtifactDependency> {}

export const ArtifactOwner = Schema.Struct({
  nodeID: NodeID,
  sessionID: optional(SessionID),
  agentRole: optional(NonEmptyText),
  worktree: optional(NonEmptyText),
}).annotate({ identifier: "Orchestration.ArtifactOwner" })
export interface ArtifactOwner extends Schema.Schema.Type<typeof ArtifactOwner> {}

export const ArtifactRecord = Schema.Struct({
  schemaVersion: SchemaVersion,
  id: ArtifactRecordID,
  runID: RunID,
  nodeID: NodeID,
  kind: ArtifactKind,
  path: NonEmptyText,
  uri: optional(ArtifactRef),
  mediaType: optional(NonEmptyText),
  sizeBytes: optional(NonNegativeInt),
  owner: ArtifactOwner,
  version: PositiveInt,
  sha256: Sha256Hex,
  dependencies: Schema.Array(ArtifactDependency),
  lifecycle: ArtifactLifecycle,
  valid: Schema.Boolean,
  evidenceIDs: optional(Schema.Array(VerificationEvidenceID)),
  permissionScope: optional(PermissionScope),
  provenance: Provenance,
  correlation: optional(Correlation),
  metadata: optional(ExtensibleMetadata),
  timeCreated: NonNegativeInt,
  timeUpdated: optional(NonNegativeInt),
}).annotate({ identifier: "Orchestration.ArtifactRecord" })
export interface ArtifactRecord extends Schema.Schema.Type<typeof ArtifactRecord> {}

export const VerificationVerdict = Schema.Literals(["pass", "fail", "inconclusive", "error"]).annotate({
  identifier: "Orchestration.VerificationVerdict",
})
export type VerificationVerdict = typeof VerificationVerdict.Type

export const VerificationFindingSeverity = Schema.Literals(["info", "warning", "error", "critical"]).annotate({
  identifier: "Orchestration.VerificationFindingSeverity",
})
export type VerificationFindingSeverity = typeof VerificationFindingSeverity.Type

export const VerificationFinding = Schema.Struct({
  severity: VerificationFindingSeverity,
  message: NonEmptyText,
  criterion: optional(NonEmptyText),
  location: optional(Schema.String),
  evidenceRef: optional(ResourceRef),
}).annotate({ identifier: "Orchestration.VerificationFinding" })
export interface VerificationFinding extends Schema.Schema.Type<typeof VerificationFinding> {}

export const VerificationEvidence = Schema.Struct({
  schemaVersion: SchemaVersion,
  id: VerificationEvidenceID,
  runID: RunID,
  nodeID: NodeID,
  artifactID: optional(ArtifactRecordID),
  taskID: optional(TaskID),
  verifierKind: VerifierKind,
  acceptanceCriteria: Schema.Array(NonEmptyText).check(Schema.isMinLength(1)),
  method: NonEmptyText,
  verdict: VerificationVerdict,
  passed: Schema.Boolean,
  summary: Schema.String,
  findings: Schema.Array(VerificationFinding),
  supportingRefs: Schema.Array(ResourceRef),
  details: optional(Schema.Json),
  verifierModel: optional(NonEmptyText),
  independent: Schema.Boolean,
  confidence: optional(UnitInterval),
  correlation: optional(Correlation),
  provenance: optional(Provenance),
  metadata: optional(ExtensibleMetadata),
  timeCreated: NonNegativeInt,
}).annotate({ identifier: "Orchestration.VerificationEvidence" })
export interface VerificationEvidence extends Schema.Schema.Type<typeof VerificationEvidence> {}

export const TaskState = Schema.Literals([
  "queued",
  "allocated",
  "executing",
  "verifying",
  "verified_completion",
  "recovery_replanning",
  "cancelled",
]).annotate({ identifier: "Orchestration.TaskState" })
export type TaskState = typeof TaskState.Type

/** Legal durable FSM edges; `verified_completion` and `cancelled` are terminal states. */
export const TASK_STATE_TRANSITIONS: Readonly<Record<TaskState, ReadonlyArray<TaskState>>> = {
  queued: ["allocated", "cancelled"],
  allocated: ["executing", "recovery_replanning", "cancelled"],
  executing: ["verifying", "recovery_replanning", "cancelled"],
  verifying: ["verified_completion", "recovery_replanning", "cancelled"],
  recovery_replanning: ["allocated", "executing", "cancelled"],
  verified_completion: [],
  cancelled: [],
}

/** Whether moving a task from `from` (`null` on initial enqueue) to `to` obeys the durable FSM contract. */
export const isValidTaskTransition = (from: TaskState | null, to: TaskState): boolean =>
  from === null ? to === "queued" : TASK_STATE_TRANSITIONS[from].includes(to)

export const TaskStateTransition = Schema.Struct({
  schemaVersion: SchemaVersion,
  id: TaskTransitionID,
  taskID: TaskID,
  runID: RunID,
  nodeID: NodeID,
  fromState: Schema.NullOr(TaskState),
  toState: TaskState,
  mode: optional(ExecutiveMode),
  attempt: PositiveInt,
  revision: Revision,
  expectedRevision: optional(NonNegativeInt),
  reason: NonEmptyText,
  idempotencyKey: IdempotencyKey,
  evidenceIDs: optional(Schema.Array(VerificationEvidenceID)),
  checkpoint: optional(Schema.Json),
  isolation: optional(IsolationMetadata),
  recovery: optional(RecoveryMetadata),
  correlation: optional(Correlation),
  provenance: optional(Provenance),
  metadata: optional(ExtensibleMetadata),
  timestamp: NonNegativeInt,
}).annotate({ identifier: "Orchestration.TaskStateTransition" })
export interface TaskStateTransition extends Schema.Schema.Type<typeof TaskStateTransition> {}

export const OperationCommandType = Schema.Literals([
  "submit_mission",
  "allocate_skills",
  "spawn_specialist",
  "write_blackboard",
  "register_artifact",
  "record_evidence",
  "transition_task",
  "recover_task",
  "cancel_task",
  "external_call",
  /** A running specialist asked for a tool, skill, app, context, research or another specialist; the decision is the result. */
  "capability_request",
  /** The run's execution mode moved during execution, with the evidence that moved it. */
  "switch_mode",
]).annotate({ identifier: "Orchestration.OperationCommandType" })
export type OperationCommandType = typeof OperationCommandType.Type

export const OperationStatus = Schema.Literals([
  "pending",
  "running",
  "succeeded",
  "failed",
  "rolled_back",
  "reconciled",
]).annotate({ identifier: "Orchestration.OperationStatus" })
export type OperationStatus = typeof OperationStatus.Type

export const OperationError = Schema.Struct({
  code: NonEmptyText,
  message: NonEmptyText,
  retryable: Schema.Boolean,
  details: optional(Schema.Json),
}).annotate({ identifier: "Orchestration.OperationError" })
export interface OperationError extends Schema.Schema.Type<typeof OperationError> {}

export const OperationLedgerEntry = Schema.Struct({
  schemaVersion: SchemaVersion,
  operationID: OperationID,
  runID: RunID,
  nodeID: optional(NodeID),
  taskID: optional(TaskID),
  commandType: OperationCommandType,
  idempotencyKey: IdempotencyKey,
  actor: NonEmptyText,
  status: OperationStatus,
  /** The operation can be undone; only these are ever compensated after a failure. */
  reversible: optional(Schema.Boolean),
  attempt: PositiveInt,
  maxAttempts: optional(PositiveInt),
  revision: Revision,
  payload: Schema.Json,
  resultRef: optional(ResourceRef),
  resultSummary: optional(Schema.String),
  error: optional(OperationError),
  recovery: optional(RecoveryMetadata),
  permissionScope: optional(PermissionScope),
  correlation: optional(Correlation),
  provenance: optional(Provenance),
  metadata: optional(ExtensibleMetadata),
  timeCreated: NonNegativeInt,
  timeUpdated: optional(NonNegativeInt),
  timeCompleted: optional(NonNegativeInt),
}).annotate({ identifier: "Orchestration.OperationLedgerEntry" })
export interface OperationLedgerEntry extends Schema.Schema.Type<typeof OperationLedgerEntry> {}

/**
 * Discriminated union of Executive Kernel event payloads for typed consumers.
 * Kept separate from `Orchestration.Event.Definitions` until Phase 1.2–1.4 Bus publishers exist.
 */
export const KernelEvent = Schema.Union([
  Schema.Struct({ type: Schema.tag("executive.decided"), decision: ExecutiveDecision }),
  Schema.Struct({ type: Schema.tag("blackboard.written"), entry: BlackboardEntry }),
  Schema.Struct({ type: Schema.tag("artifact.registered"), artifact: ArtifactRecord }),
  Schema.Struct({ type: Schema.tag("verification.recorded"), evidence: VerificationEvidence }),
  Schema.Struct({ type: Schema.tag("task.transitioned"), transition: TaskStateTransition }),
  Schema.Struct({ type: Schema.tag("operation.recorded"), entry: OperationLedgerEntry }),
]).pipe(Schema.toTaggedUnion("type"), Schema.annotate({ identifier: "Orchestration.KernelEvent" }))
export type KernelEvent = typeof KernelEvent.Type

export const ValidationIssue = Schema.Struct({
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  message: Schema.String,
}).annotate({ identifier: "Orchestration.ValidationIssue" })
export interface ValidationIssue extends Schema.Schema.Type<typeof ValidationIssue> {}

export class ValidationError extends Schema.TaggedError<ValidationError>()("Orchestration.ValidationError", {
  schema: Schema.String,
  message: Schema.String,
  issues: Schema.Array(ValidationIssue),
}) {}

// Cross-field invariants live in pure validators invoked by `decodeValidated` rather than `Schema.makeFilter`,
// keeping the exported wire schemas OpenAPI- and `httpapi-codegen`-portable.

export function validateBlackboardEntry(entry: BlackboardEntry): ReadonlyArray<ValidationIssue> {
  const issues: Array<ValidationIssue> = []
  if (entry.verified && (entry.status === "unverified" || entry.status === "disputed"))
    issues.push({ path: ["status"], message: "Verified blackboard entries cannot have status unverified or disputed" })
  if (!entry.verified && entry.status === "verified")
    issues.push({ path: ["verified"], message: "Blackboard entries with status verified must have verified: true" })
  if (entry.kind === "artifact_ref" && entry.artifactRef === undefined)
    issues.push({ path: ["artifactRef"], message: "Blackboard entries of kind artifact_ref must provide artifactRef" })
  if (entry.previousRevision !== undefined && entry.previousRevision >= entry.revision)
    issues.push({
      path: ["previousRevision"],
      message: "Blackboard entry revision must be strictly greater than previousRevision",
    })
  if (entry.timeUpdated < entry.timeCreated)
    issues.push({ path: ["timeUpdated"], message: "Blackboard entry timeUpdated cannot precede timeCreated" })
  return issues
}

export function validateArtifactDependency(dependency: ArtifactDependency): ReadonlyArray<ValidationIssue> {
  if (dependency.uri === undefined) return []
  const expectedPrefix = `artifact://${dependency.artifactID}@`
  if (!dependency.uri.startsWith(expectedPrefix))
    return [{ path: ["uri"], message: "Artifact dependency uri must reference its artifactID" }]
  if (dependency.sha256 !== undefined && dependency.uri !== `${expectedPrefix}${dependency.sha256}`)
    return [{ path: ["uri"], message: "Artifact dependency uri checksum must match sha256" }]
  return []
}

export function validateArtifactRecord(record: ArtifactRecord): ReadonlyArray<ValidationIssue> {
  const issues: Array<ValidationIssue> = []
  if (record.lifecycle === "verified" && !record.valid)
    issues.push({ path: ["valid"], message: "Verified artifacts must have valid: true" })
  if (record.lifecycle === "verified" && (!record.evidenceIDs || record.evidenceIDs.length === 0))
    issues.push({
      path: ["evidenceIDs"],
      message: "Verified artifacts must reference at least one verification evidence ID",
    })
  if (record.lifecycle === "invalidated" && record.valid)
    issues.push({ path: ["valid"], message: "Invalidated artifacts must have valid: false" })
  if (record.uri !== undefined && record.uri !== `artifact://${record.id}@${record.sha256}`)
    issues.push({ path: ["uri"], message: "Artifact uri must match artifact://<id>@<sha256>" })
  record.dependencies.forEach((dependency, index) => {
    if (dependency.artifactID === record.id)
      issues.push({ path: ["dependencies", index, "artifactID"], message: "Artifact cannot depend on itself" })
    for (const issue of validateArtifactDependency(dependency))
      issues.push({ path: ["dependencies", index, ...issue.path], message: issue.message })
  })
  if (record.timeUpdated !== undefined && record.timeUpdated < record.timeCreated)
    issues.push({ path: ["timeUpdated"], message: "Artifact timeUpdated cannot precede timeCreated" })
  return issues
}

export function validateVerificationEvidence(evidence: VerificationEvidence): ReadonlyArray<ValidationIssue> {
  if (evidence.passed !== (evidence.verdict === "pass"))
    return [{ path: ["passed"], message: "Verification evidence passed must be true if and only if verdict is pass" }]
  return []
}

export function validateFailureRecord(record: FailureRecord): ReadonlyArray<ValidationIssue> {
  const issues: Array<ValidationIssue> = []
  if (record.failureClass !== FAILURE_CLASS[record.kind])
    issues.push({
      path: ["failureClass"],
      message: `Failure kind ${record.kind} belongs to class ${FAILURE_CLASS[record.kind]}`,
    })
  if (record.cause?.status === "confirmed" && record.cause.evidenceIDs.length === 0)
    issues.push({
      path: ["cause", "status"],
      message: "A confirmed failure cause requires at least one verification evidence ID",
    })
  return issues
}

export function validateTaskStateTransition(transition: TaskStateTransition): ReadonlyArray<ValidationIssue> {
  const issues: Array<ValidationIssue> = []
  if (!isValidTaskTransition(transition.fromState, transition.toState))
    issues.push({
      path: ["toState"],
      message: `Invalid task state transition from ${transition.fromState ?? "initial"} to ${transition.toState}`,
    })
  if (transition.toState === "verified_completion" && (!transition.evidenceIDs || transition.evidenceIDs.length === 0))
    issues.push({
      path: ["evidenceIDs"],
      message: "Transition to verified_completion requires at least one verification evidence ID",
    })
  if (transition.expectedRevision !== undefined && transition.expectedRevision !== transition.revision - 1)
    issues.push({
      path: ["expectedRevision"],
      message: "Task transition expectedRevision must equal revision - 1",
    })
  return issues
}

export function validateOperationLedgerEntry(entry: OperationLedgerEntry): ReadonlyArray<ValidationIssue> {
  const issues: Array<ValidationIssue> = []
  if (entry.maxAttempts !== undefined && entry.attempt > entry.maxAttempts)
    issues.push({ path: ["attempt"], message: "Operation attempt cannot exceed maxAttempts" })
  if (entry.status === "failed" && entry.error === undefined)
    issues.push({ path: ["error"], message: "Failed operation ledger entries must include an error" })
  if (entry.timeUpdated !== undefined && entry.timeUpdated < entry.timeCreated)
    issues.push({ path: ["timeUpdated"], message: "Operation timeUpdated cannot precede timeCreated" })
  if (entry.timeCompleted !== undefined && entry.timeCompleted < entry.timeCreated)
    issues.push({ path: ["timeCompleted"], message: "Operation timeCompleted cannot precede timeCreated" })
  return issues
}

const prefixIssues = (prefix: string, issues: ReadonlyArray<ValidationIssue>): ReadonlyArray<ValidationIssue> =>
  issues.map((issue) => ({ path: [prefix, ...issue.path], message: issue.message }))

export function validateKernelEvent(event: KernelEvent): ReadonlyArray<ValidationIssue> {
  switch (event.type) {
    case "executive.decided":
      return []
    case "blackboard.written":
      return prefixIssues("entry", validateBlackboardEntry(event.entry))
    case "artifact.registered":
      return prefixIssues("artifact", validateArtifactRecord(event.artifact))
    case "verification.recorded":
      return prefixIssues("evidence", validateVerificationEvidence(event.evidence))
    case "task.transitioned":
      return prefixIssues("transition", validateTaskStateTransition(event.transition))
    case "operation.recorded":
      return prefixIssues("entry", validateOperationLedgerEntry(event.entry))
  }
}

const invariantValidators = new Map<SchemaAST.AST, (value: unknown) => ReadonlyArray<ValidationIssue>>([
  [BlackboardEntry.ast, (value) => validateBlackboardEntry(value as BlackboardEntry)],
  [ArtifactDependency.ast, (value) => validateArtifactDependency(value as ArtifactDependency)],
  [ArtifactRecord.ast, (value) => validateArtifactRecord(value as ArtifactRecord)],
  [VerificationEvidence.ast, (value) => validateVerificationEvidence(value as VerificationEvidence)],
  [FailureRecord.ast, (value) => validateFailureRecord(value as FailureRecord)],
  [TaskStateTransition.ast, (value) => validateTaskStateTransition(value as TaskStateTransition)],
  [OperationLedgerEntry.ast, (value) => validateOperationLedgerEntry(value as OperationLedgerEntry)],
  [KernelEvent.ast, (value) => validateKernelEvent(value as KernelEvent)],
])

const formatDefaultIssue = SchemaIssue.makeFormatterDefault()
const formatStandardIssue = SchemaIssue.makeFormatterStandardSchemaV1()

const formatIssuePath = (path: ReadonlyArray<string | number>) =>
  path.length === 0 ? "" : ` at ${path.map((segment) => `[${JSON.stringify(segment)}]`).join("")}`

/** Decodes unknown input against an Orchestration schema and runs any registered cross-field invariants. */
export const decodeValidated = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  input: unknown,
): Result.Result<S["Type"], ValidationError> => {
  const schemaName = SchemaAST.resolveIdentifier(schema.ast) ?? "Orchestration.Schema"
  const result = Schema.decodeUnknownResult(schema)(input)
  if (Result.isFailure(result)) {
    const issues: ReadonlyArray<ValidationIssue> = formatStandardIssue(result.failure.issue).issues.map((issue) => ({
      path: (issue.path ?? []).map((segment) => {
        const key = typeof segment === "object" && segment !== null && "key" in segment ? segment.key : segment
        return typeof key === "number" && Number.isInteger(key) ? key : String(key)
      }),
      message: issue.message,
    }))
    return Result.fail(
      new ValidationError({
        schema: schemaName,
        message: formatDefaultIssue(result.failure.issue),
        issues,
      }),
    )
  }
  const validate = invariantValidators.get(schema.ast)
  const invariantIssues = validate ? validate(result.success) : []
  if (invariantIssues.length > 0) {
    return Result.fail(
      new ValidationError({
        schema: schemaName,
        message: invariantIssues.map((issue) => `${issue.message}${formatIssuePath(issue.path)}`).join("; "),
        issues: invariantIssues,
      }),
    )
  }
  return Result.succeed(result.success)
}

// ---------------------------------------------------------------------------
// Phase 1.4: Blackboard & Unified Artifact Registry Live Events & Read Views
// ---------------------------------------------------------------------------

export const ArtifactStatusDetail = Schema.Literals([
  "generated",
  "tested",
  "verified",
  "outdated",
  "invalid",
  "unavailable",
]).annotate({ identifier: "Orchestration.ArtifactStatusDetail" })
export type ArtifactStatusDetail = typeof ArtifactStatusDetail.Type

const BlackboardWritten = ephemeral({
  type: "blackboard.written",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    entryID: BlackboardEntryID,
    kind: BlackboardEntryKind,
    scope: Schema.String,
    key: Schema.String,
    revision: Schema.Int,
    status: EpistemicStatus,
    verified: Schema.Boolean,
    handle: BlackboardRef,
  },
})

const BlackboardPromoted = ephemeral({
  type: "blackboard.promoted",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    entryID: BlackboardEntryID,
    supersededEntryID: BlackboardEntryID,
    evidenceID: VerificationEvidenceID,
    revision: Schema.Int,
    handle: BlackboardRef,
  },
})

const BlackboardSuperseded = ephemeral({
  type: "blackboard.superseded",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    previousEntryID: BlackboardEntryID,
    replacementEntryID: BlackboardEntryID,
    revision: Schema.Int,
  },
})

const BlackboardContradiction = ephemeral({
  type: "blackboard.contradiction",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    entryID: BlackboardEntryID,
    contradictsEntryID: BlackboardEntryID,
    scope: Schema.String,
    key: Schema.String,
    authorNodeID: NodeID,
  },
})

const ArtifactRegistered = ephemeral({
  type: "artifact.registered",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    artifactID: ArtifactRecordID,
    logicalKey: Schema.String,
    version: Schema.Int,
    sha256: Sha256Hex,
    uri: ArtifactRef,
    versionedUri: Schema.String,
    canonical: Schema.Boolean,
  },
})

const ArtifactInvalidated = ephemeral({
  type: "artifact.invalidated",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    rootArtifactID: ArtifactRecordID,
    affectedArtifactIDs: Schema.Array(ArtifactRecordID),
    reason: Schema.String,
  },
})

const ArtifactVerified = ephemeral({
  type: "artifact.verified",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    artifactID: ArtifactRecordID,
    evidenceIDs: Schema.Array(VerificationEvidenceID),
    sha256: Sha256Hex,
  },
})

const ArtifactRegenerationRequested = ephemeral({
  type: "artifact.regeneration_requested",
  schema: {
    runID: RunID,
    sessionID: optional(SessionID),
    triggerArtifactID: ArtifactRecordID,
    affectedArtifactIDs: Schema.Array(ArtifactRecordID),
    reason: Schema.String,
  },
})

const ArtifactRemoved = ephemeral({
  type: "artifact.removed",
  schema: { runID: RunID, artifactIDs: Schema.Array(ArtifactRecordID), path: Schema.String, fileDeleted: Schema.Boolean },
})

const ExecutiveDecided = ephemeral({
  type: "executive.decided",
  schema: {
    sessionID: optional(SessionID),
    runID: optional(RunID),
    decisionID: ExecutiveDecisionID,
    mode: ExecutiveMode,
    previousMode: optional(ExecutiveMode),
    revision: Revision,
    objective: Schema.String,
    reason: Schema.String,
    at: NonNegativeInt,
  },
})

const ExecutiveContractRevised = ephemeral({
  type: "executive.contract.revised",
  schema: {
    sessionID: optional(SessionID),
    runID: optional(RunID),
    revision: Revision,
    amendment: Schema.String,
    mode: ExecutiveMode,
    affectedTasks: Schema.Array(Schema.String),
    invalidatedArtifacts: Schema.Array(Schema.String),
    at: NonNegativeInt,
  },
})

const ContextAssembled = ephemeral({
  type: "context.assembled",
  schema: {
    sessionID: optional(SessionID),
    runID: optional(RunID),
    mode: ExecutiveMode,
    totalTokens: NonNegativeInt,
    budgetTokens: NonNegativeInt,
    retrievedCount: NonNegativeInt,
    maskedCount: NonNegativeInt,
    deduplicatedCount: NonNegativeInt,
    conflictsCount: NonNegativeInt,
    exceededSoftTarget: Schema.Boolean,
    at: NonNegativeInt,
  },
})

const ContextCompacted = ephemeral({
  type: "context.compacted",
  schema: {
    sessionID: optional(SessionID),
    runID: optional(RunID),
    capsuleID: Schema.String,
    tokensBefore: NonNegativeInt,
    tokensAfter: NonNegativeInt,
    restoredRequirements: NonNegativeInt,
    at: NonNegativeInt,
  },
})

const ContextTransferred = ephemeral({
  type: "context.transferred",
  schema: {
    sessionID: optional(SessionID),
    runID: optional(RunID),
    kind: Schema.String,
    fromActor: Schema.String,
    toActor: Schema.String,
    unloadedSkills: Schema.Array(Schema.String),
    at: NonNegativeInt,
  },
})

const ContextConflict = ephemeral({
  type: "context.conflict",
  schema: {
    sessionID: optional(SessionID),
    runID: optional(RunID),
    conflictCount: NonNegativeInt,
    detail: Schema.String,
    at: NonNegativeInt,
  },
})

export const LiveEvent = {
  BlackboardWritten,
  BlackboardPromoted,
  BlackboardSuperseded,
  BlackboardContradiction,
  ArtifactRegistered,
  ArtifactInvalidated,
  ArtifactVerified,
  ArtifactRegenerationRequested,
  ArtifactRemoved,
  ExecutiveDecided,
  ExecutiveContractRevised,
  ContextAssembled,
  ContextCompacted,
  ContextTransferred,
  ContextConflict,
  Definitions: inventory(
    BlackboardWritten,
    BlackboardPromoted,
    BlackboardSuperseded,
    BlackboardContradiction,
    ArtifactRegistered,
    ArtifactInvalidated,
    ArtifactVerified,
    ArtifactRegenerationRequested,
    ArtifactRemoved,
    ExecutiveDecided,
    ExecutiveContractRevised,
    ContextAssembled,
    ContextCompacted,
    ContextTransferred,
    ContextConflict,
  ),
}

export const BlackboardItemView = Schema.Struct({
  id: BlackboardEntryID,
  runID: RunID,
  projectID: optional(Schema.String),
  authorNodeID: NodeID,
  authorSessionID: optional(SessionID),
  kind: BlackboardEntryKind,
  scope: Schema.String,
  key: Schema.String,
  summary: Schema.String,
  value: Schema.Json,
  confidence: UnitInterval,
  status: EpistemicStatus,
  verified: Schema.Boolean,
  evidenceID: optional(VerificationEvidenceID),
  evidenceRefs: optional(Schema.Array(ResourceRef)),
  artifactRef: optional(ResourceRef),
  revision: Revision,
  previousRevision: optional(NonNegativeInt),
  supersedesID: optional(BlackboardEntryID),
  supersededByID: optional(BlackboardEntryID),
  contradictsID: optional(BlackboardEntryID),
  observedAt: NonNegativeInt,
  validUntil: optional(NonNegativeInt),
  handoffToNodeID: optional(NodeID),
  provenance: optional(Provenance),
  handle: BlackboardRef,
  scopedHandle: Schema.String,
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Orchestration.BlackboardItemView" })
export interface BlackboardItemView extends Schema.Schema.Type<typeof BlackboardItemView> {}

export const BlackboardListResponse = Schema.Struct({
  items: Schema.Array(BlackboardItemView),
  total: NonNegativeInt,
  counts: Schema.Struct({
    fact: NonNegativeInt,
    assumption: NonNegativeInt,
    finding: NonNegativeInt,
    decision: NonNegativeInt,
    artifact_ref: NonNegativeInt,
    contradictions: NonNegativeInt,
  }),
}).annotate({ identifier: "Orchestration.BlackboardListResponse" })
export interface BlackboardListResponse extends Schema.Schema.Type<typeof BlackboardListResponse> {}

export const ArtifactItemView = Schema.Struct({
  id: ArtifactRecordID,
  logicalKey: Schema.String,
  runID: RunID,
  projectID: optional(Schema.String),
  nodeID: NodeID,
  sessionID: optional(SessionID),
  kind: ArtifactKind,
  path: Schema.String,
  uri: ArtifactRef,
  versionedUri: Schema.String,
  mediaType: optional(Schema.String),
  sizeBytes: NonNegativeInt,
  sha256: Sha256Hex,
  version: PositiveInt,
  canonical: Schema.Boolean,
  ephemeral: Schema.Boolean,
  owner: ArtifactOwner,
  dependencies: Schema.Array(ArtifactDependency),
  lifecycle: ArtifactLifecycle,
  statusDetail: ArtifactStatusDetail,
  valid: Schema.Boolean,
  invalidationReason: optional(Schema.String),
  invalidatedByArtifactID: optional(ArtifactRecordID),
  regenerationRequested: Schema.Boolean,
  evidenceIDs: optional(Schema.Array(VerificationEvidenceID)),
  provenance: Provenance,
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ArtifactItemView" })
export interface ArtifactItemView extends Schema.Schema.Type<typeof ArtifactItemView> {}

export const ArtifactListResponse = Schema.Struct({
  items: Schema.Array(ArtifactItemView),
  total: NonNegativeInt,
  counts: Schema.Struct({
    verified: NonNegativeInt,
    outdated: NonNegativeInt,
    invalid: NonNegativeInt,
    unavailable: NonNegativeInt,
    generated: NonNegativeInt,
    canonical: NonNegativeInt,
  }),
}).annotate({ identifier: "Orchestration.ArtifactListResponse" })
export interface ArtifactListResponse extends Schema.Schema.Type<typeof ArtifactListResponse> {}

export const ArtifactLineageResponse = Schema.Struct({
  artifact: ArtifactItemView,
  upstream: Schema.Array(ArtifactItemView),
  directDownstream: Schema.Array(ArtifactItemView),
  transitiveDownstream: Schema.Array(ArtifactItemView),
  versions: Schema.Array(ArtifactItemView),
}).annotate({ identifier: "Orchestration.ArtifactLineageResponse" })
export interface ArtifactLineageResponse extends Schema.Schema.Type<typeof ArtifactLineageResponse> {}

export const ArtifactVerifyResponse = Schema.Struct({
  ok: Schema.Boolean,
  status: Schema.Literals(["valid", "checksum_mismatch", "unavailable"]),
  artifactID: ArtifactRecordID,
  expectedSha256: Sha256Hex,
  actualSha256: optional(Schema.String),
  invalidatedDownstream: Schema.Array(ArtifactRecordID),
}).annotate({ identifier: "Orchestration.ArtifactVerifyResponse" })
export interface ArtifactVerifyResponse extends Schema.Schema.Type<typeof ArtifactVerifyResponse> {}

export const ArtifactPreviewResponse = Schema.Struct({
  handle: Schema.String,
  artifact: ArtifactItemView,
  checksumValid: Schema.Boolean,
  outdated: Schema.Boolean,
  truncated: Schema.Boolean,
  binary: Schema.Boolean,
  totalBytes: NonNegativeInt,
  totalLines: optional(NonNegativeInt),
  content: optional(Schema.String),
  untrustedDataNotice: Schema.String,
}).annotate({ identifier: "Orchestration.ArtifactPreviewResponse" })
export interface ArtifactPreviewResponse extends Schema.Schema.Type<typeof ArtifactPreviewResponse> {}

export const ArtifactRegenerateResponse = Schema.Struct({
  artifactID: ArtifactRecordID,
  requested: Schema.Boolean,
  affectedArtifactIDs: Schema.Array(ArtifactRecordID),
  reason: Schema.String,
}).annotate({ identifier: "Orchestration.ArtifactRegenerateResponse" })
export interface ArtifactRegenerateResponse extends Schema.Schema.Type<typeof ArtifactRegenerateResponse> {}

/** `refused` says why nothing was done. A file changed since the agent left it, or one that is part of the project in git, needs a second yes. */
export const ArtifactRemoveResponse = Schema.Struct({
  path: Schema.String,
  removedArtifactIDs: Schema.Array(ArtifactRecordID),
  fileDeleted: Schema.Boolean,
  usedBy: Schema.Array(Schema.String),
  refused: optional(Schema.Literals(["changed", "tracked", "unsafe", "failed"])),
  reason: optional(Schema.String),
}).annotate({ identifier: "Orchestration.ArtifactRemoveResponse" })
export interface ArtifactRemoveResponse extends Schema.Schema.Type<typeof ArtifactRemoveResponse> {}

export const RegistryDiagnostics = Schema.Struct({
  healthy: Schema.Boolean,
  /** Files that are gone from the disk, as when the person deleted them. */
  missingFiles: optional(NonNegativeInt),
  blackboardEntries: NonNegativeInt,
  artifacts: NonNegativeInt,
  checksumFailures: NonNegativeInt,
  brokenReferences: NonNegativeInt,
  staleArtifacts: NonNegativeInt,
  contradictions: NonNegativeInt,
  error: optional(Schema.String),
}).annotate({ identifier: "Orchestration.RegistryDiagnostics" })
export interface RegistryDiagnostics extends Schema.Schema.Type<typeof RegistryDiagnostics> {}

/** One capability as `/doctor` shows it: its Auto/On/Off mode and live health (2.7 capability registry). */
export const CapabilityView = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  mode: Schema.String,
  status: Schema.String,
  detail: Schema.String,
  usable: Schema.Boolean,
  reason: optional(Schema.String),
  provision: optional(Schema.String),
}).annotate({ identifier: "Orchestration.CapabilityView" })
export interface CapabilityView extends Schema.Schema.Type<typeof CapabilityView> {}

// ---------------------------------------------------------------------------
// Phase 1.5 / 1.6 / 1.7: Adaptive Context Intelligence, Executive Inspector & Live Steering
// ---------------------------------------------------------------------------

export const ContextLayer = Schema.Literals([
  "L0_protected",
  "L1_mission",
  "L2_skills",
  "L3_knowledge",
  "L4_working",
  "L5_external",
]).annotate({ identifier: "Orchestration.ContextLayer" })
export type ContextLayer = typeof ContextLayer.Type

export const MemoryCategory = Schema.Literals([
  "user",
  "project",
  "semantic",
  "episodic",
  "procedural",
  "failure",
  "working",
  "mission",
  "skill",
  "shared",
  "temporal",
  "artifact",
]).annotate({ identifier: "Orchestration.MemoryCategory" })
export type MemoryCategory = typeof MemoryCategory.Type

export const ContextReductionStage = Schema.Literals([
  "dedup",
  "obsolete_prune",
  "observation_mask",
  "optional_evict",
  "selective_compress",
  "reconstruct",
  "budget_expand",
]).annotate({ identifier: "Orchestration.ContextReductionStage" })
export type ContextReductionStage = typeof ContextReductionStage.Type

export const ContextTransferKind = Schema.Literals([
  "model_to_model",
  "agent_to_agent",
  "skill_to_skill",
  "session_to_session",
  "compaction",
  "failure_recovery",
  "plan_to_impl",
  "impl_to_verify",
  "research_to_artifact",
  "contract_revision",
]).annotate({ identifier: "Orchestration.ContextTransferKind" })
export type ContextTransferKind = typeof ContextTransferKind.Type

export const RetrievedKnowledgeItem = Schema.Struct({
  id: Schema.String,
  handle: Schema.String,
  category: MemoryCategory,
  source: Schema.String,
  scope: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  score: Schema.Number,
  tokenCost: NonNegativeInt,
  relevancePerToken: Schema.Number,
  verified: Schema.Boolean,
  provenance: Schema.String,
  observedAt: NonNegativeInt,
  superseded: optional(Schema.Boolean),
  conflictWith: optional(Schema.String),
  reason: Schema.String,
}).annotate({ identifier: "Orchestration.RetrievedKnowledgeItem" })
export interface RetrievedKnowledgeItem extends Schema.Schema.Type<typeof RetrievedKnowledgeItem> {}

export const ExcludedKnowledgeItem = Schema.Struct({
  handle: Schema.String,
  category: MemoryCategory,
  title: Schema.String,
  reason: Schema.String,
  tokenCost: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ExcludedKnowledgeItem" })
export interface ExcludedKnowledgeItem extends Schema.Schema.Type<typeof ExcludedKnowledgeItem> {}

export const MemoryConflictEntry = Schema.Struct({
  handle: Schema.String,
  scope: Schema.String,
  value: Schema.String,
  observedAt: NonNegativeInt,
  verified: Schema.Boolean,
}).annotate({ identifier: "Orchestration.MemoryConflictEntry" })
export interface MemoryConflictEntry extends Schema.Schema.Type<typeof MemoryConflictEntry> {}

export const MemoryConflict = Schema.Struct({
  id: Schema.String,
  topic: Schema.String,
  entries: Schema.Array(MemoryConflictEntry),
  resolutionHint: Schema.String,
}).annotate({ identifier: "Orchestration.MemoryConflict" })
export interface MemoryConflict extends Schema.Schema.Type<typeof MemoryConflict> {}

export const ContextAllocationBucket = Schema.Struct({
  layer: ContextLayer,
  label: Schema.String,
  tokens: NonNegativeInt,
  softBudget: NonNegativeInt,
  protected: Schema.Boolean,
  itemsCount: NonNegativeInt,
  truncated: Schema.Boolean,
}).annotate({ identifier: "Orchestration.ContextAllocationBucket" })
export interface ContextAllocationBucket extends Schema.Schema.Type<typeof ContextAllocationBucket> {}

export const ContextReductionEvent = Schema.Struct({
  stage: ContextReductionStage,
  tokensBefore: NonNegativeInt,
  tokensAfter: NonNegativeInt,
  itemsAffected: NonNegativeInt,
  at: NonNegativeInt,
  detail: Schema.String,
}).annotate({ identifier: "Orchestration.ContextReductionEvent" })
export interface ContextReductionEvent extends Schema.Schema.Type<typeof ContextReductionEvent> {}

export const ActiveSkillRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: optional(Schema.String),
  topology: KeelAllocationTopology,
}).annotate({ identifier: "Orchestration.ActiveSkillRef" })
export interface ActiveSkillRef extends Schema.Schema.Type<typeof ActiveSkillRef> {}

export const MissionCapsule = Schema.Struct({
  schemaVersion: SchemaVersion,
  capsuleID: Schema.String,
  sessionID: Schema.String,
  runID: optional(RunID),
  contractRevision: Revision,
  mode: ExecutiveMode,
  objective: Schema.String,
  requirements: Schema.Array(Schema.String),
  assumptions: Schema.Array(Assumption),
  activeSkills: Schema.Array(ActiveSkillRef),
  blackboardRefs: Schema.Array(Schema.String),
  artifactRefs: Schema.Array(Schema.String),
  evidenceRefs: Schema.Array(Schema.String),
  pendingOperationRefs: Schema.Array(Schema.String),
  lessonRefs: Schema.Array(Schema.String),
  historicalRefs: Schema.Array(Schema.String),
  taskSummary: optional(Schema.String),
  restoredAt: optional(NonNegativeInt),
  createdAt: NonNegativeInt,
}).annotate({ identifier: "Orchestration.MissionCapsule" })
export interface MissionCapsule extends Schema.Schema.Type<typeof MissionCapsule> {}

/** What a running specialist may ask for mid-task (`§4`): allocation is not frozen at plan time. */
export const CapabilityRequestKind = Schema.Literals([
  "tool",
  "skill",
  "app",
  "context",
  "research",
  "specialist",
]).annotate({
  identifier: "Orchestration.CapabilityRequestKind",
})
export type CapabilityRequestKind = typeof CapabilityRequestKind.Type

/**
 * A structured handoff (`§4`) built from the Blackboard, the ledgers and the evidence store rather than a conversation: what
 * a specialist, a requested helper or a recovery replacement needs to continue work it did not start.
 */
export const Handoff = Schema.Struct({
  runID: RunID,
  nodeID: NodeID,
  objective: Schema.String,
  requirements: Schema.Array(Schema.String),
  constraints: Schema.Array(Schema.String),
  assumptions: Schema.Array(Schema.String),
  verifiedFacts: Schema.Array(Schema.String),
  progress: Schema.Array(Schema.String),
  decisions: Schema.Array(Schema.String),
  artifactRefs: Schema.Array(Schema.String),
  sourceRefs: Schema.Array(Schema.String),
  knownFailures: Schema.Array(Schema.String),
  evidenceRefs: Schema.Array(Schema.String),
  remainingWork: Schema.Array(Schema.String),
  createdAt: NonNegativeInt,
}).annotate({ identifier: "Orchestration.Handoff" })
export interface Handoff extends Schema.Schema.Type<typeof Handoff> {}

export const ContextTransferPacket = Schema.Struct({
  kind: ContextTransferKind,
  fromActor: Schema.String,
  toActor: Schema.String,
  capsule: MissionCapsule,
  scopedFindings: Schema.Array(Schema.String),
  artifactRefs: Schema.Array(Schema.String),
  unloadedSkills: Schema.Array(Schema.String),
  failureSummary: optional(Schema.String),
  invalidatedRefs: Schema.Array(Schema.String),
  validatedAt: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ContextTransferPacket" })
export interface ContextTransferPacket extends Schema.Schema.Type<typeof ContextTransferPacket> {}

export const ContextDiagnostics = Schema.Struct({
  sessionID: optional(SessionID),
  runID: optional(RunID),
  mode: ExecutiveMode,
  modelID: optional(Schema.String),
  modelContextWindow: NonNegativeInt,
  outputReserve: NonNegativeInt,
  softTargetTokens: NonNegativeInt,
  effectiveBudgetTokens: NonNegativeInt,
  totalTokens: NonNegativeInt,
  estimatedTokens: NonNegativeInt,
  measuredTokens: optional(NonNegativeInt),
  cachedInputTokens: optional(NonNegativeInt),
  exceededSoftTarget: Schema.Boolean,
  withinModelLimit: Schema.Boolean,
  prefixCacheStable: Schema.Boolean,
  layers: Schema.Array(ContextAllocationBucket),
  retrieved: Schema.Array(RetrievedKnowledgeItem),
  excluded: Schema.Array(ExcludedKnowledgeItem),
  conflicts: Schema.Array(MemoryConflict),
  deduplicatedCount: NonNegativeInt,
  maskedObservationsCount: NonNegativeInt,
  reductions: Schema.Array(ContextReductionEvent),
  capsule: optional(MissionCapsule),
  lastTransfer: optional(ContextTransferPacket),
  integrityOk: Schema.Boolean,
  integrityErrors: Schema.Array(Schema.String),
  updatedAt: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ContextDiagnostics" })
export interface ContextDiagnostics extends Schema.Schema.Type<typeof ContextDiagnostics> {}

export const MemorySearchResponse = Schema.Struct({
  items: Schema.Array(RetrievedKnowledgeItem),
  conflicts: Schema.Array(MemoryConflict),
  total: NonNegativeInt,
}).annotate({ identifier: "Orchestration.MemorySearchResponse" })
export interface MemorySearchResponse extends Schema.Schema.Type<typeof MemorySearchResponse> {}

export const ModelAllocationView = Schema.Struct({
  role: Schema.String,
  modelID: Schema.String,
  providerID: optional(Schema.String),
  tier: optional(Schema.String),
  fallbackReason: optional(Schema.String),
}).annotate({ identifier: "Orchestration.ModelAllocationView" })
export interface ModelAllocationView extends Schema.Schema.Type<typeof ModelAllocationView> {}

export const ContractRevisionRecord = Schema.Struct({
  revision: Revision,
  objective: Schema.String,
  amendment: Schema.String,
  actor: Schema.String,
  mode: ExecutiveMode,
  affectedTasks: Schema.Array(Schema.String),
  preservedTasks: Schema.Array(Schema.String),
  invalidatedArtifacts: Schema.Array(Schema.String),
  at: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ContractRevisionRecord" })
export interface ContractRevisionRecord extends Schema.Schema.Type<typeof ContractRevisionRecord> {}

export const ModeEscalationRecord = Schema.Struct({
  fromMode: ExecutiveMode,
  toMode: ExecutiveMode,
  reason: Schema.String,
  at: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ModeEscalationRecord" })
export interface ModeEscalationRecord extends Schema.Schema.Type<typeof ModeEscalationRecord> {}

export const DecisionHistoryEntry = Schema.Struct({
  id: ExecutiveDecisionID,
  mode: ExecutiveMode,
  objective: Schema.String,
  summary: Schema.String,
  at: NonNegativeInt,
  reason: optional(Schema.String),
}).annotate({ identifier: "Orchestration.DecisionHistoryEntry" })
export interface DecisionHistoryEntry extends Schema.Schema.Type<typeof DecisionHistoryEntry> {}

export const ExecutiveWhyView = Schema.Struct({
  sessionID: optional(SessionID),
  runID: optional(RunID),
  decision: ExecutiveDecision,
  revision: Revision,
  modeNumber: Schema.Literals([1, 2, 3, 4]),
  modeLabel: Schema.String,
  preview: Schema.String,
  explanation: Schema.Struct({
    objective: Schema.String,
    summary: Schema.String,
    confidence: UnitInterval,
    ambiguity: UnitInterval,
    assumptions: Schema.Array(Assumption),
    confirmedRequirements: Schema.Array(Schema.String),
    deliverables: Schema.Array(Schema.String),
    checks: Schema.Array(Schema.String),
    skills: Schema.Array(Schema.String),
    topology: KeelAllocationTopology,
    models: Schema.Array(ModelAllocationView),
    fallbackStrategy: optional(Schema.String),
    clarifyingQuestion: optional(Schema.String),
  }),
  history: Schema.Array(DecisionHistoryEntry),
  revisions: Schema.Array(ContractRevisionRecord),
  verificationProgress: Schema.Struct({
    planned: NonNegativeInt,
    passed: NonNegativeInt,
    failed: NonNegativeInt,
    pending: NonNegativeInt,
    evidence: Schema.Array(VerificationEvidence),
  }),
  context: optional(ContextDiagnostics),
  escalations: Schema.Array(ModeEscalationRecord),
  updatedAt: NonNegativeInt,
}).annotate({ identifier: "Orchestration.ExecutiveWhyView" })
export interface ExecutiveWhyView extends Schema.Schema.Type<typeof ExecutiveWhyView> {}

export const SteerContractRequest = Schema.Struct({
  sessionID: optional(SessionID),
  runID: optional(RunID),
  expectedRevision: Revision,
  amendment: NonEmptyText,
  objective: optional(Schema.String),
  modeOverride: optional(ExecutiveMode),
  confirmedAssumptions: optional(Schema.Array(Schema.String)),
  falsifiedAssumptions: optional(Schema.Array(Schema.String)),
  addedAssumptions: optional(Schema.Array(Assumption)),
  extraChecks: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Orchestration.SteerContractRequest" })
export interface SteerContractRequest extends Schema.Schema.Type<typeof SteerContractRequest> {}

export const SteerContractResponse = Schema.Struct({
  ok: Schema.Boolean,
  revision: Revision,
  decision: ExecutiveDecision,
  preview: Schema.String,
  impact: Schema.Struct({
    affectedTasks: Schema.Array(Schema.String),
    preservedTasks: Schema.Array(Schema.String),
    invalidatedArtifacts: Schema.Array(Schema.String),
    invalidatedAssumptions: Schema.Array(Schema.String),
  }),
  conflictReason: optional(Schema.String),
}).annotate({ identifier: "Orchestration.SteerContractResponse" })
export interface SteerContractResponse extends Schema.Schema.Type<typeof SteerContractResponse> {}

/**
 * `§12.7`: one Kernel task as the Agent Manager and Recovery views show it — who holds it, what it depends on, where it
 * is in the state machine, what evidence it has and how it got there. Read from the authoritative task store.
 */
export const TaskView = Schema.Struct({
  taskID: TaskID,
  runID: RunID,
  nodeID: NodeID,
  sessionID: optional(SessionID),
  state: TaskState,
  mode: ExecutiveMode,
  attempt: Schema.Int,
  contractVersion: Schema.Int,
  goal: Schema.String,
  acceptance: Schema.Array(Schema.String),
  writeScope: Schema.Array(Schema.String),
  assignedAgentID: optional(Schema.String),
  dependencies: Schema.Array(TaskID),
  evidenceIDs: Schema.Array(VerificationEvidenceID),
  /** The latest transitions, oldest first, with their reasons. */
  history: Schema.Array(
    Schema.Struct({
      from: Schema.NullOr(TaskState),
      to: TaskState,
      reason: optional(Schema.String),
      at: Schema.Number,
    }),
  ),
  checkpointed: Schema.Boolean,
  timeCreated: Schema.Number,
  timeUpdated: Schema.Number,
}).annotate({ identifier: "Orchestration.TaskView" })
export interface TaskView extends Schema.Schema.Type<typeof TaskView> {}

/** The person cancels one task from the Recovery or Agent Manager view; the rest of the run keeps its verified work. */
export const CancelTaskRequest = Schema.Struct({
  taskID: TaskID,
  reason: Schema.String.check(Schema.isMinLength(1)),
}).annotate({ identifier: "Orchestration.CancelTaskRequest" })
export interface CancelTaskRequest extends Schema.Schema.Type<typeof CancelTaskRequest> {}

/** `/recovery history`: recent failure records across runs and the filed issues and proposals. */
export const RecoveryHistory = Schema.Struct({
  failures: Schema.Array(FailureRecord),
  issues: Schema.Array(RecoveryIssue),
}).annotate({ identifier: "Orchestration.RecoveryHistory" })
export interface RecoveryHistory extends Schema.Schema.Type<typeof RecoveryHistory> {}
