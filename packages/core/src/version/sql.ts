import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** One row per change to the harness (`V4`): code, a skill, an MCP server, a plugin, config, a flag or a rollback. */
export const HarnessVersionTable = sqliteTable(
  "harness_version",
  {
    /** `hv_0001`, numbered in order. */
    id: text().primaryKey(),
    /** The version this one followed; the first has none. */
    parent: text(),
    kind: text().$type<"code" | "skill" | "mcp" | "plugin" | "config" | "flag" | "rollback">().notNull(),
    /** What changed, in one line. */
    what: text().notNull(),
    /** Why it was made. */
    why: text().notNull(),
    /** Who made it: you, /try, /evolve, /find, the supervisor. */
    made_by: text().notNull(),
    /** A diff, or the id of a V3 snapshot that holds the state. */
    snapshot: text(),
    score_before: real(),
    score_after: real(),
    status: text().$type<"trial" | "kept" | "rolled_back" | "quarantined">().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [index("harness_version_time_idx").on(table.time_created)],
)
