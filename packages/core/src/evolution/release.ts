export * as EvolutionRelease from "./release.js"

import fs from "node:fs/promises"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { Cause, Context, Effect, Exit, Layer, Schema, Semaphore } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Evolution } from "@opencode/schema/evolution"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { HarnessFirewall } from "../harness/firewall.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionTable } from "../session/sql.js"
import { EvolutionCandidate } from "./candidate.js"
import { EvolutionDevelopment } from "./development.js"
import { EvolutionMissions } from "./mission.js"
import { EvolutionRuntime } from "./runtime.js"
import { EvolutionSnapshot } from "./snapshot.js"
import { EvolutionReleaseLockTable, EvolutionReleaseTable } from "./sql.js"
import { EvolutionVerification } from "./verification.js"
import { EvolutionInventory } from "./inventory.js"
import { EvolutionSupplyChain } from "./supply-chain.js"
import { readSequence } from "./recover.js"
import { ControlHalt } from "../control/halt.js"
import { HarnessVersions } from "../version/record.js"

/**
 * The trusted release controller (`§8.11–8.14`). It runs inside the stable process, never inside a candidate or a model
 * session: its state is in the stable database and under the harness home (both out of reach of confined sessions and
 * protected from ordinary ones), and no tool exposes it. A release is a durable state machine:
 *
 *   approved → merging → building → verifying → waiting_safe_point → activating → activated | pending_restart → healthy
 *
 * with `reconciling` when the stable branch advanced (merge again on the new head and repeat the gates), `invalidated` when
 * the candidate changed after approval, `blocked` when activation is unsafe now (resumable), `failed`, and
 * `restoring`/`restored` when post-activation health checks fail. Every step persists before it acts and is idempotent, so
 * a crash resumes from the last recorded step. One release lock serializes merge, activation and restore work.
 *
 * Merges happen without a working tree (`git merge-tree --write-tree`, `commit-tree`, a private ref), the exact merged
 * tree is exported to an engine-only stage folder, built and re-verified there; nothing is pushed to a remote. Activation
 * goes through the installed supervisor (`revive.ts activate`, the idle slot, an atomic pointer swap) when the harness runs
 * under it, else fast-forwards the stable checkout: at once when this process does not run from it, or at the next start
 * through the CLI's pre-boot step when it does, so running code is never replaced underneath itself.
 */

export class RefusedError extends Schema.TaggedError<RefusedError>()("EvolutionRelease.RefusedError", { reason: Schema.String }) {}
export class NotFoundError extends Schema.TaggedError<NotFoundError>()("EvolutionRelease.NotFoundError", { id: Schema.String }) {}

export interface Interface {
  /** What the person would approve now, with every reason approval is not possible yet. */
  readonly preview: (missionID: string) => Effect.Effect<Evolution.ReleasePreview, EvolutionMissions.NotFoundError>
  /** Records the person's approval bound to the exact candidate commit and stable base, then starts the release. */
  readonly approve: (request: Evolution.ApproveRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Release, EvolutionMissions.NotFoundError | RefusedError>
  /** Resumes a blocked release (after the person finished their sessions or cleaned the checkout). */
  readonly resume: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Release, NotFoundError | RefusedError>
  /** The person gives up on a release that waits (blocked, approved, pending a restart) or rolls back an activated one. */
  readonly abandon: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Release, NotFoundError | RefusedError>
  readonly get: (id: string) => Effect.Effect<Evolution.Release, NotFoundError>
  /** `/evolve history`: every retained release, newest first, with whether its manifest's seal holds. */
  readonly history: () => Effect.Effect<ReadonlyArray<Evolution.HistoryEntry>>
  /** What rolling back to a retained release would do, and every reason it cannot now. */
  readonly rollbackPreview: (releaseID: string) => Effect.Effect<Evolution.RollbackPreview>
  /** `/evolve rollback`: returns to a retained release through the same safe activation and health checks. */
  readonly rollback: (request: Evolution.RollbackRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Release, RefusedError>
  readonly list: (input?: { readonly missionID?: string }) => Effect.Effect<ReadonlyArray<Evolution.Release>>
  /** Resumes releases a crash interrupted; runs once for the life of the process. */
  readonly run: Effect.Effect<void>
  /** Post-activation health checks of the release this process now runs; restores the last good release when they fail. */
  readonly watchdog: (probes?: Readonly<Record<string, Effect.Effect<boolean>>>) => Effect.Effect<Evolution.Release | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/EvolutionRelease") {}

const ACTIVE: ReadonlyArray<Evolution.ReleaseStatus> = ["approved", "merging", "building", "verifying", "reconciling", "waiting_safe_point", "activating"]
const WAITING: ReadonlyArray<Evolution.ReleaseStatus> = [...ACTIVE, "blocked", "pending_restart", "activated", "restoring"]
const MAX_RECONCILIATIONS = 3
/** Retained builds kept besides the current one; older ones keep their manifest and evidence but lose the build. */
const RETAINED_BUILDS = 4
/** Builds and gates are not started with less free disk than this (a full disk would corrupt the database too). */
/** The free disk space a build needs; a setting that is not a positive number keeps the default, never turns the check off. */
const MIN_FREE_BYTES = (() => {
  const value = Number(process.env.OPENCODE_EVOLUTION_MIN_FREE_BYTES)
  return Number.isFinite(value) && value > 0 ? value : 1024 * 1024 * 1024
})()
const SAFE_POINT_WAIT_MS = 30 * 60 * 1000
const HALTED = "the harness was halted by Stop-All before this step; resume the harness, then resume the release"
const REF = (id: string) => `refs/opencode/releases/${id}`
const BASE_REF = (id: string) => `refs/opencode/releases/${id}-base`

type Merged = { readonly kind: "conflicts"; readonly conflicts: ReadonlyArray<string> } | { readonly kind: "error"; readonly error: string } | { readonly kind: "merged"; readonly commit: string; readonly tree: string }

/** The digest an approval is bound to: any change to a bound field is a different approval. */
export const digestOf = (approval: Omit<Evolution.ReleaseApproval, "digest" | "approvedAt">) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        approval.candidateCommit,
        approval.candidateTree,
        approval.targetBranch,
        approval.expectedBase,
        approval.buildHash,
        approval.migrationPlan,
        approval.operation,
        ...(approval.configChoice ? [approval.configChoice.restore, Object.entries(approval.configChoice.current).sort()] : []),
      ]),
    )
    .digest("hex")

/** The file the CLI's pre-boot step reads: one pending checkout change, written only by this controller. */
export const pendingFile = (home: string) => path.join(home, "releases", "pending.json")
export const pendingResultFile = (home: string) => path.join(home, "releases", "pending.result.json")
export const startedFile = (home: string) => path.join(home, "releases", "started.json")
export interface Pending {
  readonly releaseID: string
  readonly action: "activate" | "restore"
  readonly repo: string
  readonly branch: string
  /** The commit the checkout must be at for the change to apply, and the commit it moves to. */
  readonly from: string
  readonly to: string
}

const engineEnv = (home: string) => ({
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: home,
  LANG: "C",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "OpenCode Evolution",
  GIT_AUTHOR_EMAIL: "evolution@opencode.local",
  GIT_COMMITTER_NAME: "OpenCode Evolution",
  GIT_COMMITTER_EMAIL: "evolution@opencode.local",
})

/** Git in the stable repository with the repository's own hooks, filters and automation turned off. */
export const repoGit = (repo: string, home: string, extraEnv: Readonly<Record<string, string>> = {}) => (...args: string[]) =>
  Effect.promise(async () => {
    const child = Bun.spawn(
      [
        "git",
        "-C",
        repo,
        ...["core.hooksPath=/dev/null", "core.fsmonitor=false", "core.quotepath=off", "commit.gpgsign=false", "merge.autoStash=false", "rebase.autoStash=false", "submodule.recurse=false", "gc.auto=0", "maintenance.auto=false"].flatMap(
          (setting) => ["-c", setting],
        ),
        ...args,
      ],
      { cwd: repo, stdout: "pipe", stderr: "pipe", env: { ...engineEnv(home), ...extraEnv } },
    )
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { ok: code === 0, code, out: out.replace(/\s+$/, ""), err: err.trim() }
  })

/** How this process can be switched to a new release. */
export const modeOf = (input: { readonly repo: string; readonly moduleRoot: string | undefined; readonly harnessHome: string; readonly cwd: string }): Evolution.Release["mode"] => {
  const real = (place: string) => {
    try {
      return realpathSync(place)
    } catch {
      return path.resolve(place)
    }
  }
  const slots = real(path.join(input.harnessHome, "slots"))
  const root = input.moduleRoot ? real(input.moduleRoot) : undefined
  // Under the installed supervisor the harness runs from a slot; activation fills the idle slot and swaps the pointer.
  if (existsSync(path.join(input.harnessHome, "revive.ts")) && root && (root === slots || root.startsWith(`${slots}${path.sep}`))) return "supervisor"
  // Running from the stable checkout itself: its files must not change under the running process.
  if (root && root === real(input.repo)) return "checkout"
  return "direct"
}

export interface Options {
  readonly runner?: EvolutionDevelopment.Runner
  /** The checkout this process runs from (tests point it at a fixture, and may change it between steps). */
  readonly moduleRoot?: string | (() => string | undefined)
  readonly harnessHome?: string
  /** Test hook run before each step, to change the world between steps. */
  readonly beforeStep?: (step: Evolution.ReleaseStatus, release: Evolution.Release) => Effect.Effect<void>
  readonly safePointPollMs?: number
}

