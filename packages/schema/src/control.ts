export * as Control from "./control.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { optional } from "./schema.js"

/**
 * `§9.3`–`§9.8`: the operator's controls over the whole harness. Stop-All halts work by priority and reports what it
 * could not stop; backups are verified, encrypted and rehearsed in isolation; export and import go through staging with a
 * conflict preview; forgetting a project removes it everywhere and leaves a tombstone that restores honour; offline mode
 * is detected, not assumed; and the audit log, diagnostics and consistency checks keep the state explainable.
 */

export const StopScope = Schema.Literals(["session", "global"]).annotate({ identifier: "Control.StopScope" })
export type StopScope = typeof StopScope.Type

export const StopRequest = Schema.Struct({
  scope: StopScope,
  sessionID: optional(Schema.String),
  reason: optional(Schema.String),
}).annotate({ identifier: "Control.StopRequest" })
export type StopRequest = typeof StopRequest.Type

export const StopOutcome = Schema.Literals([
  "stopped",
  "paused",
  "revoked",
  "cancelled",
  "uninterruptible",
  "uncertain",
  "failed",
]).annotate({
  identifier: "Control.StopOutcome",
})
export type StopOutcome = typeof StopOutcome.Type

export const StopItem = Schema.Struct({
  kind: Schema.String,
  id: Schema.String,
  label: Schema.String,
  outcome: StopOutcome,
  detail: Schema.String,
}).annotate({ identifier: "Control.StopItem" })
export type StopItem = typeof StopItem.Type

