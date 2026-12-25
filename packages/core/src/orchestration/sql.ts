import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Orchestration } from "@opencode/schema/orchestration"
import type { SessionID } from "@opencode/schema/session-id"
import type { Schema } from "effect"
import { Timestamps } from "../database/schema.sql.js"

export const OrchestrationRunTable = sqliteTable(
  "orchestration_run",
  {
    id: text().$type<Orchestration.RunID>().primaryKey(),
    caller_session_id: text().$type<SessionID>().notNull(),
    mission: text().notNull(),
    route: text().$type<Orchestration.Route>().notNull(),
    outcome: text().$type<Orchestration.Outcome>(),
    reason: text().$type<Orchestration.EndReason>(),
    /** The repository root the run works in, when it is not the caller's. */
    directory: text(),
    /** The process that runs it, so another process starting on the same data does not take it for a leftover. */
    pid: integer(),
    ...Timestamps,
  },
  (table) => [index("orchestration_run_caller_idx").on(table.caller_session_id)],
)

export const OrchestrationNodeTable = sqliteTable(
  "orchestration_node",
  {
    session_id: text().$type<SessionID>().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    parent_session_id: text().$type<SessionID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    template: text().$type<Orchestration.TemplateRole>().notNull(),
    tier: text().$type<Orchestration.Tier>().notNull(),
    hops: integer().notNull(),
    tainted: integer({ mode: "boolean" }).notNull().default(false),
    outcome: text().$type<Orchestration.Outcome>(),
    attempts: integer(),
    contract_version: integer(),
    verifier_session_ids: text({ mode: "json" }).$type<ReadonlyArray<SessionID>>(),
    skill: text(),
    model: text(),
    summary: text(),
    recovery: text({ mode: "json" }).$type<{ readonly attempt: number; readonly strategy: Orchestration.RecoveryStrategy; readonly reason: string }>(),
    ...Timestamps,
  },
  (table) => [index("orchestration_node_run_idx").on(table.run_id)],
)

export const OrchestrationLessonTable = sqliteTable(
  "orchestration_lesson",
  {
    id: text().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    paths: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    text: text().notNull(),
    ...Timestamps,
  },
  (table) => [index("orchestration_lesson_node_idx").on(table.node_id)],
)

export const OrchestrationSignoffTable = sqliteTable(
  "orchestration_signoff",
  {
    id: text().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    gate: text().notNull(),
    decision: text().$type<Orchestration.SignoffDecision>().notNull(),
    caller_session_id: text().$type<SessionID>().notNull(),
    ...Timestamps,
  },
  (table) => [index("orchestration_signoff_run_idx").on(table.run_id)],
)

export const OrchestrationWorkOrderTable = sqliteTable(
  "orchestration_work_order",
  {
    key: text().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    session_id: text().$type<SessionID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    title: text().notNull(),
    steps: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    safety: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    ...Timestamps,
  },
  (table) => [index("orchestration_work_order_run_idx").on(table.run_id)],
)

/** One row per repository tree an orchestration run holds. A run that dies leaves a lease that runs out, or that startup clears. */
export const OrchestrationLockTable = sqliteTable("orchestration_lock", {
  directory: text().primaryKey(),
  /** The run that holds the tree. */
  owner: text().notNull(),
  /** Milliseconds since the epoch at which the hold lapses unless its owner renews it. */
  expires: integer().notNull(),
})

