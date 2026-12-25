import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** One row per model step (`X4`): what it cost, who ran it and in which chain, so spend adds up per session, chain and person. */
export const BudgetEntryTable = sqliteTable(
  "budget_entry",
  {
    /** The step's assistant message id, so a step seen twice (several locations hear the same event) is counted once. */
    id: text().primaryKey(),
    session_id: text().notNull(),
    chain: text().notNull(),
    person: text().notNull(),
    cost: real().notNull(),
    tokens: integer().notNull(),
    /** Time the step took, from request dispatch to its end (`H9`). 0 when unknown. */
    ms: integer().notNull().default(0),
    time_created: integer().notNull(),
  },
  (table) => [
    index("budget_entry_session_idx").on(table.session_id),
    index("budget_entry_chain_idx").on(table.chain),
    index("budget_entry_person_idx").on(table.person, table.time_created),
  ],
)
