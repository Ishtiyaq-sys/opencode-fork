import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** One row per tool call that changed files (`H5`): which files, and the two git trees that bracket the change. */
export const ChangeRecordTable = sqliteTable(
  "change_record",
  {
    id: text().primaryKey(),
    session_id: text().notNull(),
    call_id: text().notNull(),
    chain: text().notNull(),
    tool: text().notNull(),
    directory: text().notNull(),
    /** Working-tree snapshots (git tree ids) taken before and after the call; undo restores from `before_tree`. */
    before_tree: text().notNull(),
    after_tree: text().notNull(),
    paths: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [index("change_record_session_idx").on(table.session_id, table.time_created)],
)
