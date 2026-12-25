export * as ControlStopAll from "./stop-all.js"

import fs from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Semaphore } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Control } from "@opencode/schema/control"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { ExternalSend } from "../external-send.js"
import { Job } from "../job.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { Session } from "../session.js"
import type { SessionSchema } from "../session/schema.js"
import { SessionStopTree } from "../session/stop-tree.js"
import { EvolutionDevelopment } from "../evolution/development.js"
import { EvolutionMissions } from "../evolution/mission.js"
import { EvolutionRelease } from "../evolution/release.js"
import { EvolutionRuntime } from "../evolution/runtime.js"
import { ControlAudit } from "./audit.js"
import { ControlHalt } from "./halt.js"

/**
 * Stop-All (`§9.3`). It runs ahead of everything (never through the scheduler's queue), in a fixed priority order:
 * first it halts new background work, then stops sessions and their jobs, cancels queued and running operations, pauses
 * evolution work and stops candidate runtimes, revokes evolution authority, checkpoints the database, and checks again.
 * What it cannot stop is reported, not hidden: a release mid-activation is uninterruptible, and a send that left the
 * machine without a receipt is uncertain. A session stop touches one session tree and holds nothing afterwards.
 */

export interface Interface {
  readonly stop: (input: Control.StopRequest) => Effect.Effect<Control.StopReport>
  readonly halt: Effect.Effect<Control.HaltState>
  readonly resume: Effect.Effect<Control.HaltState>
  readonly reports: (input?: { readonly limit?: number }) => Effect.Effect<ReadonlyArray<Control.StopReport>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlStopAll") {}

/** Release steps after which nothing can be undone mid-way: the switch runs to its end or is restored by the watchdog. */
const ACTIVATING = new Set(["activating", "activated", "restoring"])
/** Release steps that are in progress (a halt stops them before their next step). */
const IN_FLIGHT = new Set(["approved", "merging", "building", "verifying", "reconciling", "waiting_safe_point"])
const RUNNING_MISSIONS = new Set(["snapshotting", "preparing", "developing"])
const ACTIVE_MISSIONS = new Set([
  "authorized",
  "snapshotting",
  "preparing",
  "candidate_ready",
  "developing",
  "paused",
  "blocked",
  "awaiting_approval",
  "promoting",
])

export const reportsDir = () => path.join(OrchestrationHome.dir(), "control", "stops")

export interface Options {
  /** Where the database checkpoint goes; defaults to the harness home. */
  readonly checkpointDir?: () => string
}

export const makeLayer = (options: Options = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const sessions = yield* Effect.serviceOption(Session.Service)
      const jobs = yield* Effect.serviceOption(Job.Service)
      const scheduler = yield* Effect.serviceOption(RuntimeScheduler.Service)
      const missions = yield* Effect.serviceOption(EvolutionMissions.Service)
      const development = yield* Effect.serviceOption(EvolutionDevelopment.Service)
      const runtime = yield* Effect.serviceOption(EvolutionRuntime.Service)
      const releases = yield* Effect.serviceOption(EvolutionRelease.Service)
      const audit = yield* Effect.serviceOption(ControlAudit.Service)
      // One stop at a time: a second request waits for the first and then finds little left to stop.
      const lock = yield* Semaphore.make(1)

      // An audit write that fails (a full disk, a permission) never stops the stop itself.
      const record = (action: string, detail: string) =>
        Option.isSome(audit) ? audit.value.append(action, detail).pipe(Effect.ignoreCause) : Effect.void

      const attempt = (
        item: Omit<Control.StopItem, "outcome" | "detail">,
        effect: Effect.Effect<{ readonly outcome: Control.StopOutcome; readonly detail: string }, unknown>,
      ) =>
        effect.pipe(
          Effect.map((result) => ({ ...item, ...result })),
          Effect.catchCause((cause) =>
            Effect.succeed({ ...item, outcome: "failed" as const, detail: String(cause).slice(0, 300) }),
          ),
        )

      const stopSessions = (scope: Control.StopScope, sessionID: string | undefined) =>
        Effect.gen(function* () {
          if (Option.isNone(sessions)) return [] as Control.StopItem[]
          const active = [...(yield* sessions.value.active)]
          if (scope === "session") {
            if (!sessionID) return []
            const tree = Option.isSome(jobs) ? SessionStopTree.make(sessions.value, jobs.value) : undefined
            return [
              yield* attempt(
                { kind: "session", id: sessionID, label: `session ${sessionID}` },
                tree
                  ? tree
                      .stopTree(sessionID as SessionSchema.ID)
                      .pipe(
                        Effect.as({
                          outcome: "stopped" as const,
                          detail: "the session, its queued prompts, background jobs and subagents were stopped",
                        }),
                      )
                  : sessions.value
                      .interrupt(sessionID as SessionSchema.ID)
                      .pipe(
                        Effect.map((stopped) => ({
                          outcome: "stopped" as const,
                          detail: stopped ? "its running turn was interrupted" : "it was idle",
                        })),
                      ),
              ),
            ]
          }
          return yield* Effect.forEach(
            active,
            (id) =>
              attempt(
                { kind: "session", id, label: `session ${id}` },
                Effect.gen(function* () {
                  if (Option.isSome(jobs)) yield* jobs.value.cancelSession(id, { quiet: true })
                  const stopped = yield* sessions.value.interrupt(id)
                  return {
                    outcome: "stopped" as const,
                    detail: stopped
                      ? "its running turn was interrupted; a model request already sent may still be processed by the provider"
                      : "it had no running turn",
                  }
                }),
              ),
            { concurrency: 4 },
          )
        })

      const stopJobs = Effect.gen(function* () {
        if (Option.isNone(jobs)) return [] as Control.StopItem[]
        const running = (yield* jobs.value.backgroundJobs).filter((item) => item.status === "running")
        return yield* Effect.forEach(running, (item) =>
          attempt(
            { kind: "job", id: item.id, label: item.title ?? `${item.kind} job` },
            jobs.value
              .cancel(item.id, { quiet: true })
              .pipe(Effect.as({ outcome: "cancelled" as const, detail: "the background job was cancelled" })),
          ),
        )
      })

      const stopOperations = Effect.gen(function* () {
        if (Option.isNone(scheduler)) return [] as Control.StopItem[]
        const queued = yield* scheduler.value.operations({ status: "queued", limit: 500 })
        const running = yield* scheduler.value.operations({ status: "running", limit: 500 })
        return yield* Effect.forEach([...running, ...queued], (item) =>
          // A release is never interrupted mid-step (that would leave it stranded between merge, install and activation):
          // the halt stops it before its next step, and stopEvolution reports it.
          item.class === "evolution" && item.label.startsWith("release ")
            ? Effect.succeed<Control.StopItem>({
                kind: "operation",
                id: item.id,
                label: `${item.class}: ${item.label}`,
                outcome: "uninterruptible",
                detail: "a release is not cut off mid-step; it stops before its next step while the harness is halted",
              })
            : attempt(
            { kind: "operation", id: item.id, label: `${item.class}: ${item.label}` },
            scheduler.value
              .cancel(item.id)
              .pipe(
                Effect.map((cancelled) =>
                  cancelled
                    ? {
                        outcome: "cancelled" as const,
                        detail:
                          item.status === "queued"
                            ? "the queued operation was dropped"
                            : "the running operation was cancelled",
                      }
                    : {
                        outcome: "uncertain" as const,
                        detail: "the operation belongs to another process or had already ended; check it again",
                      },
                ),
              ),
          ),
        )
      })

      const stopEvolution = (scope: Control.StopScope) =>
        Effect.gen(function* () {
          if (scope !== "global" || Option.isNone(missions)) return [] as Control.StopItem[]
          const all = yield* missions.value.list()
          const items: Control.StopItem[] = []
          for (const mission of all) {
            if (RUNNING_MISSIONS.has(mission.status) && Option.isSome(development))
              items.push(
                yield* attempt(
                  { kind: "evolution", id: mission.id, label: `mission ${mission.branch || mission.id}` },
                  development.value
                    .pause({ id: mission.id, origin: "trusted_ui" })
                    .pipe(
                      Effect.as({
                        outcome: "paused" as const,
                        detail: "its development was paused with progress kept",
                      }),
                    ),
                ),
              )
            if (Option.isSome(runtime)) {
              const state = yield* runtime.value.status(mission.id).pipe(Effect.orElseSucceed(() => undefined))
              if (state?.state === "running")
                items.push(
                  yield* attempt(
                    {
                      kind: "candidate_runtime",
                      id: mission.id,
                      label: `candidate runtime of ${mission.branch || mission.id}`,
                    },
                    runtime.value
                      .stop({ id: mission.id, origin: "trusted_ui" })
                      .pipe(Effect.as({ outcome: "stopped" as const, detail: "the candidate runtime was stopped" })),
                  ),
                )
            }
            if (ACTIVE_MISSIONS.has(mission.status))
              items.push(
                yield* attempt(
                  { kind: "grant", id: mission.id, label: `authority of ${mission.branch || mission.id}` },
                  missions.value
                    .revoke(mission.id)
                    .pipe(
                      Effect.as({
                        outcome: "revoked" as const,
                        detail: "its authority ended; type its branch again in /evolve to restore it",
                      }),
                    ),
                ),
              )
          }
          if (Option.isSome(releases))
            for (const release of yield* releases.value.list())
              if (ACTIVATING.has(release.status))
                items.push({
                  kind: "release",
                  id: release.id,
                  label: `release ${release.id}`,
                  outcome: "uninterruptible",
                  detail:
                    "it is switching the stable version; it finishes, or its watchdog restores the previous version",
                })
              else if (IN_FLIGHT.has(release.status))
                items.push({
                  kind: "release",
                  id: release.id,
                  label: `release ${release.id}`,
                  outcome: "paused",
                  detail: "it stops before its next step while the harness is halted; resume it afterwards",
                })
          return items
        })

      const remote = () =>
        ExternalSend.inflight().map(
          (item): Control.StopItem => ({
            kind: "remote_send",
            id: item.key,
            label: `external send ${item.key}`,
            outcome: "uncertain",
            detail:
              "it left the machine without a receipt yet; it may or may not have reached the remote (its idempotency key is kept)",
          }),
        )

      const checkpoint = (id: string) =>
        Effect.gen(function* () {
          const file = (yield* db
            .all<{ readonly file: string }>(sql`PRAGMA database_list`)
            .pipe(Effect.orElseSucceed(() => []))).find((item) => item.file)?.file
          if (!file) return undefined
          const dir = options.checkpointDir?.() ?? path.join(OrchestrationHome.dir(), "control", "checkpoints")
          yield* Effect.promise(() => fs.mkdir(dir, { recursive: true, mode: 0o700 }))
          const target = path.join(dir, `${id}.db`)
          yield* db.run(sql`PRAGMA wal_checkpoint(PASSIVE)`).pipe(Effect.ignore)
          const ok = yield* db.run(sql`VACUUM INTO ${target}`).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          )
          if (!ok) return undefined
          yield* Effect.promise(() => fs.chmod(target, 0o600).catch(() => undefined))
          // Only the newest few checkpoints are kept.
          const all = (yield* Effect.promise(() => fs.readdir(dir).catch(() => [] as string[])))
            .filter((name) => name.endsWith(".db"))
            .sort()
          yield* Effect.promise(() =>
            Promise.all(
              all.slice(0, Math.max(0, all.length - 5)).map((name) => fs.rm(path.join(dir, name), { force: true })),
            ),
          )
          return target
        })

