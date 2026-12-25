export * as Runtime from "./runtime.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { NonNegativeInt, optional } from "./schema.js"

/**
 * `§10`–`§11`: the shared runtime's scheduling and the per-session interface state. Background work (indexing,
 * learning, consolidation, candidate builds, backup checks) runs as durable operations admitted by priority class, so
 * interactive sessions keep the machine first and long work reports progress through an operation identifier instead of
 * blocking the command that started it. Session view state is presentational only: it never carries execution state.
 */

/** Default priority order, highest first (`§11`). */
export const OperationClass = Schema.Literals([
  "interactive",
  "foreground",
  "verification",
  "evolution",
  "candidate_build",
  "indexing",
  "learning",
  "consolidation",
  "backup",
]).annotate({ identifier: "Runtime.OperationClass" })
export type OperationClass = typeof OperationClass.Type

export const OperationStatus = Schema.Literals([
  "queued",
  "running",
  "done",
  "failed",
  "cancelled",
  "interrupted",
]).annotate({ identifier: "Runtime.OperationStatus" })
export type OperationStatus = typeof OperationStatus.Type

export const Progress = Schema.Struct({
  done: optional(NonNegativeInt),
  total: optional(NonNegativeInt),
  detail: optional(Schema.String),
}).annotate({ identifier: "Runtime.Progress" })
export type Progress = typeof Progress.Type

export const Operation = Schema.Struct({
  id: Schema.String,
  class: OperationClass,
  label: Schema.String,
  projectID: optional(Schema.String),
  status: OperationStatus,
  progress: optional(Progress),
  error: optional(Schema.String),
  timeCreated: NonNegativeInt,
  timeStarted: optional(NonNegativeInt),
  timeEnded: optional(NonNegativeInt),
}).annotate({ identifier: "Runtime.Operation" })
export type Operation = typeof Operation.Type

/**
 * `§11`: how a command interacts with running work. Read-only queries never wait for writes; background operations
 * return an operation id; stateful mutations take narrow locks; approval-required ones park only their own branch;
 * destructive ones respect active work; emergency commands (stop, panic) always run; release operations serialize.
 */
export const CommandClass = Schema.Literals([
  "read_only",
  "background",
  "mutation",
  "approval",
  "destructive",
  "emergency",
  "release",
]).annotate({ identifier: "Runtime.CommandClass" })
export type CommandClass = typeof CommandClass.Type

/** Why a class is waiting rather than running now. */
export const Hold = Schema.Literals(["interactive", "load", "capacity", "halted"]).annotate({ identifier: "Runtime.Hold" })
export type Hold = typeof Hold.Type

export const ClassState = Schema.Struct({
  class: OperationClass,
  running: NonNegativeInt,
  queued: NonNegativeInt,
  boosted: Schema.Boolean,
  hold: optional(Hold),
}).annotate({ identifier: "Runtime.ClassState" })
export type ClassState = typeof ClassState.Type

export const Status = Schema.Struct({
  interactive: Schema.Boolean,
  capacity: NonNegativeInt,
  classes: Schema.Array(ClassState),
  operations: Schema.Array(Operation),
}).annotate({ identifier: "Runtime.Status" })
export type Status = typeof Status.Type

export const PrioritizeRequest = Schema.Struct({
  class: OperationClass,
  boosted: Schema.Boolean,
}).annotate({ identifier: "Runtime.PrioritizeRequest" })
export type PrioritizeRequest = typeof PrioritizeRequest.Type

const Short = Schema.String.check(Schema.isMaxLength(512))

/**
 * `§10`: what a terminal restores when it opens a session. Every field is optional and presentational; the runtime
 * never reads it to decide anything about execution.
 */
export const ViewState = Schema.Struct({
  selectedTab: optional(Short),
  panel: optional(Schema.Struct({ plugin: Short, name: Short, presentation: optional(Schema.Literals(["panel", "fullscreen"])) })),
  sidebar: optional(Schema.Boolean),
  scroll: optional(NonNegativeInt),
  inspector: optional(Short),
  contextFile: optional(Short),
  search: optional(Short),
  selected: optional(Schema.Struct({ kind: Short, id: Short })),
  layout: optional(Short),
  focus: optional(Schema.Literals(["session", "right"])),
  expanded: optional(Schema.Array(Short).check(Schema.isMaxLength(64))),
}).annotate({ identifier: "Runtime.ViewState" })
export type ViewState = typeof ViewState.Type

export const ViewStateRecord = Schema.Struct({
  sessionID: Schema.String,
  state: ViewState,
  revision: NonNegativeInt,
}).annotate({ identifier: "Runtime.ViewStateRecord" })
export type ViewStateRecord = typeof ViewStateRecord.Type

/** Optimistic write: `revision` is the revision the writer last saw; a stale write is refused with the current record. */
export const ViewStateUpdate = Schema.Struct({
  state: ViewState,
  revision: NonNegativeInt,
}).annotate({ identifier: "Runtime.ViewStateUpdate" })
export type ViewStateUpdate = typeof ViewStateUpdate.Type

export const ViewStateWrite = Schema.Struct({
  saved: Schema.Boolean,
  record: ViewStateRecord,
}).annotate({ identifier: "Runtime.ViewStateWrite" })
export type ViewStateWrite = typeof ViewStateWrite.Type

export const OperationChanged = ephemeral({
  type: "runtime.operation.changed",
  schema: {
    operationID: Schema.String,
    class: OperationClass,
    status: OperationStatus,
    progress: optional(Progress),
  },
})

export const ViewStateChanged = ephemeral({
  type: "runtime.view.changed",
  schema: {
    sessionID: Schema.String,
    revision: NonNegativeInt,
  },
})

export const Event = {
  OperationChanged,
  ViewStateChanged,
  Definitions: inventory(OperationChanged, ViewStateChanged),
}
