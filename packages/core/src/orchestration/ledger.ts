export * as OrchestrationLedger from "./ledger.js"

import os from "node:os"
import { and, asc, count, desc, eq, gte, inArray, isNull, like, lt, ne, or, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Result, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Event } from "@opencode/schema/event"
import { descending } from "@opencode/schema/identifier"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { EventTable } from "../event/sql.js"
import { IdentityStamp } from "../identity-stamp.js"
import { AgentMail } from "../session/agent-mail.js"
import { SessionTable } from "../session/sql.js"
import {
  FailureRecordTable,
  OrchestrationLessonTable,
  OrchestrationLockTable,
  OrchestrationNodeTable,
  OrchestrationRunTable,
  OrchestrationSignoffTable,
  OrchestrationWorkOrderTable,
  RecoveryIssueTable,
  TaskStateMachineTable,
} from "./sql.js"

export type RunRow = typeof OrchestrationRunTable.$inferSelect
export type NodeRow = typeof OrchestrationNodeTable.$inferSelect
export type LessonRow = typeof OrchestrationLessonTable.$inferSelect
export type WorkOrderRow = typeof OrchestrationWorkOrderTable.$inferSelect

type Data<D extends Event.Definition> = Event.Data<D>

/** A lock owner made by `lockOwner` names its process; an owner without a pid is treated as alive until its lease ends. */
export const lockOwner = () => `lock_${process.pid}_${crypto.randomUUID()}`
export const ownerAlive = (owner: string) => {
  const pid = Number(/^lock_(\d+)_/.exec(owner)?.[1])
  if (!Number.isInteger(pid) || pid <= 0) return true
  return processAlive(pid)
}
export const processAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

