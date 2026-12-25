export * as Learning from "./learning.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { NonNegativeInt, optional } from "./schema.js"

/**
 * `§7` continuous learning: what the harness learned from real execution, how far each item may be trusted, and the
 * durable background queue that captures it. Learned content is advisory: no trust level ranks above verified facts, so
 * nothing learned can outrank the current request, the project's requirements or security policy, and nothing learned
 * grants a permission or registers a tool.
 */

export const ExperienceKind = Schema.Literals([
  "implementation_pattern",
  "task_strategy",
  "tool_usage",
  "environment_fix",
  "user_correction",
  "preference",
  "decision",
  "recovery_strategy",
  "failed_approach",
  "verification_technique",
  "procedure",
  "dependency_compat",
  "research_technique",
  "agent_allocation",
  "skill_performance",
]).annotate({ identifier: "Learning.ExperienceKind" })
export type ExperienceKind = typeof ExperienceKind.Type

/**
 * `confirmed`: the person said it. `verified`: real execution backed by verification evidence the store issued.
 * `observed`: real execution or a model's note without such evidence. `untrusted`: text from outside; never promoted.
 */
export const Trust = Schema.Literals(["untrusted", "observed", "verified", "confirmed"]).annotate({ identifier: "Learning.Trust" })
export type Trust = typeof Trust.Type

export const Origin = Schema.Literals(["execution", "user", "model", "external"]).annotate({ identifier: "Learning.Origin" })
export type Origin = typeof Origin.Type

/** `§7.1` precedence, highest first. Learned items only ever land in the last five tiers. */
export const Tier = Schema.Literals([
  "user_request",
  "project_requirement",
  "security_policy",
  "verified_fact",
  "historical_preference",
  "procedural",
  "candidate",
  "unverified",
]).annotate({ identifier: "Learning.Tier" })
export type Tier = typeof Tier.Type

export const Applicability = Schema.Struct({
  paths: optional(Schema.Array(Schema.String)),
  tools: optional(Schema.Array(Schema.String)),
  skill: optional(Schema.String),
  model: optional(Schema.String),
  failureKind: optional(Schema.String),
}).annotate({ identifier: "Learning.Applicability" })
export type Applicability = typeof Applicability.Type

/** What is kept beside a learned item's text: where it came from, what it rests on, and how reusing it went. */
export const Provenance = Schema.Struct({
  kind: ExperienceKind,
  trust: Trust,
  origin: Origin,
  context: Schema.String,
  applicability: Applicability,
  evidence: Schema.Array(Schema.String),
  refs: Schema.Array(Schema.String),
  sessionID: optional(Schema.String),
  runID: optional(Schema.String),
  observedAt: NonNegativeInt,
  uses: NonNegativeInt,
  successes: NonNegativeInt,
  failures: NonNegativeInt,
}).annotate({ identifier: "Learning.Provenance" })
export type Provenance = typeof Provenance.Type

