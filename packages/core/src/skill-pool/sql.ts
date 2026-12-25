import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

/** One row per version of a skill: the pool keeps one read-only copy per content hash, this table says where it came from and whether it loads. */
export const SkillRegistryTable = sqliteTable(
  "skill_registry",
  {
    /** The skill id: the name of its folder. */
    name: text().notNull(),
    /** SHA-256 over every file's path and bytes. */
    hash: text().notNull(),
    /** The folder it was first imported from. */
    source: text().notNull(),
    /**
     * `active` loads, `library` is kept but never loaded, `disabled` is kept and refused. `draft` (`X18`, `P4`) is a version that
     * arrived by a route nobody has reviewed, a learned skill or a changed hash: it does not load until the owner makes it active.
     */
    state: text().$type<"active" | "library" | "disabled" | "draft">().notNull(),
    /** The owner's pick when one name has several versions. At most one row per name is chosen. */
    chosen: integer({ mode: "boolean" }).notNull().default(false),
    imported_at: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.name, table.hash] })],
)

/** One row each time a session loaded a skill, so a skill can be ranked by how the work it was loaded into ended. */
export const SkillLoadTable = sqliteTable(
  "skill_load",
  {
    id: text().primaryKey(),
    session_id: text().notNull(),
    name: text().notNull(),
    hash: text().notNull(),
    loaded_at: integer().notNull(),
  },
  (table) => [index("skill_load_session_idx").on(table.session_id), index("skill_load_skill_idx").on(table.name, table.hash)],
)

/**
 * One row per verified outcome of a Keel-allocated skill (`2.0A`): only a verdict (a verifier, a check, a kernel transition) writes
 * here, never a model's own claim, so future allocation ranks skills by evidence.
 */
export const SkillPerformanceTable = sqliteTable(
  "skill_performance",
  {
    id: text().primaryKey(),
    skill_id: text().notNull(),
    /** The content hash or declared version the work ran with, when known. */
    skill_version: text(),
    allocation_mode: text().$type<"single" | "composed" | "isolated">().notNull(),
    entry: text().notNull(),
    domain: text(),
    /** The kind of work: the specialist occupation the node ran as. */
    workload: text(),
    /** `provider/model` the judged attempt ran on. */
    model: text(),
    /** `verified` only when stored evidence of the same run says the same; anything else is a claim, kept but never counted. */
    status: text().$type<"verified" | "claimed">().notNull().default("claimed"),
    evidence_id: text(),
    failure_class: text(),
    /** Run, session and skill: one outcome per attempt, however often it is reported. */
    attempt_key: text(),
    run_id: text(),
    session_id: text(),
    passed: integer({ mode: "boolean" }).notNull(),
    retries: integer().notNull(),
    /** Unknown cost stays null rather than a guessed zero. */
    cost_usd: real(),
    latency_ms: integer().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [
    index("skill_performance_skill_idx").on(table.skill_id),
    uniqueIndex("skill_performance_attempt_idx").on(table.attempt_key),
    uniqueIndex("skill_performance_evidence_idx").on(table.evidence_id),
  ],
)