export interface Interface {
  readonly startRun: (input: Data<typeof Orchestration.Event.RunStarted>) => Effect.Effect<void>
  readonly startNode: (input: Data<typeof Orchestration.Event.NodeStarted>) => Effect.Effect<void>
  readonly promoteNode: (input: Data<typeof Orchestration.Event.NodePromoted>) => Effect.Effect<void>
  readonly recoverNode: (input: Data<typeof Orchestration.Event.NodeRecovered>) => Effect.Effect<void>
  readonly taintNode: (input: Data<typeof Orchestration.Event.NodeTainted>) => Effect.Effect<void>
  readonly endNode: (input: Data<typeof Orchestration.Event.NodeEnded>) => Effect.Effect<void>
  readonly endRun: (input: Data<typeof Orchestration.Event.RunEnded>) => Effect.Effect<void>
  readonly recordLesson: (
    input: Omit<Data<typeof Orchestration.Event.LessonRecorded>, "lessonID">,
  ) => Effect.Effect<void>
  /**
   * `Y6`: projects every stored ledger event again, oldest first, and returns how many it applied. Nothing is deleted: the
   * projections insert once and update in place, so running it on an intact ledger changes nothing. It needs the events to be
   * kept (`Bus.configured({ persist: true })`); with none stored it applies none.
   */
  readonly rebuild: () => Effect.Effect<number>
  readonly run: (runID: Orchestration.RunID) => Effect.Effect<RunRow | undefined>
  /** `V12`: the missions of the newest runs that passed, with the folder each worked in; what a real-task trial replays. */
  readonly recentPassed: (limit: number) => Effect.Effect<ReadonlyArray<{ readonly mission: string; readonly directory: string }>>
  /** `V20`: how every run started since `since` ended (undefined while still open). */
  readonly outcomesSince: (since: number) => Effect.Effect<ReadonlyArray<Orchestration.Outcome | undefined>>
  readonly nodes: (runID: Orchestration.RunID) => Effect.Effect<ReadonlyArray<NodeRow>>
  readonly node: (sessionID: SessionID) => Effect.Effect<NodeRow | undefined>
  /** `Y6`: runs a dead process left open and a later start settled, with the session that called each and the folder it worked in. */
  readonly interruptedRuns: () => Effect.Effect<ReadonlyArray<{ readonly caller: SessionID; readonly directory: string }>>
  /** `S7`: how often each specialist's worker nodes passed, among those that ended with a verdict. */
  readonly specialistResults: (
    nodeIDs: ReadonlyArray<Orchestration.NodeID>,
  ) => Effect.Effect<ReadonlyMap<string, { readonly passed: number; readonly judged: number }>>
  /** Newest lessons for a node id or any of the given write-scope paths. */
  readonly lessons: (input: {
    readonly nodeID: Orchestration.NodeID
    readonly paths: ReadonlyArray<string>
    readonly limit: number
    /** Leaves out what runs of other projects than this session's learned: paths like src/index.ts exist in all of them. */
    readonly sessionID?: SessionID
  }) => Effect.Effect<ReadonlyArray<LessonRow>>
  /** The newest lessons across every node, for the upgrade scout's pain-driven trigger. */
  readonly recentLessons: (limit: number, sessionID?: SessionID) => Effect.Effect<ReadonlyArray<LessonRow>>
  /** Lessons recorded during one run, oldest first (archived with the run when it merges). */
  readonly lessonsOfRun: (runID: Orchestration.RunID) => Effect.Effect<ReadonlyArray<LessonRow>>
  /** Removes lessons from the active memory; callers archive their text first. */
  readonly pruneLessons: (runID: Orchestration.RunID, lessonIDs: ReadonlyArray<string>) => Effect.Effect<void>
  readonly signNode: (input: Data<typeof Orchestration.Event.NodeSigned>) => Effect.Effect<void>
  /** Issues a work order once per idempotency key; a retry returns the first order unchanged. */
  readonly issueWorkOrder: (
    input: Data<typeof Orchestration.Event.WorkOrderIssued>,
  ) => Effect.Effect<{ readonly order: Orchestration.WorkOrder; readonly reused: boolean }>
  /** Public read model of one run, or undefined when the ledger never recorded it. */
  readonly record: (runID: Orchestration.RunID) => Effect.Effect<Orchestration.Manifest | undefined>
  /** Public read models of every run a caller Session started, newest first. */
  readonly records: (callerSessionID: SessionID) => Effect.Effect<ReadonlyArray<Orchestration.Manifest>>
  /**
   * Crash recovery: the newest other run of this caller, when it ended as `interrupted` (its process died), with the nodes
   * it had already finished as passed. Anything else (a run that completed or failed on its own) is not resumed.
   */
  readonly interrupted: (
    callerSessionID: SessionID,
    except: Orchestration.RunID,
  ) => Effect.Effect<{ readonly runID: Orchestration.RunID; readonly passed: ReadonlyArray<NodeRow> } | undefined>
  /**
   * Takes or renews the hold on a repository tree (`Y2`): true when `owner` now holds it for `leaseMs`, false when another
   * owner holds it and its lease has not run out. Holding it again as the same owner only extends the lease.
   */
  readonly lock: (directory: string, owner: string, leaseMs: number) => Effect.Effect<boolean>
  readonly unlock: (directory: string, owner: string) => Effect.Effect<void>
  /** A self-contained record of one run (`H1.4.3`): the run row and every node row, in start order. */
  readonly manifest: (
    runID: Orchestration.RunID,
  ) => Effect.Effect<{ readonly run: RunRow; readonly nodes: ReadonlyArray<NodeRow> } | undefined>
  /** `3.2`: stores a typed failure record after checking its invariants (class matches kind, confirmed causes cite evidence). */
  readonly recordFailure: (record: Orchestration.FailureRecord) => Effect.Effect<void, Orchestration.ValidationError>
  /** Failure records of one run, every occurrence of one fingerprint across runs (a recurring error), or all since a time; newest first. */
  readonly failures: (
    query: { readonly runID: Orchestration.RunID } | { readonly fingerprint: string } | { readonly since: number },
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<Orchestration.FailureRecord>>
  /** Node rows started since a time, across runs: the successes provider health is weighed against. */
  readonly nodesSince: (since: number) => Effect.Effect<ReadonlyArray<NodeRow>>
  /** The repository tree locks held now, expired or not. */
  readonly locks: () => Effect.Effect<ReadonlyArray<typeof OrchestrationLockTable.$inferSelect>>
  /**
   * `3.2` §5.5: files a harness-defect issue or skill-refinement proposal. A recurrence (same key) counts one more
   * occurrence and gathers its run, record and evidence ids; filing the same failure record twice changes nothing.
   */
  readonly fileIssue: (issue: Orchestration.RecoveryIssue) => Effect.Effect<Orchestration.RecoveryIssue>
  /** Filed issues and proposals, most recently updated first. */
  readonly issues: () => Effect.Effect<ReadonlyArray<Orchestration.RecoveryIssue>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/OrchestrationLedger") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const db = (yield* Database.Service).db
    const stamp = yield* IdentityStamp.Service

    // The projectors, kept by stored event type so `rebuild` can run the same ones over the stored events.
    const projectors = new Map<string, { readonly definition: Event.DurableDefinition; readonly list: Array<(event: Event.Payload) => Effect.Effect<void>> }>()
    const project = <D extends Event.DurableDefinition>(definition: D, projector: Bus.Subscriber<D>) => {
      const key = Event.versionedType(definition.type, definition.durable.version)
      const entry = projectors.get(key) ?? { definition, list: [] }
      entry.list.push((event) => projector(event as Event.Payload<D>))
      projectors.set(key, entry)
      return bus.project(definition, projector)
    }

    yield* project(Orchestration.Event.RunStarted, (event) =>
      db
        .insert(OrchestrationRunTable)
        .values({
          id: event.data.runID,
          caller_session_id: event.data.callerSessionID,
          mission: event.data.mission,
          route: event.data.route,
          directory: event.data.directory,
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie, Effect.asVoid),
    )
    yield* project(Orchestration.Event.NodeStarted, (event) =>
      db
        .insert(OrchestrationNodeTable)
        .values({
          session_id: event.data.sessionID,
          run_id: event.data.runID,
          parent_session_id: event.data.parentSessionID,
          node_id: event.data.nodeID,
          template: event.data.template,
          tier: event.data.tier,
          hops: event.data.hops,
          skill: event.data.skill ?? null,
          model: event.data.model ?? null,
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie, Effect.asVoid),
    )
    yield* project(Orchestration.Event.NodePromoted, (event) =>
      updateNode(db, event.data.sessionID, { tier: event.data.to }),
    )
    yield* project(Orchestration.Event.NodeRecovered, (event) =>
      updateNode(db, event.data.sessionID, { recovery: { attempt: event.data.attempt, strategy: event.data.strategy, reason: event.data.reason } }),
    )
    yield* project(Orchestration.Event.NodeTainted, (event) =>
      updateNode(db, event.data.sessionID, { tainted: true }),
    )
    yield* project(Orchestration.Event.NodeEnded, (event) =>
      updateNode(db, event.data.sessionID, {
        outcome: event.data.outcome,
        attempts: event.data.attempts,
        contract_version: event.data.contractVersion,
        verifier_session_ids: event.data.verifierSessionIDs,
        ...(event.data.summary !== undefined ? { summary: event.data.summary } : {}),
      }),
    )
    yield* project(Orchestration.Event.RunEnded, (event) =>
      Effect.gen(function* () {
        yield* db
          .update(OrchestrationRunTable)
          .set({ outcome: event.data.outcome, reason: event.data.reason })
          .where(eq(OrchestrationRunTable.id, event.data.runID))
          .run()
          .pipe(Effect.orDie)
        // Nodes still open when their run ends never finished; the projection settles them with the run.
        yield* db
          .update(OrchestrationNodeTable)
          .set({ outcome: "failed" })
          .where(and(eq(OrchestrationNodeTable.run_id, event.data.runID), isNull(OrchestrationNodeTable.outcome)))
          .run()
          .pipe(Effect.orDie)
      }),
    )
    yield* project(Orchestration.Event.LessonsPruned, (event) =>
      db
        .delete(OrchestrationLessonTable)
        .where(inArray(OrchestrationLessonTable.id, [...event.data.lessonIDs]))
        .run()
        .pipe(Effect.orDie, Effect.asVoid),
    )
    yield* project(Orchestration.Event.LessonRecorded, (event) =>
      db
        .insert(OrchestrationLessonTable)
        .values({
          id: event.data.lessonID,
          run_id: event.data.runID,
          node_id: event.data.nodeID,
          paths: event.data.paths,
          text: event.data.text,
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie, Effect.asVoid),
    )

    yield* project(Orchestration.Event.NodeSigned, (event) =>
      db
        .insert(OrchestrationSignoffTable)
        .values({
          id: `${event.data.runID}:${event.data.nodeID}:${event.durable.seq}`,
          run_id: event.data.runID,
          node_id: event.data.nodeID,
          gate: event.data.gate,
          decision: event.data.decision,
          caller_session_id: event.data.callerSessionID,
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie, Effect.asVoid),
    )
    yield* project(Orchestration.Event.WorkOrderIssued, (event) =>
      db
        .insert(OrchestrationWorkOrderTable)
        .values({
          key: event.data.key,
          run_id: event.data.runID,
          session_id: event.data.sessionID,
          node_id: event.data.nodeID,
          title: event.data.title,
          steps: event.data.steps,
          safety: event.data.safety,
        })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie, Effect.asVoid),
    )

    const workOrderByKey = (key: string) =>
      db
        .select()
        .from(OrchestrationWorkOrderTable)
        .where(eq(OrchestrationWorkOrderTable.key, key))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        )
    const workOrders = (runID: Orchestration.RunID) =>
      db
        .select()
        .from(OrchestrationWorkOrderTable)
        .where(eq(OrchestrationWorkOrderTable.run_id, runID))
        .orderBy(OrchestrationWorkOrderTable.time_created, OrchestrationWorkOrderTable.key)
        .pipe(Effect.orDie)

    const signoffs = (runID: Orchestration.RunID) =>
      db
        .select()
        .from(OrchestrationSignoffTable)
        .where(eq(OrchestrationSignoffTable.run_id, runID))
        .orderBy(OrchestrationSignoffTable.time_created, OrchestrationSignoffTable.id)
        .pipe(Effect.orDie)

    // Every ledger event carries the shared ids (`X1`) in its metadata. A run's own events name no session, so the run's caller stands in.
    const publish = <D extends Event.Definition>(
      definition: D,
      data: Event.Data<D>,
      about: { readonly runID: Orchestration.RunID; readonly sessionID?: SessionID; readonly nodeID?: Orchestration.NodeID },
    ) =>
      Effect.gen(function* () {
        const session = about.sessionID ?? (yield* run(about.runID))?.caller_session_id
        const metadata = session ? yield* stamp.metadata(session, { runID: about.runID, nodeID: about.nodeID }) : undefined
        yield* bus.publish(definition, data, metadata ? { metadata } : undefined)
      })

    const run: Interface["run"] = (runID) =>
      db
        .select()
        .from(OrchestrationRunTable)
        .where(eq(OrchestrationRunTable.id, runID))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        )

    const nodes: Interface["nodes"] = (runID) =>
      db
        .select()
        .from(OrchestrationNodeTable)
        .where(eq(OrchestrationNodeTable.run_id, runID))
        .orderBy(OrchestrationNodeTable.time_created, OrchestrationNodeTable.session_id)
        .pipe(Effect.orDie)

    const rebuild: Interface["rebuild"] = () =>
      Effect.gen(function* () {
        const rows = yield* db
          .select()
          .from(EventTable)
          .where(like(EventTable.type, "orchestration.%"))
          .orderBy(asc(EventTable.created), asc(EventTable.seq))
          .pipe(Effect.orDie)
        const applied = yield* Effect.forEach(rows, (row) => {
          const entry = projectors.get(row.type)
          if (!entry) return Effect.succeed(0)
          const event = {
            id: row.id,
            created: row.created,
            type: entry.definition.type,
            durable: { aggregateID: row.aggregate_id, seq: row.seq, version: entry.definition.durable.version },
            data: Schema.decodeUnknownSync(entry.definition.data)(row.data),
          } as Event.Payload
          return Effect.forEach(entry.list, (projector) => projector(event), { discard: true }).pipe(Effect.as(1))
        })
        return applied.reduce((sum, item) => sum + item, 0)
      })

    // An empty ledger beside stored events lost its projection (a wiped or damaged table): project the events again.
    const [known] = yield* db.select({ n: count() }).from(OrchestrationRunTable).pipe(Effect.orDie)
    if (known?.n === 0) yield* rebuild()

    // A run left open belongs to a process that died, unless another live process (`run --standalone` on the same data) runs
    // it. A record from before this machine started has no owner left.
    const open = (yield* db
      .select({ id: OrchestrationRunTable.id, pid: OrchestrationRunTable.pid, created: OrchestrationRunTable.time_created })
      .from(OrchestrationRunTable)
      .where(isNull(OrchestrationRunTable.outcome))
      .pipe(Effect.orDie)
    ).filter((row) => row.pid === null || row.pid === process.pid || row.created <= Date.now() - os.uptime() * 1000 || !processAlive(row.pid))
    yield* Effect.forEach(
      open,
      (row) => publish(Orchestration.Event.RunEnded, { runID: row.id, outcome: "failed", reason: "interrupted" }, { runID: row.id }),
      { discard: true },
    )
    // Its unfinished tasks have no holder any more: they stay open as remaining work, without a lease.
    if (open.length > 0)
      yield* db
        .update(TaskStateMachineTable)
        .set({ state: "recovery_replanning", lease_expires_at: null, revision: sql`${TaskStateMachineTable.revision} + 1` })
        .where(
          and(
            inArray(TaskStateMachineTable.run_id, open.map((row) => row.id)),
            inArray(TaskStateMachineTable.state, ["allocated", "executing", "verifying"]),
          ),
        )
        .run()
        .pipe(Effect.orDie)

    // On startup clear expired locks and the holds of processes that died (`Y2`); a live process's active lease is never preempted.
    const startupNow = yield* Clock.currentTimeMillis
    yield* db.delete(OrchestrationLockTable).where(lt(OrchestrationLockTable.expires, startupNow)).run().pipe(Effect.orDie)
    const dead = (yield* db.select().from(OrchestrationLockTable).all().pipe(Effect.orDie)).filter((row) => !ownerAlive(row.owner))
    yield* Effect.forEach(
      dead,
      (row) =>
        db
          .delete(OrchestrationLockTable)
          .where(and(eq(OrchestrationLockTable.directory, row.directory), eq(OrchestrationLockTable.owner, row.owner)))
          .run()
          .pipe(Effect.orDie),
      { discard: true },
    )

    /**
     * The helpers a session started with the `subagent` tool, as one `direct` run. It is read from the sessions themselves, never
     * stored: a ledger row would teach the learning, skill scores and rollback offers from work no verifier judged. Its id is the
     * run the Blackboard files the same session's entries under.
     */
    const direct = (caller: SessionID) =>
      Effect.gen(function* () {
        const rows = yield* db
          .all<DirectRow>(
            sql`
              WITH RECURSIVE tree(id, hops) AS (
                SELECT id, 1 FROM session_v2 WHERE parent_id = ${caller}
                UNION SELECT s.id, tree.hops + 1 FROM session_v2 s JOIN tree ON s.parent_id = tree.id WHERE tree.hops < 8
              )
              SELECT s.id, s.parent_id AS parent, s.title, s.agent, json_extract(s.model, '$.providerID') || '/' || json_extract(s.model, '$.id') AS model, s.time_created AS created, tree.hops AS hops,
                s.idle_outcome AS outcome, s.time_busy > coalesce(s.time_idle, -1) AS running,
                (SELECT name FROM skill_load WHERE session_id = s.id ORDER BY loaded_at, id LIMIT 1) AS skill
              FROM session_v2 s JOIN tree ON tree.id = s.id
              WHERE s.time_busy IS NOT NULL AND s.id NOT LIKE ${`${Orchestration.NODE_SESSION_PREFIX.replaceAll("_", "\\_")}%`} ESCAPE '\\'
                AND coalesce(s.agent, '') NOT IN ('compaction', 'title', 'summary')
              ORDER BY s.time_created, s.id
            `,
          )
          .pipe(Effect.orDie)
        if (rows.length === 0) return undefined
        const [parent] = yield* db.select({ title: SessionTable.title }).from(SessionTable).where(eq(SessionTable.id, caller)).pipe(Effect.orDie)
        return toDirectManifest(caller, parent?.title ?? undefined, rows)
      })

    return Service.of({
      rebuild,
      outcomesSince: (since) =>
        db
          .select({ outcome: OrchestrationRunTable.outcome })
          .from(OrchestrationRunTable)
          .where(gte(OrchestrationRunTable.time_created, since))
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map((row) => row.outcome ?? undefined)),
          ),
      recentPassed: (limit) =>
        db
          .select({ mission: OrchestrationRunTable.mission, directory: OrchestrationRunTable.directory })
          .from(OrchestrationRunTable)
          .where(eq(OrchestrationRunTable.outcome, "passed"))
          .orderBy(desc(OrchestrationRunTable.time_created))
          .limit(limit)
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.flatMap((row) => (row.directory === null ? [] : [{ mission: row.mission, directory: row.directory }]))),
          ),
      lock: (directory, owner, leaseMs) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          // Check hierarchical / overlapping scope conflicts within the same repository root before acquiring.
          const markerIdx = directory.indexOf("::scope:")
          const repoBase = markerIdx === -1 ? directory : directory.slice(0, markerIdx)
          const requestedScopes =
            markerIdx === -1
              ? undefined
              : directory
                  .slice(markerIdx + "::scope:".length)
                  .split(",")
                  .filter(Boolean)
          const activeLocks = yield* db
            .select()
            .from(OrchestrationLockTable)
            .where(gte(OrchestrationLockTable.expires, now))
            .pipe(Effect.orDie)
          const hasConflict = activeLocks.some((row) => {
            if (row.owner === owner) return false
            if (row.directory === directory) return true
            const rowIdx = row.directory.indexOf("::scope:")
            const rowRepo = rowIdx === -1 ? row.directory : row.directory.slice(0, rowIdx)
            if (rowRepo !== repoBase) return false
            // Whole-repo lock conflicts with any scoped lock in the same repo, and vice versa.
            if (requestedScopes === undefined || rowIdx === -1) return true
            const heldScopes = row.directory
              .slice(rowIdx + "::scope:".length)
              .split(",")
              .filter(Boolean)
            return requestedScopes.some((req) =>
              heldScopes.some((held) => req === held || req.startsWith(`${held}/`) || held.startsWith(`${req}/`)),
            )
          })
          if (hasConflict) return false
          const taken = yield* db
            .insert(OrchestrationLockTable)
            .values({ directory, owner, expires: now + leaseMs })
            .onConflictDoUpdate({
              target: OrchestrationLockTable.directory,
              set: { owner, expires: now + leaseMs },
              setWhere: or(lt(OrchestrationLockTable.expires, now), eq(OrchestrationLockTable.owner, owner)),
            })
            .returning({ owner: OrchestrationLockTable.owner })
            .pipe(Effect.orDie)
          return taken.length > 0
        }),
      recordFailure: (record) =>
        Effect.gen(function* () {
          const checked = Orchestration.decodeValidated(Orchestration.FailureRecord, record)
          if (Result.isFailure(checked)) return yield* checked.failure
          yield* db
            .insert(FailureRecordTable)
            .values({
              id: checked.success.id,
              run_id: checked.success.runID,
              node_id: checked.success.nodeID ?? null,
              session_id: checked.success.sessionID ?? null,
              kind: checked.success.kind,
              failure_class: checked.success.failureClass,
              fingerprint: checked.success.fingerprint,
              record_json: checked.success,
              time_created: checked.success.timestamp,
            })
            .onConflictDoNothing()
            .run()
            .pipe(Effect.orDie)
        }),
      failures: (query, limit = 50) =>
        db
          .select({ record: FailureRecordTable.record_json })
          .from(FailureRecordTable)
          .where(
            "runID" in query
              ? eq(FailureRecordTable.run_id, query.runID)
              : "fingerprint" in query
                ? eq(FailureRecordTable.fingerprint, query.fingerprint)
                : gte(FailureRecordTable.time_created, query.since),
          )
          .orderBy(desc(FailureRecordTable.time_created))
          .limit(limit)
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map((row) => row.record)),
          ),
      nodesSince: (since) =>
        db.select().from(OrchestrationNodeTable).where(gte(OrchestrationNodeTable.time_created, since)).pipe(Effect.orDie),
      locks: () => db.select().from(OrchestrationLockTable).pipe(Effect.orDie),
      fileIssue: (issue) =>
        Effect.gen(function* () {
          const found = (yield* db.select().from(RecoveryIssueTable).where(eq(RecoveryIssueTable.key, issue.key)).pipe(Effect.orDie))[0]?.record_json
          if (found && issue.failureRecordIDs.every((id) => found.failureRecordIDs.includes(id))) return found
          const union = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>) => [...new Set([...a, ...b])]
          const merged: Orchestration.RecoveryIssue = found
            ? {
                ...found,
                summary: issue.summary,
                proposal: issue.proposal,
                occurrences: found.occurrences + 1,
                runIDs: union(found.runIDs, issue.runIDs),
                failureRecordIDs: union(found.failureRecordIDs, issue.failureRecordIDs),
                evidenceIDs: union(found.evidenceIDs, issue.evidenceIDs),
                symptoms: union(found.symptoms, issue.symptoms),
                timeUpdated: issue.timeUpdated,
              }
            : issue
          yield* db
            .insert(RecoveryIssueTable)
            .values({ key: merged.key, kind: merged.kind, record_json: merged, time_updated: merged.timeUpdated })
            .onConflictDoUpdate({ target: RecoveryIssueTable.key, set: { record_json: merged, time_updated: merged.timeUpdated } })
            .run()
            .pipe(Effect.orDie)
          return merged
        }),
      issues: () =>
        db
          .select({ record: RecoveryIssueTable.record_json })
          .from(RecoveryIssueTable)
          .orderBy(desc(RecoveryIssueTable.time_updated))
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.map((row) => row.record)),
          ),
      unlock: (directory, owner) =>
        db
          .delete(OrchestrationLockTable)
          .where(and(eq(OrchestrationLockTable.directory, directory), eq(OrchestrationLockTable.owner, owner)))
          .run()
          .pipe(Effect.orDie, Effect.asVoid),
      interruptedRuns: () =>
        db
          .select({ caller: OrchestrationRunTable.caller_session_id, directory: OrchestrationRunTable.directory })
          .from(OrchestrationRunTable)
          .where(and(eq(OrchestrationRunTable.outcome, "failed"), eq(OrchestrationRunTable.reason, "interrupted")))
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows.flatMap((row) => (row.directory === null ? [] : [{ caller: row.caller, directory: row.directory }]))),
          ),
      startRun: (input) =>
        publish(Orchestration.Event.RunStarted, input, { runID: input.runID, sessionID: input.callerSessionID }).pipe(
          Effect.andThen(db.update(OrchestrationRunTable).set({ pid: process.pid }).where(eq(OrchestrationRunTable.id, input.runID)).run().pipe(Effect.orDie)),
          Effect.asVoid,
        ),
      startNode: (input) => publish(Orchestration.Event.NodeStarted, input, input),
      promoteNode: (input) => publish(Orchestration.Event.NodePromoted, input, input),
      recoverNode: (input) => publish(Orchestration.Event.NodeRecovered, input, input),
      taintNode: (input) => publish(Orchestration.Event.NodeTainted, input, input),
      endNode: (input) => publish(Orchestration.Event.NodeEnded, input, input),
      endRun: (input) => publish(Orchestration.Event.RunEnded, input, input),
      recordLesson: (input) =>
        publish(Orchestration.Event.LessonRecorded, { ...input, lessonID: "les_" + descending() }, input),
      run,
      nodes,
      specialistResults: (nodeIDs) =>
        nodeIDs.length === 0
          ? Effect.succeed(new Map())
          : db
              .select({ id: OrchestrationNodeTable.node_id, outcome: OrchestrationNodeTable.outcome })
              .from(OrchestrationNodeTable)
              .where(and(inArray(OrchestrationNodeTable.node_id, [...nodeIDs]), eq(OrchestrationNodeTable.template, "worker")))
              .pipe(
                Effect.orDie,
                Effect.map((rows) =>
                  rows
                    .filter((row) => row.outcome === "passed" || row.outcome === "failed")
                    .reduce((acc, row) => {
                      const seen = acc.get(row.id) ?? { passed: 0, judged: 0 }
                      return acc.set(row.id, { passed: seen.passed + (row.outcome === "passed" ? 1 : 0), judged: seen.judged + 1 })
                    }, new Map<string, { passed: number; judged: number }>()),
                ),
              ),
      node: (sessionID) =>
        db
          .select()
          .from(OrchestrationNodeTable)
          .where(eq(OrchestrationNodeTable.session_id, sessionID))
          .pipe(
            Effect.orDie,
            Effect.map((rows) => rows[0]),
          ),
      lessons: (input) =>
        db
          .select()
          .from(OrchestrationLessonTable)
          .where(ofProject(input.sessionID))
          .orderBy(desc(OrchestrationLessonTable.time_created))
          .limit(LESSON_SCAN)
          .pipe(
            Effect.orDie,
            Effect.map((rows) =>
              rows
                .filter((row) => row.node_id === input.nodeID || row.paths.some((item) => input.paths.includes(item)))
                .slice(0, input.limit),
            ),
          ),
      recentLessons: (limit, sessionID) =>
        db
          .select()
          .from(OrchestrationLessonTable)
          .where(ofProject(sessionID))
          .orderBy(desc(OrchestrationLessonTable.time_created))
          .limit(limit)
          .pipe(Effect.orDie),
      lessonsOfRun: (runID) =>
        db
          .select()
          .from(OrchestrationLessonTable)
          .where(eq(OrchestrationLessonTable.run_id, runID))
          .orderBy(OrchestrationLessonTable.time_created)
          .pipe(Effect.orDie),
      pruneLessons: (runID, lessonIDs) =>
        lessonIDs.length === 0 ? Effect.void : publish(Orchestration.Event.LessonsPruned, { runID, lessonIDs }, { runID }),
      signNode: (input) => publish(Orchestration.Event.NodeSigned, input, input),
      issueWorkOrder: (input) =>
        Effect.gen(function* () {
          const existing = yield* workOrderByKey(input.key)
          if (existing) return { order: toWorkOrder(existing), reused: true }
          yield* publish(Orchestration.Event.WorkOrderIssued, input, input)
          const stored = yield* workOrderByKey(input.key)
          return { order: toWorkOrder(stored!), reused: false }
        }),
      record: (runID) =>
        Effect.gen(function* () {
          const found = yield* run(runID)
          if (!found) return runID.startsWith("orn_ses_") ? yield* direct(SessionID.make(runID.slice("orn_".length))) : undefined
          return toManifest(found, yield* nodes(runID), yield* workOrders(runID), yield* signoffs(runID))
        }),
      records: (callerSessionID) =>
        Effect.gen(function* () {
          const rows = yield* db
            .select()
            .from(OrchestrationRunTable)
            .where(eq(OrchestrationRunTable.caller_session_id, callerSessionID))
            .orderBy(desc(OrchestrationRunTable.time_created), desc(OrchestrationRunTable.id))
            .pipe(Effect.orDie)
          const stored = yield* Effect.forEach(rows, (row) =>
            Effect.gen(function* () {
              return toManifest(row, yield* nodes(row.id), yield* workOrders(row.id), yield* signoffs(row.id))
            }),
          )
          const helpers = yield* direct(callerSessionID)
          return helpers ? [...stored, helpers].toSorted((a, b) => b.run.timeCreated - a.run.timeCreated) : stored
        }),
      interrupted: (callerSessionID, except) =>
        Effect.gen(function* () {
          const latest = (yield* db
            .select()
            .from(OrchestrationRunTable)
            .where(and(eq(OrchestrationRunTable.caller_session_id, callerSessionID), ne(OrchestrationRunTable.id, except)))
            .orderBy(desc(OrchestrationRunTable.time_created), desc(OrchestrationRunTable.id))
            .limit(1)
            .pipe(Effect.orDie))[0]
          if (!latest || latest.outcome !== "failed" || latest.reason !== "interrupted") return undefined
          const passed = (yield* nodes(latest.id)).filter((row) => row.outcome === "passed" && !row.tainted)
          return { runID: latest.id, passed }
        }),
      manifest: (runID) =>
        Effect.gen(function* () {
          const found = yield* run(runID)
          if (!found) return undefined
          return { run: found, nodes: yield* nodes(runID) }
        }),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Bus.node, Database.node, IdentityStamp.node] })

