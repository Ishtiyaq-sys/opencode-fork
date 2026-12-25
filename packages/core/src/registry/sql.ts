import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** A skill update that was fetched but not pulled because it changes something an owner must admit first (`H3`). One row per clone. */
export const RegistryHoldTable = sqliteTable("registry_hold", {
  repo: text().primaryKey(),
  /** What the update would change: a script, a host, injection-like text. */
  reasons: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
  time_created: integer().notNull(),
})

/**
 * A clash verdict between two skills for one task (`P5`), keyed by the content of both and the task, so an edited skill or a new
 * task is read again and an unchanged pair is never paid for twice, across restarts too. An empty list means no clash.
 */
export const SkillClashTable = sqliteTable("skill_clash", {
  key: text().primaryKey(),
  clashes: text({ mode: "json" }).$type<ReadonlyArray<unknown>>().notNull(),
  time_created: integer().notNull(),
})
