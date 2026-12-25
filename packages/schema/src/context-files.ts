export * as ContextFiles from "./context-files.js"

import { Schema } from "effect"
import { optional } from "./schema.js"
import { SessionID } from "./session-id.js"

/**
 * Item `§6.4` Persistent Context-as-Files: logical, selectively readable files that are read projections of the
 * authoritative stores (the mission contract, task state machine, Blackboard, orchestration and Kernel ledgers,
 * verification evidence, artifact registry, lessons, failure records). A file is never the source of truth: a correction
 * is written to the record an entry came from, and the file is generated again.
 */

export const FileName = Schema.Literals([
  "mission.md",
  "requirements.md",
  "plan.json",
  "progress.md",
  "decisions.md",
  "assumptions.md",
  "research.md",
  "patterns.md",
  "findings.md",
  "failures.md",
  "handoff.md",
  "verification.json",
  "artifacts.json",
  "checkpoint.json",
]).annotate({ identifier: "ContextFiles.FileName" })
export type FileName = typeof FileName.Type

/** A session's own context, or one specialist agent's (its orchestration node session). */
export const ScopeKind = Schema.Literals(["session", "agent"]).annotate({ identifier: "ContextFiles.ScopeKind" })
export type ScopeKind = typeof ScopeKind.Type

/** Where an entry stands: current, checked, in dispute, replaced, past its validity, or invalidated by a contract change. */
export const Validity = Schema.Literals([
  "current",
  "verified",
  "unverified",
  "disputed",
  "superseded",
  "expired",
  "invalidated",
]).annotate({ identifier: "ContextFiles.Validity" })
export type Validity = typeof Validity.Type

export const Requirement = Schema.Struct({
  /** Stable across revisions: `R1`, `R2`, … */
  id: Schema.String,
  text: Schema.String,
  /** Who stated it: the person (directly or by correction) or the Executive's reading of a prompt. */
  source: Schema.Literals(["user", "executive"]),
  /** The mission revision that last set its text. */
  revision: Schema.Number,
}).annotate({ identifier: "ContextFiles.Requirement" })
export type Requirement = typeof Requirement.Type

/** What a contract change invalidated, and nothing else. */
export const Impact = Schema.Struct({
  requirements: Schema.Array(Schema.String),
  tasks: Schema.Array(Schema.String),
  evidence: Schema.Array(Schema.String),
  artifacts: Schema.Array(Schema.String),
  projections: Schema.Array(FileName),
}).annotate({ identifier: "ContextFiles.Impact" })
export type Impact = typeof Impact.Type

/** One revision of a session's authoritative mission contract. */
export const Mission = Schema.Struct({
  sessionID: SessionID,
  projectID: Schema.String,
  revision: Schema.Number,
  objective: Schema.String,
  mode: optional(Schema.String),
  requirements: Schema.Array(Requirement),
  assumptions: Schema.Array(Schema.String),
  amendment: Schema.String,
  actor: Schema.Literals(["user", "executive"]),
  changed: Schema.Struct({
    added: Schema.Array(Schema.String),
    changed: Schema.Array(Schema.String),
    removed: Schema.Array(Schema.String),
    objective: Schema.Boolean,
  }),
  impact: Impact,
  time: Schema.Number,
}).annotate({ identifier: "ContextFiles.Mission" })
export type Mission = typeof Mission.Type

export const Pin = Schema.Struct({
  handle: Schema.String,
  /** The session or agent session the pin belongs to. */
  sessionID: Schema.String,
  note: optional(Schema.String),
  actor: Schema.String,
  time: Schema.Number,
}).annotate({ identifier: "ContextFiles.Pin" })
export type Pin = typeof Pin.Type

export const Entry = Schema.Struct({
  /** The authoritative record this entry projects, as a fetchable reference. */
  handle: Schema.String,
  section: Schema.String,
  text: Schema.String,
  /** Which store and actor it came from. */
  provenance: Schema.String,
  validity: Validity,
  pinned: Schema.Boolean,
  observedAt: optional(Schema.Number),
}).annotate({ identifier: "ContextFiles.Entry" })
export type Entry = typeof Entry.Type

export const FileInfo = Schema.Struct({
  name: FileName,
  scope: ScopeKind,
  sessionID: Schema.String,
  /** Content hash of the generated file; a reference carrying an older one is outdated. */
  version: Schema.String,
  /** `context://<session>/<file>@<version>` */
  ref: Schema.String,
  format: Schema.Literals(["markdown", "json"]),
  sections: Schema.Array(Schema.String),
  /** The authoritative stores it is generated from. */
  sources: Schema.Array(Schema.String),
  entries: Schema.Number,
  tokens: Schema.Number,
}).annotate({ identifier: "ContextFiles.FileInfo" })
export type FileInfo = typeof FileInfo.Type

