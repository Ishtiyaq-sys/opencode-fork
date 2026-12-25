export * as EvolutionMissions from "./mission.js"

import fs from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { and, desc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Evolution } from "@opencode/schema/evolution"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { migrations } from "../database/migration.gen.js"
import { HarnessFirewall } from "../harness/firewall.js"
import { TrustedIssuer } from "../harness/issuer.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { SessionTable } from "../session/sql.js"
import { EvolutionCandidate } from "./candidate.js"
import { EvolutionContract } from "./contract.js"
import { EvolutionSnapshot } from "./snapshot.js"
import { EvolutionMissionTable } from "./sql.js"

/**
 * `§8.1`–`§8.4`: the trusted evolution controller's mission lifecycle.
 *
 * - `open` records the request as a structured contract and proposes a branch. It grants nothing.
 * - `authorize` is the person's explicit action through the trusted interface: they confirm the branch name at the
 *   revision they were shown. It is refused for any other origin (a model's Code Mode request, a tool), for a stale
 *   revision, inside a candidate process (no recursive evolution) and while the contract has open questions. It records
 *   an authorization with the process's one issuer, then snapshots the stable installation and prepares the candidate
 *   as a background `evolution` operation, so the session that asked is never blocked.
 * - Any failure fails closed: the mission is marked failed and its authority revoked.
 */

export const AUTHORIZATION_MS = 24 * 60 * 60 * 1000

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("EvolutionMissions.NotFoundError", {
  id: Schema.String,
}) {}
export class RefusedError extends Schema.TaggedError<RefusedError>()("EvolutionMissions.RefusedError", {
  reason: Schema.String,
}) {}

/** Who is asking: only the trusted interface may authorize. */
export type Origin = "trusted_ui" | "codemode" | "tool" | "other"

/** Where the stable installation lives; computed from the running process unless a test supplies it. */
export interface Placement {
  readonly repo: string | undefined
  readonly executable: string
  readonly candidates: string
  readonly home: string
  readonly configFiles: ReadonlyArray<string>
  readonly protectedPaths: ReadonlyArray<string>
  readonly copyExecutable: boolean
  /** Extra roots the issuer keeps out of candidate folders (tests). */
  readonly roots?: ReadonlyArray<HarnessFirewall.Root>
}

