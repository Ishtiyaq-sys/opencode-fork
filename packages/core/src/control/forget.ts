export * as ControlForget from "./forget.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
import { type SQL, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import type { Control } from "@opencode/schema/control"
import { Database } from "../database/database.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { Session } from "../session.js"
import { EvolutionMissions } from "../evolution/mission.js"
import { ControlAudit } from "./audit.js"
import { ForgetPlan } from "./forget-plan.js"
import { BackupFiles } from "./backup-files.js"

/**
 * Forgetting a project (`§9.6`): every row that belongs to it, found from the schema itself rather than a list that can
 * fall behind (each table with a `project_id`, every table that references those rows by foreign key, and every table
 * keyed by one of its sessions), the full-text indexes built from them, and its files under the data directory. A
 * tombstone is kept so a restore or an import never brings the project back. Previewed first, confirmed by typing the
 * project's id, refused while the project still has a session working or an evolution mission open.
 */

export class RefusedError extends Schema.TaggedError<RefusedError>()("ControlForget.RefusedError", {
  reason: Schema.String,
}) {}

export interface Interface {
  readonly preview: (projectID: string) => Effect.Effect<Control.ForgetPreview>
  readonly forget: (input: Control.ForgetRequest) => Effect.Effect<Control.ForgetPreview, RefusedError>
  readonly tombstones: Effect.Effect<ReadonlyArray<Control.Tombstone>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlForget") {}

export const tombstoneFile = BackupFiles.tombstoneFile
export const readTombstones = BackupFiles.readTombstones

const writeTombstones = async (items: ReadonlyArray<Control.Tombstone>, file: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await fs.writeFile(`${file}.tmp`, JSON.stringify(items, null, 2), { mode: 0o600 })
  await fs.rename(`${file}.tmp`, file)
}

export const quote = ForgetPlan.quote
export type Selector = ForgetPlan.Selector
export const order = ForgetPlan.order

/** What the planner needs to read from a database: rows of a query, with every `?` bound to `value`. */
export type Query = (text: string, value?: string) => Effect.Effect<ReadonlyArray<Record<string, unknown>>>

/** The database's schema as the planner needs it, plus each table's primary key. */
export const readSchema = (query: Query) =>
  Effect.gen(function* () {
    const virtual = new Set(
      (yield* query(`SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'`)).map(
        (row) => String(row.name),
      ),
    )
    const tables = (yield* query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'`,
    ))
      .map((row) => String(row.name))
      .filter((name) => ForgetPlan.isContent(name, virtual))
    const info = new Map<string, ReadonlyArray<Record<string, unknown>>>()
    for (const table of tables) info.set(table, yield* query(`PRAGMA table_info(${quote(table)})`))
    const primary = new Map(
      tables.map(
        (table) =>
          [
            table,
            (info.get(table) ?? [])
              .filter((row) => Number(row.pk) > 0)
              .toSorted((a, b) => Number(a.pk) - Number(b.pk))
              .map((row) => String(row.name)),
          ] as const,
      ),
    )
    const columns = new Map(
      tables.map((table) => [table, new Set((info.get(table) ?? []).map((row) => String(row.name)))] as const),
    )
    const keys = new Map<string, ReadonlyArray<ForgetPlan.ForeignKey>>()
    for (const table of tables)
      keys.set(
        table,
        ForgetPlan.keysOf(
          yield* query(`PRAGMA foreign_key_list(${quote(table)})`),
          (parent) => primary.get(parent) ?? [],
        ),
      )
    return { tables, columns, keys: ForgetPlan.withLinks(columns, keys), primary }
  })

/** Every table and the rows of it that belong to the project, children before parents (the order to delete in). */
export const plan = (query: Query, sessionTable = "session_v2") =>
  readSchema(query).pipe(
    Effect.map((schema) => ForgetPlan.order(schema.tables, schema.columns, schema.keys, sessionTable)),
  )

/** The same, with the rows only a forget removes (the event log, memory scopes, stored values), in the order to delete in. */
const forgetting = (query: Query) => readSchema(query).pipe(Effect.map(ForgetPlan.forgetting))

/** The external-content full-text tables to rebuild once their content rows are gone. */
export const indexes = (query: Query) =>
  query(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%fts5%'`).pipe(
    Effect.map((rows) =>
      rows.flatMap((row) => {
        const match = /content\s*=\s*'([^']+)'/.exec(String(row.sql))
        return match ? [String(row.name)] : []
      }),
    ),
  )

/** SQL text with every `?` bound to `value` as a parameter (the generated clauses hold no other `?`). */
export const bind = (text: string, value?: string): SQL => {
  const parts = text.split("?")
  return sql.join(
    parts.flatMap((part, index) =>
      index < parts.length - 1 && value !== undefined ? [sql.raw(part), sql`${value}`] : [sql.raw(part)],
    ),
    sql.raw(""),
  )
}