      const reconcile = (scope: Control.StopScope, sessionID: string | undefined) =>
        Effect.gen(function* () {
          const residual: string[] = []
          if (Option.isSome(sessions)) {
            const active = [...(yield* sessions.value.active)]
            for (const id of active)
              if (scope === "global" || id === sessionID) residual.push(`session ${id} is still working`)
          }
          if (scope === "global" && Option.isSome(scheduler)) {
            const running = yield* scheduler.value.operations({ status: "running", limit: 100 })
            for (const item of running) residual.push(`operation ${item.class}: ${item.label} is still running`)
          }
          if (scope === "global" && Option.isSome(jobs))
            for (const item of (yield* jobs.value.backgroundJobs).filter((job) => job.status === "running"))
              residual.push(`job ${item.title ?? item.id} is still running`)
          return residual
        })

      const save = (report: Control.StopReport) =>
        Effect.promise(async () => {
          await fs.mkdir(reportsDir(), { recursive: true, mode: 0o700 })
          const file = path.join(reportsDir(), `${report.id}.json`)
          await fs.writeFile(`${file}.tmp`, JSON.stringify(report, null, 2), { mode: 0o600 })
          await fs.rename(`${file}.tmp`, file)
          const all = (await fs.readdir(reportsDir())).filter((name) => name.endsWith(".json")).sort()
          await Promise.all(
            all
              .slice(0, Math.max(0, all.length - 50))
              .map((name) => fs.rm(path.join(reportsDir(), name), { force: true })),
          )
        })