/** Authoritative persisted finite-state machine for Executive Kernel tasks (`Phase 1.3`). */
export const TaskStateMachineTable = sqliteTable(
  "task_state_machine",
  {
    id: text().$type<Orchestration.TaskID>().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    session_id: text().$type<SessionID>(),
    state: text().$type<Orchestration.TaskState>().notNull(),
    mode: text().$type<Orchestration.ExecutiveMode>().notNull(),
    revision: integer().notNull(),
    attempt: integer().notNull().default(1),
    contract_version: integer().notNull().default(1),
    contract_json: text({ mode: "json" }).$type<Orchestration.Contract>().notNull(),
    idempotency_key: text().$type<Orchestration.IdempotencyKey>().notNull(),
    assigned_agent_id: text(),
    fencing_token: integer().notNull().default(0),
    lease_expires_at: integer(),
    write_scope_json: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    dependencies_json: text({ mode: "json" }).$type<ReadonlyArray<Orchestration.TaskID>>().notNull(),
    checkpoint_json: text({ mode: "json" }).$type<unknown>(),
    evidence_ids_json: text({ mode: "json" }).$type<ReadonlyArray<Orchestration.VerificationEvidenceID>>().notNull(),
    history_json: text({ mode: "json" }).$type<ReadonlyArray<Orchestration.TaskStateTransition>>().notNull(),
    ...Timestamps,
  },
  (table) => [
    index("task_state_machine_run_idx").on(table.run_id),
    index("task_state_machine_state_idx").on(table.state),
  ],
)