export interface Interface {
  readonly open: (input: {
    readonly projectID: string
    readonly request: string
    readonly constraints?: ReadonlyArray<string>
  }) => Effect.Effect<Evolution.Mission, RefusedError>
  readonly list: (input?: { readonly projectID?: string }) => Effect.Effect<ReadonlyArray<Evolution.Mission>>
  readonly get: (id: string) => Effect.Effect<Evolution.Mission, NotFoundError>
  readonly authorize: (
    input: Evolution.AuthorizeRequest & { readonly origin: Origin },
  ) => Effect.Effect<Evolution.Mission, NotFoundError | RefusedError>
  /**
   * Revokes a mission's authority and cancels or quarantines it. A plain cancel of a mission whose release is under way
   * (or done) is refused without touching its authority: that release is abandoned through the release controller.
   */
  readonly cancel: (input: Evolution.CancelRequest) => Effect.Effect<Evolution.Mission, NotFoundError | RefusedError>
  /** The mission's live authorization, for the trusted controller only (grant minting for workers). */
  readonly authorization: (id: string) => Effect.Effect<HarnessFirewall.EvolutionAuthorization | undefined>
  /** Moves a mission between statuses (development engine only); undefined when it was not in `from`. */
  readonly move: (
    id: string,
    from: ReadonlyArray<Evolution.MissionStatus>,
    to: Evolution.MissionStatus,
    extra?: {
      readonly reason?: string | null
      readonly developmentSessionID?: string
      readonly operationID?: string
      readonly whenOperation?: string
      readonly clearOperation?: boolean
    },
  ) => Effect.Effect<Evolution.Mission | undefined>
  /** Restores authority over an existing mission (after a restart or expiry): the person types its branch again. */
  readonly reauthorize: (
    input: Evolution.ReauthorizeRequest & { readonly origin: Origin },
  ) => Effect.Effect<Evolution.Mission, NotFoundError | RefusedError>
  /** Moves the base the candidate's own changes are measured from (after Reset & Pull Latest). */
  readonly rebase: (id: string, base: string) => Effect.Effect<void>
  /**
   * Writes a decrypted copy of the mission's stable database backup to `target` (the trusted controller only: for a
   * migration rehearsal in a sealed folder). Fails when the snapshot has no database or does not match its hash.
   */
  readonly snapshotDatabase: (id: string, target: string) => Effect.Effect<void, NotFoundError | RefusedError>
  /** Ends the mission's authority without changing its status (after a release or a cancellation). */
  readonly revoke: (id: string) => Effect.Effect<void>
  /** Where the stable checkout, the executable, candidates and the engine's home are (read-only to callers). */
  readonly placement: Placement
  /** Records (or clears) the candidate runtime last launched. */
  readonly setRuntime: (id: string, runtime: Evolution.Runtime | null) => Effect.Effect<void>
  /** Records a session the engine confined to the mission's candidate, so it is confined again after a restart. */
  readonly confine: (
    id: string,
    session: { readonly id: string; readonly role: "develop" | "review" },
  ) => Effect.Effect<void>
  /** Every session confined to a mission's candidate, with the candidate (to re-confine after a restart). */
  readonly confined: () => Effect.Effect<
    ReadonlyArray<{
      readonly missionID: string
      readonly candidate: Evolution.CandidatePaths
      readonly sessions: ReadonlyArray<{ readonly id: string; readonly role: "develop" | "review" }>
    }>
  >
  /** Replaces the contract (live steering), bumping its revision. */
  readonly revise: (id: string, contract: Evolution.Contract) => Effect.Effect<Evolution.Mission, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/EvolutionMissions") {}

type Row = typeof EvolutionMissionTable.$inferSelect

const toMission = (row: Row): Evolution.Mission => ({
  id: row.id,
  projectID: row.project_id,
  status: row.status,
  revision: row.revision,
  branch: row.branch,
  ...(row.base ? { base: row.base } : {}),
  contract: row.contract,
  ...(row.pins ? { pins: row.pins } : {}),
  ...(row.snapshot ? { snapshot: row.snapshot } : {}),
  ...(row.candidate ? { candidate: row.candidate } : {}),
  ...(row.operation_id ? { operationID: row.operation_id } : {}),
  ...(row.development_session_id ? { developmentSessionID: row.development_session_id } : {}),
  contractRevision: row.contract_revision,
  ...(row.runtime ? { runtime: row.runtime } : {}),
  ...(row.reason ? { reason: row.reason } : {}),
  ...(row.authorized_at ? { authorizedAt: row.authorized_at } : {}),
  ...(row.authorization_expires_at ? { authorizationExpiresAt: row.authorization_expires_at } : {}),
  timeCreated: row.time_created,
  timeUpdated: row.time_updated,
})

const git = async (cwd: string, ...args: string[]) => {
  const child = Bun.spawn(["git", ...args], { env: process.env, cwd, stdout: "pipe", stderr: "pipe" })
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  return { ok: code === 0, out: out.trim() }
}

/** The repository's components, for the contract: `packages/<name>` and each package's `src/<folder>`. */
export const layoutOf = async (repo: string): Promise<EvolutionContract.Layout> => {
  const names = await fs.readdir(path.join(repo, "packages")).catch(() => [] as string[])
  const packages = names.map((name) => `packages/${name}`)
  const folders = (
    await Promise.all(
      names.map(async (name) =>
        (await fs.readdir(path.join(repo, "packages", name, "src"), { withFileTypes: true }).catch(() => [])).map(
          (entry) => `packages/${name}/src/${entry.name}`,
        ),
      ),
    )
  ).flat()
  return { packages, folders }
}

const SUBSYSTEMS: Readonly<Record<string, string>> = {
  orchestration: "packages/core/src/orchestration",
  agent_manager: "packages/core/src/orchestration/agent-manager.ts",
  context_intelligence: "packages/core/src/session/context-intelligence.ts",
  router: "packages/core/src/orchestration/router.ts",
  learning: "packages/core/src/learning",
  verification: "packages/core/src/orchestration/verify.ts",
  keel: "packages/core/src/orchestration/keel.ts",
}

/** The stable release pinned as the mission's development authority: exact commit and the Git object of each subsystem. */
export const pinsOf = async (input: {
  readonly repo: string
  readonly manifest: EvolutionSnapshot.Manifest
}): Promise<Evolution.Pins> => {
  const entries = await Promise.all(
    Object.entries(SUBSYSTEMS).map(
      async ([name, place]) =>
        [name, (await git(input.repo, "rev-parse", `${input.manifest.commit}:${place}`)).out] as const,
    ),
  )
  const subsystems = Object.fromEntries(entries.filter((entry) => entry[1].length > 0))
  return {
    commit: input.manifest.commit,
    ...(input.manifest.branch ? { branch: input.manifest.branch } : {}),
    executable: input.manifest.executable.path,
    executableHash: input.manifest.executable.hash,
    harnessVersion: input.manifest.protocolVersion,
    ...(subsystems.keel ? { keelHash: subsystems.keel } : {}),
    schemaVersion: input.manifest.schemaVersion,
    protocolVersion: input.manifest.protocolVersion,
    subsystems,
  }
}

const protocolVersion = async () =>
  fs.readFile(path.join(import.meta.dir, "..", "..", "..", "protocol", "package.json"), "utf8").then(
    (text) => (JSON.parse(text) as { readonly version?: string }).version ?? "unknown",
    () => "unknown",
  )

export const defaultPlacement = (global: Global.Interface): Placement => {
  const roots = HarnessFirewall.inventory()
  const repo = roots.find((root) => root.category === "source")?.path
  return {
    repo,
    executable: process.execPath,
    candidates: path.join(global.data, "evolve"),
    home: path.join(OrchestrationHome.dir(), "evolution"),
    configFiles: [path.join(global.config, "opencode.json"), path.join(global.config, "opencode.jsonc")],
    protectedPaths: roots.filter((root) => !root.candidates).map((root) => root.path),
    copyExecutable: true,
  }
}

export const makeLayer = (placementOf: (global: Global.Interface) => Placement) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const scheduler = yield* RuntimeScheduler.Service
      const placement = placementOf(yield* Global.Service)
      const authorizations = new Map<string, HarnessFirewall.EvolutionAuthorization>()

