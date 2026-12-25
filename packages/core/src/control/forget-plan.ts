export * as ForgetPlan from "./forget-plan.js"

import { HarnessIdentity } from "@opencode/schema/harness-identity"
import { SessionID } from "@opencode/schema/session-id"

/**
 * The plan for forgetting a project, pure over a database's schema so the live forget and the pre-boot restore use the
 * same one. Only SQL text with `?` placeholders comes out; each caller binds the project id its own way.
 */

export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`

export interface Selector {
  readonly table: string
  /** A WHERE clause over the table, with `?` for the project id (repeated as `params` says). */
  readonly where: string
  readonly params: number
}

const FTS_SHADOW = /_(data|idx|content|docsize|config)$/

export interface ForeignKey {
  readonly parent: string
  /** The child's columns, in key order. */
  readonly from: ReadonlyArray<string>
  /** The parent's columns they reference (the parent's primary key when the schema names none). */
  readonly to: ReadonlyArray<string>
}

export interface Schema {
  readonly tables: ReadonlyArray<string>
  readonly columns: ReadonlyMap<string, ReadonlySet<string>>
  readonly keys: ReadonlyMap<string, ReadonlyArray<ForeignKey>>
}

/** Groups `PRAGMA foreign_key_list` rows into keys (a composite key spans several rows with one `id`). */
export const keysOf = (
  rows: ReadonlyArray<Record<string, unknown>>,
  primaryOf: (table: string) => ReadonlyArray<string>,
): ReadonlyArray<ForeignKey> => {
  const groups = new Map<number, Array<Record<string, unknown>>>()
  for (const row of rows) groups.set(Number(row.id), [...(groups.get(Number(row.id)) ?? []), row])
  return [...groups.values()].map((group) => {
    const sorted = group.toSorted((a, b) => Number(a.seq) - Number(b.seq))
    const parent = String(sorted[0]?.table)
    const named = sorted.every((row) => row.to !== null && row.to !== undefined)
    const primary = primaryOf(parent)
    return {
      parent,
      from: sorted.map((row) => String(row.from)),
      to: named
        ? sorted.map((row) => String(row.to))
        : primary.length === sorted.length
          ? primary
          : sorted.map(() => "rowid"),
    }
  })
}

/**
 * The foreign keys plus the links some tables keep only as an id: a run names the session that called it, and evidence,
 * operations and lessons name their run. Without them a run's mission text would outlive a forgotten project.
 */
export const withLinks = (
  columns: Schema["columns"],
  keys: ReadonlyMap<string, ReadonlyArray<ForeignKey>>,
): Schema["keys"] =>
  new Map(
    [...columns].map(([table, own]) => {
      const link = (column: string, parent: string): ReadonlyArray<ForeignKey> =>
        table !== parent && own.has(column) && columns.has(parent) ? [{ parent, from: [column], to: ["id"] }] : []
      return [
        table,
        [...(keys.get(table) ?? []), ...link("caller_session_id", "session_v2"), ...link("run_id", "orchestration_run")],
      ] as const
    }),
  )

/** Reads the schema with a synchronous query (bun:sqlite), for the pre-boot restore. */
export const schemaOf = (query: (text: string) => ReadonlyArray<Record<string, unknown>>): Schema => {
  const virtual = new Set(
    query(`SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'`).map((row) =>
      String(row.name),
    ),
  )
  const tables = query(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
  )
    .map((row) => String(row.name))
    .filter((name) => isContent(name, virtual))
  const info = new Map(tables.map((table) => [table, query(`PRAGMA table_info(${quote(table)})`)]))
  const primaryOf = (table: string) =>
    (info.get(table) ?? [])
      .filter((row) => Number(row.pk) > 0)
      .toSorted((a, b) => Number(a.pk) - Number(b.pk))
      .map((row) => String(row.name))
  const columns = new Map(
    tables.map((table) => [table, new Set((info.get(table) ?? []).map((row) => String(row.name)))] as const),
  )
  const keys = new Map(
    tables.map((table) => [table, keysOf(query(`PRAGMA foreign_key_list(${quote(table)})`), primaryOf)] as const),
  )
  return { tables, columns, keys: withLinks(columns, keys) }
}

/** A real table, not a full-text index or one of its shadow tables. */
export const isContent = (name: string, virtual: ReadonlySet<string>) =>
  !virtual.has(name) && ![...virtual].some((fts) => name.startsWith(`${fts}_`) && FTS_SHADOW.test(name))

