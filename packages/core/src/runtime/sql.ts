import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import type { Runtime } from "@opencode/schema/runtime"
import type { SessionSchema } from "../session/schema.js"
import { SessionTable } from "../session/sql.js"

/**
 * `§11`: durable records of scheduled background operations. A long operation returns its id at once and reports
 * progress here; an operation a stopped process left queued or running is marked interrupted at the next start.
 */
export const RuntimeOperationTable = sqliteTable(
  "runtime_operation",
  {
    id: text().primaryKey(),
    class: text().$type<Runtime.OperationClass>().notNull(),
    label: text().notNull(),
    project_id: text(),
    status: text().$type<Runtime.OperationStatus>().notNull(),
    progress: text({ mode: "json" }).$type<Runtime.Progress>(),
    error: text(),
    /** The process that runs it, so another process starting on the same data does not take it for a leftover. */
    pid: integer(),
    time_created: integer().notNull(),
    time_started: integer(),
    time_ended: integer(),
    time_updated: integer().notNull(),
  },
  (table) => [
    index("runtime_operation_status_idx").on(table.status, table.time_created),
    index("runtime_operation_time_idx").on(table.time_created),
  ],
)

/**
 * `§10`: a session's presentational interface state, kept apart from its authoritative execution state. `revision`
 * makes writes from several terminals attached to one runtime optimistic: a stale write is refused, never merged.
 */
export const SessionViewStateTable = sqliteTable("session_view_state", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  state: text({ mode: "json" }).$type<Runtime.ViewState>().notNull(),
  revision: integer().notNull(),
  time_created: integer().notNull(),
  time_updated: integer().notNull(),
})
