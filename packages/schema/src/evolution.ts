export * as Evolution from "./evolution.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { NonNegativeInt, optional, PositiveInt } from "./schema.js"

/**
 * `§8.1`–`§8.4`: a manually started evolution mission. Opening one records the person's request as a structured
 * contract and proposes an `evolve-three-words` branch; it grants nothing. Candidate-write authority needs the person's
 * explicit authorization through the trusted interface, after which the stable installation is snapshotted and an
 * isolated candidate environment (worktree, build, runtime, config, flags, database, logs, cache, temp, IPC, browser
 * profile) is prepared. The stable harness that started the mission stays its development authority (pinned release).
 */

export const RequestKind = Schema.Literals([
  "bug_fix",
  "feature",
  "command_improvement",
  "keel_upgrade",
  "model_provider",
  "orchestration_accuracy",
  "dependency_upgrade",
  "integration_repair",
  "frontend_responsiveness",
  "terminal_screen",
  "memory_context",
  "database_backend",
  "verification_recovery",
  "other",
]).annotate({ identifier: "Evolution.RequestKind" })
export type RequestKind = typeof RequestKind.Type

export const Contract = Schema.Struct({
  objective: Schema.String,
  kind: RequestKind,
  request: Schema.String,
  scope: Schema.Array(Schema.String),
  requirements: Schema.Array(Schema.String),
  preserve: Schema.Array(Schema.String),
  affectedComponents: Schema.Array(Schema.String),
  acceptanceCriteria: Schema.Array(Schema.String),
  verification: Schema.Array(Schema.String),
  migration: Schema.Array(Schema.String),
  securityBoundaries: Schema.Array(Schema.String),
  constraints: Schema.Array(Schema.String),
  /** Questions only the person can answer; empty when every material decision could be inferred. */
  clarifications: Schema.Array(Schema.String),
}).annotate({ identifier: "Evolution.Contract" })
export type Contract = typeof Contract.Type

export const MissionStatus = Schema.Literals([
  "draft",
  "authorized",
  "snapshotting",
  "preparing",
  "candidate_ready",
  "developing",
  "paused",
  "blocked",
  "awaiting_approval",
  "promoting",
  "promoted",
  "cancelled",
  "quarantined",
  "failed",
]).annotate({ identifier: "Evolution.MissionStatus" })
export type MissionStatus = typeof MissionStatus.Type

/** The stable release that is the mission's development authority, pinned for the whole mission. */
export const Pins = Schema.Struct({
  commit: Schema.String,
  branch: optional(Schema.String),
  executable: Schema.String,
  executableHash: Schema.String,
  harnessVersion: Schema.String,
  keelHash: optional(Schema.String),
  schemaVersion: Schema.String,
  protocolVersion: Schema.String,
  /** Hash of the stable source of each pinned subsystem (orchestration, agent manager, context intelligence, router, learning, verification). */
  subsystems: Schema.Record(Schema.String, Schema.String),
}).annotate({ identifier: "Evolution.Pins" })
export type Pins = typeof Pins.Type

export const SnapshotSummary = Schema.Struct({
  id: Schema.String,
  folder: Schema.String,
  commit: Schema.String,
  dirtyFiles: NonNegativeInt,
  untrackedFiles: NonNegativeInt,
  restorable: Schema.Boolean,
  problems: Schema.Array(Schema.String),
  timeCreated: NonNegativeInt,
}).annotate({ identifier: "Evolution.SnapshotSummary" })
export type SnapshotSummary = typeof SnapshotSummary.Type

export const CandidatePaths = Schema.Struct({
  root: Schema.String,
  source: Schema.String,
  build: Schema.String,
  bin: Schema.String,
  runtime: Schema.String,
  config: Schema.String,
  flags: Schema.String,
  database: Schema.String,
  fixtures: Schema.String,
  logs: Schema.String,
  cache: Schema.String,
  tmp: Schema.String,
  ipc: Schema.String,
  browser: Schema.String,
  home: Schema.String,
  /** The worktree's own Git directory, recorded by the trusted side after creation; the broker uses this, never `.git`. */
  gitDir: optional(Schema.String),
}).annotate({ identifier: "Evolution.CandidatePaths" })
export type CandidatePaths = typeof CandidatePaths.Type

