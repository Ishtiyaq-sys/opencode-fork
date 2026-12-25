export * as ControlTransfer from "./transfer.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import type { Control } from "@opencode/schema/control"
import { Database } from "../database/database.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { ControlAudit } from "./audit.js"
import { ControlForget, readTombstones, tombstoneFile } from "./forget.js"
import { ForgetPlan } from "./forget-plan.js"

/**
 * Export and import (`§9.5`), full or by project and part. An export holds every row that belongs to the chosen
 * projects (found the same way forgetting finds them), as JSON with a content hash, plus the config files with secrets
 * redacted. An import is staged first: the archive is copied in, checked, and compared row by row with the live
 * database, so the person sees new rows and conflicts before anything changes; then it is applied in one transaction.
 * Rows of forgotten projects are never imported. A staging or export left by a crash is found and cleaned by repair.
 */

export class RefusedError extends Schema.TaggedError<RefusedError>()("ControlTransfer.RefusedError", {
  reason: Schema.String,
}) {}

export interface Interface {
  readonly exportData: (input: Control.ExportRequest) => Effect.Effect<Control.ExportInfo, RefusedError>
  readonly stage: (input: Control.ImportStageRequest) => Effect.Effect<Control.ImportPreview, RefusedError>
  readonly apply: (input: Control.ImportApplyRequest) => Effect.Effect<Control.ImportResult, RefusedError>
  /** Staging folders and exports a crash left half-done. */
  readonly interrupted: Effect.Effect<ReadonlyArray<string>>
  readonly cleanInterrupted: (input?: { readonly previews?: boolean }) => Effect.Effect<ReadonlyArray<string>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlTransfer") {}

/** Which tables each part takes, by name. The project rows themselves always go. */
export const PARTS: Readonly<Record<Exclude<Control.ExportPart, "config">, RegExp>> = {
  sessions: /^(session|instruction|job|change|codemode)/,
  memory: /^memory/,
  knowledge: /^knowledge/,
  learning: /^(learning|keel)/,
  artifacts: /^artifact/,
  automations: /^automation/,
}

const SECRET_KEY = /(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i

/** Config text with every value under a secret-looking key replaced (JSON or JSONC, line by line). */
export const redact = (text: string) =>
  text.replace(/("([^"\\]|\\.)*"\s*:\s*)("([^"\\]|\\.)*"|[^,\n{}[\]"]+)/g, (match, head: string, key: string) =>
    SECRET_KEY.test(head) ? `${head}"[redacted]"` : match,
  )

/** Tables never exported or imported: they hold secrets, credentials, grants or the database's own bookkeeping. */
export const SECRET_TABLES =
  /^(env_secret|credential|account|account_state|kv|permission|registry_hold|sqlite_sequence|__drizzle.*)$|secret|credential/i

const EXPORT_ID = /^exp_[a-z0-9]+_[a-z0-9]+$/
const CONFIG_NAME = /^[A-Za-z0-9._-]+\.(json|jsonc)$/

interface Archive {
  readonly version: 1
  readonly id: string
  readonly at: number
  readonly projects: ReadonlyArray<string>
  readonly parts: ReadonlyArray<string>
  readonly tables: Readonly<
    Record<string, { readonly columns: ReadonlyArray<string>; readonly rows: ReadonlyArray<ReadonlyArray<unknown>> }>
  >
  /** Insert order: parents before children. */
  readonly order: ReadonlyArray<string>
  /** Each redacted config file's SHA-256, by name. */
  readonly config: Readonly<Record<string, string>>
  readonly hash: string
}

const encode = (value: unknown): unknown =>
  value instanceof Uint8Array ? { $b64: Buffer.from(value).toString("base64") } : value
const decode = (value: unknown): unknown =>
  value &&
  typeof value === "object" &&
  "$b64" in value &&
  typeof (value as { readonly $b64: unknown }).$b64 === "string"
    ? Buffer.from((value as { readonly $b64: string }).$b64, "base64")
    : value

const sorted = (record: Readonly<Record<string, unknown>>) =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))
/** Covers everything an import acts on: the id, the projects, the parts, every row and every config file. */
const hashOf = (archive: Omit<Archive, "hash">) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        archive.version,
        archive.id,
        archive.at,
        archive.projects,
        archive.parts,
        archive.order,
        sorted(archive.tables),
        sorted(archive.config ?? {}),
      ]),
    )
    .digest("hex")