/** The planning itself, pure over the schema read from the database. */
export const order = (
  tables: ReadonlyArray<string>,
  columns: ReadonlyMap<string, ReadonlySet<string>>,
  keys: ReadonlyMap<string, ReadonlyArray<ForeignKey>>,
  sessionTable = "session_v2",
): ReadonlyArray<Selector> => {
  const selected = new Map<string, Selector>()
  const reached: string[] = []
  // Which tables each table's rows are found through: it must be deleted before every one of them.
  const through = new Map<string, Set<string>>()
  const add = (selector: Selector, from?: string) => {
    if (from) through.set(selector.table, new Set([...(through.get(selector.table) ?? []), from]))
    const existing = selected.get(selector.table)
    if (existing) {
      // Rows reached two ways are the union of both.
      selected.set(selector.table, {
        table: selector.table,
        where: `(${existing.where}) OR (${selector.where})`,
        params: existing.params + selector.params,
      })
      return false
    }
    selected.set(selector.table, selector)
    reached.push(selector.table)
    return true
  }
  if (columns.get("project")?.has("id")) add({ table: "project", where: "id = ?", params: 1 })
  for (const table of tables)
    if (table !== "project" && columns.get(table)?.has("project_id")) add({ table, where: "project_id = ?", params: 1 })
  const sessions = selected.get(sessionTable)
  if (sessions)
    for (const table of tables)
      if (table !== sessionTable && columns.get(table)?.has("session_id"))
        add(
          {
            table,
            where: `session_id IN (SELECT id FROM ${quote(sessionTable)} WHERE ${sessions.where})`,
            params: sessions.params,
          },
          sessionTable,
        )
  // Follow foreign keys outward until nothing new is reached (bounded, so a cycle cannot loop).
  for (const _ of Array.from({ length: 6 })) {
    const grew = tables.flatMap((child) =>
      (keys.get(child) ?? []).flatMap((key) => {
        const parent = selected.get(key.parent)
        if (!parent || child === key.parent) return []
        const left = key.from.length === 1 ? quote(key.from[0]!) : `(${key.from.map(quote).join(", ")})`
        const where = `${left} IN (SELECT ${key.to.map(quote).join(", ")} FROM ${quote(key.parent)} WHERE ${parent.where})`
        const existing = selected.get(child)
        if (existing?.where.includes(where)) return []
        if (existing && existing.where.length > 20_000) return []
        return [add({ table: child, where, params: parent.params }, key.parent) || true]
      }),
    )
    if (grew.length === 0) break
  }
  // Children first: a table goes before every table its rows were found through (a cycle is cut, not followed).
  const depth = new Map<string, number>()
  const position = (table: string, visiting: ReadonlySet<string>): number => {
    const known = depth.get(table)
    if (known !== undefined) return known
    const parents = [...(through.get(table) ?? [])].filter((parent) => parent !== table && !visiting.has(parent))
    const next = new Set([...visiting, table])
    const value = parents.length === 0 ? 0 : 1 + Math.max(...parents.map((parent) => position(parent, next)))
    depth.set(table, value)
    return value
  }
  for (const table of reached) position(table, new Set())
  return reached
    .flatMap((table) => {
      const selector = selected.get(table)
      return selector ? [selector] : []
    })
    .toSorted((a, b) => (depth.get(b.table) ?? 0) - (depth.get(a.table) ?? 0))
}

/**
 * Everything a forget deletes, in order: first the rows that name the project's sessions and runs inside a text column (the
 * event log holds every prompt and answer again; memory scopes, stored values, issues and mission steps), then the plan
 * above, whose rows they are found by. An export leaves the first group out: it is this harness's own bookkeeping.
 */
export const forgetting = (schema: Schema): ReadonlyArray<Selector> => {
  const plan = order(schema.tables, schema.columns, schema.keys)
  const ids = (...owners: ReadonlyArray<string>) =>
    plan
      .filter((selector) => owners.includes(selector.table))
      .map((selector) => `SELECT id FROM ${quote(selector.table)} WHERE ${selector.where}`)
      .join(" UNION ")
  const trace = (table: string, column: string, owned: string, where: (owned: string) => string) =>
    owned && schema.columns.get(table)?.has(column)
      ? [{ table, where: where(owned), params: where(owned).split("?").length - 1 }]
      : []
  const all = ids("project", "session_v2", "orchestration_run")
  const work = ids("session_v2", "orchestration_run")
  const missions = ids("evolution_mission")
  const names = (column: string) => (owned: string) =>
    `EXISTS (SELECT 1 FROM (${owned}) AS owned WHERE instr(${column}, owned.id) > 0)`
  return [
    ...trace("event", "aggregate_id", all, (owned) => `aggregate_id IN (${owned})`),
    ...trace("event_sequence", "aggregate_id", all, (owned) => `aggregate_id IN (${owned})`),
    ...trace("memory_entry", "scope", all, (owned) => `substr(scope, instr(scope, ':') + 1) IN (${owned})`),
    ...trace("kv", "key", work, names("key")),
    ...trace("recovery_issue", "record_json", work, names("record_json")),
    ...trace("evolution_step", "mission_id", missions, (owned) => `mission_id IN (${owned})`),
    ...trace("evolution_verification", "mission_id", missions, (owned) => `mission_id IN (${owned})`),
    ...plan,
  ]
}

/** The project's own folders under the data directory: its snapshots, notes and shell output, and its sessions' handoffs. */
export const folders = (projectID: string, sessionIDs: ReadonlyArray<string>): ReadonlyArray<string> =>
  // An empty id, or one with a separator, would name a folder that is not the project's.
  /^[\w-]+$/.test(projectID)
    ? [
        ...["snapshot", "memory", "shell"].map((folder) => `${folder}/${projectID}`),
        ...sessionIDs
          .filter((id) => /^ses_\w+$/.test(id))
          .map((id) => `chains/${HarnessIdentity.ChainID.fromRoot(SessionID.make(id))}`),
      ]
    : []
