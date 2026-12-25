export * as ControlBackup from "./backup.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Control } from "@opencode/schema/control"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { ControlAudit } from "./audit.js"
import { BackupFiles } from "./backup-files.js"
import { readTombstones, tombstoneFile } from "./forget.js"
import { ControlHalt } from "./halt.js"

/**
 * Backups (`§9.4`): manual and nightly, of the consistent database, config, knowledge, learned memory, artifacts,
 * skills, release manifests and the extension inventory, each file encrypted and the whole sealed. A backup runs as a
 * durable `backup` operation, so the scheduler keeps it behind interactive work and it can be cancelled. `verify`
 * re-reads every file, `rehearse` restores into an isolated folder and checks the database there, and retention keeps the
 * newest few of each kind. A restore is confirmed by typing the backup's id and applied at the next start.
 */

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("ControlBackup.NotFoundError", {
  id: Schema.String,
}) {}
export class RefusedError extends Schema.TaggedError<RefusedError>()("ControlBackup.RefusedError", {
  reason: Schema.String,
}) {}

export interface Interface {
  readonly create: (input?: Control.BackupRequest) => Effect.Effect<Control.BackupInfo, RefusedError>
  readonly list: Effect.Effect<ReadonlyArray<Control.BackupInfo>>
  readonly get: (id: string) => Effect.Effect<Control.BackupInfo, NotFoundError>
  readonly verify: (id: string) => Effect.Effect<Control.BackupInfo, NotFoundError>
  readonly rehearse: (id: string) => Effect.Effect<Control.BackupInfo, NotFoundError>
  readonly restorePreview: (id: string) => Effect.Effect<Control.RestorePlan, NotFoundError>
  readonly restore: (input: Control.RestoreRequest) => Effect.Effect<Control.RestorePlan, NotFoundError | RefusedError>
  /** Takes the nightly backup when the last good one is a day old or more. */
  readonly nightly: Effect.Effect<Control.BackupInfo | undefined>
  /** The outcome of the last restore applied at start, recorded once into the audit log. */
  readonly lastRestore: Effect.Effect<BackupFiles.Applied | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlBackup") {}

export const RETAIN: Readonly<Record<Control.BackupKind, number>> = { manual: 10, nightly: 7, pre_restore: 3 }
const DAY = 24 * 60 * 60 * 1000
const ID = /^bkp_[a-z0-9]+_[a-z0-9_]+$/

interface Status {
  readonly status: Control.BackupStatus
  readonly bytes?: number
  readonly problems?: ReadonlyArray<string>
  readonly verifiedAt?: number
  readonly rehearsal?: Control.Rehearsal
}

export interface Options {
  readonly home?: () => string
}

export const makeLayer = (options: Options = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const global = yield* Global.Service
      const bus = yield* Bus.Service
      const scheduler = yield* Effect.serviceOption(RuntimeScheduler.Service)
      const audit = yield* Effect.serviceOption(ControlAudit.Service)
      const home = options.home ?? OrchestrationHome.dir
      const backupsDir = () => path.join(home(), "backups")
      const folderOf = (id: string) => path.join(backupsDir(), id)
      const record = (action: string, detail: string) =>
        Option.isSome(audit) ? audit.value.append(action, detail).pipe(Effect.ignoreCause) : Effect.void

      const databaseFile = db.all<{ readonly file: string }>(sql`PRAGMA database_list`).pipe(
        Effect.map((rows) => rows.find((item) => item.file)?.file || undefined),
        Effect.orElseSucceed(() => undefined),
      )
      const places = Effect.gen(function* () {
        const database = yield* databaseFile
        return {
          home: home(),
          data: global.data,
          config: global.config,
          ...(database ? { database } : {}),
        } satisfies BackupFiles.Places
      })

      const readStatus = (id: string) =>
        Effect.promise(() =>
          fs.readFile(path.join(folderOf(id), "status.json"), "utf8").then(
            (text) => JSON.parse(text) as Status,
            () => undefined,
          ),
        )
      const writeStatus = (id: string, status: Status) =>
        Effect.promise(async () => {
          const file = path.join(folderOf(id), "status.json")
          await fs.writeFile(`${file}.tmp`, JSON.stringify(status), { mode: 0o600 })
          await fs.rename(`${file}.tmp`, file)
        })

      const infoOf = (id: string) =>
        Effect.gen(function* () {
          const manifest = yield* Effect.promise(() => BackupFiles.readManifest(folderOf(id)))
          const status = yield* readStatus(id)
          if (!manifest && !status) return undefined
          const at = manifest?.at ?? Number.parseInt(id.split("_")[1] ?? "0", 36)
          const kind: Control.BackupKind =
            manifest?.kind ??
            (id.endsWith("_pre_restore") ? "pre_restore" : id.endsWith("_nightly") ? "nightly" : "manual")
          const info: Control.BackupInfo = {
            id,
            kind,
            status: status?.status ?? (manifest ? "complete" : "failed"),
            at,
            files: manifest ? Object.keys(manifest.files).length : 0,
            bytes: status?.bytes ?? 0,
            encrypted: true as const,
            parts: manifest ? BackupFiles.logicalParts(manifest.parts) : [],
            ...(status?.verifiedAt ? { verifiedAt: status.verifiedAt } : {}),
            ...(status?.rehearsal ? { rehearsal: status.rehearsal } : {}),
            problems: [...(status?.problems ?? [])],
          }
          return info
        })

      const list = Effect.gen(function* () {
        const names = (yield* Effect.promise(() => fs.readdir(backupsDir()).catch(() => [] as string[]))).filter(
          (name) => ID.test(name),
        )
        const infos = yield* Effect.forEach(names, infoOf)
        return infos.flatMap((item) => (item ? [item] : [])).toSorted((a, b) => b.at - a.at)
      })

      const get = (id: string) =>
        Effect.gen(function* () {
          if (!ID.test(id)) return yield* new NotFoundError({ id })
          const info = yield* infoOf(id)
          if (!info) return yield* new NotFoundError({ id })
          return info
        })

      const publish = (id: string, status: Control.BackupStatus) =>
        bus.publish(Control.Event.BackupChanged, { backupID: id, status }).pipe(Effect.ignore)

      /** Keeps the newest few complete backups of each kind; failed and cancelled folders go once a newer one exists. */
      const retain = Effect.gen(function* () {
        const pending = yield* Effect.promise(() => BackupFiles.readPending(home()))
        // The backup a pending restore names is never removed before the restore runs.
        const all = (yield* list).filter((item) => item.id !== pending?.id)
        for (const kind of Object.keys(RETAIN) as Control.BackupKind[]) {
          const good = all.filter((item) => item.kind === kind && item.status === "complete")
          const drop = [
            ...good.slice(RETAIN[kind]),
            ...all.filter(
              (item) =>
                item.kind === kind &&
                item.status !== "complete" &&
                item.status !== "running" &&
                good[0] &&
                item.at < good[0].at,
            ),
          ]
          yield* Effect.promise(() =>
            Promise.all(drop.map((item) => fs.rm(folderOf(item.id), { recursive: true, force: true }))),
          )
        }
      })

      const build = (kind: Control.BackupKind, cancelled: () => boolean) =>
        Effect.gen(function* () {
          const id = `bkp_${Date.now().toString(36)}_${kind === "manual" ? randomUUID().slice(0, 6) : kind}`
          const folder = folderOf(id)
          yield* Effect.promise(() => fs.mkdir(folder, { recursive: true, mode: 0o700 }))
          yield* writeStatus(id, { status: "running" })
          yield* publish(id, "running")
          const where = yield* places
          const scratch = yield* Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "oc-backup-")))
          const copy = path.join(scratch, BackupFiles.DATABASE_FILE)
          const outcome = yield* Effect.promise(async () => {
            if (where.database && existsSync(where.database)) await BackupFiles.copyDatabase(where.database, copy)
            const key = await BackupFiles.loadKey(where.home)
            return BackupFiles.write({
              folder,
              id,
              kind,
              key,
              sources: BackupFiles.placesOf(where, existsSync(copy) ? copy : undefined),
              cancelled,
            })
          }).pipe(
            Effect.onInterrupt(() =>
              writeStatus(id, { status: "cancelled" }).pipe(
                Effect.andThen(
                  Effect.promise(() => fs.rm(path.join(folder, "data"), { recursive: true, force: true })),
                ),
              ),
            ),
            Effect.ensuring(Effect.promise(() => fs.rm(scratch, { recursive: true, force: true }))),
            Effect.catchCause((cause) => Effect.succeed({ failed: String(cause).slice(0, 500) } as const)),
          )
          if (outcome === "cancelled") {
            yield* writeStatus(id, { status: "cancelled" })
            yield* Effect.promise(() => fs.rm(path.join(folder, "data"), { recursive: true, force: true }))
            yield* publish(id, "cancelled")
            return id
          }
          if ("failed" in outcome) {
            yield* writeStatus(id, { status: "failed", problems: [outcome.failed] })
            yield* publish(id, "failed")
            return id
          }
          yield* writeStatus(id, { status: "complete", bytes: outcome.bytes, problems: [...outcome.skipped] })
          yield* publish(id, "complete")
          yield* record(
            `backup.${kind}`,
            `${id}: ${Object.keys(outcome.manifest.files).length} file(s), ${outcome.bytes} byte(s)`,
          )
          yield* retain
          return id
        })

      const create = (input?: Control.BackupRequest) =>
        Effect.gen(function* () {
          const kind = input?.kind ?? "manual"
          if (kind === "pre_restore")
            return yield* new RefusedError({ reason: "a safety backup is taken by the restore itself" })
          const flag = { cancelled: false }
          const body = build(kind, () => flag.cancelled).pipe(
            Effect.onInterrupt(() => Effect.sync(() => (flag.cancelled = true))),
          )
          // A halt holds background work, but a backup the person asks for runs at once: it is often why they stopped.
          const id =
            Option.isSome(scheduler) && !ControlHalt.halted()
              ? yield* scheduler.value
                  // One the person asked for is their foreground work: it must not wait behind a running chat.
                  .run({ class: kind === "manual" ? "foreground" : "backup", label: `${kind} backup` }, () => body)
                  .pipe(Effect.catchTag("RuntimeScheduler.QueueFullError", () => body))
              : yield* body
          return yield* get(id).pipe(Effect.orDie)
        })

      const key = Effect.promise(() => BackupFiles.loadKey(home()))

      const verify = (id: string) =>
        Effect.gen(function* () {
          yield* get(id)
          const result = yield* Effect.promise(async () =>
            BackupFiles.verify(folderOf(id), await BackupFiles.loadKey(home())),
          )
          const status = yield* readStatus(id)
          yield* writeStatus(id, {
            ...status,
            status:
              result.problems.length > 0
                ? "corrupt"
                : status?.status === "corrupt"
                  ? "complete"
                  : (status?.status ?? "complete"),
            verifiedAt: Date.now(),
            problems: result.problems,
          })
          if (result.problems.length > 0) yield* publish(id, "corrupt")
          return yield* get(id)
        })

      const rehearse = (id: string) =>
        Effect.gen(function* () {
          yield* get(id)
          const secret = yield* key
          // Isolated: a fresh temporary folder, never the live data, removed afterwards whatever happens.
          const rehearsal = yield* Effect.acquireUseRelease(
            Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "oc-rehearsal-"))),
            (target) =>
              Effect.promise(async (): Promise<Control.Rehearsal> => {
                const extracted = await BackupFiles.extract(folderOf(id), secret, target)
                if (!extracted.manifest || extracted.problems.length > 0)
                  return { ok: false, at: Date.now(), details: extracted.problems }
                const details: string[] = [
                  `${Object.keys(extracted.manifest.files).length} file(s) decrypted and matched their hashes`,
                ]
                const database = path.join(target, "database", BackupFiles.DATABASE_FILE)
                const problems: string[] = []
                if (existsSync(database)) {
                  const checked = await BackupFiles.checkDatabase(database)
                  if (checked.integrity.join(",") !== "ok")
                    problems.push(`database integrity: ${checked.integrity.slice(0, 5).join("; ")}`)
                  if (checked.foreignKeyProblems > 0)
                    problems.push(`${checked.foreignKeyProblems} row(s) point at missing rows`)
                  details.push(
                    `database opens: ${checked.tables} table(s), ${checked.projects ?? 0} project(s), ${checked.sessions ?? 0} session(s)`,
                  )
                }
                for (const name of Object.keys(extracted.manifest.files).filter(
                  (item) => item.startsWith("config/") && item.endsWith(".json"),
                )) {
                  const text = await fs.readFile(path.join(target, name), "utf8")
                  const parsed = await Promise.resolve()
                    .then(() => JSON.parse(text))
                    .then(
                      () => true,
                      () => false,
                    )
                  if (!parsed) details.push(`${name} is not plain JSON (it may be JSONC, which the harness reads)`)
                }
                return { ok: problems.length === 0, at: Date.now(), details: [...problems, ...details] }
              }),
            (target) => Effect.promise(() => fs.rm(target, { recursive: true, force: true })),
          )
          const status = yield* readStatus(id)
          yield* writeStatus(id, { ...(status ?? { status: "complete" }), rehearsal })
          return yield* get(id)
        })

      const restorePreview = (id: string) =>
        Effect.gen(function* () {
          const info = yield* get(id)
          const tombstones = yield* Effect.promise(() => readTombstones(tombstoneFile(home())))
          const pending = yield* Effect.promise(() => BackupFiles.readPending(home()))
          return {
            id,
            at: info.at,
            parts: info.parts,
            tombstoned: tombstones.filter((item) => item.at > info.at).map((item) => item.projectID),
            pending: pending?.id === id,
          } satisfies Control.RestorePlan
        })

      const restore = (input: Control.RestoreRequest) =>
        Effect.gen(function* () {
          if (input.confirmation.trim() !== input.id)
            return yield* new RefusedError({ reason: "type the backup's id exactly to restore it" })
          const checked = yield* verify(input.id)
          if (checked.status === "corrupt")
            return yield* new RefusedError({
              reason: `the backup does not verify: ${checked.problems.slice(0, 3).join("; ")}`,
            })
          yield* Effect.promise(async () => {
            const file = BackupFiles.pendingFile(home())
            await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
            await fs.writeFile(`${file}.tmp`, JSON.stringify({ id: input.id, at: Date.now() }), { mode: 0o600 })
            await fs.rename(`${file}.tmp`, file)
          })
          yield* record("backup.restore.requested", `${input.id}: applied at the next start, after a safety backup`)
          return yield* restorePreview(input.id)
        })

      const nightly = Effect.gen(function* () {
        const last = (yield* list).find((item) => item.kind === "nightly" && item.status === "complete")
        // One taken before backups were checked by themselves would otherwise stay unproven until the next night.
        if (last && Date.now() - last.at < DAY)
          return last.rehearsal ? undefined : yield* verify(last.id).pipe(Effect.andThen(rehearse(last.id)), Effect.orElseSucceed(() => last))
        const made = yield* create({ kind: "nightly" }).pipe(Effect.orElseSucceed(() => undefined))
        if (made?.status !== "complete") return made
        // Nobody is there to press Verify and Rehearse at night, and a backup never restored is only a hope.
        return yield* verify(made.id).pipe(Effect.andThen(rehearse(made.id)), Effect.orElseSucceed(() => made))
      })

      const lastRestore = Effect.gen(function* () {
        const file = BackupFiles.resultFile(home())
        const result = yield* Effect.promise(() =>
          fs.readFile(file, "utf8").then(
            (text) => JSON.parse(text) as BackupFiles.Applied & { readonly audited?: boolean },
            () => undefined,
          ),
        )
        if (!result) return undefined
        if (!result.audited) {
          yield* record(
            "backup.restore.applied",
            `${result.id}: ${result.ok ? "restored" : `not restored (${result.problems.slice(0, 3).join("; ")})`}${result.safetyBackup ? `; safety backup ${result.safetyBackup}` : ""}; ${result.tombstoneRows} row(s) of forgotten projects removed again`,
          )
          yield* Effect.promise(() =>
            fs.writeFile(file, JSON.stringify({ ...result, audited: true }, null, 2), { mode: 0o600 }),
          )
        }
        return result
      })

      return Service.of({ create, list, get, verify, rehearse, restorePreview, restore, nightly, lastRestore })
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Global.node, Bus.node, RuntimeScheduler.node, ControlAudit.node],
})
