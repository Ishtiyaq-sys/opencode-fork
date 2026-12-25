import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Learning } from "@opencode/schema/learning"

/**
 * `§7.5`: the background learning queue. One row per job; a job a stopped process left `running` is queued again at the
 * next start, so learning survives restarts without blocking anything.
 */
export const LearningJobTable = sqliteTable(
  "learning_job",
  {
    id: text().primaryKey(),
    kind: text().$type<Learning.JobKind>().notNull(),
    project_id: text().notNull(),
    payload: text({ mode: "json" }).$type<Learning.JobPayload>().notNull(),
    status: text().$type<Learning.JobStatus>().notNull(),
    attempts: integer().notNull(),
    captured: integer().notNull(),
    error: text(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [index("learning_job_status_idx").on(table.status, table.time_created)],
)

/**
 * `§7.4`: Keel's learned procedures, a namespace apart from skill files and harness source. One row per version; a new
 * version (correction, rollback, narrowed applicability, consolidation) never rewrites an older one.
 */
export const KeelProcedureTable = sqliteTable(
  "keel_procedure",
  {
    id: text().notNull(),
    version: integer().notNull(),
    project_id: text().notNull(),
    name: text().notNull(),
    purpose: text().notNull(),
    polarity: text().$type<Learning.Polarity>().notNull(),
    applicability: text({ mode: "json" }).$type<Learning.ProcedureApplicability>().notNull(),
    prerequisites: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    capabilities: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    steps: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    limitations: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    failure_conditions: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    verification: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    evidence: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    sources: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    origin: text().$type<Learning.Origin>().notNull(),
    confidence: real().notNull(),
    status: text().$type<Learning.ProcedureStatus>().notNull(),
    uses: integer().notNull(),
    successes: integer().notNull(),
    failures: integer().notNull(),
    parent_version: integer(),
    /** The status a version had when a newer version superseded it; rollback restores from it. */
    superseded_from: text().$type<Learning.ProcedureStatus>(),
    reason: text(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.id, table.version] }), index("keel_procedure_project_idx").on(table.project_id, table.status)],
)

/** `§7.4`: every evaluation of a procedure version: reuse outcomes with their evidence, the person's verdicts, transitions. */
export const KeelProcedureEvalTable = sqliteTable(
  "keel_procedure_eval",
  {
    id: text().primaryKey(),
    procedure_id: text().notNull(),
    version: integer().notNull(),
    kind: text().$type<Learning.EvaluationKind>().notNull(),
    passed: integer({ mode: "boolean" }),
    workload: text(),
    run_id: text(),
    evidence: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    detail: text().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [index("keel_procedure_eval_procedure_idx").on(table.procedure_id, table.time_created)],
)