const sha = (text: string | Uint8Array) => createHash("sha256").update(text).digest("hex")

export const makeLayer = (options: { readonly home?: () => string } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const global = yield* Global.Service
      const audit = yield* Effect.serviceOption(ControlAudit.Service)
      const home = options.home ?? OrchestrationHome.dir
      const exportsDir = () => path.join(home(), "exports")
      const stagingDir = () => path.join(home(), "control", "import-staging")
      const record = (action: string, detail: string) =>
        Option.isSome(audit) ? audit.value.append(action, detail).pipe(Effect.ignoreCause) : Effect.void
      const query: ControlForget.Query = (text, value) =>
        db.all<Record<string, unknown>>(ControlForget.bind(text, value)).pipe(Effect.orDie)
      const keyColumns = (table: string) =>
        query(`PRAGMA table_info(${ControlForget.quote(table)})`).pipe(
          Effect.map((rows) => ({
            all: rows.map((row) => String(row.name)),
            primary: rows
              .filter((row) => Number(row.pk) > 0)
              .toSorted((a, b) => Number(a.pk) - Number(b.pk))
              .map((row) => String(row.name)),
          })),
        )

      const exportData = (input: Control.ExportRequest) =>
        Effect.gen(function* () {
          const projects =
            input.projects && input.projects.length > 0
              ? [...input.projects]
              : (yield* query(`SELECT id FROM project`)).map((row) => String(row.id))
          const tombstones = new Set(
            (yield* Effect.promise(() => readTombstones(tombstoneFile(home())))).map((item) => item.projectID),
          )
          const chosen = projects.filter((item) => !tombstones.has(item))
          if (chosen.length === 0) return yield* new RefusedError({ reason: "no project to export" })
          const parts =
            input.parts && input.parts.length > 0
              ? [...input.parts]
              : (["sessions", "memory", "knowledge", "learning", "artifacts", "automations", "config"] as const)
          // A full export (no parts named) takes every table that belongs to the projects, whatever its name.
          const full = !input.parts || input.parts.length === 0
          const selectors = (yield* ControlForget.plan(query)).filter(
            (selector) =>
              !SECRET_TABLES.test(selector.table) &&
              (full ||
                selector.table === "project" ||
                parts.some((part) => part !== "config" && PARTS[part].test(selector.table))),
          )
          const tables: Record<string, { columns: string[]; rows: unknown[][] }> = {}
          for (const selector of selectors) {
            const columns = (yield* keyColumns(selector.table)).all
            const rows: unknown[][] = []
            for (const project of chosen)
              for (const row of yield* query(
                `SELECT * FROM ${ControlForget.quote(selector.table)} WHERE ${selector.where}`,
                project,
              ))
                rows.push(columns.map((column) => encode(row[column])))
            if (rows.length > 0) tables[selector.table] = { columns, rows }
          }
          const id = `exp_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`
          const order = [...selectors]
            .reverse()
            .map((item) => item.table)
            .filter((table) => tables[table])
          const partial = path.join(exportsDir(), `${id}.partial`)
          const files = yield* Effect.promise(async () => {
            await fs.mkdir(partial, { recursive: true, mode: 0o700 })
            const config: Record<string, string> = {}
            if (parts.includes("config") && existsSync(global.config))
              for (const name of await fs.readdir(global.config)) {
                const stat = await fs.lstat(path.join(global.config, name))
                if (!CONFIG_NAME.test(name) || !stat.isFile()) continue
                const text = redact(await fs.readFile(path.join(global.config, name), "utf8"))
                await fs.mkdir(path.join(partial, "config"), { recursive: true, mode: 0o700 })
                await fs.writeFile(path.join(partial, "config", name), text, { mode: 0o600 })
                config[name] = sha(text)
              }
            const draft = {
              version: 1 as const,
              id,
              at: Date.now(),
              projects: chosen,
              parts: [...parts],
              tables,
              order,
              config,
            }
            await fs.writeFile(path.join(partial, "export.json"), JSON.stringify({ ...draft, hash: hashOf(draft) }), {
              mode: 0o600,
            })
            // Renamed into place last: a folder without the `.partial` suffix is always complete.
            await fs.rename(partial, path.join(exportsDir(), id))
            return Object.keys(config).length
          })
          const rows = Object.values(tables).reduce((sum, item) => sum + item.rows.length, 0)
          yield* record("export", `${id}: ${chosen.length} project(s), ${rows} row(s), parts ${parts.join(", ")}`)
          return {
            id,
            path: path.join(exportsDir(), id),
            at: Date.now(),
            projects: chosen,
            parts: [...parts],
            rows,
            files,
          } satisfies Control.ExportInfo
        })

      const readArchive = (folder: string) =>
        Effect.promise(async () => {
          const text = await fs.readFile(path.join(folder, "export.json"), "utf8").catch(() => undefined)
          if (!text) return undefined
          // An archive that does not parse is refused by the caller.
          try {
            return JSON.parse(text) as Archive
          } catch {
            return undefined
          }
        })

      /** An archive this harness can trust as far as its own checks go: a known id, a matching hash and config files. */
      const checked = (folder: string) =>
        Effect.gen(function* () {
          const archive = yield* readArchive(folder)
          if (!archive || archive.version !== 1 || typeof archive.id !== "string" || !EXPORT_ID.test(archive.id))
            return "that folder holds no export this harness can read" as const
          const { hash, ...body } = archive
          if (hashOf(body) !== hash)
            return "the export's content does not match its hash: it was changed or damaged" as const
          for (const [name, expected] of Object.entries(archive.config ?? {})) {
            const file = path.join(folder, "config", name)
            const stat = yield* Effect.promise(() => fs.lstat(file).catch(() => undefined))
            if (!CONFIG_NAME.test(name) || !stat?.isFile())
              return "the export's config files are not plain files it lists" as const
            if (sha(yield* Effect.promise(() => fs.readFile(file))) !== expected)
              return "the export's content does not match its hash: it was changed or damaged" as const
          }
          return archive
        })

      /**
       * The rows of an archive that may be imported: only tables that belong to projects (as forgetting finds them),
       * never secret tables, and only rows that tie back to the archive's own projects (by project, by one of their
       * sessions, or through a parent row already accepted or already here). Parents come before children.
       */
      const admit = (archive: Archive) =>
        Effect.gen(function* () {
          const tombstones = new Set(
            (yield* Effect.promise(() => readTombstones(tombstoneFile(home())))).map((item) => item.projectID),
          )
          const projects = new Set(archive.projects.filter((item) => !tombstones.has(item)))
          const schema = yield* ControlForget.readSchema(query)
          const selectors = ForgetPlan.order(schema.tables, schema.columns, schema.keys)
          const allowed = new Map(
            selectors.filter((item) => !SECRET_TABLES.test(item.table)).map((item) => [item.table, item] as const),
          )
          const problems: string[] = []
          const accepted = new Map<string, Array<Record<string, unknown>>>()
          const tuple = (values: Record<string, unknown>, columns: ReadonlyArray<string>) =>
            JSON.stringify(columns.map((column) => encode(values[column] ?? null)))
          const known = new Map<string, Set<string>>()
          const acceptedKeys = (table: string, columns: ReadonlyArray<string>) => {
            const id = `${table}|${columns.join(",")}`
            const cached = known.get(id)
            if (cached) return cached
            const set = new Set((accepted.get(table) ?? []).map((row) => tuple(row, columns)))
            known.set(id, set)
            return set
          }
          const liveOwned = (table: string, columns: ReadonlyArray<string>, values: ReadonlyArray<unknown>) =>
            Effect.gen(function* () {
              const parent = allowed.get(table)
              if (!parent) return false
              for (const project of projects) {
                const match = columns
                  .map((column, index) => `${ControlForget.quote(column)} = ${sqlLiteral(values[index])}`)
                  .join(" AND ")
                if (
                  (yield* query(
                    `SELECT 1 AS n FROM ${ControlForget.quote(table)} WHERE (${match}) AND (${parent.where}) LIMIT 1`,
                    project,
                  )).length > 0
                )
                  return true
              }
              return false
            })
          for (const selector of [...selectors].reverse()) {
            const table = selector.table
            const data = archive.tables[table]
            if (!data) continue
            if (!allowed.has(table)) {
              problems.push(`${table}: not imported (it holds secrets or does not belong to a project here)`)
              continue
            }
            const columns = schema.columns.get(table) ?? new Set<string>()
            const rows: Array<Record<string, unknown>> = []
            for (const row of data.rows) {
              const values = Object.fromEntries(
                data.columns
                  .filter((column) => columns.has(column))
                  .map((column) => [column, decode(row[data.columns.indexOf(column)])]),
              )
              const owned = yield* Effect.gen(function* () {
                if (table === "project") return typeof values.id === "string" && projects.has(values.id)
                if (columns.has("project_id"))
                  return typeof values.project_id === "string" && projects.has(values.project_id)
                if (columns.has("session_id") && typeof values.session_id === "string") {
                  if (acceptedKeys("session_v2", ["id"]).has(tuple(values, ["session_id"]))) return true
                  if (yield* liveOwned("session_v2", ["id"], [values.session_id])) return true
                }
                for (const key of schema.keys.get(table) ?? []) {
                  if (!allowed.has(key.parent)) continue
                  const wanted = JSON.stringify(key.from.map((column) => encode(values[column] ?? null)))
                  if (acceptedKeys(key.parent, key.to).has(wanted)) return true
                  if (
                    yield* liveOwned(
                      key.parent,
                      key.to,
                      key.from.map((column) => values[column]),
                    )
                  )
                    return true
                }
                return false
              })
              if (owned) rows.push(values)
            }
            if (rows.length < data.rows.length)
              problems.push(
                `${table}: ${data.rows.length - rows.length} row(s) left out (they belong to no exported project, or to a forgotten one)`,
              )
            accepted.set(table, rows)
            for (const id of [...known.keys()].filter((item) => item.startsWith(`${table}|`))) known.delete(id)
          }
          return {
            accepted,
            problems,
            primary: schema.primary,
            columns: schema.columns,
            tombstoned: archive.projects.filter((item) => tombstones.has(item)),
            order: [...selectors].reverse().map((item) => item.table),
          }
        })

      const whereKey = (primary: ReadonlyArray<string>, values: Record<string, unknown>) =>
        primary.map((column) => `${ControlForget.quote(column)} = ${sqlLiteral(values[column])}`).join(" AND ")

      const stage = (input: Control.ImportStageRequest) =>
        Effect.gen(function* () {
          const source = path.resolve(input.path)
          const archive = yield* checked(source)
          if (typeof archive === "string") return yield* new RefusedError({ reason: archive })
          const staging = path.join(stagingDir(), `imp_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`)
          yield* Effect.promise(async () => {
            await fs.mkdir(staging, { recursive: true, mode: 0o700 })
            await fs.writeFile(path.join(staging, "in-progress"), String(Date.now()))
            // Copied without following links: what is staged is what was checked.
            await fs.cp(source, path.join(staging, "archive"), {
              recursive: true,
              dereference: false,
              verbatimSymlinks: true,
            })
          })
          const restaged = yield* checked(path.join(staging, "archive"))
          if (typeof restaged === "string") return yield* new RefusedError({ reason: restaged })
          const plan = yield* admit(restaged)
          const conflicts: Control.ImportConflict[] = []
          const state = { newRows: 0 }
          for (const table of plan.order) {
            const primary = plan.primary.get(table) ?? []
            for (const values of plan.accepted.get(table) ?? []) {
              if (primary.length === 0) {
                state.newRows++
                continue
              }
              const existing = (yield* query(
                `SELECT * FROM ${ControlForget.quote(table)} WHERE ${whereKey(primary, values)} LIMIT 1`,
              ))[0]
              if (!existing) {
                state.newRows++
                continue
              }
              const same = Object.keys(values).every(
                (column) => JSON.stringify(encode(existing[column])) === JSON.stringify(encode(values[column])),
              )
              conflicts.push({
                table,
                key: primary.map((column) => String(values[column])).join("/"),
                kind: same ? "same" : "different",
              })
            }
          }
          const preview: Control.ImportPreview = {
            staging: path.basename(staging),
            projects: [...restaged.projects],
            newRows: state.newRows,
            conflicts: conflicts.slice(0, 500),
            tombstoned: plan.tombstoned,
            problems: plan.problems,
          }
          yield* Effect.promise(() => fs.writeFile(path.join(staging, "preview.json"), JSON.stringify(preview)))
          return preview
        })

      const apply = (input: Control.ImportApplyRequest) =>
        Effect.gen(function* () {
          if (!/^imp_[a-z0-9]+_[a-z0-9]+$/.test(input.staging))
            return yield* new RefusedError({ reason: "unknown staging" })
          const staging = path.join(stagingDir(), input.staging)
          const archive = yield* checked(path.join(staging, "archive"))
          if (typeof archive === "string")
            return yield* new RefusedError({ reason: "the staged export is missing or changed; stage it again" })
          const plan = yield* admit(archive)
          const counts = { inserted: 0, replaced: 0, skipped: 0 }
          const statements: Array<{ readonly text: string; readonly kind: "inserted" | "replaced" }> = []
          for (const table of plan.order) {
            const primary = plan.primary.get(table) ?? []
            for (const values of plan.accepted.get(table) ?? []) {
              const exists =
                primary.length > 0 &&
                (yield* query(
                  `SELECT 1 AS n FROM ${ControlForget.quote(table)} WHERE ${whereKey(primary, values)} LIMIT 1`,
                )).length > 0
              // A row with no primary key cannot be matched, so it is only added when nothing like it is replaced.
              if (exists && input.onConflict === "skip") {
                counts.skipped++
                continue
              }
              const columns = Object.keys(values)
              const insert = `INSERT INTO ${ControlForget.quote(table)} (${columns.map(ControlForget.quote).join(", ")}) VALUES (${columns.map((column) => sqlLiteral(values[column])).join(", ")})`
              const updates = columns.filter((column) => !primary.includes(column))
              // An upsert, never INSERT OR REPLACE: a replace deletes the row first, and its cascades would take local rows with it.
              const text = exists
                ? updates.length > 0
                  ? `${insert} ON CONFLICT (${primary.map(ControlForget.quote).join(", ")}) DO UPDATE SET ${updates.map((column) => `${ControlForget.quote(column)} = excluded.${ControlForget.quote(column)}`).join(", ")}`
                  : `${insert} ON CONFLICT DO NOTHING`
                : insert
              statements.push({ text, kind: exists ? "replaced" : "inserted" })
            }
          }
          // One transaction: an import that fails part-way leaves the database as it was.
          yield* db
            .transaction((tx) => Effect.forEach(statements, (item) => tx.run(sql.raw(item.text)), { discard: true }))
            .pipe(
              Effect.mapError(
                () => new RefusedError({ reason: "the import did not apply; the database is unchanged" }),
              ),
            )
          for (const item of statements) counts[item.kind]++
          for (const name of yield* ControlForget.indexes(query))
            yield* db
              .run(sql.raw(`INSERT INTO ${ControlForget.quote(name)}(${ControlForget.quote(name)}) VALUES('rebuild')`))
              .pipe(Effect.ignore)
          const files = yield* Effect.promise(async () => {
            // Config files are offered, never overwritten: each goes beside the live one to compare.
            const names = Object.keys(archive.config ?? {}).filter((name) => CONFIG_NAME.test(name))
            await fs.mkdir(global.config, { recursive: true })
            for (const name of names)
              await fs.copyFile(
                path.join(staging, "archive", "config", path.basename(name)),
                path.join(global.config, `${path.basename(name)}.imported-${archive.id}`),
              )
            await fs.rm(staging, { recursive: true, force: true })
            return names.length
          })
          yield* record(
            "import",
            `${archive.id}: ${counts.inserted} inserted, ${counts.replaced} updated, ${counts.skipped} skipped, ${files} config file(s) placed beside the live ones`,
          )
          return { ...counts, files } satisfies Control.ImportResult
        })

      const interrupted = Effect.promise(async () => {
        const staged = (await fs.readdir(stagingDir()).catch(() => [] as string[])).map((name) =>
          path.join(stagingDir(), name),
        )
        const exports = (await fs.readdir(exportsDir()).catch(() => [] as string[]))
          .filter((name) => name.endsWith(".partial"))
          .map((name) => path.join(exportsDir(), name))
        const restore = path.join(home(), "control", "restore-staging")
        const restores = (await fs.readdir(restore).catch(() => [] as string[])).map((name) => path.join(restore, name))
        return [...staged.filter((item) => existsSync(path.join(item, "in-progress"))), ...exports, ...restores]
      })

      const cleanInterrupted = Effect.fn("ControlTransfer.cleanInterrupted")(function* (input?: { readonly previews?: boolean }) {
        const found = yield* interrupted
        // An unapplied import preview is kept for a day so the person can apply it, unless they asked to remove it.
        const stale = yield* Effect.promise(async () => {
          const out: string[] = []
          for (const item of found) {
            // Import staging records when it started; an export's .partial folder and a restore staging folder do not, so
            // their last change stands in (a folder still being written keeps changing).
            const recorded = Number(await fs.readFile(path.join(item, "in-progress"), "utf8").catch(() => "0"))
            const started =
              recorded > 0
                ? recorded
                : await fs.stat(item).then(
                    (info) => info.mtimeMs,
                    () => Date.now(),
                  )
            // Anything started in the last ten minutes may still be being written (an export or a restore under way).
            if (Date.now() - started < 10 * 60 * 1000) continue
            if (input?.previews || !item.includes("import-staging") || Date.now() - started > 24 * 60 * 60 * 1000) out.push(item)
          }
          return out
        })
        yield* Effect.promise(() => Promise.all(stale.map((item) => fs.rm(item, { recursive: true, force: true }))))
        if (stale.length > 0)
          yield* record("repair.interrupted", `removed ${stale.length} half-done import, export or restore folder(s)`)
        return stale
      })

      return Service.of({ exportData, stage, apply, interrupted, cleanInterrupted })
    }),
  )

/** A value as a SQLite literal: strings quoted, blobs as hex, null and numbers as they are. */
export const sqlLiteral = (value: unknown): string => {
  if (value === null || value === undefined) return "NULL"
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL"
  if (typeof value === "bigint") return value.toString()
  if (typeof value === "boolean") return value ? "1" : "0"
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString("hex")}'`
  const decoded = decode(value)
  if (decoded instanceof Uint8Array) return `X'${Buffer.from(decoded).toString("hex")}'`
  return `'${String(typeof value === "object" ? JSON.stringify(value) : value).replaceAll("'", "''")}'`
}

export const layer = makeLayer()

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Global.node, ControlAudit.node] })