      const row = (id: string) =>
        db.select().from(EvolutionMissionTable).where(eq(EvolutionMissionTable.id, id)).get().pipe(Effect.orDie)
      const found = (id: string) =>
        Effect.gen(function* () {
          const value = yield* row(id)
          if (!value) return yield* new NotFoundError({ id })
          return value
        })
      const publish = (mission: Row) =>
        bus
          .publish(Evolution.Event.MissionChanged, {
            missionID: mission.id,
            status: mission.status,
            revision: mission.revision,
          })
          .pipe(Effect.ignore)
      /** Moves a mission on only from the statuses expected, bumping its revision. */
      const transition = (
        id: string,
        from: ReadonlyArray<Evolution.MissionStatus>,
        set: Partial<Omit<Row, "id" | "revision">>,
        guard?: (current: Row) => boolean,
      ) =>
        Effect.gen(function* () {
          const current = yield* row(id)
          if (!current || !from.includes(current.status) || (guard && !guard(current))) return undefined
          const now = yield* Clock.currentTimeMillis
          const next = yield* db
            .update(EvolutionMissionTable)
            .set({ ...set, revision: current.revision + 1, time_updated: now })
            .where(and(eq(EvolutionMissionTable.id, id), eq(EvolutionMissionTable.revision, current.revision)))
            .returning()
            .get()
            .pipe(Effect.orDie)
          if (next) yield* publish(next)
          return next
        })
      const revoke = (id: string) =>
        Effect.sync(() => {
          authorizations.delete(id)
          TrustedIssuer.issuer.revokeMission(id)
        })