/** The candidate runtime last launched for testing: a persistent terminal in the person's session. */
export const Runtime = Schema.Struct({
  ptyID: Schema.String,
  sessionID: Schema.String,
  startedAt: NonNegativeInt,
  credentials: Schema.Array(Schema.String),
  /** Recorded when the candidate exited (the terminal may be removed once its exit is seen). */
  exitCode: optional(Schema.Number),
  endedAt: optional(NonNegativeInt),
  /** The person stopped it (not a crash). */
  stopped: optional(Schema.Boolean),
}).annotate({ identifier: "Evolution.Runtime" })
export type Runtime = typeof Runtime.Type

export const Mission = Schema.Struct({
  id: Schema.String,
  projectID: Schema.String,
  status: MissionStatus,
  revision: NonNegativeInt,
  branch: Schema.String,
  base: optional(Schema.String),
  contract: Contract,
  pins: optional(Pins),
  snapshot: optional(SnapshotSummary),
  candidate: optional(CandidatePaths),
  operationID: optional(Schema.String),
  developmentSessionID: optional(Schema.String),
  runtime: optional(Runtime),
  contractRevision: optional(NonNegativeInt),
  reason: optional(Schema.String),
  authorizedAt: optional(NonNegativeInt),
  authorizationExpiresAt: optional(NonNegativeInt),
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Evolution.Mission" })
export type Mission = typeof Mission.Type

export const OpenRequest = Schema.Struct({
  request: Schema.String,
  constraints: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "Evolution.OpenRequest" })
export type OpenRequest = typeof OpenRequest.Type

/** The person's authorization: they type the proposed branch name to confirm, and the revision they were shown. */
export const AuthorizeRequest = Schema.Struct({
  id: Schema.String,
  confirmation: Schema.String,
  revision: NonNegativeInt,
}).annotate({ identifier: "Evolution.AuthorizeRequest" })
export type AuthorizeRequest = typeof AuthorizeRequest.Type

export const CancelRequest = Schema.Struct({
  id: Schema.String,
  quarantine: optional(Schema.Boolean),
  reason: optional(Schema.String),
}).annotate({ identifier: "Evolution.CancelRequest" })
export type CancelRequest = typeof CancelRequest.Type

/** `§8.5`: the twenty steps of the self-development workflow, in order. */
export const StepName = Schema.Literals([
  "inspect",
  "discover_patterns",
  "identify_contracts",
  "baseline",
  "failing_tests",
  "select_specialists",
  "strategy",
  "modify_source",
  "build",
  "focused_tests",
  "diagnose",
  "change_strategy",
  "integration_checks",
  "launch_candidate",
  "live_acceptance",
  "independent_review",
  "repair_findings",
  "reverify",
  "release_evidence",
  "await_approval",
]).annotate({ identifier: "Evolution.StepName" })
export type StepName = typeof StepName.Type

export const StepStatus = Schema.Literals(["pending", "running", "passed", "failed", "skipped", "invalidated", "blocked"]).annotate({
  identifier: "Evolution.StepStatus",
})
export type StepStatus = typeof StepStatus.Type

/** One command the trusted engine ran in the candidate, with its exact result. */
export const CommandEvidence = Schema.Struct({
  command: Schema.String,
  cwd: Schema.String,
  exit: Schema.Number,
  durationMs: NonNegativeInt,
  output: Schema.String,
  commit: optional(Schema.String),
}).annotate({ identifier: "Evolution.CommandEvidence" })
export type CommandEvidence = typeof CommandEvidence.Type

export const Step = Schema.Struct({
  missionID: Schema.String,
  name: StepName,
  index: NonNegativeInt,
  status: StepStatus,
  attempts: NonNegativeInt,
  summary: optional(Schema.String),
  evidence: Schema.Array(CommandEvidence),
  contractRevision: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Evolution.Step" })
export type Step = typeof Step.Type

export const StartRequest = Schema.Struct({ id: Schema.String }).annotate({ identifier: "Evolution.StartRequest" })
export type StartRequest = typeof StartRequest.Type

/** Live steering through the same contract: a change invalidates the evidence it affects. */
export const SteerRequest = Schema.Struct({
  id: Schema.String,
  requirements: optional(Schema.Array(Schema.String)),
  constraints: optional(Schema.Array(Schema.String)),
  acceptanceCriteria: optional(Schema.Array(Schema.String)),
  note: optional(Schema.String),
}).annotate({ identifier: "Evolution.SteerRequest" })
export type SteerRequest = typeof SteerRequest.Type

export const StepChanged = ephemeral({
  type: "evolution.step.changed",
  schema: {
    missionID: Schema.String,
    name: StepName,
    status: StepStatus,
  },
})

export const MissionChanged = ephemeral({
  type: "evolution.mission.changed",
  schema: {
    missionID: Schema.String,
    status: MissionStatus,
    revision: NonNegativeInt,
  },
})

/** `§8.16`: typed release events, so the interfaces follow the controller without polling. */
export const ReleaseChanged = ephemeral({
  type: "evolution.release.changed",
  schema: {
    releaseID: Schema.String,
    missionID: Schema.String,
    status: Schema.String,
    operation: Schema.String,
  },
})

export const Event = {
  MissionChanged,
  StepChanged,
  ReleaseChanged,
  Definitions: inventory(MissionChanged, StepChanged, ReleaseChanged),
}

/** A mission action by id from the trusted interface (pause, stop the runtime, build, diagnose, changes). */
export const MissionRequest = Schema.Struct({ id: Schema.String }).annotate({ identifier: "Evolution.MissionRequest" })
export type MissionRequest = typeof MissionRequest.Type

/** Restores authority over an existing mission after a restart or expiry: the person types the branch again. */
export const ReauthorizeRequest = Schema.Struct({ id: Schema.String, confirmation: Schema.String }).annotate({ identifier: "Evolution.ReauthorizeRequest" })
export type ReauthorizeRequest = typeof ReauthorizeRequest.Type

export const LaunchRequest = Schema.Struct({
  id: Schema.String,
  /** The stable session whose terminals hold the candidate (detach and reattach from there). */
  sessionID: Schema.String,
  /** Environment variable names the person chooses to share with the candidate (for example a model provider key). */
  credentials: optional(Schema.Array(Schema.String)),
  cols: optional(PositiveInt),
  rows: optional(PositiveInt),
}).annotate({ identifier: "Evolution.LaunchRequest" })
export type LaunchRequest = typeof LaunchRequest.Type

export const RuntimeStatus = Schema.Struct({
  state: Schema.Literals(["not_launched", "running", "exited", "stopped", "gone"]),
  runtime: optional(Runtime),
  exitCode: optional(Schema.Number),
  log: Schema.String,
}).annotate({ identifier: "Evolution.RuntimeStatus" })
export type RuntimeStatus = typeof RuntimeStatus.Type

/** The accessible alternative to the embedded terminal: one candidate command, its output returned as text. */
export const RunRequest = Schema.Struct({ id: Schema.String, args: Schema.Array(Schema.String), credentials: optional(Schema.Array(Schema.String)) }).annotate({
  identifier: "Evolution.RunRequest",
})
export type RunRequest = typeof RunRequest.Type

export const ChangedFile = Schema.Struct({ status: Schema.String, file: Schema.String }).annotate({ identifier: "Evolution.ChangedFile" })
export type ChangedFile = typeof ChangedFile.Type

export const Changes = Schema.Struct({
  base: Schema.String,
  head: Schema.String,
  files: Schema.Array(ChangedFile),
  stat: Schema.String,
  diff: Schema.String,
  truncated: Schema.Boolean,
}).annotate({ identifier: "Evolution.Changes" })
export type Changes = typeof Changes.Type

export const SyncStrategy = Schema.Literals(["reset", "merge", "rebase"]).annotate({ identifier: "Evolution.SyncStrategy" })
export type SyncStrategy = typeof SyncStrategy.Type

/** What a Reset & Pull Latest would do, before anything changes. */
export const SyncPreview = Schema.Struct({
  branch: Schema.String,
  source: Schema.String,
  current: Schema.String,
  proposed: Schema.String,
  upToDate: Schema.Boolean,
  ahead: NonNegativeInt,
  behind: NonNegativeInt,
  modified: Schema.Array(Schema.String),
  untracked: Schema.Array(Schema.String),
  conflicting: Schema.Array(Schema.String),
  incoming: Schema.Array(Schema.String),
  effects: Schema.Record(Schema.String, Schema.String),
}).annotate({ identifier: "Evolution.SyncPreview" })
export type SyncPreview = typeof SyncPreview.Type

export const SyncRequest = Schema.Struct({
  id: Schema.String,
  strategy: SyncStrategy,
  /** The commit the person saw in the preview; a reset also needs the branch name typed. */
  proposed: Schema.String,
  confirmation: optional(Schema.String),
}).annotate({ identifier: "Evolution.SyncRequest" })
export type SyncRequest = typeof SyncRequest.Type

export const SyncResult = Schema.Struct({
  mission: Mission,
  ok: Schema.Boolean,
  head: Schema.String,
  checkpoint: Schema.String,
  message: Schema.String,
  conflicts: Schema.Array(Schema.String),
}).annotate({ identifier: "Evolution.SyncResult" })
export type SyncResult = typeof SyncResult.Type

export const Checkpoint = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  head: Schema.String,
  modified: Schema.Array(Schema.String),
  untracked: Schema.Array(Schema.String),
  timeCreated: NonNegativeInt,
}).annotate({ identifier: "Evolution.Checkpoint" })
export type Checkpoint = typeof Checkpoint.Type

export const CheckpointRequest = Schema.Struct({ id: Schema.String, label: optional(Schema.String) }).annotate({ identifier: "Evolution.CheckpointRequest" })
export type CheckpointRequest = typeof CheckpointRequest.Type

export const RestoreRequest = Schema.Struct({ id: Schema.String, checkpoint: Schema.String, confirmation: Schema.String }).annotate({ identifier: "Evolution.RestoreRequest" })
export type RestoreRequest = typeof RestoreRequest.Type

export const Diagnostic = Schema.Struct({
  check: Schema.String,
  ok: Schema.Boolean,
  detail: Schema.String,
  remedy: optional(Schema.String),
}).annotate({ identifier: "Evolution.Diagnostic" })
export type Diagnostic = typeof Diagnostic.Type

export const VerificationCategory = Schema.Literals([
  "typecheck",
  "tests",
  "regression",
  "build",
  "dependencies",
  "terminal",
  "connectivity",
  "acceptance",
  "adversarial",
  "security",
  "protected_roots",
  "sandbox",
  "migration",
  "sessions",
  "protocol",
  "performance",
  "review",
  "test_integrity",
  "mutation",
  "supply_chain",
]).annotate({ identifier: "Evolution.VerificationCategory" })
export type VerificationCategory = typeof VerificationCategory.Type

export const VerificationCheck = Schema.Struct({
  category: VerificationCategory,
  status: Schema.Literals(["passed", "failed", "warning", "skipped"]),
  summary: Schema.String,
  details: Schema.Array(Schema.String),
  evidence: Schema.Array(CommandEvidence),
}).annotate({ identifier: "Evolution.VerificationCheck" })
export type VerificationCheck = typeof VerificationCheck.Type

/** `§8.10`: one verification of one exact candidate tree, with the environment it ran in. */
export const VerificationReport = Schema.Struct({
  missionID: Schema.String,
  commit: Schema.String,
  /** The candidate tree the checks ran against; any later change makes the report stale. */
  tree: Schema.String,
  base: Schema.String,
  contractRevision: NonNegativeInt,
  /** Hash of the candidate tree and its lockfile, standing for the build (the candidate runs from source). */
  buildHash: Schema.String,
  environment: Schema.Record(Schema.String, Schema.String),
  status: Schema.Literals(["running", "passed", "failed"]),
  checks: Schema.Array(VerificationCheck),
  startedAt: NonNegativeInt,
  finishedAt: optional(NonNegativeInt),
  /** Whether the candidate still matches the tree verified (no change since). */
  fresh: optional(Schema.Boolean),
}).annotate({ identifier: "Evolution.VerificationReport" })
export type VerificationReport = typeof VerificationReport.Type

/** `§8.11–8.14`: where a release stands in the trusted controller's durable state machine. */
export const ReleaseStatus = Schema.Literals([
  "approved",
  "merging",
  "building",
  "verifying",
  "reconciling",
  "waiting_safe_point",
  "activating",
  "pending_restart",
  "activated",
  "healthy",
  "blocked",
  "invalidated",
  "failed",
  "restoring",
  "restored",
]).annotate({ identifier: "Evolution.ReleaseStatus" })
export type ReleaseStatus = typeof ReleaseStatus.Type

/** What the person approved, bound to exact objects: any change to these invalidates the approval. */
export const ReleaseApproval = Schema.Struct({
  candidateCommit: Schema.String,
  candidateTree: Schema.String,
  /** The stable integration branch and the commit it was at when the person approved. */
  targetBranch: Schema.String,
  expectedBase: Schema.String,
  /** The verification report's build hash and the migrations it was approved to apply. */
  buildHash: Schema.String,
  migrationPlan: Schema.Array(Schema.String),
  operation: Schema.Literals(["merge_and_activate", "rollback"]),
  /** For a rollback: whether the release's configuration is restored, and today's configuration as the person saw it. */
  configChoice: optional(Schema.Struct({ restore: Schema.Boolean, current: Schema.Record(Schema.String, Schema.String) })),
  /** SHA-256 over the fields above: what the controller re-checks at every step. */
  digest: Schema.String,
  approvedAt: NonNegativeInt,
}).annotate({ identifier: "Evolution.ReleaseApproval" })
export type ReleaseApproval = typeof ReleaseApproval.Type

export const ReleaseStep = Schema.Struct({
  step: Schema.String,
  at: NonNegativeInt,
  detail: Schema.String,
}).annotate({ identifier: "Evolution.ReleaseStep" })
export type ReleaseStep = typeof ReleaseStep.Type

export const Release = Schema.Struct({
  id: Schema.String,
  missionID: Schema.String,
  status: ReleaseStatus,
  approval: ReleaseApproval,
  /** The stable commit the merge is built on now (moves when the branch advanced and was reconciled). */
  base: Schema.String,
  mergedCommit: optional(Schema.String),
  mergedTree: optional(Schema.String),
  /** How it is activated: through the installed supervisor's slots, at the next start of the stable checkout, or directly. */
  mode: optional(Schema.Literals(["supervisor", "checkout", "direct"])),
  gates: Schema.Array(VerificationCheck),
  health: Schema.Array(VerificationCheck),
  /** Why activation waits or stopped (busy sessions, running operations, a dirty checkout). */
  blockers: Schema.Array(Schema.String),
  /** The database checkpoint taken just before activation, and the sessions' revisions then. */
  checkpoint: optional(Schema.String),
  sessionRevisions: optional(Schema.Array(Schema.Struct({ id: Schema.String, updated: NonNegativeInt }))),
  journal: optional(Schema.Array(Schema.String)),
  reconciliations: NonNegativeInt,
  /** For a rollback: the retained release it returns to, and whether that release's configuration is restored too. */
  rollbackOf: optional(Schema.String),
  restoreConfig: optional(Schema.Boolean),
  progress: Schema.Array(ReleaseStep),
  reason: optional(Schema.String),
  timeCreated: NonNegativeInt,
  timeUpdated: NonNegativeInt,
}).annotate({ identifier: "Evolution.Release" })
export type Release = typeof Release.Type

/** The person's approval from the trusted interface: the branch typed again, and the exact commit and base they saw. */
export const ApproveRequest = Schema.Struct({
  id: Schema.String,
  confirmation: Schema.String,
  candidateCommit: Schema.String,
  expectedBase: Schema.String,
}).annotate({ identifier: "Evolution.ApproveRequest" })
export type ApproveRequest = typeof ApproveRequest.Type

/** What the person would approve: the commit, tree and base to bind, and whether the evidence allows it. */
export const ReleasePreview = Schema.Struct({
  missionID: Schema.String,
  candidateCommit: Schema.String,
  candidateTree: Schema.String,
  targetBranch: Schema.String,
  expectedBase: Schema.String,
  migrationPlan: Schema.Array(Schema.String),
  changedFiles: Schema.Array(Schema.String),
  /** Empty when approval is possible. */
  refusals: Schema.Array(Schema.String),
}).annotate({ identifier: "Evolution.ReleasePreview" })
export type ReleasePreview = typeof ReleasePreview.Type

/** `§8.15`: one retained release in the inventory, with what it takes to run it again. */
export const ReleaseManifest = Schema.Struct({
  id: Schema.String,
  missionID: Schema.String,
  sourceCommit: Schema.String,
  sourceTree: Schema.String,
  /** The retained build: the exported merged tree with its installed dependencies, started with bun. */
  executable: Schema.Struct({ kind: Schema.Literals(["source", "none"]), folder: Schema.String, entry: Schema.String, hash: Schema.String }),
  assets: Schema.Struct({ files: NonNegativeInt, hash: Schema.String }),
  provenance: Schema.Struct({
    candidateCommit: Schema.String,
    base: Schema.String,
    approvedAt: NonNegativeInt,
    builder: Schema.Record(Schema.String, Schema.String),
    gatesDigest: Schema.String,
  }),
  dependencies: Schema.Struct({
    lockHash: Schema.String,
    packages: Schema.Record(Schema.String, Schema.String),
    /** SHA-256 of the full resolved dependency inventory stored beside the manifest (every package, version, source, integrity). */
    inventoryHash: optional(Schema.String),
  }),
  protocolHash: Schema.String,
  schemaVersion: Schema.String,
  migrations: Schema.Array(Schema.String),
  /** The configuration files as they were when the release was healthy, with their SHA-256. */
  config: Schema.Record(Schema.String, Schema.String),
  gates: Schema.Array(VerificationCheck),
  health: Schema.Array(VerificationCheck),
  activations: Schema.Array(Schema.Struct({ at: NonNegativeInt, action: Schema.Literals(["activated", "rolled_back_to", "superseded", "rolled_back_from"]), detail: Schema.String })),
  status: Schema.Literals(["current", "retained", "pruned"]),
  /** HMAC of the manifest under the engine's key: a manifest changed on disk is not trusted. */
  signature: Schema.String,
}).annotate({ identifier: "Evolution.ReleaseManifest" })
export type ReleaseManifest = typeof ReleaseManifest.Type

/** A newer migration than a retained release knows, and whether that release's code can still read the data. */
export const MigrationCompatibility = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["expand", "contract", "imperative", "unknown"]),
  reason: Schema.String,
}).annotate({ identifier: "Evolution.MigrationCompatibility" })
export type MigrationCompatibility = typeof MigrationCompatibility.Type