export const Entry = Schema.Struct({
  handle: Schema.String,
  scope: Schema.String,
  key: Schema.String,
  kind: ExperienceKind,
  text: Schema.String,
  trust: Trust,
  tier: Tier,
  provenance: Provenance,
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Learning.Entry" })
export type Entry = typeof Entry.Type

/** What started a job: a finished orchestration run, a correction by the person, material the person taught, or a consolidation of learned items into procedures. */
export const JobKind = Schema.Literals(["run_outcome", "user_correction", "teach", "consolidate"]).annotate({ identifier: "Learning.JobKind" })
export type JobKind = typeof JobKind.Type

/**
 * `queued` waits for capacity; `running` is in progress (a stopped process's `running` job is queued again at the next
 * start); `paused` and `cancelled` are the person's; `done` and `failed` are final.
 */
export const JobStatus = Schema.Literals(["queued", "running", "paused", "cancelled", "done", "failed"]).annotate({
  identifier: "Learning.JobStatus",
})
export type JobStatus = typeof JobStatus.Type

/** References into authoritative stores; `text` only for what the person typed. */
export const JobPayload = Schema.Struct({
  runID: optional(Schema.String),
  sessionID: optional(Schema.String),
  directory: optional(Schema.String),
  text: optional(Schema.String),
  experience: optional(ExperienceKind),
  subject: optional(Schema.String),
  paths: optional(Schema.Array(Schema.String)),
  everywhere: optional(Schema.Boolean),
}).annotate({ identifier: "Learning.JobPayload" })
export type JobPayload = typeof JobPayload.Type

export const Job = Schema.Struct({
  id: Schema.String,
  kind: JobKind,
  projectID: Schema.String,
  payload: JobPayload,
  status: JobStatus,
  attempts: NonNegativeInt,
  captured: NonNegativeInt,
  error: optional(Schema.String),
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Learning.Job" })
export type Job = typeof Job.Type

/** Why the queue is not working right now, when it is not. */
export const Yield = Schema.Literals(["paused", "foreground", "load"]).annotate({ identifier: "Learning.Yield" })
export type Yield = typeof Yield.Type

export const Status = Schema.Struct({
  enabled: Schema.Boolean,
  paused: Schema.Boolean,
  yielding: optional(Yield),
  counts: Schema.Struct({
    queued: NonNegativeInt,
    running: NonNegativeInt,
    paused: NonNegativeInt,
    cancelled: NonNegativeInt,
    done: NonNegativeInt,
    failed: NonNegativeInt,
  }),
  entries: NonNegativeInt,
  byTrust: Schema.Struct({ untrusted: NonNegativeInt, observed: NonNegativeInt, verified: NonNegativeInt, confirmed: NonNegativeInt }),
  /** Reuse evidence over every learned item: prompts that carried one and how those runs ended. */
  reuse: Schema.Struct({ uses: NonNegativeInt, successes: NonNegativeInt, failures: NonNegativeInt }),
  jobs: Schema.Array(Job),
}).annotate({ identifier: "Learning.Status" })
export type Status = typeof Status.Type

export const JobAction = Schema.Literals(["pause", "resume", "cancel"]).annotate({ identifier: "Learning.JobAction" })
export type JobAction = typeof JobAction.Type

export const JobControlRequest = Schema.Struct({ id: Schema.String, action: JobAction }).annotate({ identifier: "Learning.JobControlRequest" })
export type JobControlRequest = typeof JobControlRequest.Type

export const PauseRequest = Schema.Struct({ paused: Schema.Boolean }).annotate({ identifier: "Learning.PauseRequest" })
export type PauseRequest = typeof PauseRequest.Type

/** Something the person states or teaches through a trusted interface; stored as confirmed knowledge. */
export const TeachRequest = Schema.Struct({
  text: Schema.String,
  kind: optional(ExperienceKind),
  subject: optional(Schema.String),
  sessionID: optional(Schema.String),
  paths: optional(Schema.Array(Schema.String)),
  /** Holds in every project, not only in this one. */
  everywhere: optional(Schema.Boolean),
}).annotate({ identifier: "Learning.TeachRequest" })
export type TeachRequest = typeof TeachRequest.Type

// ---------------------------------------------------------------------------------------------------------------------
// `§7.4`: learned procedures — Keel's separate, versioned namespace of reusable procedural knowledge.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * `candidate`: consolidated or taught, not yet shown to help. `verified`: passed evaluation (evidence-backed reuse or the
 * person's approval). `quarantined`: held back (negative transfer or the person). `retired`: withdrawn for good.
 * `superseded`: an older version.
 */
export const ProcedureStatus = Schema.Literals(["candidate", "verified", "quarantined", "retired", "superseded"]).annotate({
  identifier: "Learning.ProcedureStatus",
})
export type ProcedureStatus = typeof ProcedureStatus.Type

/** `do`: a way that works. `avoid`: negative knowledge — an approach that failed and when. */
export const Polarity = Schema.Literals(["do", "avoid"]).annotate({ identifier: "Learning.Polarity" })
export type Polarity = typeof Polarity.Type

export const ProcedureApplicability = Schema.Struct({
  ...Applicability.fields,
  /** Workloads (skill or run route) where evaluation showed harm; the procedure is not offered there. */
  excludedWorkloads: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Learning.ProcedureApplicability" })
export type ProcedureApplicability = typeof ProcedureApplicability.Type

export const Procedure = Schema.Struct({
  id: Schema.String,
  version: NonNegativeInt,
  projectID: Schema.String,
  name: Schema.String,
  purpose: Schema.String,
  polarity: Polarity,
  applicability: ProcedureApplicability,
  prerequisites: Schema.Array(Schema.String),
  capabilities: Schema.Array(Schema.String),
  steps: Schema.Array(Schema.String),
  limitations: Schema.Array(Schema.String),
  failureConditions: Schema.Array(Schema.String),
  verification: Schema.Array(Schema.String),
  evidence: Schema.Array(Schema.String),
  /** Learned entries (memory:// handles) and runs it was consolidated from, and who made this version. */
  sources: Schema.Array(Schema.String),
  origin: Origin,
  confidence: Schema.Number,
  status: ProcedureStatus,
  uses: NonNegativeInt,
  successes: NonNegativeInt,
  failures: NonNegativeInt,
  parentVersion: optional(NonNegativeInt),
  reason: optional(Schema.String),
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Learning.Procedure" })
export type Procedure = typeof Procedure.Type

export const EvaluationKind = Schema.Literals(["reuse", "person", "regression", "correction", "transition"]).annotate({
  identifier: "Learning.EvaluationKind",
})
export type EvaluationKind = typeof EvaluationKind.Type

export const Evaluation = Schema.Struct({
  id: Schema.String,
  procedureID: Schema.String,
  version: NonNegativeInt,
  kind: EvaluationKind,
  passed: optional(Schema.Boolean),
  workload: optional(Schema.String),
  runID: optional(Schema.String),
  evidence: Schema.Array(Schema.String),
  detail: Schema.String,
  at: NonNegativeInt,
}).annotate({ identifier: "Learning.Evaluation" })
export type Evaluation = typeof Evaluation.Type

export const ProcedureDetail = Schema.Struct({
  current: Procedure,
  versions: Schema.Array(Procedure),
  evaluations: Schema.Array(Evaluation),
}).annotate({ identifier: "Learning.ProcedureDetail" })
export type ProcedureDetail = typeof ProcedureDetail.Type

export const ProcedureAction = Schema.Literals(["approve", "quarantine", "restore", "retire", "rollback", "correct"]).annotate({
  identifier: "Learning.ProcedureAction",
})
export type ProcedureAction = typeof ProcedureAction.Type

export const ProcedureChanges = Schema.Struct({
  name: optional(Schema.String),
  purpose: optional(Schema.String),
  steps: optional(Schema.Array(Schema.String)),
  limitations: optional(Schema.Array(Schema.String)),
  failureConditions: optional(Schema.Array(Schema.String)),
  verification: optional(Schema.Array(Schema.String)),
  prerequisites: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Learning.ProcedureChanges" })
export type ProcedureChanges = typeof ProcedureChanges.Type

export const ProcedureActionRequest = Schema.Struct({
  id: Schema.String,
  action: ProcedureAction,
  /** For rollback: the version to bring back. */
  version: optional(NonNegativeInt),
  /** For correct: the fields to change; a new version is made. */
  changes: optional(ProcedureChanges),
  reason: optional(Schema.String),
}).annotate({ identifier: "Learning.ProcedureActionRequest" })
export type ProcedureActionRequest = typeof ProcedureActionRequest.Type

export const ProcedureChanged = ephemeral({
  type: "learning.procedure.changed",
  schema: {
    procedureID: Schema.String,
    projectID: Schema.String,
    version: NonNegativeInt,
    status: ProcedureStatus,
    reason: Schema.String,
  },
})

export const JobChanged = ephemeral({
  type: "learning.job.changed",
  schema: {
    jobID: Schema.String,
    projectID: Schema.String,
    kind: JobKind,
    status: JobStatus,
    captured: NonNegativeInt,
  },
})

export const Event = {
  JobChanged,
  ProcedureChanged,
  Definitions: inventory(JobChanged, ProcedureChanged),
}