export const makeLayer = (options: { readonly home?: () => string } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const global = yield* Global.Service
      const sessions = yield* Effect.serviceOption(Session.Service)
      const missions = yield* Effect.serviceOption(EvolutionMissions.Service)
      const audit = yield* Effect.serviceOption(ControlAudit.Service)
      const home = options.home ?? OrchestrationHome.dir
      const query: Query = (text, value) => db.all<Record<string, unknown>>(bind(text, value)).pipe(Effect.orDie)

      const sessionsOf = (projectID: string) =>
        query(`SELECT id FROM session_v2 WHERE project_id = ?`, projectID).pipe(Effect.map((rows) => rows.map((row) => String(row.id))))

      /** The project's own files: its folders under the data directory and the profile kept per directory of it. */
      const files = (projectID: string) =>
        Effect.gen(function* () {
          const directories = [
            ...(yield* query(`SELECT worktree AS directory FROM project WHERE id = ?`, projectID)),
            ...(yield* query(`SELECT directory FROM project_directory WHERE project_id = ?`, projectID).pipe(
              Effect.orElseSucceed(() => []),
            )),
          ].map((row) => String(row.directory))
          const profiles = directories.map((directory) =>
            path.join(
              global.data,
              "project-intel",
              `${createHash("sha256").update(directory).digest("hex").slice(0, 24)}.json`,
            ),
          )
          const folders = ForgetPlan.folders(projectID, yield* sessionsOf(projectID))
          return [...folders.map((folder) => path.join(global.data, folder)), ...profiles].filter((item) => existsSync(item))
        })

      /** Copies that hold the whole database: Stop-All checkpoints are removed with the project; the rest are named. */
      const kept = (projectID: string) =>
        Effect.promise(async () => {
          const out: string[] = []
          const releases = path.join(home(), "evolution", "releases")
          const checkpoints = (await fs.readdir(releases).catch(() => [] as string[])).filter((name) =>
            existsSync(path.join(releases, name, "pre-activation.db")),
          )
          if (checkpoints.length > 0)
            out.push(
              `${checkpoints.length} release checkpoint(s) hold the whole database from before each activation; they go when those releases are pruned`,
            )
          const backups = (await fs.readdir(path.join(home(), "backups")).catch(() => [] as string[])).length
          if (backups > 0)
            out.push(`${backups} backup(s) still hold it; a restore removes it again because of the tombstone`)
          const exports = path.join(home(), "exports")
          for (const name of await fs.readdir(exports).catch(() => [] as string[])) {
            const text = await fs.readFile(path.join(exports, name, "export.json"), "utf8").catch(() => "")
            if (text.includes(JSON.stringify(projectID)))
              out.push(`export ${name} holds it; delete that folder to remove it (an import never brings it back)`)
          }
          out.push("content-addressed blobs shared with other projects stay until nothing refers to them")
          out.push("saved tool outputs are not filed by project; they go when their retention ends")
          out.push("notes in the shared notes folder are not removed")
          return out
        })

      const preview = (projectID: string) =>
        Effect.gen(function* () {
          const selectors = yield* forgetting(query)
          const tables: Control.ForgetTable[] = []
          for (const selector of selectors) {
            const rows = Number(
              (yield* query(`SELECT count(*) AS n FROM ${quote(selector.table)} WHERE ${selector.where}`, projectID))[0]
                ?.n ?? 0,
            )
            if (rows > 0) tables.push({ table: selector.table, rows })
          }
          return {
            projectID,
            tables,
            files: yield* files(projectID),
            indexes: yield* indexes(query),
            kept: [...(yield* kept(projectID)), "Stop-All database checkpoints are removed with it"],
          } satisfies Control.ForgetPreview
        })

      const forget = (input: Control.ForgetRequest) =>
        Effect.gen(function* () {
          if (input.confirmation.trim() !== input.projectID)
            return yield* new RefusedError({ reason: "type the project's id exactly to forget it" })
          const before = yield* preview(input.projectID)
          if (Option.isSome(sessions)) {
            const active = new Set<string>(yield* sessions.value.active)
            const own = before.tables.some((item) => item.table === "session_v2")
              ? yield* sessionsOf(input.projectID)
              : []
            if (own.some((id) => active.has(id)))
              return yield* new RefusedError({ reason: "a session of this project is still working; stop it first" })
          }
          if (Option.isSome(missions)) {
            const open = (yield* missions.value.list({ projectID: input.projectID })).filter(
              (mission) => !["promoted", "cancelled", "failed", "quarantined"].includes(mission.status),
            )
            if (open.length > 0)
              return yield* new RefusedError({
                reason: `the project has ${open.length} open evolution mission(s); cancel them first`,
              })
          }
          const selectors = yield* forgetting(query)
          // One transaction: either every row goes, or none does.
          yield* db
            .transaction((tx) =>
              Effect.forEach(
                selectors,
                (selector) =>
                  tx.run(bind(`DELETE FROM ${quote(selector.table)} WHERE ${selector.where}`, input.projectID)),
                { discard: true },
              ),
            )
            .pipe(Effect.orDie)
          for (const name of yield* indexes(query))
            yield* db.run(sql.raw(`INSERT INTO ${quote(name)}(${quote(name)}) VALUES('rebuild')`)).pipe(Effect.ignore)
          yield* Effect.promise(() =>
            Promise.all(before.files.map((file) => fs.rm(file, { recursive: true, force: true }))),
          )
          // Stop-All checkpoints are whole-database copies kept only for a moment's safety: they go with the project.
          yield* Effect.promise(() =>
            fs.rm(path.join(home(), "control", "checkpoints"), { recursive: true, force: true }),
          )
          const rows = before.tables.reduce((sum, item) => sum + item.rows, 0)
          const file = tombstoneFile(home())
          yield* Effect.promise(async () =>
            writeTombstones(
              [
                ...(await readTombstones(file)).filter((item) => item.projectID !== input.projectID),
                { projectID: input.projectID, at: Date.now(), rows },
              ],
              file,
            ),
          )
          if (Option.isSome(audit))
            yield* audit.value
              .append(
                "project.forget",
                `${input.projectID}: ${rows} row(s) in ${before.tables.length} table(s), ${before.files.length} folder(s)`,
              )
              .pipe(Effect.ignoreCause)
          return before
        })

      return Service.of({ preview, forget, tombstones: Effect.promise(() => readTombstones(tombstoneFile(home()))) })
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Global.node, Session.node, EvolutionMissions.node, ControlAudit.node],
})