// shortcut: lessons are matched in memory over the newest LESSON_SCAN rows, index paths when lessons grow past that
const ofProject = (sessionID: SessionID | undefined) =>
  sessionID === undefined
    ? undefined
    : sql`${OrchestrationLessonTable.run_id} not in (select r.id from ${OrchestrationRunTable} r left join ${SessionTable} s on s.id = r.caller_session_id where s.project_id is null or s.project_id <> (select project_id from ${SessionTable} where id = ${sessionID}))`

const LESSON_SCAN = 500

function updateNode(
  db: Database.Interface["db"],
  sessionID: SessionID,
  values: Partial<typeof OrchestrationNodeTable.$inferInsert>,
): Effect.Effect<void> {
  return db
    .update(OrchestrationNodeTable)
    .set(values)
    .where(eq(OrchestrationNodeTable.session_id, sessionID))
    .run()
    .pipe(Effect.orDie, Effect.asVoid)
}

function toWorkOrder(row: WorkOrderRow): Orchestration.WorkOrder {
  return {
    key: row.key,
    sessionID: row.session_id,
    nodeID: row.node_id,
    title: row.title,
    steps: [...row.steps],
    safety: [...row.safety],
    timeCreated: row.time_created,
  }
}

interface DirectRow {
  readonly id: SessionID
  readonly parent: SessionID
  readonly title: string | null
  readonly agent: string | null
  readonly model: string | null
  readonly created: number
  readonly hops: number
  readonly outcome: "succeeded" | "failed" | "interrupted" | null
  readonly running: number
  readonly skill: string | null
}