      // A restart ends all authority (it lived in memory); missions caught mid-preparation failed and say why.
      // A mission another live process is working on is not a leftover: its authority lives there.
      const now = yield* Clock.currentTimeMillis
      const held = yield* RuntimeScheduler.heldElsewhere(db, ["evolution"])
      const abandoned = or(isNull(EvolutionMissionTable.operation_id), notInArray(EvolutionMissionTable.operation_id, held))
      yield* db
        .update(EvolutionMissionTable)
        .set({
          status: "failed",
          reason:
            "interrupted by a restart before the candidate was ready; its authority ended with the restart, so open a new mission to try again",
          time_updated: now,
        })
        .where(and(inArray(EvolutionMissionTable.status, ["authorized", "snapshotting", "preparing"]), abandoned))
        .run()
        .pipe(Effect.orDie)
      // Every candidate stays protected from ordinary sessions across restarts, whatever its mission's status.
      for (const prepared of yield* db
        .select({ candidate: EvolutionMissionTable.candidate })
        .from(EvolutionMissionTable)
        .all()
        .pipe(Effect.orDie))
        if (prepared.candidate) HarnessFirewall.protectCandidate(prepared.candidate.root)
      // A development run stopped by a restart keeps its candidate and step evidence, but its authority ended too.
      yield* db
        .update(EvolutionMissionTable)
        .set({
          status: "blocked",
          reason:
            "development was interrupted by a restart, which ended the mission's authority; the candidate and its evidence are kept",
          time_updated: now,
        })
        .where(and(eq(EvolutionMissionTable.status, "developing"), abandoned))
        .run()
        .pipe(Effect.orDie)

      const fail = (id: string, reason: string) =>
        Effect.gen(function* () {
          yield* revoke(id)
          yield* transition(id, ["authorized", "snapshotting", "preparing"], {
            status: "failed",
            reason: reason.slice(0, 2000),
          })
        })

