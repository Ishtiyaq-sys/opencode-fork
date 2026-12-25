import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { LearningExperience } from "../learning/experience.js"

/**
 * `X5`: the one memory store. Each entry says where it came from and what it applies to, so laptop notes, project memory,
 * learned lessons and distilled heuristics live side by side and one export carries all of them.
 */
export const MemoryEntryTable = sqliteTable(
  "memory_entry",
  {
    /** `global`, `project:<id>`, `laptop:memory`, `laptop:prefs` or `laptop:app:<name>`. */
    scope: text().notNull(),
    key: text().notNull(),
    value: text().notNull(),
    /** `you`, `agent`, `laptop`, `home-memory`, `lessons` or `heuristics`. */
    source: text().notNull(),
    /** `§7.2`: a learned experience's provenance (kind, trust, context, applicability, evidence, usage); null for plain notes. */
    meta: text({ mode: "json" }).$type<LearningExperience.Provenance>(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.key] })],
)