export const directRunID = (caller: SessionID) => Orchestration.RunID.make(`orn_${caller}`)

function toDirectManifest(caller: SessionID, title: string | undefined, rows: ReadonlyArray<DirectRow>): Orchestration.Manifest {
  const runID = directRunID(caller)
  const working = (row: DirectRow) => row.running || AgentMail.paused.has(row.id)
  const nodes = rows.map((row): Orchestration.NodeRecord => ({
    sessionID: row.id,
    runID,
    parentSessionID: row.parent,
    nodeID: Orchestration.NodeID.make(row.title?.trim() || row.id),
    template: "worker",
    tier: "inherit",
    hops: row.hops,
    tainted: false,
    ...(working(row) ? {} : { outcome: row.outcome === "succeeded" ? ("finished" as const) : row.outcome === "interrupted" ? ("stopped" as const) : ("failed" as const) }),
    verifierSessionIDs: [],
    ...(row.skill ? { skill: row.skill } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(!row.running && row.outcome === "interrupted" ? { summary: "Stopped; its conversation is kept, so it can be continued" } : {}),
    timeCreated: row.created,
  }))
  const running = nodes.some((node) => node.outcome === undefined)
  // A helper that was stopped or replaced shows on its own line; the work failed only when no helper finished and one failed.
  return {
    run: {
      id: runID,
      callerSessionID: caller,
      mission: title?.trim() || "Subagents of this session",
      route: "direct",
      ...(running ? {} : { outcome: nodes.some((node) => node.outcome === "finished") ? ("finished" as const) : nodes.some((node) => node.outcome === "failed") ? ("failed" as const) : ("stopped" as const), reason: "completed" as const }),
      timeCreated: Math.min(...nodes.map((node) => node.timeCreated)),
    },
    nodes,
    workOrders: [],
  }
}

function toManifest(
  run: RunRow,
  nodes: ReadonlyArray<NodeRow>,
  orders: ReadonlyArray<WorkOrderRow>,
  signed: ReadonlyArray<typeof OrchestrationSignoffTable.$inferSelect>,
): Orchestration.Manifest {
  return {
    run: {
      id: run.id,
      callerSessionID: run.caller_session_id,
      mission: run.mission,
      route: run.route,
      ...(run.outcome ? { outcome: run.outcome } : {}),
      ...(run.reason ? { reason: run.reason } : {}),
      ...(run.directory ? { directory: run.directory } : {}),
      timeCreated: run.time_created,
    },
    nodes: nodes.map((row) => ({
      sessionID: row.session_id,
      runID: row.run_id,
      parentSessionID: row.parent_session_id,
      nodeID: row.node_id,
      template: row.template,
      tier: row.tier,
      hops: row.hops,
      tainted: row.tainted,
      ...(row.outcome ? { outcome: row.outcome } : {}),
      ...(row.attempts !== null ? { attempts: row.attempts } : {}),
      ...(row.contract_version !== null ? { contractVersion: row.contract_version } : {}),
      verifierSessionIDs: [...(row.verifier_session_ids ?? [])],
      ...(row.skill ? { skill: row.skill } : {}),
      ...(row.model ? { model: row.model } : {}),
      ...(row.summary ? { summary: row.summary } : {}),
      ...(row.recovery ? { recovery: row.recovery } : {}),
      timeCreated: row.time_created,
    })),
    workOrders: orders.map(toWorkOrder),
    ...(signed.length > 0 ? { signoffs: signed.map((row) => ({ nodeID: row.node_id, gate: row.gate, decision: row.decision, timeCreated: row.time_created })) } : {}),
  }
}