export const makeLayer = (options: Options = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const scheduler = yield* RuntimeScheduler.Service
      const missions = yield* EvolutionMissions.Service
      const verification = yield* EvolutionVerification.Service
      const versions = yield* Effect.serviceOption(HarnessVersions.Service)
      const runtime = yield* Effect.serviceOption(EvolutionRuntime.Service)
      const runner = options.runner ?? EvolutionDevelopment.confinedRunner
      const placement = missions.placement
      const releasesDir = path.join(placement.home, "releases")
      const harnessHome = options.harnessHome ?? OrchestrationHome.dir()
      const rootOption = options.moduleRoot
      const fixedRoot = typeof rootOption === "function" ? undefined : (rootOption ?? HarnessFirewall.checkoutOf(import.meta.path))
      const currentRoot = () => (typeof rootOption === "function" ? rootOption() : fixedRoot)
      const engineHome = path.join(releasesDir, "home")
      const boot = randomUUID()
      const local = yield* Semaphore.make(1)
      const running = new Set<string>()

      const rowOf = (id: string) => db.select().from(EvolutionReleaseTable).where(eq(EvolutionReleaseTable.id, id)).get().pipe(Effect.orDie)
      const get = (id: string) =>
        rowOf(id).pipe(Effect.flatMap((row) => (row ? Effect.succeed(row.release) : Effect.fail(new NotFoundError({ id })))))
      // Sessions deleted on purpose while a release waits, which can be hours before the restart: the health check must not
      // read them as lost. The row is corrected in the deletion's own commit; the set corrects a copy still being worked on.
      const deleted = new Set<string>()
      const withoutDeleted = (release: Evolution.Release): Evolution.Release =>
        release.sessionRevisions?.some((item) => deleted.has(item.id)) ? { ...release, sessionRevisions: release.sessionRevisions.filter((item) => !deleted.has(item.id)) } : release
      const unproject = yield* bus.project(SessionEvent.Deleted, (event) =>
        Effect.gen(function* () {
          const waiting = yield* db.select().from(EvolutionReleaseTable).where(inArray(EvolutionReleaseTable.status, [...WAITING])).all().pipe(Effect.orDie)
          if (waiting.length === 0) return
          deleted.add(event.data.sessionID)
          for (const row of waiting) {
            const release = withoutDeleted(row.release)
            if (release !== row.release) yield* db.update(EvolutionReleaseTable).set({ release }).where(eq(EvolutionReleaseTable.id, row.id)).run().pipe(Effect.orDie)
          }
        }),
      )
      yield* Effect.addFinalizer(() => unproject)

      const save = (input: Evolution.Release) => Effect.suspend(() => {
        const release = withoutDeleted(input)
        return db
          .insert(EvolutionReleaseTable)
          .values({ id: release.id, mission_id: release.missionID, status: release.status, release, time_created: release.timeCreated, time_updated: release.timeUpdated })
          .onConflictDoUpdate({ target: EvolutionReleaseTable.id, set: { status: release.status, release, time_updated: release.timeUpdated } })
          .run()
          .pipe(
            Effect.orDie,
            Effect.tap(() => bus.publish(Evolution.Event.ReleaseChanged, { releaseID: release.id, missionID: release.missionID, status: release.status, operation: release.approval.operation }).pipe(Effect.ignore)),
            Effect.as(release),
          )
      })
      /** Records a step durably before it acts. */
      const step = (release: Evolution.Release, status: Evolution.ReleaseStatus, detail: string, patch: Partial<Evolution.Release> = {}) =>
        save({ ...release, ...patch, status, timeUpdated: Date.now(), progress: [...release.progress, { step: status, at: Date.now(), detail }].slice(-80) })

      // The release lock: durable, so a second process cannot release at the same time; a lock left by a process that is
      // gone (another boot, a dead pid) is taken over.
      const alive = (pid: number) => {
        try {
          process.kill(pid, 0)
          return true
        } catch {
          return false
        }
      }
      const readLock = () => db.select().from(EvolutionReleaseLockTable).where(eq(EvolutionReleaseLockTable.name, "release")).get().pipe(Effect.orDie)
      const acquire = (holder: string) =>
        Effect.gen(function* () {
          const current = yield* readLock()
          if (current?.holder === holder && current.boot === boot) return true
          if (!current) {
            yield* db.insert(EvolutionReleaseLockTable).values({ name: "release", holder, boot, pid: process.pid, time_acquired: Date.now() }).onConflictDoNothing().run().pipe(Effect.orDie)
          }
          // A lock held by this process, or by another live process, is not taken; one left by a gone process is, by
          // compare-and-swap on the row it read, so two processes taking over at once cannot both win.
          if (current && current.boot === boot) return false
          if (current && current.pid !== process.pid && alive(current.pid)) return false
          if (current)
            yield* db
              .update(EvolutionReleaseLockTable)
              .set({ holder, boot, pid: process.pid, time_acquired: Date.now() })
              .where(and(eq(EvolutionReleaseLockTable.name, "release"), eq(EvolutionReleaseLockTable.holder, current.holder), eq(EvolutionReleaseLockTable.time_acquired, current.time_acquired)))
              .run()
              .pipe(Effect.orDie)
          const after = yield* readLock()
          return after?.holder === holder && after.boot === boot
        })
      /** Runs `body` holding the release lock, or fails with the reason it is held. */
      const withLock = <A, E>(holder: string, body: Effect.Effect<A, E>) =>
        Effect.gen(function* () {
          const held = yield* local.withPermit(acquire(holder))
          if (!held) return yield* new RefusedError({ reason: "another release operation holds the release lock; try again when it finishes" })
          return yield* body.pipe(Effect.ensuring(releaseLock(holder)))
        })
      const releaseLock = (holder: string) => db.delete(EvolutionReleaseLockTable).where(eq(EvolutionReleaseLockTable.holder, holder)).run().pipe(Effect.orDie, Effect.asVoid)

      const stableBranch = (mission: Evolution.Mission) =>
        Effect.gen(function* () {
          const manifest = mission.snapshot ? yield* Effect.promise(() => EvolutionSnapshot.read(mission.snapshot!.folder)) : undefined
          if (manifest?.branch) return manifest.branch
          const repo = placement.repo
          if (!repo) return undefined
          const current = yield* repoGit(repo, engineHome)("symbolic-ref", "--short", "HEAD")
          return current.ok ? current.out : undefined
        })
      const migrationsOf = (source: string) => EvolutionVerification.expectedMigrations(source).map((item) => item.id)

      const preview = (missionID: string) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(missionID)
          const refusals: string[] = []
          const repo = placement.repo
          const candidate = mission.candidate
          if (mission.status !== "awaiting_approval") refusals.push(`the mission is ${mission.status}; approval needs a candidate awaiting approval`)
          if (!(yield* missions.authorization(missionID))) refusals.push(mission.authorizedAt ? "the mission's authority ended; authorize it again" : "the mission is not authorized yet")
          if (!repo) refusals.push("the stable checkout is unknown")
          if (!candidate) refusals.push("no candidate has been created yet")
          if (candidate && !existsSync(candidate.source)) refusals.push("the candidate worktree is missing")
          const branch = yield* stableBranch(mission)
          if (!branch) refusals.push("the stable branch is unknown")
          const empty = { missionID, candidateCommit: "", candidateTree: "", targetBranch: branch ?? "", expectedBase: "", migrationPlan: [], changedFiles: [], refusals }
          if (!repo || !candidate || !branch || !existsSync(candidate.source)) return empty
          const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
          const cgit = EvolutionRuntime.gitFor(candidate, gitDir)
          const head = yield* cgit("rev-parse", `refs/heads/${mission.branch}`)
          const headTree = yield* cgit("rev-parse", `refs/heads/${mission.branch}^{tree}`)
          const dirty = yield* cgit("status", "--porcelain", "--untracked-files=all")
          const base = yield* repoGit(repo, engineHome)("rev-parse", `refs/heads/${branch}`)
          if (!head.ok || !base.ok || !headTree.ok) return { ...empty, refusals: [...refusals, "the candidate or stable branch could not be read"] }
          if (dirty.out !== "") refusals.push("the candidate has uncommitted changes; the release merges a commit")
          const report = yield* verification.report(missionID)
          if (!report) refusals.push("the candidate has not been verified")
          if (report && report.status !== "passed") refusals.push(`the latest verification ${report.status === "running" ? "is still running" : "failed"}`)
          if (report && !report.fresh) refusals.push("the verification is stale: the candidate, its base or its contract changed since")
          if (report && report.tree !== headTree.out) refusals.push("the verified tree is not the candidate's committed tree")
          const known = new Set(migrationsOf(repo))
          const changed = yield* repoGit(repo, engineHome)("diff", "--name-only", "-z", `${base.out}...${head.out}`)
          return {
            missionID,
            candidateCommit: head.out,
            candidateTree: headTree.out,
            targetBranch: branch,
            expectedBase: base.out,
            migrationPlan: migrationsOf(candidate.source).filter((id) => !known.has(id)),
            changedFiles: changed.out.split("\0").filter(Boolean).slice(0, 500),
            refusals,
          } satisfies Evolution.ReleasePreview
        })

      /** Why the release cannot continue as approved, or undefined. */
      const stale = (release: Evolution.Release) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(release.missionID).pipe(Effect.orElseSucceed(() => undefined))
          if (!mission?.candidate) return "the mission or its candidate is gone"
          const gitDir = mission.candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(mission.candidate!.source)))
          const head = yield* EvolutionRuntime.gitFor(mission.candidate, gitDir)("rev-parse", `refs/heads/${mission.branch}`)
          if (!head.ok || head.out !== release.approval.candidateCommit) return "the candidate changed after approval; review and approve it again"
          const { digest, approvedAt, ...bound } = release.approval
          if (digestOf(bound) !== digest) return "the approval record does not match its digest"
          // The evidence the person approved on must still describe this exact candidate.
          const report = yield* verification.report(release.missionID).pipe(Effect.orElseSucceed(() => undefined))
          if (!report || report.status !== "passed" || report.tree !== release.approval.candidateTree || report.buildHash !== release.approval.buildHash)
            return "the verification the approval rests on no longer matches the candidate"
          return undefined
        })

      /** The folder gate commands of one release may treat as home: its own, wiped before its gates, never shared. */
      const gateHome = (id: string) => path.join(releasesDir, id, "home")
      const run = (
        cwd: string,
        command: string,
        extra: { readonly home: string; readonly writable: ReadonlyArray<string>; readonly readable?: ReadonlyArray<string>; readonly network?: boolean; readonly env?: Readonly<Record<string, string>>; readonly timeoutMs?: number },
      ) =>
        runner.run({
          cwd,
          command,
          env: {
            PATH: process.env.PATH ?? "/usr/bin:/bin",
            HOME: extra.home,
            LANG: "C",
            CI: "1",
            TMPDIR: path.join(extra.home, "tmp"),
            OPENCODE_HARNESS_HOME: path.join(extra.home, "harness"),
            XDG_DATA_HOME: path.join(extra.home, "data"),
            XDG_CONFIG_HOME: path.join(extra.home, "config"),
            XDG_STATE_HOME: path.join(extra.home, "state"),
            XDG_CACHE_HOME: path.join(extra.home, "cache"),
            ...extra.env,
          },
          timeoutMs: extra.timeoutMs ?? 30 * 60 * 1000,
          writable: extra.writable,
          ...(extra.readable ? { readable: extra.readable } : {}),
          ...(extra.network === false ? { network: false } : {}),
        })

      /** Merges the approved candidate onto `base` without a working tree; the result is a private ref. */
      const merge = (release: Evolution.Release, base: string) =>
        Effect.gen(function* () {
          const git = repoGit(placement.repo!, engineHome)
          const merged = yield* git("merge-tree", "--write-tree", "--name-only", "--no-messages", base, release.approval.candidateCommit)
          const lines = merged.out.split("\n").filter(Boolean)
          if (merged.code === 1) return { kind: "conflicts" as const, conflicts: lines.slice(1) }
          if (!merged.ok || !/^[0-9a-f]{40,64}$/.test(lines[0] ?? "")) return { kind: "error" as const, error: merged.err || "the merge could not be computed" }
          const tree = lines[0]!
          const mission = yield* missions.get(release.missionID).pipe(Effect.orElseSucceed(() => undefined))
          // Dated by the approval, so a merge recomputed after a crash is the same commit.
          const date = `${Math.floor(release.approval.approvedAt / 1000)} +0000`
          const commit = yield* repoGit(placement.repo!, engineHome, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date })(
            "commit-tree",
            tree,
            "-p",
            base,
            "-p",
            release.approval.candidateCommit,
            "-m",
            `evolve: merge ${mission?.branch ?? release.missionID} (release ${release.id})`,
          )
          if (!commit.ok) return { kind: "error" as const, error: commit.err || "the merge commit could not be written" }
          yield* git("update-ref", REF(release.id), commit.out)
          yield* git("update-ref", BASE_REF(release.id), base)
          return { kind: "merged" as const, commit: commit.out, tree }
        })

      /** Exports a tree into a fresh folder through a private index (the stable checkout and its index are untouched). */
      const exportTree = (tree: string, target: string) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => fs.rm(target, { recursive: true, force: true }).then(() => fs.mkdir(target, { recursive: true })))
          const index = `${target}.index`
          const git = repoGit(placement.repo!, engineHome, { GIT_INDEX_FILE: index })
          const read = yield* git("read-tree", tree)
          const out = read.ok ? yield* git("--work-tree", target, "checkout-index", "-a", "-f") : read
          yield* Effect.promise(() => fs.rm(index, { force: true }))
          return out.ok
        })

      /** Builds and re-verifies the exact merged commit in the stage folder. */
      const gates = (release: Evolution.Release, stage: string, base: string, merged: string) =>
        Effect.gen(function* () {
          const checks: Evolution.VerificationCheck[] = []
          const home = gateHome(release.id)
          const scratch = path.join(releasesDir, release.id, "scratch")
          yield* Effect.promise(() => Promise.all([home, scratch].map((place) => fs.rm(place, { recursive: true, force: true }).then(() => fs.mkdir(path.join(place, "tmp"), { recursive: true })))))
          const writable = [stage, scratch, home]
          const gate = (cwd: string, command: string, extra: { readonly timeoutMs?: number; readonly env?: Readonly<Record<string, string>> } = {}) => run(cwd, command, { home, writable, readable: [stage], ...extra })
          const withCommit = (items: ReadonlyArray<Evolution.CommandEvidence>) => items.map((item) => ({ ...item, commit: merged }))
          const lock = existsSync(path.join(stage, "bun.lock"))
          const install = lock ? [yield* gate(stage, "bun install --frozen-lockfile")] : []
          const entry = existsSync(path.join(stage, EvolutionRuntime.ENTRY))
          const launch = entry ? [yield* gate(stage, `bun ${EvolutionRuntime.START.join(" ")} --version`, { timeoutMs: 120_000 })] : []
          const built = [...install, ...launch]
          checks.push({
            category: "build",
            status: built.length > 0 && built.every((item) => item.exit === 0) ? "passed" : built.length === 0 ? "skipped" : "failed",
            summary: built.length === 0 ? "nothing to build" : `${built.filter((item) => item.exit === 0).length}/${built.length} build step(s) of the merged commit pass`,
            details: built.filter((item) => item.exit !== 0).map((item) => `${item.command} (exit ${item.exit})`),
            evidence: withCommit(built),
          })
          const git = repoGit(placement.repo!, engineHome)
          const changed = (yield* git("diff", "--name-only", "-z", base, merged)).out.split("\0").filter(Boolean)
          const manifests = yield* Effect.promise(() => EvolutionVerification.readManifests(stage))
          const plan = EvolutionVerification.affected({ changed, manifests })
          const scriptsAt = (commit: string, place: string) =>
            Effect.gen(function* () {
              const text = (yield* git("show", `${commit}:${place}/package.json`)).out
              try {
                return ((JSON.parse(text) as { readonly scripts?: Record<string, string> }).scripts ?? {}) as Record<string, string>
              } catch {
                return {} as Record<string, string>
              }
            })
          // The stable base's own script text runs for packages it has, so a candidate cannot weaken what a gate runs.
          const commands = (places: Iterable<string>, kind: "typecheck" | "test") =>
            Effect.forEach([...places], (place) =>
              Effect.gen(function* () {
                const stable = (yield* scriptsAt(base, place))[kind]
                const proposed = (yield* scriptsAt(merged, place))[kind]
                if (stable) return [{ place, command: stable }]
                if (proposed) return [{ place, command: `bun run ${kind}` }]
                return kind === "test" && existsSync(path.join(stage, place, "test")) ? [{ place, command: "bun test" }] : []
              }),
            ).pipe(Effect.map((lists) => lists.flat()))
          const binPath = (place: string) => [path.join(stage, place, "node_modules", ".bin"), path.join(stage, "node_modules", ".bin"), process.env.PATH ?? "/usr/bin:/bin"].join(":")
          for (const [category, kind, places] of [
            ["typecheck", "typecheck", [...plan.touched, ...plan.dependents]],
            ["tests", "test", plan.touched],
            ["regression", "test", plan.dependents],
          ] as const) {
            const list = yield* commands(places, kind)
            const evidence = yield* Effect.forEach(list, (item) => gate(path.join(stage, item.place), item.command, { env: { PATH: binPath(item.place) } }), { concurrency: 1 })
            checks.push({
              category,
              status: evidence.length === 0 ? "skipped" : evidence.every((item) => item.exit === 0) ? "passed" : "failed",
              summary: evidence.length === 0 ? `no ${category} to run for the merged change` : `${evidence.filter((item) => item.exit === 0).length}/${evidence.length} pass on the merged commit`,
              details: evidence.filter((item) => item.exit !== 0).map((item) => `${item.command} in ${path.relative(stage, item.cwd) || "."} (exit ${item.exit})`),
              evidence: withCommit(evidence),
            })
          }
          // Weakened tests or test configuration in the merged result fail the release, as they fail verification.
          const integrityInput = yield* Effect.forEach(
            changed.filter((file) => /(^|\/)(test|tests|__tests__)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)package\.json$|(^|\/)bunfig\.toml$|fixtures?\//.test(file)),
            (file) =>
              Effect.gen(function* () {
                const before = yield* git("show", `${base}:${file}`)
                const after = yield* git("show", `${merged}:${file}`)
                return { status: !before.ok ? "A" : !after.ok ? "D" : "M", file, before: before.ok ? before.out : "", after: after.ok ? after.out : "" }
              }),
          )
          const mission = yield* missions.get(release.missionID).pipe(Effect.orElseSucceed(() => undefined))
          const findings = mission ? EvolutionVerification.integrity({ changed: integrityInput, contract: mission.contract }) : []
          checks.push({
            category: "test_integrity",
            status: findings.length > 0 ? "failed" : "passed",
            summary: findings.length > 0 ? `${findings.length} sign(s) of weakened tests or changed test setup in the merged commit` : "no assertion removed, nothing skipped, test setup unchanged",
            details: findings,
            evidence: [],
          })
          // Supply chain of the merged commit against the stable base. The audit reads each lockfile in a neutral folder.
          const lockBefore = (yield* git("show", `${base}:bun.lock`)).out || undefined
          const lockAfter = (yield* git("show", `${merged}:bun.lock`)).out || undefined
          const manifestChanges = yield* Effect.forEach(
            changed.filter((file) => /(^|\/)package\.json$/.test(file)),
            (file) => Effect.all({ before: git("show", `${base}:${file}`), after: git("show", `${merged}:${file}`) }).pipe(Effect.map((pair) => ({ file, before: pair.before.out, after: pair.after.out }))),
          )
          const auditOf = (commit: string, lock: string) =>
            Effect.gen(function* () {
              const manifest = (yield* git("show", `${commit}:package.json`)).out
              const folder = yield* Effect.promise(() => EvolutionSupplyChain.auditFolder(path.join(scratch, "tmp"), lock, manifest))
              return yield* run(folder, "bun audit --json", { home, writable, readable: [], timeoutMs: 120_000 })
            })
          const audits =
            lockBefore && lockAfter && EvolutionSupplyChain.incomingOf(lockBefore, lockAfter).length > 0
              ? yield* Effect.all({ before: auditOf(base, lockBefore), after: auditOf(merged, lockAfter) })
              : undefined
          checks.push(yield* Effect.promise(() => EvolutionSupplyChain.inspect({ lockBefore, lockAfter, manifests: manifestChanges, installed: stage, changedFiles: changed, ...(audits ? { audits } : {}) })))
          // Security: the protected-root and security suites of the merged commit, when it changed security-sensitive code.
          const sensitive = changed.filter((file) => EvolutionVerification.SECURITY_SENSITIVE.test(file))
          const suites = existsSync(path.join(stage, "packages", "core", "test", "harness-firewall.test.ts")) ? ["test/harness-firewall.test.ts"] : []
          const security = sensitive.length > 0 && suites.length > 0 ? [yield* gate(path.join(stage, "packages", "core"), `bun test ${suites.join(" ")}`)] : []
          checks.push({
            category: "security",
            status: sensitive.length === 0 ? "passed" : security.length === 0 ? "failed" : security.every((item) => item.exit === 0) ? "passed" : "failed",
            summary: sensitive.length === 0 ? "no security-sensitive code changed" : security.length === 0 ? "security-sensitive code changed and no security suite exists to run" : `the security suites ${security.every((item) => item.exit === 0) ? "pass" : "fail"} on the merged commit`,
            details: sensitive.slice(0, 20),
            evidence: withCommit(security),
          })
          const document = "packages/protocol/openapi.json"
          const before = EvolutionVerification.operations((yield* git("show", `${base}:${document}`)).out)
          const after = EvolutionVerification.operations((yield* git("show", `${merged}:${document}`)).out)
          const problems = before && after ? EvolutionVerification.breaking(before, after) : before && !after ? ["the merged commit has no readable OpenAPI document"] : []
          checks.push({
            category: "protocol",
            status: !before ? "skipped" : problems.length > 0 ? "failed" : "passed",
            summary: !before ? "no OpenAPI document to compare" : problems.length > 0 ? `${problems.length} breaking change(s) for existing clients` : "compatible with existing clients",
            details: problems,
            evidence: [],
          })
          // The migrations rehearsed on a fresh copy of the live database, as it is now.
          const migration = yield* EvolutionVerification.rehearse({
            source: stage,
            parent: path.join(releasesDir, release.id),
            commit: merged,
            makeCopy: (target) =>
              Effect.gen(function* () {
                const file = (yield* db.all<{ readonly file: string }>(sql`PRAGMA database_list`).pipe(Effect.orDie)).find((item) => item.file)?.file
                if (!file) return "the stable database is in memory; there is nothing to rehearse on"
                yield* db.run(sql`VACUUM INTO ${target}`).pipe(Effect.orDie)
                yield* Effect.promise(() => fs.chmod(target, 0o600))
                return undefined
              }),
            run: (cwd, command, extra) => run(cwd, command, { home, ...extra, writable: extra.writable ?? writable }),
          })
          checks.push(...migration)
          return checks
        })

      /** Why activation would be unsafe now: busy sessions and other running operations. */
      const blockersNow = (ownOperation: string | undefined) =>
        Effect.gen(function* () {
          const busy = yield* db
            .select({ id: SessionTable.id, title: SessionTable.title })
            .from(SessionTable)
            .where(sql`${SessionTable.time_busy} IS NOT NULL AND (${SessionTable.time_idle} IS NULL OR ${SessionTable.time_busy} > ${SessionTable.time_idle})`)
            .all()
            .pipe(Effect.orDie)
          const operations = (yield* scheduler.operations({ status: "running" })).filter((operation) => operation.id !== ownOperation)
          return [
            ...busy.map((session) => `session ${session.title ? `"${session.title}"` : session.id} is still working`),
            ...operations.map((operation) => `${operation.label} (${operation.class}) is still running`),
          ]
        })

      const sessionRevisions = () =>
        db
          .select({ id: SessionTable.id, updated: SessionTable.time_updated })
          .from(SessionTable)
          .all()
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map((row) => ({ id: row.id as string, updated: row.updated }))),
          )
      const journalOf = () =>
        db.all<{ readonly id: string }>(sql`SELECT id FROM migration ORDER BY id`).pipe(
          Effect.map((rows) => rows.map((row) => row.id)),
          Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
        )

      /** The stable checkout can take a fast-forward: on the branch, at the expected commit, no tracked changes. */
      const checkoutReady = (branch: string, at: string) =>
        Effect.gen(function* () {
          const git = repoGit(placement.repo!, engineHome)
          const current = yield* git("symbolic-ref", "-q", "HEAD")
          const head = yield* git("rev-parse", "HEAD")
          const dirty = yield* git("status", "--porcelain", "--untracked-files=no")
          if (current.out !== `refs/heads/${branch}`) return `the stable checkout is on ${current.out || "a detached HEAD"}, not ${branch}`
          if (head.out !== at) return `the stable checkout is at ${head.out.slice(0, 12)}, not the expected ${at.slice(0, 12)}`
          if (dirty.out !== "") return "the stable checkout has uncommitted changes to tracked files; commit or stash them"
          return undefined
        })

      const fail = (release: Evolution.Release, status: "failed" | "invalidated" | "blocked", reason: string) =>
        Effect.gen(function* () {
          const saved = yield* step(release, status, reason, { reason })
          // A failed or invalidated release returns the mission to the person; a blocked one waits to be resumed.
          if (status !== "blocked" && release.approval.operation === "merge_and_activate")
            yield* missions.move(release.missionID, ["promoting"], "blocked", { reason: `release ${status}: ${reason}` }).pipe(Effect.ignore)
          return saved
        })

      const pipeline = (id: string, operation: string | undefined) =>
        Effect.gen(function* () {
          let release = yield* get(id)
          const repo = placement.repo
          if (!repo) return yield* fail(release, "failed", "the stable checkout is unknown")
          const hook = (status: Evolution.ReleaseStatus) => (options.beforeStep ? options.beforeStep(status, release) : Effect.void)
          // A crash during activation: if the switch already happened, finish recording it instead of merging again.
          if (release.status === "activating" && release.mergedCommit) {
            const head = yield* repoGit(repo, engineHome)("rev-parse", `refs/heads/${release.approval.targetBranch}`)
            const pending = readPending(placement.home)
            if (pending?.releaseID === release.id && pending.action === "activate")
              return yield* step(release, "pending_restart", "restart OpenCode to finish: the next start fast-forwards the stable checkout to the release and checks its health", { mode: "checkout" })
            if (head.out === release.mergedCommit) return yield* finish(release, release.mode ?? modeOf({ repo, moduleRoot: currentRoot(), harnessHome, cwd: process.cwd() }) ?? "direct", undefined)
          }
          // From the top of the pipeline on every (re)start: each step is idempotent.
          while (release.reconciliations <= MAX_RECONCILIATIONS) {
            yield* hook("merging")
            // A Stop-All halts the release between steps; nothing switches while the harness is halted.
            if (ControlHalt.halted()) return yield* fail(release, "blocked", HALTED)
            const isRollback = release.approval.operation === "rollback"
            const invalid = isRollback ? yield* staleRollback(release) : yield* stale(release)
            if (invalid) return yield* fail(release, "invalidated", invalid)
            const head = yield* repoGit(repo, engineHome)("rev-parse", `refs/heads/${release.approval.targetBranch}`)
            if (!head.ok) return yield* fail(release, "failed", `the stable branch ${release.approval.targetBranch} could not be read`)
            if (head.out !== release.base) {
              if (release.reconciliations >= MAX_RECONCILIATIONS) return yield* fail(release, "failed", `the stable branch kept moving; reconciled ${release.reconciliations} times`)
              release = yield* step(release, "reconciling", `the stable branch moved to ${head.out.slice(0, 12)}; merging again and repeating the gates`, {
                base: head.out,
                reconciliations: release.reconciliations + 1,
              })
            }
            release = yield* step(release, "merging", `merging ${release.approval.candidateCommit.slice(0, 12)} onto ${release.base.slice(0, 12)} under trusted control`)
            const merged: Merged = isRollback ? yield* restoreCommit(release, release.base) : yield* merge(release, release.base)
            if (merged.kind === "conflicts") return yield* fail(release, "failed", `the merge conflicts in: ${merged.conflicts.slice(0, 20).join(", ")}`)
            if (merged.kind === "error") return yield* fail(release, "failed", merged.error)
            // Resource watchdog: a build that would fill the disk is not started.
            // Measured where the build goes. A disk that cannot be measured does not block the release, but is logged.
            const measured = yield* Effect.promise(() =>
              fs.statfs(existsSync(releasesDir) ? releasesDir : placement.home).then(
                (stat) => stat.bavail * stat.bsize,
                () => undefined,
              ),
            )
            if (measured === undefined) yield* Effect.logWarning("release: the free disk space could not be measured; building anyway")
            const free = measured ?? Number.POSITIVE_INFINITY
            if (free < MIN_FREE_BYTES) return yield* fail(release, "blocked", `only ${Math.round(free / 1024 / 1024)} MB of disk space is free; free at least ${MIN_FREE_BYTES / 1024 / 1024 / 1024} GB, then resume`)
            release = yield* step(release, "building", `building the exact merged commit ${merged.commit.slice(0, 12)}`, { mergedCommit: merged.commit, mergedTree: merged.tree })
            yield* hook("building")
            const stage = path.join(releasesDir, release.id, "stage")
            if (!isRollback && !(yield* exportTree(merged.tree, stage))) return yield* fail(release, "failed", "the merged tree could not be exported for building")
            release = yield* step(
              release,
              "verifying",
              isRollback ? "checking that the retained build still starts and the data still suits it" : "re-running the build, typecheck, test, regression, protocol and migration gates on the merged commit",
            )
            yield* hook("verifying")
            if (ControlHalt.halted()) return yield* fail(release, "blocked", HALTED)
            const checks = isRollback ? yield* rollbackGates(release) : yield* gates(release, stage, release.base, merged.commit)
            release = yield* save({ ...release, gates: checks, timeUpdated: Date.now() })
            const failed = checks.filter((check) => check.status === "failed")
            if (failed.length > 0) return yield* fail(release, "failed", `the merged commit failed: ${failed.map((check) => check.category).join(", ")}`)
            if (!checks.some((check) => check.category === "build" && check.status === "passed") && existsSync(path.join(stage, "bun.lock")))
              return yield* fail(release, "failed", "the merged commit was not built")
            // The stable branch must still be where the merge was built; otherwise reconcile and repeat.
            const again = yield* repoGit(repo, engineHome)("rev-parse", `refs/heads/${release.approval.targetBranch}`)
            if (again.out !== release.base) continue

            // Safe point: no session mid-turn, no other operation running; the person sees the blockers meanwhile.
            release = yield* step(release, "waiting_safe_point", "waiting until no session is working and no operation is running")
            yield* hook("waiting_safe_point")
            const deadline = Date.now() + SAFE_POINT_WAIT_MS
            let blockers = yield* blockersNow(operation)
            while (blockers.length > 0 && Date.now() < deadline) {
              if (JSON.stringify(blockers) !== JSON.stringify(release.blockers)) release = yield* save({ ...release, blockers, timeUpdated: Date.now() })
              yield* Effect.sleep(options.safePointPollMs ?? 2000)
              blockers = yield* blockersNow(operation)
            }
            if (blockers.length > 0) return yield* fail({ ...release, blockers }, "blocked", "activation waits for a safe point: finish or pause the work listed, then resume")
            if (ControlHalt.halted()) return yield* fail(release, "blocked", HALTED)
            // A durable checkpoint of the database and every session's revision, just before anything switches.
            const checkpoint = path.join(releasesDir, release.id, "pre-activation.db")
            const file = (yield* db.all<{ readonly file: string }>(sql`PRAGMA database_list`).pipe(Effect.orDie)).find((item) => item.file)?.file
            if (file) {
              yield* Effect.promise(() => fs.rm(checkpoint, { force: true }))
              yield* db.run(sql`VACUUM INTO ${checkpoint}`).pipe(Effect.orDie)
              yield* Effect.promise(() => fs.chmod(checkpoint, 0o600))
            }
            release = yield* step(release, "activating", "activating the verified release", {
              blockers: [],
              ...(file ? { checkpoint } : {}),
              sessionRevisions: yield* sessionRevisions(),
              journal: yield* journalOf(),
            })
            yield* hook("activating")
            const last = isRollback ? yield* staleRollback(release) : yield* stale(release)
            if (last) return yield* fail(release, "invalidated", last)
            // A rollback is the person's own act on a finished release; a promotion still needs its mission's live authority.
            if (!isRollback && !(yield* missions.authorization(release.missionID))) return yield* fail(release, "blocked", "the mission's authority ended before activation; authorize it again, then resume")
            const finalHead = yield* repoGit(repo, engineHome)("rev-parse", `refs/heads/${release.approval.targetBranch}`)
            if (finalHead.out !== release.base) continue
            // The configuration the person chose goes back before the release runs, so the health checks see it.
            const configProblem = yield* restoreConfiguration(release)
            if (configProblem) return yield* fail(release, "blocked", configProblem)
            if (release.approval.configChoice?.restore)
              release = yield* save({
                ...release,
                progress: [...release.progress, { step: "activating", at: Date.now(), detail: `restored the release's configuration; the files it replaced are kept in ${path.join(releasesDir, release.id, "config-before")}` }],
                timeUpdated: Date.now(),
              })
            return yield* activate(release, merged.commit)
          }
          return yield* fail(release, "failed", `the stable branch kept moving; reconciled ${release.reconciliations} times`)
        })

      /** Runs the installed supervisor (never a shell), with a time limit, reading both of its streams. */
      const supervisor = (args: ReadonlyArray<string>) =>
        Effect.promise(async () => {
          const child = Bun.spawn(["bun", path.join(harnessHome, "revive.ts"), ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, OPENCODE_HARNESS_HOME: harnessHome } })
          const timer = setTimeout(() => child.kill("SIGTERM"), 15 * 60 * 1000)
          const [, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
          clearTimeout(timer)
          return { code, err: err.trim() }
        })

      /** Writes the pending checkout change, unless one for another release is waiting. */
      const writePending = (pending: Pending) =>
        Effect.gen(function* () {
          const existing = readPending(placement.home)
          if (existing && existing.releaseID !== pending.releaseID) return `a change for release ${existing.releaseID} is still waiting for the next start`
          yield* Effect.promise(() => writeAtomic(pendingFile(placement.home), JSON.stringify(pending, null, 2)))
          return undefined
        })

      const activate = (release: Evolution.Release, merged: string) =>
        Effect.gen(function* () {
          const repo = placement.repo!
          const branch = release.approval.targetBranch
          const mode = modeOf({ repo, moduleRoot: currentRoot(), harnessHome, cwd: process.cwd() }) ?? "direct"
          if (mode === "checkout") {
            // This process runs from the checkout: the change applies at the next start, before any module loads.
            const ready = yield* checkoutReady(branch, release.base)
            if (ready) return yield* fail(release, "blocked", ready)
            const refused = yield* writePending({ releaseID: release.id, action: "activate", repo, branch, from: release.base, to: merged })
            if (refused) return yield* fail(release, "blocked", refused)
            return yield* step(release, "pending_restart", "restart OpenCode to finish: the next start fast-forwards the stable checkout to the release and checks its health", { mode })
          }
          if (mode === "supervisor") {
            // The installed supervisor fills the idle slot and swaps the pointer atomically; the live slot is untouched.
            const result = yield* supervisor(["activate", repo, REF(release.id), `evolution release ${release.id}`])
            if (result.code !== 0) return yield* fail(release, "failed", `the supervisor could not activate the release: ${result.err.split("\n").at(-1) || `exit ${result.code}`}`)
          }
          // Keep the stable branch on the release so later candidates start from it (local only, never pushed).
          const ready = yield* checkoutReady(branch, release.base)
          if (ready && mode === "direct") return yield* fail(release, "blocked", ready)
          if (!ready) {
            const moved = yield* repoGit(repo, engineHome)("merge", "--ff-only", "--no-edit", merged)
            if (!moved.ok) return yield* fail(release, "failed", `the stable checkout could not fast-forward: ${moved.err}`)
            // Locked dependencies that changed are installed in the checkout; if they cannot be, it goes back.
            const lockChanged = !(yield* repoGit(repo, engineHome)("diff", "--quiet", release.base, merged, "--", "bun.lock")).ok
            if (lockChanged && existsSync(path.join(repo, "bun.lock"))) {
              const home = gateHome(release.id)
              yield* Effect.promise(() => fs.mkdir(path.join(home, "tmp"), { recursive: true }))
              const installed = yield* run(repo, "bun install --frozen-lockfile", { home, writable: [repo, home] })
              if (installed.exit !== 0) {
                yield* repoGit(repo, engineHome)("reset", "--keep", release.base)
                return yield* fail(release, "failed", `the release's locked dependencies did not install in the stable checkout (exit ${installed.exit}); it is back where it was`)
              }
            }
          }
          return yield* finish(release, mode, ready)
        })

      /**
       * Records an activation. Under the supervisor the new slot checks its own health when it starts. Run directly (an
       * installed binary or another checkout), the controller checks the activated checkout at once: it starts, it is the
       * release, and it serves the released protocol; when any fails, the last good release is restored.
       */
      const finish = (release: Evolution.Release, mode: NonNullable<Evolution.Release["mode"]>, note: string | undefined) =>
        Effect.gen(function* () {
          const activated = yield* step(
            release,
            "activated",
            `${mode === "supervisor" ? "the supervisor switched to the release" : "the stable checkout is at the release"}${note ? `; the stable branch was left as it is (${note})` : ""}; restart OpenCode to run it`,
            { mode },
          )
          if (mode !== "direct") return activated
          const repo = placement.repo!
          const home = gateHome(release.id)
          yield* Effect.promise(() => fs.mkdir(path.join(home, "tmp"), { recursive: true }))
          const head = yield* repoGit(repo, engineHome)("rev-parse", "HEAD")
          const started = existsSync(path.join(repo, EvolutionRuntime.ENTRY)) ? yield* run(repo, `bun ${EvolutionRuntime.START.join(" ")} --version`, { home, writable: [home], readable: [repo], timeoutMs: 120_000 }) : undefined
          const document = "packages/protocol/openapi.json"
          // `repoGit` drops trailing whitespace, so the file's last newline must go too before the two are compared.
          const served = (yield* Effect.promise(() => fs.readFile(path.join(repo, document), "utf8").catch(() => ""))).trimEnd()
          const released = (yield* repoGit(repo, engineHome)("show", `${release.mergedCommit}:${document}`)).out
          const checks: Evolution.VerificationCheck[] = [
            { category: "build", status: head.out === release.mergedCommit ? "passed" : "failed", summary: head.out === release.mergedCommit ? "the stable checkout is the released commit" : "the stable checkout is not the released commit", details: [], evidence: [] },
            {
              category: "terminal",
              status: !started ? "skipped" : started.exit === 0 ? "passed" : "failed",
              summary: !started ? "no CLI entry to start" : started.exit === 0 ? "the released CLI starts" : `the released CLI does not start (exit ${started.exit})`,
              details: [],
              evidence: started ? [{ ...started, commit: release.mergedCommit! }] : [],
            },
            { category: "protocol", status: served === released ? "passed" : "failed", summary: served === released ? "the released protocol is in place" : "the protocol in place differs from the release", details: [], evidence: [] },
          ]
          const checked = yield* save({ ...activated, health: checks, timeUpdated: Date.now() })
          const failed = checks.filter((check) => check.status === "failed")
          if (failed.length > 0) return yield* restoreLocked(checked, `post-activation checks failed: ${failed.map((check) => check.summary).join("; ")}`)
          if (release.approval.operation === "merge_and_activate") yield* missions.move(release.missionID, ["promoting"], "promoted", { reason: null }).pipe(Effect.ignore)
          // Inventory first, so a release reads healthy only once it is retained and its mission retired.
          const kept = yield* retainSafely(checked)
          return yield* step(kept, "healthy", "post-activation checks passed: the released checkout starts and serves the released protocol (run under the supervisor or from the checkout for the in-process health checks)")
        })

      const launch = (id: string) =>
        Effect.gen(function* () {
          if (running.has(id)) return
          running.add(id)
          const holder = `release:${id}`
          const body = (handle: RuntimeScheduler.Handle) =>
            withLock(holder, pipeline(id, handle.id)).pipe(
              Effect.catchTag("EvolutionRelease.RefusedError", (error) => get(id).pipe(Effect.flatMap((release) => fail(release, "blocked", error.reason)))),
              Effect.onExit((exit) =>
                Effect.uninterruptible(
                  Effect.gen(function* () {
                    running.delete(id)
                    // A shutdown leaves the release where it was; the next start resumes it.
                    if (Exit.isSuccess(exit) || Exit.hasInterrupts(exit)) return
                    const release = yield* get(id).pipe(Effect.orElseSucceed(() => undefined))
                    if (release && ACTIVE.includes(release.status)) yield* fail(release, "failed", "the release stopped unexpectedly; its progress is kept").pipe(Effect.ignore)
                  }),
                ),
              ),
            )
          yield* scheduler.submit({ class: "evolution", label: `release ${id}` }, body).pipe(
            Effect.catchTag("RuntimeScheduler.QueueFullError", () =>
              Effect.gen(function* () {
                running.delete(id)
                const release = yield* get(id).pipe(Effect.orElseSucceed(() => undefined))
                if (release) yield* fail(release, "blocked", "the operation queue is full; resume the release shortly").pipe(Effect.ignore)
              }),
            ),
            Effect.asVoid,
          )
        })

      const approve = (request: Evolution.ApproveRequest & { readonly origin: EvolutionMissions.Origin }) =>
        local.withPermit(
          Effect.gen(function* () {
            if (request.origin !== "trusted_ui") return yield* new RefusedError({ reason: "only the person can approve a release, through the trusted interface" })
            const mission = yield* missions.get(request.id)
            if (request.confirmation !== mission.branch) return yield* new RefusedError({ reason: `type the branch name ${mission.branch} to approve` })
            const seen = yield* preview(request.id)
            if (seen.refusals.length > 0) return yield* new RefusedError({ reason: seen.refusals.join("; ") })
            if (seen.candidateCommit !== request.candidateCommit || seen.expectedBase !== request.expectedBase)
              return yield* new RefusedError({ reason: "the candidate or the stable branch changed since you reviewed it; review the release again" })
            const rows = yield* db.select().from(EvolutionReleaseTable).all().pipe(Effect.orDie)
            if (rows.some((row) => WAITING.includes(row.status))) return yield* new RefusedError({ reason: "another release is in progress, waiting, or being restored" })
            const report = yield* verification.report(request.id)
            const bound = {
              candidateCommit: seen.candidateCommit,
              candidateTree: seen.candidateTree,
              targetBranch: seen.targetBranch,
              expectedBase: seen.expectedBase,
              buildHash: report?.buildHash ?? "",
              migrationPlan: seen.migrationPlan,
              operation: "merge_and_activate" as const,
            }
            // The mission moves first, by compare-and-swap: a second approval at the same moment finds it moved.
            const moved = yield* missions.move(request.id, ["awaiting_approval"], "promoting", { reason: null })
            if (!moved) return yield* new RefusedError({ reason: "the mission is no longer awaiting approval" })
            const now = Date.now()
            const release: Evolution.Release = {
              id: `rel_${new Date(now).toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${randomUUID().slice(0, 6)}`,
              missionID: request.id,
              status: "approved",
              approval: { ...bound, digest: digestOf(bound), approvedAt: now },
              base: seen.expectedBase,
              gates: [],
              health: [],
              blockers: [],
              reconciliations: 0,
              progress: [{ step: "approved", at: now, detail: `approved ${seen.candidateCommit.slice(0, 12)} onto ${seen.targetBranch} at ${seen.expectedBase.slice(0, 12)}` }],
              timeCreated: now,
              timeUpdated: now,
            }
            yield* save(release)
            yield* launch(release.id)
            return release
          }),
        )

      const resume = (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) =>
        Effect.gen(function* () {
          if (input.origin !== "trusted_ui") return yield* new RefusedError({ reason: "only the person can resume a release, through the trusted interface" })
          const release = yield* get(input.id)
          if (release.status !== "blocked") return yield* new RefusedError({ reason: `the release is ${release.status}; only a blocked release can be resumed` })
          if (running.has(input.id)) return yield* new RefusedError({ reason: "the release is still finishing its last run; try again shortly" })
          const resumed = yield* step(release, "approved", "resumed by the person", { blockers: [] })
          yield* launch(release.id)
          return resumed
        })

      const abandon = (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) =>
        Effect.gen(function* () {
          if (input.origin !== "trusted_ui") return yield* new RefusedError({ reason: "only the person can abandon a release, through the trusted interface" })
          const release = yield* get(input.id)
          if (running.has(input.id) || (release.status !== "approved" && ACTIVE.includes(release.status)))
            return yield* new RefusedError({ reason: "the release is running; wait until it waits or finishes" })
          if (release.status === "activated") return yield* withLock(`restore:${release.id}`, restore(release, "abandoned by the person"))
          if (!["approved", "blocked", "pending_restart"].includes(release.status)) return yield* new RefusedError({ reason: `the release is ${release.status}; there is nothing to abandon` })
          const pending = readPending(placement.home)
          if (pending?.releaseID === release.id) yield* Effect.promise(() => fs.rm(pendingFile(placement.home), { force: true }))
          return yield* fail(release, "failed", "abandoned by the person")
        })

      /** Reads what the CLI's pre-boot step did with a pending checkout change, and clears it. */
      const pendingOutcome = Effect.promise(async () => {
        const text = await fs.readFile(pendingResultFile(placement.home), "utf8").catch(() => undefined)
        if (!text) return undefined
        await fs.rm(pendingResultFile(placement.home), { force: true })
        try {
          return JSON.parse(text) as { readonly releaseID: string; readonly action: Pending["action"]; readonly ok: boolean; readonly detail: string }
        } catch {
          return undefined
        }
      })

      const health = (release: Evolution.Release, probes: Readonly<Record<string, Effect.Effect<boolean>>>) =>
        Effect.gen(function* () {
          const checks: Evolution.VerificationCheck[] = []
          const root = currentRoot()!
          const head = yield* repoGit(root, engineHome)("rev-parse", "HEAD")
          checks.push({ category: "build", status: head.out === release.mergedCommit ? "passed" : "failed", summary: head.out === release.mergedCommit ? "the running harness is the released commit" : `the running harness is ${head.out.slice(0, 12)}, not the release`, details: [], evidence: [] })
          const journal = new Set(yield* journalOf())
          const missing = migrationsOf(root).filter((id) => !journal.has(id))
          checks.push({ category: "migration", status: missing.length === 0 ? "passed" : "failed", summary: missing.length === 0 ? "every migration of the release is applied" : `${missing.length} migration(s) of the release are not applied`, details: missing, evidence: [] })
          // Every session from before activation is still there, at its revision or newer (none rolled back).
          const present = new Map((yield* sessionRevisions()).map((item) => [item.id, item.updated]))
          const lost = (release.sessionRevisions ?? []).filter((item) => !present.has(item.id))
          const regressed = (release.sessionRevisions ?? []).filter((item) => present.has(item.id) && present.get(item.id)! < item.updated)
          checks.push({
            category: "sessions",
            status: lost.length + regressed.length === 0 ? "passed" : "failed",
            summary:
              lost.length + regressed.length === 0
                ? `all ${release.sessionRevisions?.length ?? 0} session(s) from before activation are present at their revision or newer`
                : `${lost.length} session(s) missing and ${regressed.length} rolled back since activation`,
            details: [...lost, ...regressed].map((item) => item.id).slice(0, 20),
            evidence: [],
          })
          const document = "packages/protocol/openapi.json"
          const expected = (yield* repoGit(placement.repo!, engineHome)("show", `${release.mergedCommit}:${document}`)).out
          const actual = (yield* Effect.promise(() => fs.readFile(path.join(root, document), "utf8").catch(() => ""))).trimEnd()
          checks.push({ category: "protocol", status: expected === actual ? "passed" : "failed", summary: expected === actual ? "the served protocol is the released one" : "the served protocol differs from the release", details: [], evidence: [] })
          for (const [name, probe] of Object.entries(probes)) {
            const ok = yield* probe.pipe(Effect.catchCause(() => Effect.succeed(false)))
            checks.push({ category: name === "server" ? "connectivity" : "review", status: ok ? "passed" : "failed", summary: `${name}: ${ok ? "available" : "not available"}`, details: [], evidence: [] })
          }
          return checks
        })

      const restore = (release: Evolution.Release, reason: string) =>
        Effect.gen(function* () {
          const repo = placement.repo!
          const base = release.base
          const branch = release.approval.targetBranch
          const migrated = (yield* journalOf()).length > (release.journal?.length ?? 0)
          // The older code would run on a database the release migrated: the checkpoint from before activation is kept and named.
          const note = migrated && release.checkpoint ? `; the database was migrated by the release, and its checkpoint from before activation is kept at ${release.checkpoint} (restore it with /recovery if the older version cannot read the data)` : ""
          let restoring = yield* step(release, "restoring", `${reason}; restoring the last good release${note}`, { reason })
          if (release.mode === "supervisor") {
            const result = yield* supervisor(["activate", repo, BASE_REF(release.id), `restore after failed release ${release.id}`])
            if (result.code !== 0) return yield* step(restoring, "failed", `${reason}; the supervisor could not restore the last good release (exit ${result.code})${note}`)
          }
          if (release.mode === "checkout") {
            const refused = yield* writePending({ releaseID: release.id, action: "restore", repo, branch, from: release.mergedCommit!, to: base })
            if (refused) return yield* step(restoring, "failed", `${reason}; ${refused}${note}`)
            return yield* save({ ...restoring, reason: `${reason}; restart OpenCode to return to the last good release${note}`, timeUpdated: Date.now() })
          }
          const git = repoGit(repo, engineHome)
          const current = yield* git("rev-parse", `refs/heads/${branch}`)
          if (current.out === release.mergedCommit) {
            const onBranch = (yield* git("symbolic-ref", "-q", "HEAD")).out === `refs/heads/${branch}`
            // On the branch, `--keep` refuses rather than lose local changes; elsewhere only the branch ref moves, by
            // compare-and-swap. Either way the release commit stays reachable under its private ref.
            const back = onBranch ? yield* git("reset", "--keep", base) : yield* git("update-ref", `refs/heads/${branch}`, base, release.mergedCommit!)
            if (!back.ok) return yield* step(restoring, "failed", `${reason}; the stable branch could not return to ${base.slice(0, 12)}: ${back.err}${note}`)
          }
          if (release.approval.operation === "merge_and_activate")
            yield* missions.move(release.missionID, ["promoting"], "blocked", { reason: `the release was rolled back: ${reason}` }).pipe(Effect.ignore)
          restoring = yield* step(restoring, "restored", `the last good release is back${note}; restart OpenCode if it is still running the failed release`)
          return restoring
        })
      const restoreLocked = (release: Evolution.Release, reason: string) =>
        restore(release, reason)

      const watchdog = (probes: Readonly<Record<string, Effect.Effect<boolean>>> = {}) =>
        Effect.gen(function* () {
          const moduleRoot = currentRoot()
          if (!moduleRoot || !placement.repo) return undefined
          const outcome = yield* pendingOutcome
          if (outcome) {
            const release = yield* get(outcome.releaseID).pipe(Effect.orElseSucceed(() => undefined))
            if (release && outcome.action === "activate" && !outcome.ok) return yield* fail(release, "blocked", `the stable checkout was not switched at start: ${outcome.detail}`)
            if (release && outcome.action === "restore") {
              const done = yield* step(release, outcome.ok ? "restored" : "failed", outcome.ok ? "the stable checkout is back on the last good release" : `the stable checkout could not be restored at start: ${outcome.detail}`)
              if (outcome.ok && release.approval.operation === "merge_and_activate")
                yield* missions.move(release.missionID, ["promoting"], "blocked", { reason: "release failed its health checks and was rolled back" }).pipe(Effect.ignore)
              return done
            }
          }
          const head = yield* repoGit(moduleRoot, engineHome)("rev-parse", "HEAD")
          const candidates = (yield* db.select().from(EvolutionReleaseTable).orderBy(desc(EvolutionReleaseTable.time_updated)).all().pipe(Effect.orDie)).map((row) => row.release)
          const release = candidates.find((item) => (item.status === "activated" || item.status === "pending_restart") && item.mergedCommit === head.out)
          if (!release) return undefined
          const checks = yield* health(release, probes)
          const checked = yield* save({ ...release, health: checks, timeUpdated: Date.now() })
          const failed = checks.filter((check) => check.status === "failed")
          if (failed.length > 0)
            return yield* withLock(`restore:${release.id}`, restore(checked, `post-activation health checks failed: ${failed.map((check) => check.summary).join("; ")}`)).pipe(
              Effect.catchTag("EvolutionRelease.RefusedError", (error) => step(checked, "failed", `post-activation health checks failed and the restore could not start: ${error.reason}`)),
            )
          if (release.approval.operation === "merge_and_activate") yield* missions.move(release.missionID, ["promoting"], "promoted", { reason: null }).pipe(Effect.ignore)
          // The pre-boot step watches a just-switched checkout for this mark; without it, a crash at start returns to the last good commit.
          yield* Effect.promise(() => writeAtomic(startedFile(placement.home), JSON.stringify({ releaseID: release.id, at: Date.now() })))
          const kept = yield* retainSafely(checked)
          return yield* step(kept, "healthy", "post-activation health checks passed")
        })


      // ---------------------------------------------------------------- inventory (`§8.15`)

      const RELEASE_ID = /^rel_\d{14}_[0-9a-f]{6}$/
      const manifestFile = (id: string) => path.join(releasesDir, id, "manifest.json")
      const stageOf = (id: string) => path.join(releasesDir, id, "stage")
      const engineKey = Effect.promise(() => EvolutionSnapshot.keyAt(placement.home))
      const readManifest = (id: string) =>
        RELEASE_ID.test(id)
          ? Effect.promise(() =>
              fs.readFile(manifestFile(id), "utf8").then(
                (text) => JSON.parse(text) as Evolution.ReleaseManifest,
                () => undefined,
              ),
            )
          : Effect.succeed(undefined)
      const writeManifest = (manifest: Omit<Evolution.ReleaseManifest, "signature">) =>
        Effect.gen(function* () {
          const sealed = EvolutionInventory.seal(yield* engineKey, manifest)
          yield* Effect.promise(() => writeAtomic(manifestFile(manifest.id), JSON.stringify(sealed, null, 2)))
          return sealed
        })
      /** Changes a sealed manifest, only when its seal still holds: a changed manifest is never sealed again. */
      const reseal = (manifest: Evolution.ReleaseManifest, change: (rest: Omit<Evolution.ReleaseManifest, "signature">) => Omit<Evolution.ReleaseManifest, "signature">) =>
        Effect.gen(function* () {
          if (!EvolutionInventory.intact(yield* engineKey, manifest)) return undefined
          const { signature, ...rest } = manifest
          return yield* writeManifest(change(rest))
        })
      const manifests = () =>
        Effect.gen(function* () {
          const folders = yield* Effect.promise(() => fs.readdir(releasesDir).catch(() => [] as string[]))
          const found = yield* Effect.forEach(folders.filter((name) => RELEASE_ID.test(name)), (name) => readManifest(name))
          // Newest release first, by when each was first activated (ids are ordered by time too, breaking ties).
          return found
            .filter((item): item is Evolution.ReleaseManifest => item !== undefined)
            .sort((a, b) => (b.activations[0]?.at ?? 0) - (a.activations[0]?.at ?? 0) || b.id.localeCompare(a.id))
        })
      const trusted = () =>
        Effect.gen(function* () {
          const key = yield* engineKey
          return (yield* manifests()).filter((item) => EvolutionInventory.intact(key, item))
        })
      /** A migration's text from an inline index or its own file. */
      const inlineEntry = (index: string, id: string) => {
        const at = index.indexOf(`"${id}"`)
        if (at < 0) return undefined
        const end = index.indexOf("] }", at)
        return end < 0 ? undefined : `{ id: ${index.slice(at, end + 3)}`
      }
      const MIGRATIONS = "packages/core/src/database"
      /**
       * A migration's text: from the stable checkout, else from any retained release's source (after a rollback the
       * checkout no longer has newer migrations, but the release that added them does).
       */
      const migrationText = (id: string) =>
        Effect.gen(function* () {
          const git = repoGit(placement.repo!, engineHome)
          const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf8").catch(() => undefined))
          const own = yield* read(path.join(placement.repo!, MIGRATIONS, "migration", `${id}.ts`))
          if (own) return own
          const inline = inlineEntry((yield* read(path.join(placement.repo!, MIGRATIONS, "migration.gen.ts"))) ?? "", id)
          if (inline) return inline
          for (const manifest of yield* trusted()) {
            const file = yield* git("show", `${manifest.sourceCommit}:${MIGRATIONS}/migration/${id}.ts`)
            if (file.ok) return file.out
            const index = yield* git("show", `${manifest.sourceCommit}:${MIGRATIONS}/migration.gen.ts`)
            const entry = index.ok ? inlineEntry(index.out, id) : undefined
            if (entry) return entry
          }
          return undefined
        })
      const classifyAll = (ids: ReadonlyArray<string>) =>
        Effect.forEach(ids, (id) => migrationText(id).pipe(Effect.map((text) => EvolutionInventory.classify(id, text)))).pipe(Effect.map((items) => new Map(items.map((item) => [item.id, item]))))
      const configNow = () =>
        Effect.promise(async () =>
          Object.fromEntries(
            (
              await Promise.all(
                placement.configFiles.map(async (file) => {
                  const bytes = await fs.readFile(file).catch(() => undefined)
                  return bytes ? ([[file, EvolutionInventory.sha(bytes)]] as const) : []
                }),
              )
            ).flat(),
          ),
        )
      const databaseFile = () => db.all<{ readonly file: string }>(sql`PRAGMA database_list`).pipe(Effect.orDie, Effect.map((rows) => rows.find((item) => item.file)?.file || undefined))

      /**
       * Rewrites the recovery launcher's sealed index (only manifests whose seal holds, each with its build's content hash)
       * and installs the launcher, read-only, once a copy of it has run against that index.
       */
      const writeIndex = () =>
        Effect.gen(function* () {
          const all = yield* trusted()
          const ids = [...new Set([...migrationsOf(placement.repo!), ...all.flatMap((item) => item.migrations)])]
          const kinds = Object.fromEntries([...(yield* classifyAll(ids)).values()].map((item) => [item.id, item.kind]))
          const database = yield* databaseFile()
          const previous = readSequence(yield* Effect.promise(() => fs.readFile(path.join(releasesDir, "inventory.json"), "utf8").catch(() => undefined)))
          const body = {
            version: 1,
            // Every index is numbered: the launcher refuses one older than the newest it has seen (no replay of old
            // indexes). The number comes from the clock and never goes below the last one, so a deleted or rolled-back
            // index file cannot leave the launcher refusing every new index.
            sequence: Math.max(previous + 1, Date.now()),
            ...(database ? { database } : {}),
            migrations: kinds,
            releases: all.map((item) => ({ id: item.id, status: item.status, sourceCommit: item.sourceCommit, folder: stageOf(item.id), entry: item.executable.entry, hash: item.executable.hash, migrations: item.migrations, at: item.activations[0]?.at ?? 0 })),
          }
          const seal = EvolutionInventory.sealIndex(yield* engineKey, body)
          yield* Effect.promise(() => writeAtomic(path.join(releasesDir, "inventory.json"), JSON.stringify({ ...body, seal }, null, 2)))
          const launcher = path.join(import.meta.dir, "recover.ts")
          if (launcher.startsWith("/$bunfs")) return
          const installed = path.join(harnessHome, "recover.ts")
          yield* Effect.promise(async () => {
            const source = await fs.readFile(launcher, "utf8").catch(() => undefined)
            if (!source || (await fs.readFile(installed, "utf8").catch(() => undefined)) === source) return
            await fs.mkdir(harnessHome, { recursive: true })
            // The new launcher replaces the old one only after it has listed the index it will be used with.
            const next = `${installed}.next`
            await fs.writeFile(next, source, { mode: 0o755 })
            const tried = Bun.spawnSync(["bun", next, "list"], { env: { ...process.env, OPENCODE_HARNESS_HOME: harnessHome, OPENCODE_RECOVER_RELEASES: releasesDir }, stdout: "ignore", stderr: "ignore" })
            if (tried.exitCode !== 0) return fs.rm(next, { force: true })
            await fs.chmod(next, 0o555)
            await fs.rename(next, installed)
          })
        })

      /** Seals the manifest of a build in its stage folder, with its dependency inventory and today's configuration beside it. */
      const retainBuild = (
        input: Pick<Evolution.ReleaseManifest, "id" | "missionID" | "sourceCommit" | "sourceTree" | "gates" | "health" | "activations" | "status"> & {
          readonly provenance: Pick<Evolution.ReleaseManifest["provenance"], "candidateCommit" | "base" | "approvedAt">
        },
      ) =>
        Effect.gen(function* () {
          const git = repoGit(placement.repo!, engineHome)
          const stage = stageOf(input.id)
          const lock = yield* Effect.promise(() => fs.readFile(path.join(stage, "bun.lock")).catch(() => undefined))
          const root = yield* Effect.promise(() => fs.readFile(path.join(stage, "package.json"), "utf8").then((text) => JSON.parse(text) as Record<string, Record<string, string> | undefined>, () => ({}) as Record<string, Record<string, string> | undefined>))
          const files = (yield* git("ls-tree", "-r", "--name-only", input.sourceTree)).out.split("\n").filter(Boolean).length
          const protocol = (yield* git("show", `${input.sourceCommit}:packages/protocol/openapi.json`)).out
          const stageMigrations = migrationsOf(stage)
          const config = yield* configNow()
          // The full resolved dependency inventory is kept beside the manifest, which seals its hash.
          const resolved = lock ? EvolutionSupplyChain.parseLock(lock.toString("utf8")) : undefined
          const dependencyInventory = resolved ? EvolutionSupplyChain.inventoryOf(resolved) : undefined
          if (dependencyInventory) yield* Effect.promise(() => writeAtomic(path.join(releasesDir, input.id, "dependencies.json"), dependencyInventory.text))
          yield* Effect.promise(async () => {
            for (const file of Object.keys(config)) await writeAtomic(path.join(releasesDir, input.id, "config", encodeURIComponent(file)), await fs.readFile(file, "utf8"))
          })
          yield* writeManifest({
            ...input,
            executable: { kind: existsSync(path.join(stage, EvolutionRuntime.ENTRY)) ? "source" : "none", folder: stage, entry: EvolutionRuntime.ENTRY, hash: yield* Effect.promise(() => EvolutionInventory.hashBuild(stage)) },
            assets: { files, hash: input.sourceTree },
            provenance: {
              ...input.provenance,
              builder: { bun: Bun.version, platform: `${process.platform}-${process.arch}`, os: `${os.type()} ${os.release()}` },
              gatesDigest: EvolutionInventory.sha(JSON.stringify(input.gates)),
            },
            dependencies: {
              lockHash: lock ? EvolutionInventory.sha(lock) : "",
              packages: { ...root.dependencies, ...root.devDependencies },
              ...(dependencyInventory ? { inventoryHash: dependencyInventory.hash } : {}),
            },
            protocolHash: protocol ? EvolutionInventory.sha(protocol) : "",
            schemaVersion: stageMigrations.at(-1) ?? "none",
            migrations: stageMigrations,
            config,
          })
        })

      /**
       * Builds and keeps the version `release` replaced, named like a release after its commit's date and hash. It carries no
       * gates: it is what was running. One that cannot be built is left out, which only means there is no way back to it.
       */
      const retainReplaced = (release: Evolution.Release) =>
        Effect.gen(function* () {
          const [seconds, tree] = (yield* repoGit(placement.repo!, engineHome)("show", "-s", "--format=%ct %T", release.base)).out.split(" ")
          const at = Number(seconds) * 1000
          if (!tree || !at) return
          const id = `rel_${new Date(at).toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${release.base.slice(0, 6)}`
          const stage = stageOf(id)
          const home = gateHome(id)
          yield* Effect.promise(() => fs.mkdir(path.join(home, "tmp"), { recursive: true }))
          const built =
            (yield* exportTree(tree, stage)) &&
            (!existsSync(path.join(stage, "bun.lock")) || (yield* run(stage, "bun install --frozen-lockfile", { home, writable: [stage, home], readable: [stage] })).exit === 0)
          yield* Effect.promise(() => fs.rm(home, { recursive: true, force: true }))
          if (!built) {
            yield* Effect.logWarning(`release: the version before ${release.id} could not be built, so it cannot be rolled back to`)
            return yield* Effect.promise(() => fs.rm(path.join(releasesDir, id), { recursive: true, force: true }))
          }
          yield* retainBuild({
            id,
            missionID: release.missionID,
            sourceCommit: release.base,
            sourceTree: tree,
            provenance: { candidateCommit: release.base, base: release.base, approvedAt: at },
            gates: [],
            health: [],
            activations: [
              { at, action: "activated", detail: "in use before the first /evolve release" },
              { at: Date.now(), action: "superseded", detail: `replaced by ${release.id}` },
            ],
            status: "retained",
          })
        })

      /**
       * A release just proved healthy: its manifest joins the inventory as the current release, every other current one is
       * demoted first, old builds beyond the retention are pruned (their evidence stays), and the mission's candidate
       * authority, runtime and confined sessions end. Running it twice changes nothing more.
       */
      const retain = (release: Evolution.Release) =>
        Effect.gen(function* () {
          const now = Date.now()
          const isRollback = release.approval.operation === "rollback"
          const currentID = isRollback ? release.rollbackOf! : release.id
          const existing = yield* trusted()
          const recorded = existing.find((item) => item.id === currentID)
          const already = recorded?.status === "current" && recorded.activations.some((item) => item.detail.includes(release.id))
          if (!already) {
            for (const other of existing.filter((item) => item.status === "current" && item.id !== currentID))
              yield* reseal(other, (rest) => ({ ...rest, status: "retained", activations: [...rest.activations, { at: now, action: isRollback ? "rolled_back_from" : "superseded", detail: `replaced by ${currentID} (${release.id})` }] }))
            if (isRollback && recorded)
              yield* reseal(recorded, (rest) => ({ ...rest, status: "current", activations: [...rest.activations, { at: now, action: "rolled_back_to", detail: `rolled back to by ${release.id}` }] }))
            if (!isRollback) {
              // The version the first release replaced was never a release itself; it is kept too, so there is a way back from it.
              if (existing.length === 0) yield* retainReplaced(release)
              yield* retainBuild({
                id: release.id,
                missionID: release.missionID,
                sourceCommit: release.mergedCommit!,
                sourceTree: release.mergedTree!,
                provenance: { candidateCommit: release.approval.candidateCommit, base: release.base, approvedAt: release.approval.approvedAt },
                gates: release.gates,
                health: release.health,
                activations: [{ at: now, action: "activated", detail: `activated by ${release.id} (${release.mode ?? "direct"})` }],
                status: "current",
              })
            }
            if (versions._tag === "Some")
              yield* versions.value
                .record({ kind: isRollback ? "rollback" : "code", what: isRollback ? `Rolled back to release ${release.rollbackOf}` : `Released ${release.id} from /evolve`, why: release.missionID, madeBy: "/evolve", snapshot: currentID, status: "kept" })
                .pipe(Effect.ignore)
          }
          // Retention: the current build and the newest few others stay runnable; older ones keep only their evidence.
          // The status is written before the build goes, and only the release's own stage folder is ever removed.
          for (const old of (yield* trusted()).filter((item) => item.status === "retained").slice(RETAINED_BUILDS)) {
            yield* reseal(old, (rest) => ({ ...rest, status: "pruned" }))
            yield* Effect.promise(() => Promise.all([fs.rm(stageOf(old.id), { recursive: true, force: true }), fs.rm(path.join(releasesDir, old.id, "pre-activation.db"), { force: true })]))
          }
          // Releases that ended without becoming healthy keep their record; their builds go, and their database checkpoint
          // too unless a restore named it for recovery.
          for (const row of yield* db.select().from(EvolutionReleaseTable).all().pipe(Effect.orDie))
            if (["failed", "invalidated", "restored"].includes(row.status))
              yield* Effect.promise(() =>
                Promise.all([
                  ...["stage", "home", "scratch"].map((name) => fs.rm(path.join(releasesDir, row.id, name), { recursive: true, force: true })),
                  ...(row.status === "restored" ? [] : [fs.rm(path.join(releasesDir, row.id, "pre-activation.db"), { force: true })]),
                ]),
              )
          yield* writeIndex()
          if (!isRollback) yield* retire(release.missionID)
        })
      /** Inventory work never turns a healthy activation into a failed one: a problem there is recorded on the release. */
      const retainSafely = (release: Evolution.Release) =>
        retain(release).pipe(
          Effect.as(release),
          Effect.catchCause((cause) => save({ ...release, progress: [...release.progress, { step: release.status, at: Date.now(), detail: `the release inventory could not be updated: ${Cause.pretty(cause).split("\n")[0]}` }], timeUpdated: Date.now() })),
        )

      /** Ends a finished mission's candidate authority, its running candidate and its confined sessions. */
      const retire = (missionID: string) =>
        Effect.gen(function* () {
          yield* missions.revoke(missionID)
          const mission = yield* missions.get(missionID).pipe(Effect.orElseSucceed(() => undefined))
          if (mission?.runtime && runtime._tag === "Some") yield* runtime.value.stop({ id: missionID, origin: "trusted_ui" }).pipe(Effect.ignore)
          for (const entry of yield* missions.confined()) if (entry.missionID === missionID) for (const session of entry.sessions) HarnessFirewall.releaseSession(session.id)
        })

      const history = () =>
        Effect.gen(function* () {
          const key = yield* engineKey
          return (yield* manifests()).map((manifest) => ({ manifest, intact: EvolutionInventory.intact(key, manifest) }))
        })

      const rollbackPreview = (releaseID: string) =>
        Effect.gen(function* () {
          const manifest = yield* readManifest(releaseID)
          const empty = { releaseID, sourceCommit: "", compatible: false, newerMigrations: [], configConflicts: [] }
          if (!manifest || !placement.repo) return { ...empty, problems: [`no retained release ${releaseID}`] }
          const problems: string[] = []
          const intact = EvolutionInventory.intact(yield* engineKey, manifest)
          if (!intact) problems.push("its manifest was changed after it was sealed; it is not trusted")
          if (manifest.status === "current") problems.push("it is already the current release")
          const stage = stageOf(manifest.id)
          if (manifest.status === "pruned" || manifest.executable.kind === "none" || !existsSync(path.join(stage, manifest.executable.entry))) problems.push("its retained build was pruned; only its evidence is kept")
          else if (intact && (yield* Effect.promise(() => EvolutionInventory.hashBuild(stage))) !== manifest.executable.hash) problems.push("its retained build changed since it was retained; it is not trusted")
          const reachable = yield* repoGit(placement.repo, engineHome)("cat-file", "-e", `${manifest.sourceCommit}^{commit}`)
          if (!reachable.ok) problems.push("its source commit is no longer in the repository")
          const journal = yield* journalOf()
          const known = new Set(manifest.migrations)
          const kinds = yield* classifyAll(journal.filter((id) => !known.has(id)))
          const compat = EvolutionInventory.compatibility({ journal, release: manifest.migrations, classify: (id) => kinds.get(id) ?? { id, kind: "unknown", reason: "its migration file could not be read" } })
          problems.push(...compat.problems)
          const conflicts = EvolutionInventory.configConflicts(manifest.config, yield* configNow())
          return { releaseID, sourceCommit: manifest.sourceCommit, compatible: compat.problems.length === 0, problems, newerMigrations: compat.newer, configConflicts: conflicts } satisfies Evolution.RollbackPreview
        })

      const rollback = (request: Evolution.RollbackRequest & { readonly origin: EvolutionMissions.Origin }) =>
        local.withPermit(
          Effect.gen(function* () {
            if (request.origin !== "trusted_ui") return yield* new RefusedError({ reason: "only the person can roll back, through the trusted interface" })
            if (request.confirmation !== request.releaseID) return yield* new RefusedError({ reason: `type the release id ${request.releaseID} to roll back to it` })
            const seen = yield* rollbackPreview(request.releaseID)
            if (seen.problems.length > 0) return yield* new RefusedError({ reason: seen.problems.join("; ") })
            const rows = yield* db.select().from(EvolutionReleaseTable).orderBy(desc(EvolutionReleaseTable.time_updated)).all().pipe(Effect.orDie)
            if (rows.some((row) => WAITING.includes(row.status))) return yield* new RefusedError({ reason: "another release is in progress, waiting, or being restored" })
            const manifest = (yield* readManifest(request.releaseID))!
            // The branch releases go to, not whatever the checkout happens to have checked out.
            const branch = rows.find((row) => row.status === "healthy")?.release.approval.targetBranch ?? (yield* repoGit(placement.repo!, engineHome)("symbolic-ref", "--short", "HEAD")).out
            const head = yield* repoGit(placement.repo!, engineHome)("rev-parse", `refs/heads/${branch}`)
            if (!branch || !head.ok) return yield* new RefusedError({ reason: "the stable branch could not be read" })
            const bound = {
              candidateCommit: manifest.sourceCommit,
              candidateTree: manifest.sourceTree,
              targetBranch: branch,
              expectedBase: head.out,
              buildHash: manifest.executable.hash,
              migrationPlan: [],
              operation: "rollback" as const,
              // What the person chose for the configuration, and today's configuration as they saw it.
              configChoice: { restore: request.restoreConfig === true, current: yield* configNow() },
            }
            const now = Date.now()
            const release: Evolution.Release = {
              id: `rel_${new Date(now).toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${randomUUID().slice(0, 6)}`,
              missionID: manifest.missionID,
              status: "approved",
              approval: { ...bound, digest: digestOf(bound), approvedAt: now },
              base: head.out,
              gates: [],
              health: [],
              blockers: [],
              reconciliations: 0,
              rollbackOf: manifest.id,
              restoreConfig: request.restoreConfig === true,
              progress: [{ step: "approved", at: now, detail: `roll back to ${manifest.id} (${manifest.sourceCommit.slice(0, 12)}); configuration ${request.restoreConfig ? `restored from the release (${seen.configConflicts.length} file(s) differ)` : "kept as it is"}` }],
              timeCreated: now,
              timeUpdated: now,
            }
            yield* save(release)
            yield* launch(release.id)
            return release
          }),
        )

      /**
       * Restores the retained release's configuration when the person chose to: each stored copy must match the hash in
       * the sealed manifest, today's files must be what the person saw, and today's are kept beside them once (never
       * overwritten by a retry). Returns why it could not, or undefined.
       */
      const restoreConfiguration = (release: Evolution.Release) =>
        Effect.gen(function* () {
          const choice = release.approval.configChoice
          if (!choice?.restore || !release.rollbackOf) return undefined
          const manifest = yield* readManifest(release.rollbackOf)
          if (!manifest || !EvolutionInventory.intact(yield* engineKey, manifest)) return "the retained release's manifest is not trusted"
          const now = yield* configNow()
          const before = path.join(releasesDir, release.id, "config-before")
          const changed = EvolutionInventory.configConflicts(choice.current, now)
          if (changed.length > 0 && !existsSync(before)) return `the configuration changed since you chose to restore it (${changed.join(", ")}); roll back again to choose with what is there now`
          return yield* Effect.promise(async () => {
            const stored = new Map<string, string>()
            for (const [file, hash] of Object.entries(manifest.config)) {
              const text = await fs.readFile(path.join(releasesDir, manifest.id, "config", encodeURIComponent(file)), "utf8").catch(() => undefined)
              if (text === undefined || EvolutionInventory.sha(text) !== hash) return `the stored copy of ${file} does not match the release's manifest`
              stored.set(file, text)
            }
            if (!existsSync(before))
              for (const file of placement.configFiles) {
                const text = await fs.readFile(file, "utf8").catch(() => undefined)
                if (text !== undefined) await writeAtomic(path.join(before, encodeURIComponent(file)), text)
              }
            for (const [file, text] of stored) await writeAtomic(file, text)
            return undefined
          })
        })

      /** A rollback stays valid while its target's manifest holds its seal and can still read the database. */
      const staleRollback = (release: Evolution.Release) =>
        Effect.gen(function* () {
          const seen = yield* rollbackPreview(release.rollbackOf ?? "")
          const blocking = seen.problems.filter((problem) => problem !== "it is already the current release")
          return blocking.length > 0 ? blocking.join("; ") : undefined
        })

      /** History is never rewritten: a rollback is a new commit on the stable branch whose tree is the release's. */
      const restoreCommit = (release: Evolution.Release, base: string) =>
        Effect.gen(function* () {
          const date = `${Math.floor(release.approval.approvedAt / 1000)} +0000`
          const git = repoGit(placement.repo!, engineHome, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date })
          const tree = release.approval.candidateTree
          const commit = yield* git("commit-tree", tree, "-p", base, "-m", `evolve: roll back to release ${release.rollbackOf} (${release.approval.candidateCommit.slice(0, 12)})`)
          if (!commit.ok) return { kind: "error" as const, error: commit.err || "the rollback commit could not be written" }
          yield* git("update-ref", REF(release.id), commit.out)
          yield* git("update-ref", BASE_REF(release.id), base)
          return { kind: "merged" as const, commit: commit.out, tree }
        })

      /** A retained release was verified when it was released: its build must still start, and the data must still suit it. */
      const rollbackGates = (release: Evolution.Release) =>
        Effect.gen(function* () {
          const manifest = yield* readManifest(release.rollbackOf ?? "")
          if (!manifest) return [{ category: "build" as const, status: "failed" as const, summary: "the retained release is gone", details: [], evidence: [] }]
          const home = gateHome(release.id)
          yield* Effect.promise(() => fs.rm(home, { recursive: true, force: true }).then(() => fs.mkdir(path.join(home, "tmp"), { recursive: true })))
          const stage = stageOf(manifest.id)
          const sameBuild = (yield* Effect.promise(() => EvolutionInventory.hashBuild(stage))) === manifest.executable.hash
          if (!sameBuild) return [{ category: "build" as const, status: "failed" as const, summary: "the retained build changed since it was retained", details: [], evidence: [] }]
          // The dependency inventory kept beside the manifest must still be the one its sealed hash names.
          const inventoryHash = manifest.dependencies?.inventoryHash
          const inventoryText = inventoryHash ? yield* Effect.promise(() => fs.readFile(path.join(releasesDir, manifest.id, "dependencies.json"), "utf8").catch(() => undefined)) : undefined
          const supplyChain: Evolution.VerificationCheck = !inventoryHash
            ? { category: "supply_chain", status: "passed", summary: "no dependency inventory was retained with this release", details: [], evidence: [] }
            : inventoryText !== undefined && EvolutionInventory.sha(inventoryText) === inventoryHash
              ? { category: "supply_chain", status: "passed", summary: "the retained dependency inventory matches its sealed hash", details: [], evidence: [] }
              : { category: "supply_chain", status: "failed", summary: "the retained dependency inventory is missing or changed since it was retained", details: [], evidence: [] }
          const started = yield* run(stage, `bun ${EvolutionRuntime.START.join(" ")} --version`, { home, writable: [home], readable: [stage], timeoutMs: 120_000 })
          const seen = yield* rollbackPreview(manifest.id)
          const protocolNow = (yield* repoGit(placement.repo!, engineHome)("show", `${release.base}:packages/protocol/openapi.json`)).out
          const before = EvolutionVerification.operations(protocolNow)
          const after = EvolutionVerification.operations((yield* repoGit(placement.repo!, engineHome)("show", `${manifest.sourceCommit}:packages/protocol/openapi.json`)).out)
          const removed = before && after ? EvolutionVerification.breaking(before, after) : []
          return [
            { category: "build" as const, status: started.exit === 0 ? ("passed" as const) : ("failed" as const), summary: started.exit === 0 ? "the retained build starts" : `the retained build does not start (exit ${started.exit})`, details: [], evidence: [{ ...started, commit: manifest.sourceCommit }] },
            {
              category: "migration" as const,
              status: seen.compatible ? ("passed" as const) : ("failed" as const),
              summary: seen.compatible ? `the data suits it (${seen.newerMigrations.length} newer migration(s), all expansions)` : "the data no longer suits it",
              details: seen.newerMigrations.map((item) => `${item.id}: ${item.kind}`),
              evidence: [],
            },
            supplyChain,
            // Rolling back can take operations away from newer clients; that is shown, not refused.
            { category: "protocol" as const, status: removed.length > 0 ? ("warning" as const) : ("passed" as const), summary: removed.length > 0 ? `${removed.length} operation change(s) newer clients may rely on` : "no operation is taken away", details: removed, evidence: [] },
          ] satisfies ReadonlyArray<Evolution.VerificationCheck>
        })

      const service: Interface = {
        preview,
        approve,
        resume,
        abandon,
        get,
        history,
        rollbackPreview,
        rollback,
        list: (input) =>
          (input?.missionID
            ? db.select().from(EvolutionReleaseTable).where(eq(EvolutionReleaseTable.mission_id, input.missionID)).orderBy(desc(EvolutionReleaseTable.time_updated)).all()
            : db.select().from(EvolutionReleaseTable).orderBy(desc(EvolutionReleaseTable.time_updated)).all()
          ).pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map((row) => row.release)),
          ),
        run: Effect.gen(function* () {
          // A release a crash interrupted resumes from the top; every step is idempotent and re-checks the approval.
          // One another live process is running is not interrupted.
          const held = (yield* RuntimeScheduler.operationsElsewhere(db, ["evolution"])).map((item) => item.label)
          const rows = yield* db.select().from(EvolutionReleaseTable).all().pipe(Effect.orDie)
          for (const row of rows) if (ACTIVE.includes(row.status) && !held.includes(`release ${row.id}`)) yield* launch(row.id)
          // A mission moved to promoting by an approval whose release was never recorded (a crash in between) goes back.
          for (const mission of yield* missions.list())
            if (mission.status === "promoting" && !rows.some((row) => row.mission_id === mission.id && row.status !== "failed" && row.status !== "invalidated" && row.status !== "restored"))
              yield* missions.move(mission.id, ["promoting"], "awaiting_approval", { reason: "the approval was interrupted before the release started; approve it again" }).pipe(Effect.ignore)
        }),
        watchdog,
      }
      return Service.of(service)
    }),
  )

/** Writes a file atomically (temporary file, then rename), private to the user. */
export const writeAtomic = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.${Date.now()}`
  await fs.writeFile(temp, text, { mode: 0o600 })
  await fs.rename(temp, file)
}

export const layer = makeLayer()

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, RuntimeScheduler.node, EvolutionMissions.node, EvolutionVerification.node, EvolutionRuntime.node, HarnessVersions.node],
})

// Used by `modeOf` and the pre-boot step; kept here so a reader sees the whole release flow in one place.
export const harnessHomeOf = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  env.OPENCODE_HARNESS_HOME && path.isAbsolute(env.OPENCODE_HARNESS_HOME) ? env.OPENCODE_HARNESS_HOME : path.join(os.homedir(), ".opencode-harness")
export const readPending = (home: string): Pending | undefined => {
  try {
    return JSON.parse(readFileSync(pendingFile(home), "utf8")) as Pending
  } catch {
    return undefined
  }
}