      const stop = (input: Control.StopRequest) =>
        lock.withPermit(
          Effect.gen(function* () {
            const startedAt = Date.now()
            const id = `stop_${startedAt.toString(36)}_${randomUUID().slice(0, 6)}`
            const reason =
              input.reason?.trim() ||
              (input.scope === "global"
                ? "Stop-All from the trusted interface"
                : "session stop from the trusted interface")
            // First of all: nothing new starts in the background while the rest is stopped.
            const halting =
              input.scope === "global"
                ? yield* Effect.try(() => ControlHalt.halt(reason)).pipe(
                    Effect.as(undefined),
                    Effect.catchCause((cause) => Effect.succeed(String(cause).slice(0, 200))),
                  )
                : undefined
            if (input.scope === "global" && halting === undefined)
              yield* bus.publish(Control.Event.HaltChanged, { halted: true }).pipe(Effect.ignore)
            yield* record(
              `stop.${input.scope}`,
              `${id}: ${reason}${input.sessionID ? ` (session ${input.sessionID})` : ""}`,
            )
            const items: Control.StopItem[] = halting
              ? [
                  {
                    kind: "halt",
                    id: "halt",
                    label: "the halt on background work",
                    outcome: "failed",
                    detail: `the halt could not be saved (${halting}); background work may start again`,
                  },
                ]
              : []
            items.push(...(yield* stopSessions(input.scope, input.sessionID)))
            if (input.scope === "global") {
              items.push(...(yield* stopJobs))
              items.push(...(yield* stopOperations))
            }
            items.push(...(yield* stopEvolution(input.scope)))
            if (input.scope === "global") items.push(...remote())
            const checkpointFile = input.scope === "global" ? yield* checkpoint(id) : undefined
            const residual = yield* reconcile(input.scope, input.sessionID)
            const report: Control.StopReport = {
              id,
              scope: input.scope,
              ...(input.sessionID ? { sessionID: input.sessionID } : {}),
              reason,
              startedAt,
              finishedAt: Date.now(),
              halted: ControlHalt.halted(),
              ...(checkpointFile ? { checkpoint: checkpointFile } : {}),
              items,
              residual,
            }
            yield* save(report).pipe(Effect.ignoreCause)
            yield* bus
              .publish(Control.Event.StopFinished, {
                reportID: id,
                scope: input.scope,
                halted: report.halted,
                residual: residual.length,
              })
              .pipe(Effect.ignore)
            return report
          }),
        )