/** Authoritative idempotent operation ledger preventing duplicate logical operations across retries and crashes (`Phase 1.3`). */
export const OperationLedgerTable = sqliteTable(
  "operation_ledger",
  {
    operation_id: text().$type<Orchestration.OperationID>().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    task_id: text().$type<Orchestration.TaskID>(),
    node_id: text().$type<Orchestration.NodeID>(),
    command_type: text().$type<Orchestration.OperationCommandType>().notNull(),
    idempotency_key: text().$type<Orchestration.IdempotencyKey>().notNull(),
    input_hash: text().notNull(),
    actor: text().notNull(),
    status: text().$type<Orchestration.OperationStatus>().notNull(),
    reversible: integer({ mode: "boolean" }),
    attempt: integer().notNull().default(1),
    max_attempts: integer(),
    revision: integer().notNull().default(1),
    payload_json: text({ mode: "json" }).$type<unknown>().notNull(),
    result_ref: text().$type<Orchestration.ResourceRef>(),
    external_ref: text(),
    result_summary: text(),
    error_json: text({ mode: "json" }).$type<Orchestration.OperationError>(),
    recovery_json: text({ mode: "json" }).$type<Orchestration.RecoveryMetadata>(),
    causation_id: text(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
    time_completed: integer(),
  },
  (table) => [
    uniqueIndex("operation_ledger_idempotency_key_uidx").on(table.idempotency_key),
    index("operation_ledger_run_idx").on(table.run_id),
    index("operation_ledger_task_idx").on(table.task_id),
  ],
)

/** `M2`/item 3.1: one durable row per verification of a subject (a node's result, or an artifact), passed or failed. */
export const VerificationEvidenceTable = sqliteTable(
  "verification_evidence",
  {
    id: text().$type<Orchestration.VerificationEvidenceID>().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    task_id: text().$type<Orchestration.TaskID>(),
    artifact_id: text().$type<Orchestration.ArtifactRecordID>(),
    /** Stable name of the check run, such as `<run>/<node>/a<attempt>`. */
    check_id: text(),
    verifier_kind: text().$type<Orchestration.VerifierKind>().notNull(),
    verifier_model: text(),
    method: text().notNull(),
    /** Harness commands the verdict rests on, each with its exit status; empty for a model-only review. */
    commands_json: text({ mode: "json" }).$type<ReadonlyArray<{ readonly command: string; readonly exitCode: number }>>().notNull(),
    verdict: text().$type<Orchestration.VerificationVerdict>().notNull(),
    passed: integer({ mode: "boolean" }).notNull(),
    summary: text().notNull(),
    /** The commit (or stash snapshot) the verified work started from, and a hash of the verified changes on top of it. */
    commit_sha: text(),
    tree_hash: text(),
    evidence_json: text({ mode: "json" }).$type<Orchestration.VerificationEvidence>().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [
    index("verification_evidence_run_idx").on(table.run_id, table.node_id),
    index("verification_evidence_artifact_idx").on(table.artifact_id),
  ],
)

/** `M3`/item 3.2: typed failure records, one per failed piece of work, searchable by fingerprint for recurrences. */
export const FailureRecordTable = sqliteTable(
  "failure_record",
  {
    id: text().$type<Orchestration.FailureRecordID>().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    node_id: text().$type<Orchestration.NodeID>(),
    session_id: text().$type<SessionID>(),
    kind: text().$type<Orchestration.FailureKind>().notNull(),
    failure_class: text().$type<Orchestration.FailureClass>().notNull(),
    fingerprint: text().notNull(),
    record_json: text({ mode: "json" }).$type<Orchestration.FailureRecord>().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [
    index("failure_record_run_idx").on(table.run_id),
    index("failure_record_fingerprint_idx").on(table.fingerprint, table.time_created),
    index("failure_record_time_idx").on(table.time_created),
  ],
)

/** `3.2` §5.5: harness-defect issues and advisory skill-refinement proposals raised by failure records, one per key. */
export const RecoveryIssueTable = sqliteTable("recovery_issue", {
  key: text().primaryKey(),
  kind: text().$type<Orchestration.RecoveryIssue["kind"]>().notNull(),
  record_json: text({ mode: "json" }).$type<Orchestration.RecoveryIssue>().notNull(),
  time_updated: integer().notNull(),
})

/** Authoritative SQLite Shared Blackboard for cross-agent verified facts, assumptions, findings, and decisions (`Phase 1.4`). */
export const BlackboardEntryTable = sqliteTable(
  "blackboard_entry",
  {
    id: text().$type<Orchestration.BlackboardEntryID>().primaryKey(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    project_id: text(),
    author_node_id: text().$type<Orchestration.NodeID>().notNull(),
    author_session_id: text().$type<SessionID>(),
    kind: text().$type<Orchestration.BlackboardEntryKind>().notNull(),
    scope: text().notNull(),
    key: text().notNull(),
    summary: text().notNull(),
    value_json: text({ mode: "json" }).$type<Schema.Json>().notNull(),
    content_hash: text().notNull(),
    confidence: real().notNull(),
    status: text().$type<Orchestration.EpistemicStatus>().notNull(),
    verified: integer({ mode: "boolean" }).notNull().default(false),
    evidence_id: text().$type<Orchestration.VerificationEvidenceID>(),
    evidence_refs_json: text({ mode: "json" }).$type<ReadonlyArray<Orchestration.ResourceRef>>(),
    artifact_ref: text().$type<Orchestration.ResourceRef>(),
    revision: integer().notNull().default(1),
    previous_revision: integer(),
    supersedes_id: text().$type<Orchestration.BlackboardEntryID>(),
    superseded_by_id: text().$type<Orchestration.BlackboardEntryID>(),
    contradicts_id: text().$type<Orchestration.BlackboardEntryID>(),
    observed_at: integer().notNull(),
    valid_until: integer(),
    authorized_readers_json: text({ mode: "json" }).$type<ReadonlyArray<string>>(),
    handoff_to_node_id: text().$type<Orchestration.NodeID>(),
    permission_scope_json: text({ mode: "json" }).$type<Orchestration.PermissionScope>(),
    correlation_json: text({ mode: "json" }).$type<Orchestration.Correlation>(),
    provenance_json: text({ mode: "json" }).$type<Orchestration.Provenance>(),
    metadata_json: text({ mode: "json" }).$type<Orchestration.ExtensibleMetadata>(),
    schema_version: integer().notNull().default(1),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [
    index("blackboard_entry_run_idx").on(table.run_id, table.time_updated),
    index("blackboard_entry_run_scope_key_idx").on(table.run_id, table.scope, table.key, table.revision),
    index("blackboard_entry_project_idx").on(table.project_id, table.run_id),
    index("blackboard_entry_kind_status_idx").on(table.run_id, table.kind, table.status),
    index("blackboard_entry_content_hash_idx").on(table.run_id, table.scope, table.key, table.content_hash),
  ],
)