export const ReadResult = Schema.Struct({
  file: FileInfo,
  section: optional(Schema.String),
  content: Schema.String,
  entries: Schema.Array(Entry),
  /** More of this file or section remains; read on with nextCursor. Nothing is dropped silently. */
  truncated: Schema.Boolean,
  nextCursor: optional(Schema.String),
  /** The reference named a version that is no longer current; content is the current version. */
  outdated: Schema.Boolean,
  requestedVersion: optional(Schema.String),
  notice: Schema.String,
}).annotate({ identifier: "ContextFiles.ReadResult" })
export type ReadResult = typeof ReadResult.Type

export const Skill = Schema.Struct({
  name: Schema.String,
  /** Content hash of the loaded text; absent when the harness never saw it loaded. */
  version: optional(Schema.String),
  source: Schema.String,
}).annotate({ identifier: "ContextFiles.Skill" })
export type Skill = typeof Skill.Type

export const TaskView = Schema.Struct({
  taskID: Schema.String,
  runID: Schema.String,
  nodeID: Schema.String,
  state: Schema.String,
  attempt: Schema.Number,
  contractVersion: Schema.Number,
  goal: Schema.String,
  validity: Validity,
}).annotate({ identifier: "ContextFiles.TaskView" })
export type TaskView = typeof TaskView.Type

/** What a model or agent needs to carry on after a model switch, a restart or a compaction, from the stores alone. */
export const Reconstruction = Schema.Struct({
  sessionID: Schema.String,
  scope: ScopeKind,
  agent: optional(Schema.Struct({ runID: Schema.String, nodeID: Schema.String, template: Schema.String, goal: optional(Schema.String) })),
  revision: Schema.Number,
  objective: Schema.String,
  requirements: Schema.Array(Requirement),
  tasks: Schema.Array(TaskView),
  skills: Schema.Array(Skill),
  remaining: Schema.Array(Schema.String),
  findings: Schema.Array(Entry),
  failures: Schema.Array(Schema.String),
  evidence: Schema.Array(Schema.String),
  pins: Schema.Array(Pin),
}).annotate({ identifier: "ContextFiles.Reconstruction" })
export type Reconstruction = typeof Reconstruction.Type

export const InspectorItem = Schema.Struct({
  handle: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  reason: optional(Schema.String),
  tokens: optional(Schema.Number),
}).annotate({ identifier: "ContextFiles.InspectorItem" })
export type InspectorItem = typeof InspectorItem.Type

/** Exactly what is loaded, referenced, still available, outdated, pinned or withheld, and how to fetch more. */
export const Inspector = Schema.Struct({
  sessionID: Schema.String,
  scope: ScopeKind,
  revision: Schema.Number,
  files: Schema.Array(FileInfo),
  loaded: Schema.Array(InspectorItem),
  referenced: Schema.Array(InspectorItem),
  available: Schema.Array(InspectorItem),
  outdated: Schema.Array(InspectorItem),
  pinned: Schema.Array(InspectorItem),
  unauthorized: Schema.Array(InspectorItem),
  fetch: Schema.Array(Schema.String),
}).annotate({ identifier: "ContextFiles.Inspector" })
export type Inspector = typeof Inspector.Type

export const ReviseRequest = Schema.Struct({
  sessionID: SessionID,
  /** The revision the change was made against; a newer one refuses it. */
  expectedRevision: Schema.Number,
  amendment: Schema.String,
  objective: optional(Schema.String),
  add: optional(Schema.Array(Schema.String)),
  change: optional(Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String }))),
  remove: optional(Schema.Array(Schema.String)),
  assumptions: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "ContextFiles.ReviseRequest" })
export type ReviseRequest = typeof ReviseRequest.Type

export const ReviseResult = Schema.Struct({
  ok: Schema.Boolean,
  revision: Schema.Number,
  conflict: optional(Schema.String),
  mission: optional(Mission),
}).annotate({ identifier: "ContextFiles.ReviseResult" })
export type ReviseResult = typeof ReviseResult.Type

export const CorrectRequest = Schema.Struct({
  sessionID: SessionID,
  /** The entry's handle as a file shows it: `mission:objective`, `mission:requirement/R2`, `mission:assumption/1` or a `blackboard://` handle. */
  handle: Schema.String,
  text: Schema.String,
  reason: optional(Schema.String),
}).annotate({ identifier: "ContextFiles.CorrectRequest" })
export type CorrectRequest = typeof CorrectRequest.Type

export const CorrectResult = Schema.Struct({
  ok: Schema.Boolean,
  /** The authoritative record written. */
  written: optional(Schema.String),
  conflict: optional(Schema.String),
  mission: optional(Mission),
}).annotate({ identifier: "ContextFiles.CorrectResult" })
export type CorrectResult = typeof CorrectResult.Type

export const PinRequest = Schema.Struct({
  sessionID: SessionID,
  handle: Schema.String,
  pinned: Schema.Boolean,
  note: optional(Schema.String),
}).annotate({ identifier: "ContextFiles.PinRequest" })
export type PinRequest = typeof PinRequest.Type