      const reports = (input?: { readonly limit?: number }) =>
        Effect.promise(async () => {
          const names = (await fs.readdir(reportsDir()).catch(() => [] as string[]))
            .filter((name) => name.endsWith(".json"))
            .sort()
            .reverse()
            .slice(0, input?.limit ?? 20)
          const read = await Promise.all(
            names.map((name) =>
              fs.readFile(path.join(reportsDir(), name), "utf8").then(
                (text) => JSON.parse(text) as Control.StopReport,
                () => undefined,
              ),
            ),
          )
          return read.filter((item): item is Control.StopReport => item !== undefined)
        })

      return Service.of({
        stop,
        halt: Effect.sync(() => ControlHalt.current()),
        resume: Effect.gen(function* () {
          const state = ControlHalt.resume()
          if (Option.isSome(scheduler)) yield* scheduler.value.wake
          yield* record("halt.resume", "background work may start again")
          yield* bus.publish(Control.Event.HaltChanged, { halted: false }).pipe(Effect.ignore)
          return state
        }),
        reports,
      })
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [
    Database.node,
    Bus.node,
    Session.node,
    Job.node,
    RuntimeScheduler.node,
    EvolutionMissions.node,
    EvolutionDevelopment.node,
    EvolutionRuntime.node,
    EvolutionRelease.node,
    ControlAudit.node,
  ],
})
