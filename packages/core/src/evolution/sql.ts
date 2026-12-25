import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Evolution } from "@opencode/schema/evolution"

/**
 * `§8.1`–`§8.4`: durable evolution missions. A mission records the person's request as a contract, the proposed
 * branch, the pinned stable release, the stable snapshot and the candidate environment. Authority itself is never
 * stored: it lives in memory with the trusted issuer, so a restart ends it.
 */
export const EvolutionMissionTable = sqliteTable(
  "evolution_mission",
  {
    id: text().primaryKey(),
    project_id: text().notNull(),
    status: text().$type<Evolution.MissionStatus>().notNull(),
    revision: integer().notNull(),
    branch: text().notNull(),
    base: text(),
    contract: text({ mode: "json" }).$type<Evolution.Contract>().notNull(),
    pins: text({ mode: "json" }).$type<Evolution.Pins>(),
    snapshot: text({ mode: "json" }).$type<Evolution.SnapshotSummary>(),
    candidate: text({ mode: "json" }).$type<Evolution.CandidatePaths>(),
    operation_id: text(),
    development_session_id: text(),
    /** Every session the engine confined to this candidate, re-confined after a restart (never exposed). */
    confined_sessions: text({ mode: "json" }).$type<ReadonlyArray<{ readonly id: string; readonly role: "develop" | "review" }>>(),
    contract_revision: integer().notNull().default(0),
    runtime: text({ mode: "json" }).$type<Evolution.Runtime>(),
    reason: text(),
    authorized_at: integer(),
    authorization_expires_at: integer(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [index("evolution_mission_status_idx").on(table.status, table.time_updated)],
)

/**
 * `§8.5`: the self-development workflow's durable steps. Each step records its status, attempts, summary and the exact
 * commands the trusted engine ran, against the contract revision it was done for; a contract change invalidates the
 * steps whose evidence it affects.
 */
export const EvolutionStepTable = sqliteTable(
  "evolution_step",
  {
    mission_id: text().notNull(),
    name: text().$type<Evolution.StepName>().notNull(),
    index: integer().notNull(),
    status: text().$type<Evolution.StepStatus>().notNull(),
    attempts: integer().notNull(),
    summary: text(),
    evidence: text({ mode: "json" }).$type<ReadonlyArray<Evolution.CommandEvidence>>().notNull(),
    contract_revision: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.mission_id, table.name] })],
)

/** `§8.10`: verification reports, one per mission and exact candidate tree. */
export const EvolutionVerificationTable = sqliteTable(
  "evolution_verification",
  {
    mission_id: text().notNull(),
    tree: text().notNull(),
    commit: text().notNull(),
    status: text().$type<Evolution.VerificationReport["status"]>().notNull(),
    report: text({ mode: "json" }).$type<Evolution.VerificationReport>().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.mission_id, table.tree] }), index("evolution_verification_mission_idx").on(table.mission_id, table.time_updated)],
)

/** `§8.11`: the trusted release controller's durable state, one row per approved release. */
export const EvolutionReleaseTable = sqliteTable(
  "evolution_release",
  {
    id: text().primaryKey(),
    mission_id: text().notNull(),
    status: text().$type<Evolution.ReleaseStatus>().notNull(),
    release: text({ mode: "json" }).$type<Evolution.Release>().notNull(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [index("evolution_release_mission_idx").on(table.mission_id, table.time_updated)],
)

/** The one release lock: merge, activation, rollback and incompatible migration work hold it, one at a time. */
export const EvolutionReleaseLockTable = sqliteTable("evolution_release_lock", {
  name: text().primaryKey(),
  holder: text().notNull(),
  boot: text().notNull(),
  pid: integer().notNull(),
  time_acquired: integer().notNull(),
})
