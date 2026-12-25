export * as ControlHealth from "./health.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { parse, type ParseError } from "jsonc-parser"
import { sql } from "drizzle-orm"
import { Context, Effect, Layer, Option } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import type { Control } from "@opencode/schema/control"
import { Database } from "../database/database.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { HarnessFirewall } from "../harness/firewall.js"
import { ControlAudit } from "./audit.js"
import { ControlBackup } from "./backup.js"
import { BackupFiles } from "./backup-files.js"
import { ControlDatabaseCheck } from "./database-check.js"
import { ControlConnectivity } from "./connectivity.js"
import { ControlForget } from "./forget.js"
import { ControlHalt } from "./halt.js"
import { ControlStopAll } from "./stop-all.js"
import { ControlTransfer } from "./transfer.js"

/**
 * `§9.8`: one place that says whether the harness is in good order and what to do when it is not. The database's own
 * integrity and foreign-key checks, rows that point at rows that are gone (orphans, which repair can remove), half-done
 * imports, exports and restores, config files that no longer parse, the policy files, the audit chain, the backups and
 * their last rehearsal, the halt, and connectivity. Diagnostics gathers the same into a folder for an incident, with
 * secrets redacted from the logs it copies.
 */

export interface Interface {
  readonly health: Effect.Effect<Control.Health>
  readonly system: Effect.Effect<Control.System>
  readonly repair: (input: Control.RepairRequest) => Effect.Effect<Control.HealthItem>
  readonly diagnostics: Effect.Effect<Control.Diagnostics>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlHealth") {}

const SECRET =
  /((?:token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key)["'\s:=]+)([^\s"',}]+)|(Bearer\s+)\S+|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{16,}/gi

/** Log text with secret-looking values replaced. */
export const redactLog = (text: string) =>
  text.replace(SECRET, (match, head?: string, _value?: string, bearer?: string) =>
    head ? `${head}[redacted]` : bearer ? `${bearer}[redacted]` : "[redacted]",
  )

const DAY = 24 * 60 * 60 * 1000

const CHECKING = (area: string): Control.HealthItem => ({
  area,
  status: "ok",
  summary: "a large database is being checked in the background; look again in a minute",
  details: [],
})

export const makeLayer = (options: { readonly home?: () => string } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const global = yield* Global.Service
      const audit = yield* Effect.serviceOption(ControlAudit.Service)
      const backups = yield* Effect.serviceOption(ControlBackup.Service)
      const connectivity = yield* Effect.serviceOption(ControlConnectivity.Service)
      const transfer = yield* Effect.serviceOption(ControlTransfer.Service)
      const stops = yield* Effect.serviceOption(ControlStopAll.Service)
      const home = options.home ?? OrchestrationHome.dir
      const query = (text: string) =>
        db
          .all<Record<string, unknown>>(sql.raw(text))
          .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Record<string, unknown>>))

      const file = String((yield* query("PRAGMA database_list")).find((row) => row.name === "main")?.file ?? "")
      const checks = file === "" ? undefined : ControlDatabaseCheck.make({ file, folder: home })
      // An in-memory database is small, and no other connection can read it.
      const direct: Effect.Effect<ControlDatabaseCheck.Result> = Effect.gen(function* () {
        return {
          integrity: (yield* query("PRAGMA quick_check")).map((row) => String(Object.values(row)[0])),
          orphans: yield* query("PRAGMA foreign_key_check"),
        }
      })
      const known = checks ? Effect.promise(checks.known) : direct
      // After a removal the last answer is out of date, and what is removed must be what is there now.
      const fresh: Effect.Effect<ControlDatabaseCheck.Result> = checks ? Effect.promise(checks.fresh) : direct
      const orphans = fresh.pipe(Effect.map((result) => result.orphans))

      const database = Effect.gen(function* (): Effect.fn.Return<Control.HealthItem> {
        const found = yield* known
        if (!found) return CHECKING("database")
        const integrity = found.integrity
        const ok = integrity.length === 1 && integrity[0] === "ok"
        return {
          area: "database",
          status: ok ? "ok" : "problem",
          summary: ok
            ? "the database passes its own integrity check"
            : "the database fails its integrity check: restore the last good backup",
          details: ok ? [] : integrity.slice(0, 20),
        }
      })

      const orphanItem = Effect.gen(function* (): Effect.fn.Return<Control.HealthItem> {
        const found = yield* known
        return found ? describeOrphans(found.orphans) : CHECKING("orphans")
      })
      const describeOrphans = (rows: ReadonlyArray<Record<string, unknown>>): Control.HealthItem => ({
        area: "orphans",
        status: rows.length === 0 ? "ok" : "warning",
        summary:
          rows.length === 0
            ? "no row points at a row that is gone"
            : `${rows.length} row(s) point at rows that are gone; repair removes them`,
        details: rows
          .slice(0, 20)
          .map((row) => `${String(row.table)} row ${String(row.rowid)} → missing ${String(row.parent)}`),
      })

      const interrupted = Effect.gen(function* (): Effect.fn.Return<Control.HealthItem> {
        const found = Option.isSome(transfer) ? yield* transfer.value.interrupted : []
        const pending = yield* Effect.promise(() => BackupFiles.readPending(home()))
        const release = existsSync(path.join(home(), "evolution", "pending.json"))
        const details = [
          ...found.map((item) => `half-done: ${path.basename(path.dirname(item))}/${path.basename(item)}`),
          ...(pending ? [`a restore of ${pending.id} waits for the next start`] : []),
          ...(release ? ["a release waits for the next start to finish"] : []),
        ]
        return {
          area: "interrupted",
          status: found.length > 0 ? "warning" : "ok",
          summary:
            found.length > 0
              ? `${found.length} import, export or restore folder(s) left half-done; repair cleans them`
              : details.length > 0
                ? "work waits for the next start"
                : "nothing was left half-done",
          details,
        }
      })

      const config = Effect.promise(async (): Promise<Control.HealthItem> => {
        const names = (await fs.readdir(global.config).catch(() => [] as string[])).filter((name) =>
          /\.(json|jsonc)$/.test(name),
        )
        const broken: string[] = []
        for (const name of names) {
          const errors: ParseError[] = []
          parse(await fs.readFile(path.join(global.config, name), "utf8").catch(() => ""), errors, {
            allowTrailingComma: true,
          })
          if (errors.length > 0)
            broken.push(`${name}: ${errors.length} syntax error(s), first at offset ${errors[0]!.offset}`)
        }
        return {
          area: "config",
          status: broken.length === 0 ? "ok" : "problem",
          summary:
            broken.length === 0
              ? `${names.length} config file(s) read cleanly`
              : `${broken.length} config file(s) do not parse; the harness ignores what it cannot read`,
          details: broken,
        }
      })

      const policy = Effect.promise(async (): Promise<Control.HealthItem> => {
        const dir = home()
        const details: string[] = []
        const stat = await fs.stat(dir).catch(() => undefined)
        if (stat && process.platform !== "win32" && (stat.mode & 0o077) !== 0)
          details.push("the harness home can be read by other users: restrict it to its owner (chmod 700)")
        const policies = path.join(dir, "policies")
        for (const name of (await fs.readdir(policies).catch(() => [] as string[])).filter((item) =>
          item.endsWith(".json"),
        )) {
          const errors: ParseError[] = []
          parse(await fs.readFile(path.join(policies, name), "utf8"), errors)
          if (errors.length > 0) details.push(`policies/${name} does not parse, so it does not apply`)
        }
        return {
          area: "policy",
          status: details.length === 0 ? "ok" : "warning",
          summary:
            details.length === 0
              ? "the harness home and its policies are in order"
              : `${details.length} policy problem(s)`,
          details,
        }
      })

      const auditItem = Effect.gen(function* (): Effect.fn.Return<Control.HealthItem> {
        if (Option.isNone(audit))
          return { area: "audit", status: "warning", summary: "the audit log is not available here", details: [] }
        const result = yield* audit.value.verify
        return {
          area: "audit",
          status: result.ok ? "ok" : "problem",
          summary: result.ok
            ? `the audit log's ${result.entries} entr(ies) are intact`
            : `the audit log does not verify: ${result.problem ?? "unknown problem"}`,
          details: result.brokenAt ? [`first broken entry: ${result.brokenAt}`] : [],
        }
      })

      const backupItem = Effect.gen(function* (): Effect.fn.Return<Control.HealthItem> {
        if (Option.isNone(backups))
          return { area: "backups", status: "warning", summary: "backups are not available here", details: [] }
        const all = yield* backups.value.list
        const good = all.find((item) => item.status === "complete")
        const corrupt = all.filter((item) => item.status === "corrupt")
        const details = [
          ...corrupt.map((item) => `${item.id} failed verification`),
          ...(good?.rehearsal && !good.rehearsal.ok
            ? [`the last rehearsal of ${good.id} failed: ${good.rehearsal.details[0] ?? ""}`]
            : []),
          ...(good && !good.rehearsal ? [`${good.id} has not been rehearsed`] : []),
        ]
        const stale = !good || Date.now() - good.at > 2 * DAY
        return {
          area: "backups",
          status: !good || corrupt.length > 0 ? "problem" : stale || details.length > 0 ? "warning" : "ok",
          summary: !good
            ? "no complete backup exists: take one"
            : stale
              ? `the newest complete backup is ${Math.floor((Date.now() - good.at) / DAY)} day(s) old`
              : `the newest complete backup is from ${new Date(good.at).toLocaleString()}`,
          details,
        }
      })

      const haltItem = Effect.sync((): Control.HealthItem => {
        const state = ControlHalt.current()
        return {
          area: "halt",
          status: state.halted ? "warning" : "ok",
          summary: state.halted
            ? "background work is halted by Stop-All until you resume it"
            : "background work runs normally",
          details: state.halted && state.reason ? [state.reason] : [],
        }
      })

      const connectivityItem = Effect.gen(function* (): Effect.fn.Return<Control.HealthItem> {
        if (Option.isNone(connectivity))
          return { area: "connectivity", status: "warning", summary: "connectivity is not checked here", details: [] }
        const now = yield* connectivity.value.status
        const offline = !now.online || now.offlineMode
        return {
          area: "connectivity",
          status: offline ? "warning" : "ok",
          summary: offline ? (now.offlineMode ? "offline mode is on" : "the network does not answer") : "online",
          details: [
            ...now.blockers,
            ...(now.deferred.length > 0 ? [`${now.deferred.length} deferred network item(s) wait for you`] : []),
          ],
        }
      })

      const health = Effect.gen(function* () {
        const items = yield* Effect.all([
          database,
          orphanItem,
          interrupted,
          config,
          policy,
          auditItem,
          backupItem,
          haltItem,
          connectivityItem,
        ])
        return { at: Date.now(), items } satisfies Control.Health
      })

      const repair = (input: Control.RepairRequest) =>
        Effect.gen(function* () {
          if (input.area === "interrupted") {
            const cleaned = Option.isSome(transfer) ? yield* transfer.value.cleanInterrupted({ previews: true }) : []
            const after = yield* interrupted
            return { ...after, details: [...cleaned.map((item) => `removed ${path.basename(item)}`), ...after.details] }
          }
          // Orphans: only rows a declared foreign key says point at nothing, each removed by its rowid.
          const rows = yield* orphans
          const removed = { count: 0 }
          for (const row of rows) {
            const table = String(row.table)
            const rowid = Number(row.rowid)
            if (!Number.isInteger(rowid)) continue
            yield* db.run(sql.raw(`DELETE FROM ${ControlForget.quote(table)} WHERE rowid = ${rowid}`)).pipe(
              Effect.tap(() => Effect.sync(() => removed.count++)),
              Effect.ignore,
            )
          }
          if (Option.isSome(audit) && removed.count > 0)
            yield* audit.value
              .append("repair.orphans", `removed ${removed.count} row(s) that pointed at rows that are gone`)
              .pipe(Effect.ignoreCause)
          const after = describeOrphans(yield* orphans)
          return { ...after, details: [`removed ${removed.count} row(s)`, ...after.details] }
        })

      const diagnostics = Effect.gen(function* () {
        const report = yield* health
        const at = Date.now()
        const folder = path.join(home(), "diagnostics", `diag_${at.toString(36)}`)
        const files = yield* Effect.promise(async () => {
          await fs.mkdir(folder, { recursive: true, mode: 0o700 })
          const written: string[] = []
          const put = async (name: string, text: string) => {
            await fs.writeFile(path.join(folder, name), text, { mode: 0o600 })
            written.push(name)
          }
          await put("health.json", JSON.stringify(report, null, 2))
          await put(
            "system.json",
            JSON.stringify(
              {
                at,
                platform: process.platform,
                arch: process.arch,
                versions: process.versions,
                cpus: os.cpus().length,
                memory: { total: os.totalmem(), free: os.freemem() },
                uptime: os.uptime(),
              },
              null,
              2,
            ),
          )
          const logs = (await fs.readdir(global.log).catch(() => [] as string[]))
            .filter((name) => name.endsWith(".log"))
            .sort()
          for (const name of logs.slice(-3)) {
            const text = await fs.readFile(path.join(global.log, name), "utf8").catch(() => "")
            await put(`log-${name}`, redactLog(text.split("\n").slice(-2000).join("\n")))
          }
          const crash = await fs.readFile(path.join(home(), "crash.log"), "utf8").catch(() => "")
          if (crash) await put("crash.log", redactLog(crash.split("\n").slice(-500).join("\n")))
          return written
        })
        const extra: string[] = []
        if (Option.isSome(stops)) {
          const recent = yield* stops.value.reports({ limit: 5 })
          yield* Effect.promise(() =>
            fs.writeFile(path.join(folder, "stops.json"), JSON.stringify(recent, null, 2), { mode: 0o600 }),
          )
          extra.push("stops.json")
        }
        if (Option.isSome(audit)) {
          const entries = yield* audit.value.list({ limit: 200 })
          yield* Effect.promise(() =>
            fs.writeFile(path.join(folder, "audit.json"), JSON.stringify(entries, null, 2), { mode: 0o600 }),
          )
          extra.push("audit.json")
        }
        if (Option.isSome(audit))
          yield* audit.value.append("diagnostics", `collected into ${path.basename(folder)}`).pipe(Effect.ignoreCause)
        return { path: folder, at, files: [...files, ...extra] } satisfies Control.Diagnostics
      })

      const system = Effect.gen(function* () {
        const sandbox = yield* Effect.promise(() => HarnessFirewall.sandboxStatus())
        const denials = yield* Effect.sync(() => HarnessFirewall.recentDenials(50))
        const pages = yield* db
          .all<{
            readonly bytes: number
          }>(sql`SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()`)
          .pipe(Effect.orElseSucceed(() => []))
        const memory = process.memoryUsage()
        return {
          at: Date.now(),
          roots: HarnessFirewall.inventory().map((root) => ({
            category: root.category,
            label: HarnessFirewall.label(root.category),
            path: root.path,
            enforce: root.enforce ?? "both",
          })),
          denials: denials.recent,
          deniedTotal: denials.total,
          ...("problem" in denials && denials.problem ? { denialsProblem: denials.problem } : {}),
          grants: HarnessFirewall.activeGrants(),
          confinedSessions: HarnessFirewall.confinedCount(),
          sandbox,
          resources: {
            rssBytes: memory.rss,
            heapUsedBytes: memory.heapUsed,
            uptimeSeconds: Math.round(process.uptime()),
            ...(typeof pages[0]?.bytes === "number" ? { databaseBytes: pages[0].bytes } : {}),
            platform: `${process.platform} ${os.arch()}`,
          },
        } satisfies Control.System
      })

      return Service.of({ health, system, repair, diagnostics })
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [
    Database.node,
    Global.node,
    ControlAudit.node,
    ControlBackup.node,
    ControlConnectivity.node,
    ControlTransfer.node,
    ControlStopAll.node,
  ],
})