      /** Snapshot, verify, pin, then create the branch, worktree and candidate folders. Fails closed at every step. */
      const prepare = (mission: Row) =>
        Effect.gen(function* () {
          const repo = placement.repo!
          if (!(yield* transition(mission.id, ["authorized"], { status: "snapshotting" }))) return
          const key = yield* Effect.promise(() => EvolutionSnapshot.keyAt(placement.home))
          const snapshotID = `snap_${new Date().toISOString().replace(/[:.]/g, "-")}_${mission.id.slice(-6)}`
          const folder = path.join(placement.home, "snapshots", snapshotID)
          const plain = path.join(placement.home, "snapshots", `.${snapshotID}.db`)
          yield* Effect.promise(() => fs.mkdir(path.dirname(plain), { recursive: true, mode: 0o700 }))
          // `VACUUM INTO` writes a consistent copy without an exclusive lock on the live database.
          const file = (yield* db.all<{ readonly file: string }>(sql`PRAGMA database_list`).pipe(Effect.orDie)).find(
            (entry) => entry.file,
          )?.file
          if (file) yield* db.run(sql`VACUUM INTO ${plain}`).pipe(Effect.orDie)
          const sessions = (yield* db
            .select({ id: SessionTable.id, updated: SessionTable.time_updated })
            .from(SessionTable)
            .all()
            .pipe(Effect.orDie)).map((item) => ({
            id: item.id as string,
            updated: item.updated,
          }))
          const manifest = yield* Effect.tryPromise({
            try: () =>
              EvolutionSnapshot.capture({
                id: snapshotID,
                folder,
                repo,
                executable: placement.executable,
                copyExecutable: placement.copyExecutable,
                configFiles: placement.configFiles,
                flags: {},
                schemaVersion: migrations.at(-1)?.id ?? "none",
                protocolVersion: "unknown",
                sessions,
                ...(file ? { backupDatabase: (target: string) => fs.rename(plain, target) } : {}),
                key,
              }),
            catch: (error) => new RefusedError({ reason: `the stable snapshot failed: ${String(error)}` }),
          }).pipe(Effect.ensuring(Effect.promise(() => fs.rm(plain, { force: true }))))
          const verified = yield* Effect.promise(() => EvolutionSnapshot.verify(folder, key))
          const summary: Evolution.SnapshotSummary = {
            id: snapshotID,
            folder,
            commit: manifest.commit,
            dirtyFiles: manifest.dirty.length,
            untrackedFiles: manifest.untracked.length,
            restorable: verified.restorable,
            problems: verified.restorable ? [] : [...verified.problems],
            timeCreated: manifest.at,
          }
          if (!verified.restorable)
            return yield* new RefusedError({
              reason: `the stable snapshot is not restorable: ${verified.problems.join("; ")}`,
            })
          const pins = {
            ...(yield* Effect.promise(() => pinsOf({ repo, manifest }))),
            protocolVersion: yield* Effect.promise(protocolVersion),
          }
          if (
            !(yield* transition(mission.id, ["snapshotting"], {
              status: "preparing",
              snapshot: summary,
              pins,
              base: manifest.commit,
            }))
          )
            return
          const paths = EvolutionCandidate.pathsOf(path.join(placement.candidates, mission.branch))
          const problems = EvolutionCandidate.isolationProblems(paths, {
            ...(file ? { productionDatabase: file } : {}),
            protectedPaths: placement.protectedPaths,
          })
          if (problems.length > 0) return yield* new RefusedError({ reason: problems.join("; ") })
          const gitDir = yield* Effect.tryPromise({
            try: async () => {
              await EvolutionCandidate.prepare({ repo, branch: mission.branch, base: manifest.commit, paths })
              // From now on only this mission's own confined sessions may write inside the candidate.
              HarnessFirewall.protectCandidate(paths.root)
              return EvolutionCandidate.gitDirOf(paths.source)
            },
            catch: (error) => new RefusedError({ reason: String(error) }),
          })
          const environment = EvolutionCandidate.environment(paths, { missionID: mission.id })
          yield* Effect.promise(() =>
            fs.writeFile(path.join(paths.root, "candidate.env.json"), JSON.stringify(environment, null, 2), {
              mode: 0o600,
            }),
          )
          yield* transition(mission.id, ["preparing"], {
            status: "candidate_ready",
            candidate: { ...paths, gitDir },
            reason: null,
          })
        }).pipe(
          Effect.catchTag("EvolutionMissions.RefusedError", (error) => fail(mission.id, error.reason)),
          Effect.catchDefect((defect) => fail(mission.id, `preparation stopped: ${String(defect)}`)),
          Effect.onInterrupt(() => fail(mission.id, "preparation was cancelled")),
        )

