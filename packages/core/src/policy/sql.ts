import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

/** One row per policy decision (`X3`): what was asked, what was decided, which stage decided it and why. */
export const PolicyDecisionTable = sqliteTable(
  "policy_decision",
  {
    id: text().primaryKey(),
    session_id: text().notNull(),
    chain: text().notNull(),
    action: text().notNull(),
    /** The resources of the request, as a JSON array. */
    resources: text({ mode: "json" }).$type<ReadonlyArray<string>>().notNull(),
    decision: text().$type<"allow" | "ask" | "deny">().notNull(),
    /** Which stage decided: a rule, managed policy, a plugin hook (Keel gate, guard, device rules), or the unattended rules. */
    stage: text().$type<"rule" | "managed" | "hook" | "unattended">().notNull(),
    reason: text().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [index("policy_decision_session_idx").on(table.session_id, table.time_created)],
)