export const RollbackPreview = Schema.Struct({
  releaseID: Schema.String,
  sourceCommit: Schema.String,
  compatible: Schema.Boolean,
  /** Every reason the rollback is not possible now; empty when it is. */
  problems: Schema.Array(Schema.String),
  newerMigrations: Schema.Array(MigrationCompatibility),
  /** Configuration files that differ between now and the release: kept as they are unless the person chooses to restore. */
  configConflicts: Schema.Array(Schema.String),
}).annotate({ identifier: "Evolution.RollbackPreview" })
export type RollbackPreview = typeof RollbackPreview.Type

export const RollbackRequest = Schema.Struct({
  releaseID: Schema.String,
  /** The release id typed again. */
  confirmation: Schema.String,
  restoreConfig: optional(Schema.Boolean),
}).annotate({ identifier: "Evolution.RollbackRequest" })
export type RollbackRequest = typeof RollbackRequest.Type

/** One retained release as `/evolve history` shows it: the manifest and whether its seal still holds. */
export const HistoryEntry = Schema.Struct({
  manifest: ReleaseManifest,
  intact: Schema.Boolean,
}).annotate({ identifier: "Evolution.HistoryEntry" })
export type HistoryEntry = typeof HistoryEntry.Type

/** `§8.16`: two candidates side by side: their latest verification per category and the files each changes. */
export const CandidateComparison = Schema.Struct({
  first: Schema.String,
  second: Schema.String,
  categories: Schema.Array(
    Schema.Struct({ category: VerificationCategory, first: Schema.String, second: Schema.String }),
  ),
  onlyFirst: Schema.Array(Schema.String),
  onlySecond: Schema.Array(Schema.String),
  both: Schema.Array(Schema.String),
}).annotate({ identifier: "Evolution.CandidateComparison" })
export type CandidateComparison = typeof CandidateComparison.Type