      const service: Interface = {
        placement,
        revoke: (id) => revoke(id),
        open: (input) =>
          Effect.gen(function* () {
            if (EvolutionCandidate.isCandidate())
              return yield* new RefusedError({ reason: "a candidate runtime cannot start an evolution of its own" })
            if (!placement.repo)
              return yield* new RefusedError({
                reason: "this installation has no stable source checkout to evolve from",
              })
            if (input.request.trim().length === 0)
              return yield* new RefusedError({ reason: "an evolution needs a request" })
            const repo = placement.repo
            const layout = yield* Effect.promise(() => layoutOf(repo))
            const contract = EvolutionContract.contractOf({
              request: input.request,
              ...(input.constraints ? { constraints: input.constraints } : {}),
              layout,
            })
            const taken = yield* Effect.promise(() => EvolutionCandidate.taken(repo, placement.candidates))
            const used = yield* db
              .select({ branch: EvolutionMissionTable.branch })
              .from(EvolutionMissionTable)
              .all()
              .pipe(Effect.orDie)
            const branch = EvolutionContract.branchName(
              input.request,
              new Set([...taken, ...used.map((item) => item.branch)]),
            )
            const now = yield* Clock.currentTimeMillis
            const inserted = yield* db
              .insert(EvolutionMissionTable)
              .values({
                id: `evm_${randomUUID()}`,
                project_id: input.projectID,
                status: "draft",
                revision: 0,
                branch,
                contract,
                time_created: now,
                time_updated: now,
              })
              .returning()
              .get()
              .pipe(Effect.orDie)
            yield* publish(inserted)
            return toMission(inserted)
          }),
        list: (input) =>
          db
            .select()
            .from(EvolutionMissionTable)
            .where(and(...(input?.projectID ? [eq(EvolutionMissionTable.project_id, input.projectID)] : [])))
            .orderBy(desc(EvolutionMissionTable.time_created))
            .limit(50)
            .all()
            .pipe(
              Effect.orDie,
              Effect.map((rows) => rows.map(toMission)),
            ),
        get: (id) => found(id).pipe(Effect.map(toMission)),
        authorize: (input) =>
          Effect.gen(function* () {
            const mission = yield* found(input.id)
            if (input.origin !== "trusted_ui")
              return yield* new RefusedError({
                reason:
                  "candidate-write authority comes only from the person, through the trusted interface; a model, tool or script cannot grant it",
              })
            if (EvolutionCandidate.isCandidate())
              return yield* new RefusedError({
                reason: "a candidate runtime cannot authorize an evolution (no recursive evolution)",
              })
            if (mission.status !== "draft")
              return yield* new RefusedError({
                reason: `the mission is ${mission.status}, not a draft waiting for authorization`,
              })
            if (input.revision !== mission.revision)
              return yield* new RefusedError({
                reason: `the mission changed since you saw it (revision ${mission.revision}, not ${input.revision}); review it again`,
              })
            if (input.confirmation.trim() !== mission.branch)
              return yield* new RefusedError({ reason: `type the branch name ${mission.branch} to authorize` })
            if (mission.contract.clarifications.length > 0)
              return yield* new RefusedError({
                reason: `answer the open questions first: ${mission.contract.clarifications.join(" ")}`,
              })
            if (!placement.repo)
              return yield* new RefusedError({
                reason: "this installation has no stable source checkout to evolve from",
              })
            const root = path.join(placement.candidates, mission.branch)
            yield* Effect.promise(() => fs.mkdir(placement.candidates, { recursive: true }))
            // Claim the draft at exactly the revision the person saw, before any authority exists: of two concurrent
            // authorizations one wins here and the other is refused without touching the winner's authority.
            const claimedAt = yield* Clock.currentTimeMillis
            const claimed = yield* db
              .update(EvolutionMissionTable)
              .set({ status: "authorized", revision: input.revision + 1, time_updated: claimedAt })
              .where(
                and(
                  eq(EvolutionMissionTable.id, mission.id),
                  eq(EvolutionMissionTable.revision, input.revision),
                  eq(EvolutionMissionTable.status, "draft"),
                ),
              )
              .returning()
              .get()
              .pipe(Effect.orDie)
            if (!claimed)
              return yield* new RefusedError({
                reason: "the mission changed while it was being authorized; review it again",
              })
            const issued = TrustedIssuer.issuer.authorize({
              mission: mission.id,
              userAction: `/evolve authorize ${mission.branch}`,
              candidateRoot: root,
              ttlMs: AUTHORIZATION_MS,
              ...(placement.roots ? { roots: placement.roots } : {}),
            })
            if (!issued.ok) {
              yield* transition(mission.id, ["authorized"], { status: "draft", reason: issued.reason })
              return yield* new RefusedError({ reason: issued.reason })
            }
            authorizations.set(mission.id, issued.authorization)
            const authorized = yield* transition(mission.id, ["authorized"], {
              authorized_at: issued.authorization.issuedAt,
              authorization_expires_at: issued.authorization.expiresAt,
            })
            if (!authorized) {
              yield* revoke(mission.id)
              return yield* new RefusedError({ reason: "the mission was cancelled while it was being authorized" })
            }
            const operationID = yield* scheduler
              .submit(
                {
                  class: "evolution",
                  label: `evolve ${mission.branch}: snapshot and candidate`,
                  projectID: mission.project_id,
                },
                () => prepare(authorized),
              )
              .pipe(Effect.catchTag("RuntimeScheduler.QueueFullError", () => Effect.succeed(undefined)))
            if (!operationID) {
              yield* fail(mission.id, "the evolution queue is full; try again shortly")
              return toMission((yield* row(mission.id))!)
            }
            yield* db
              .update(EvolutionMissionTable)
              .set({ operation_id: operationID })
              .where(eq(EvolutionMissionTable.id, mission.id))
              .run()
              .pipe(Effect.orDie)
            return toMission((yield* row(mission.id))!)
          }),
        cancel: (input) =>
          Effect.gen(function* () {
            const mission = yield* found(input.id)
            const refusal = (status: string) =>
              new RefusedError({
                reason: `the mission is ${status}: ${status === "promoting" ? "abandon its release instead" : "roll back to an earlier release instead"}`,
              })
            if (!input.quarantine && (mission.status === "promoting" || mission.status === "promoted"))
              return yield* refusal(mission.status)
            const status: Evolution.MissionStatus = input.quarantine ? "quarantined" : "cancelled"
            // The guarded move comes first, so an approval landing between the read and the move can never lose its
            // authority to a plain cancel: authority is revoked only once the mission really is cancelled.
            const next = yield* transition(
              mission.id,
              [
                "draft",
                "authorized",
                "snapshotting",
                "preparing",
                "candidate_ready",
                "developing",
                "paused",
                "blocked",
                "awaiting_approval",
                "failed",
              ],
              {
                status,
                reason: input.reason ?? (input.quarantine ? "quarantined by the person" : "cancelled by the person"),
              },
            )
            if (!next && !input.quarantine) {
              const now = yield* found(input.id)
              if (now.status === "promoting" || now.status === "promoted") return yield* refusal(now.status)
            }
            // A quarantine is the emergency stop: it revokes the authority whatever the status.
            yield* revoke(mission.id)
            if (mission.operation_id) yield* scheduler.cancel(mission.operation_id)
            return toMission(next ?? (yield* found(input.id)))
          }),
        move: (id, from, to, extra) =>
          Effect.gen(function* () {
            // A stale run (its operation replaced by a newer one) can never move the mission: checked in the same update.
            return yield* transition(
              id,
              from,
              {
                status: to,
                ...(extra?.reason !== undefined ? { reason: extra.reason } : {}),
                ...(extra?.developmentSessionID ? { development_session_id: extra.developmentSessionID } : {}),
                ...(extra?.operationID ? { operation_id: extra.operationID } : {}),
                ...(extra?.clearOperation ? { operation_id: null } : {}),
              },
              extra?.whenOperation === undefined
                ? undefined
                : (current) => current.operation_id === extra.whenOperation,
            )
          }).pipe(Effect.map((next) => (next ? toMission(next) : undefined))),
        reauthorize: (input) =>
          Effect.gen(function* () {
            const mission = yield* found(input.id)
            if (input.origin !== "trusted_ui")
              return yield* new RefusedError({
                reason: "authority over a mission comes only from the person, through the trusted interface",
              })
            if (EvolutionCandidate.isCandidate())
              return yield* new RefusedError({
                reason: "a candidate runtime cannot authorize an evolution (no recursive evolution)",
              })
            if (!["candidate_ready", "paused", "blocked", "awaiting_approval"].includes(mission.status))
              return yield* new RefusedError({
                reason: `the mission is ${mission.status}; only a prepared mission can be authorized again`,
              })
            const held = authorizations.get(mission.id)
            if (held && held.expiresAt > Date.now())
              return yield* new RefusedError({ reason: "the mission is already authorized" })
            if (input.confirmation.trim() !== mission.branch)
              return yield* new RefusedError({ reason: `type the branch name ${mission.branch} to authorize it again` })
            const candidate = mission.candidate
            if (
              !candidate ||
              !(yield* Effect.promise(() =>
                fs.stat(candidate.source).then(
                  (info) => info.isDirectory(),
                  () => false,
                ),
              ))
            )
              return yield* new RefusedError({ reason: "the candidate worktree is missing; open a new mission" })
            TrustedIssuer.issuer.revokeMission(mission.id)
            const issued = TrustedIssuer.issuer.authorize({
              mission: mission.id,
              userAction: `/evolve reauthorize ${mission.branch}`,
              candidateRoot: candidate.root,
              ttlMs: AUTHORIZATION_MS,
              ...(placement.roots ? { roots: placement.roots } : {}),
            })
            if (!issued.ok) return yield* new RefusedError({ reason: issued.reason })
            authorizations.set(mission.id, issued.authorization)
            const next = yield* transition(mission.id, [mission.status], {
              authorized_at: issued.authorization.issuedAt,
              authorization_expires_at: issued.authorization.expiresAt,
            })
            if (!next) {
              yield* revoke(mission.id)
              return yield* new RefusedError({ reason: "the mission changed while it was being authorized; try again" })
            }
            return toMission(next)
          }),
        snapshotDatabase: (id, target) =>
          Effect.gen(function* () {
            const mission = yield* found(id)
            const folder = mission.snapshot?.folder
            if (!folder) return yield* new RefusedError({ reason: "the mission has no stable snapshot" })
            const manifest = yield* Effect.promise(() => EvolutionSnapshot.read(folder))
            if (!manifest?.database) return yield* new RefusedError({ reason: "the stable snapshot holds no database" })
            const key = yield* Effect.promise(() => EvolutionSnapshot.keyAt(placement.home))
            const problem = yield* Effect.promise(async () => {
              const bytes = EvolutionSnapshot.decrypt(
                key,
                new Uint8Array(await fs.readFile(path.join(folder, manifest.database!.stored))),
              )
              if (EvolutionSnapshot.sha(bytes) !== manifest.database!.hash)
                return "the database backup does not match its recorded hash"
              await fs.mkdir(path.dirname(target), { recursive: true })
              await fs.writeFile(target, bytes, { mode: 0o600 })
              return undefined
            }).pipe(
              Effect.catchDefect((error) => Effect.succeed(`the database backup cannot be read: ${String(error)}`)),
            )
            if (problem) return yield* new RefusedError({ reason: problem })
          }),
        rebase: (id, base) =>
          db
            .update(EvolutionMissionTable)
            .set({ base })
            .where(eq(EvolutionMissionTable.id, id))
            .run()
            .pipe(Effect.orDie, Effect.asVoid),
        setRuntime: (id, runtime) =>
          db
            .update(EvolutionMissionTable)
            .set({ runtime })
            .where(eq(EvolutionMissionTable.id, id))
            .run()
            .pipe(Effect.orDie, Effect.asVoid),
        confine: (id, session) =>
          Effect.gen(function* () {
            const current = yield* row(id)
            if (!current) return
            const sessions = (current.confined_sessions ?? []).filter((item) => item.id !== session.id)
            yield* db
              .update(EvolutionMissionTable)
              .set({ confined_sessions: [...sessions, session] })
              .where(eq(EvolutionMissionTable.id, id))
              .run()
              .pipe(Effect.orDie)
          }),
        confined: () =>
          db
            .select({
              id: EvolutionMissionTable.id,
              candidate: EvolutionMissionTable.candidate,
              sessions: EvolutionMissionTable.confined_sessions,
            })
            .from(EvolutionMissionTable)
            .all()
            .pipe(
              Effect.orDie,
              Effect.map((rows) =>
                rows.flatMap((item) =>
                  item.candidate && item.sessions
                    ? [{ missionID: item.id, candidate: item.candidate, sessions: item.sessions }]
                    : [],
                ),
              ),
            ),
        revise: (id, contract) =>
          Effect.gen(function* () {
            const current = yield* found(id)
            const next = yield* transition(id, [current.status], {
              contract,
              contract_revision: current.contract_revision + 1,
            })
            return toMission(next ?? (yield* found(id)))
          }),
        authorization: (id) =>
          Effect.sync(() => {
            const value = authorizations.get(id)
            return value && value.expiresAt > Date.now() ? value : undefined
          }),
      }
      return Service.of(service)
    }),
  )

export const layer = makeLayer(defaultPlacement)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, RuntimeScheduler.node, Global.node],
})