export const StopReport = Schema.Struct({
  id: Schema.String,
  scope: StopScope,
  sessionID: optional(Schema.String),
  reason: Schema.String,
  startedAt: Schema.Number,
  finishedAt: Schema.Number,
  /** A global stop holds background work until the person resumes it. */
  halted: Schema.Boolean,
  checkpoint: optional(Schema.String),
  items: Schema.Array(StopItem),
  /** What still ran when the stop checked again after stopping (each needs attention). */
  residual: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.StopReport" })
export type StopReport = typeof StopReport.Type

export const HaltState = Schema.Struct({
  halted: Schema.Boolean,
  since: optional(Schema.Number),
  reason: optional(Schema.String),
}).annotate({ identifier: "Control.HaltState" })
export type HaltState = typeof HaltState.Type

export const BackupKind = Schema.Literals(["manual", "nightly", "pre_restore"]).annotate({
  identifier: "Control.BackupKind",
})
export type BackupKind = typeof BackupKind.Type

export const BackupStatus = Schema.Literals(["running", "complete", "failed", "cancelled", "corrupt"]).annotate({
  identifier: "Control.BackupStatus",
})
export type BackupStatus = typeof BackupStatus.Type

export const Rehearsal = Schema.Struct({
  ok: Schema.Boolean,
  at: Schema.Number,
  details: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.Rehearsal" })
export type Rehearsal = typeof Rehearsal.Type

export const BackupInfo = Schema.Struct({
  id: Schema.String,
  kind: BackupKind,
  status: BackupStatus,
  at: Schema.Number,
  files: Schema.Number,
  bytes: Schema.Number,
  encrypted: Schema.Boolean,
  /** What it holds, by part: database, config, knowledge, artifacts, skills, learned, manifests, inventory. */
  parts: Schema.Array(Schema.String),
  verifiedAt: optional(Schema.Number),
  rehearsal: optional(Rehearsal),
  problems: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.BackupInfo" })
export type BackupInfo = typeof BackupInfo.Type

export const BackupRequest = Schema.Struct({ kind: optional(BackupKind) }).annotate({
  identifier: "Control.BackupRequest",
})
export type BackupRequest = typeof BackupRequest.Type

export const BackupID = Schema.Struct({ id: Schema.String }).annotate({ identifier: "Control.BackupID" })
export type BackupID = typeof BackupID.Type

/** A restore is confirmed by typing the backup's id; it is applied when the harness next starts, after a safety backup. */
export const RestoreRequest = Schema.Struct({ id: Schema.String, confirmation: Schema.String }).annotate({
  identifier: "Control.RestoreRequest",
})
export type RestoreRequest = typeof RestoreRequest.Type

export const RestorePlan = Schema.Struct({
  id: Schema.String,
  at: Schema.Number,
  parts: Schema.Array(Schema.String),
  /** Projects forgotten since the backup: their rows are removed again after the restore. */
  tombstoned: Schema.Array(Schema.String),
  pending: Schema.Boolean,
  safetyBackup: optional(Schema.String),
}).annotate({ identifier: "Control.RestorePlan" })
export type RestorePlan = typeof RestorePlan.Type

export const ExportPart = Schema.Literals([
  "sessions",
  "memory",
  "knowledge",
  "learning",
  "artifacts",
  "automations",
  "config",
]).annotate({ identifier: "Control.ExportPart" })
export type ExportPart = typeof ExportPart.Type

export const ExportRequest = Schema.Struct({
  /** Projects to export; none means every project. */
  projects: optional(Schema.Array(Schema.String)),
  parts: optional(Schema.Array(ExportPart)),
}).annotate({ identifier: "Control.ExportRequest" })
export type ExportRequest = typeof ExportRequest.Type

export const ExportInfo = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  at: Schema.Number,
  projects: Schema.Array(Schema.String),
  parts: Schema.Array(Schema.String),
  rows: Schema.Number,
  files: Schema.Number,
}).annotate({ identifier: "Control.ExportInfo" })
export type ExportInfo = typeof ExportInfo.Type

export const ImportStageRequest = Schema.Struct({ path: Schema.String }).annotate({
  identifier: "Control.ImportStageRequest",
})
export type ImportStageRequest = typeof ImportStageRequest.Type

export const ImportConflict = Schema.Struct({
  table: Schema.String,
  key: Schema.String,
  kind: Schema.Literals(["same", "different"]),
}).annotate({ identifier: "Control.ImportConflict" })
export type ImportConflict = typeof ImportConflict.Type

export const ImportPreview = Schema.Struct({
  staging: Schema.String,
  projects: Schema.Array(Schema.String),
  newRows: Schema.Number,
  conflicts: Schema.Array(ImportConflict),
  /** Rows of forgotten projects in the archive; they are never imported. */
  tombstoned: Schema.Array(Schema.String),
  problems: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.ImportPreview" })
export type ImportPreview = typeof ImportPreview.Type

export const ImportApplyRequest = Schema.Struct({
  staging: Schema.String,
  onConflict: Schema.Literals(["skip", "replace"]),
}).annotate({ identifier: "Control.ImportApplyRequest" })
export type ImportApplyRequest = typeof ImportApplyRequest.Type

export const ImportResult = Schema.Struct({
  inserted: Schema.Number,
  replaced: Schema.Number,
  skipped: Schema.Number,
  files: Schema.Number,
}).annotate({ identifier: "Control.ImportResult" })
export type ImportResult = typeof ImportResult.Type

export const ForgetTable = Schema.Struct({ table: Schema.String, rows: Schema.Number }).annotate({
  identifier: "Control.ForgetTable",
})
export type ForgetTable = typeof ForgetTable.Type

export const ForgetPreview = Schema.Struct({
  projectID: Schema.String,
  tables: Schema.Array(ForgetTable),
  files: Schema.Array(Schema.String),
  /** Search indexes and projections rebuilt after the rows go. */
  indexes: Schema.Array(Schema.String),
  /** Copies that still hold the project afterwards, and what happens to them. */
  kept: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.ForgetPreview" })
export type ForgetPreview = typeof ForgetPreview.Type

/** Forgetting is confirmed by typing the project's id. */
export const ForgetRequest = Schema.Struct({ projectID: Schema.String, confirmation: Schema.String }).annotate({
  identifier: "Control.ForgetRequest",
})
export type ForgetRequest = typeof ForgetRequest.Type

export const Tombstone = Schema.Struct({ projectID: Schema.String, at: Schema.Number, rows: Schema.Number }).annotate({
  identifier: "Control.Tombstone",
})
export type Tombstone = typeof Tombstone.Type

export const DeferredStatus = Schema.Literals(["waiting", "ready", "confirmed", "dropped"]).annotate({
  identifier: "Control.DeferredStatus",
})
export type DeferredStatus = typeof DeferredStatus.Type

/** Network work put off while offline. It is never replayed by itself: the person confirms each item once back online. */
export const DeferredWork = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  label: Schema.String,
  createdAt: Schema.Number,
  status: DeferredStatus,
}).annotate({ identifier: "Control.DeferredWork" })
export type DeferredWork = typeof DeferredWork.Type

export const Connectivity = Schema.Struct({
  online: Schema.Boolean,
  /** The person chose to work offline, whatever the network does. */
  offlineMode: Schema.Boolean,
  ollama: Schema.Struct({ reachable: Schema.Boolean, models: Schema.Array(Schema.String), url: Schema.String }),
  checkedAt: Schema.Number,
  /** What cannot work right now and why, in plain words. */
  blockers: Schema.Array(Schema.String),
  deferred: Schema.Array(DeferredWork),
}).annotate({ identifier: "Control.Connectivity" })
export type Connectivity = typeof Connectivity.Type

export const OfflineRequest = Schema.Struct({ offline: Schema.Boolean }).annotate({
  identifier: "Control.OfflineRequest",
})
export type OfflineRequest = typeof OfflineRequest.Type

export const DeferredDecision = Schema.Struct({
  id: Schema.String,
  decision: Schema.Literals(["confirm", "drop"]),
}).annotate({ identifier: "Control.DeferredDecision" })
export type DeferredDecision = typeof DeferredDecision.Type

export const AuditEntry = Schema.Struct({
  sequence: Schema.Number,
  at: Schema.Number,
  action: Schema.String,
  detail: Schema.String,
  hash: Schema.String,
}).annotate({ identifier: "Control.AuditEntry" })
export type AuditEntry = typeof AuditEntry.Type

export const AuditCheck = Schema.Struct({
  ok: Schema.Boolean,
  entries: Schema.Number,
  /** The first entry whose chain or seal does not hold. */
  brokenAt: optional(Schema.Number),
  problem: optional(Schema.String),
}).annotate({ identifier: "Control.AuditCheck" })
export type AuditCheck = typeof AuditCheck.Type

export const HealthItem = Schema.Struct({
  area: Schema.String,
  status: Schema.Literals(["ok", "warning", "problem"]),
  summary: Schema.String,
  details: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.HealthItem" })
export type HealthItem = typeof HealthItem.Type

export const Health = Schema.Struct({
  at: Schema.Number,
  items: Schema.Array(HealthItem),
}).annotate({ identifier: "Control.Health" })
export type Health = typeof Health.Type

export const RepairRequest = Schema.Struct({ area: Schema.Literals(["orphans", "interrupted"]) }).annotate({
  identifier: "Control.RepairRequest",
})
export type RepairRequest = typeof RepairRequest.Type

export const Diagnostics = Schema.Struct({
  path: Schema.String,
  at: Schema.Number,
  files: Schema.Array(Schema.String),
}).annotate({ identifier: "Control.Diagnostics" })
export type Diagnostics = typeof Diagnostics.Type

/** `§9.9` Protected resources: one root the firewall keeps read-only for ordinary work. */
export const ProtectedRoot = Schema.Struct({
  category: Schema.String,
  label: Schema.String,
  path: Schema.String,
  enforce: Schema.String,
}).annotate({ identifier: "Control.ProtectedRoot" })
export type ProtectedRoot = typeof ProtectedRoot.Type

/** `§9.9` Denied operations: one recorded firewall denial (redacted: a path relative to its root, never contents). */
export const Denial = Schema.Struct({
  time: Schema.String,
  category: Schema.String,
  operation: Schema.String,
  path: Schema.String,
  reason: Schema.String,
  tool: optional(Schema.String),
  sessionID: optional(Schema.String),
}).annotate({ identifier: "Control.Denial" })
export type Denial = typeof Denial.Type

/** `§9.9` Active grants: a mission's live evolution authorizations and candidate grants in this process. */
export const ActiveGrant = Schema.Struct({
  mission: Schema.String,
  authorizations: Schema.Finite,
  grants: Schema.Finite,
  expiresAt: Schema.Finite,
}).annotate({ identifier: "Control.ActiveGrant" })
export type ActiveGrant = typeof ActiveGrant.Type

/**
 * `§9.9`: what the System Center shows beyond health, each from the enforcing code itself: the firewall's protected roots,
 * its recorded denials, the live grants, confined sessions, whether the OS sandbox can start, and this process's resources.
 */
export const System = Schema.Struct({
  at: Schema.Finite,
  roots: Schema.Array(ProtectedRoot),
  denials: Schema.Array(Denial),
  deniedTotal: Schema.Finite,
  /** Set when the denial log could not be read: the denials then read as none, with this reason. */
  denialsProblem: optional(Schema.String),
  grants: Schema.Array(ActiveGrant),
  confinedSessions: Schema.Finite,
  sandbox: Schema.Struct({ available: Schema.Boolean, detail: Schema.String }),
  resources: Schema.Struct({
    rssBytes: Schema.Finite,
    heapUsedBytes: Schema.Finite,
    uptimeSeconds: Schema.Finite,
    databaseBytes: optional(Schema.Finite),
    platform: Schema.String,
  }),
}).annotate({ identifier: "Control.System" })
export type System = typeof System.Type

export const StopFinished = ephemeral({
  type: "control.stop.finished",
  schema: { reportID: Schema.String, scope: Schema.String, halted: Schema.Boolean, residual: Schema.Number },
})

/** Background work was halted or allowed to start again: the one fact a "paused" display may rest on. */
export const HaltChanged = ephemeral({
  type: "control.halt.changed",
  schema: { halted: Schema.Boolean },
})

export const BackupChanged = ephemeral({
  type: "control.backup.changed",
  schema: { backupID: Schema.String, status: Schema.String },
})

export const ConnectivityChanged = ephemeral({
  type: "control.connectivity.changed",
  schema: { online: Schema.Boolean, offlineMode: Schema.Boolean, ollama: Schema.Boolean },
})

export const Event = {
  StopFinished,
  HaltChanged,
  BackupChanged,
  ConnectivityChanged,
  Definitions: inventory(StopFinished, HaltChanged, BackupChanged, ConnectivityChanged),
}
