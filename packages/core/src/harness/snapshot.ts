export * as HarnessSnapshot from "./snapshot.js"

import { Form } from "@opencode/schema/form"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { HarnessSnapshot } from "@opencode/schema/harness-snapshot"
import { Orchestration } from "@opencode/schema/orchestration"
import { Permission } from "@opencode/schema/permission"
import { SessionID } from "@opencode/schema/session-id"
import { SessionStatusEvent } from "@opencode/schema/session-status-event"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Clock, Context, Deferred, Effect, Layer, Stream } from "effect"
import { and, asc, eq, isNull, sql } from "drizzle-orm"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { IdentityStamp } from "../identity-stamp.js"
import { OrchestrationLedger } from "../orchestration/ledger.js"
import { OrchestrationNodeTable, OrchestrationRunTable } from "../orchestration/sql.js"
import { AgentMail } from "../session/agent-mail.js"
import { SessionEvent } from "../session/event.js"
import { SessionBlockTable, SessionClauseTable, SessionTable } from "../session/sql.js"

export interface Interface {
  /** The session's snapshot (`G1`). A session nothing has been heard about yet is rebuilt from its durable log first. */
  readonly get: (sessionID: SessionID) => Effect.Effect<HarnessSnapshot.Info>
  /**
   * Every question waiting for a person (`G2`), oldest first: one session's, or with no session all of them, including the
   * global ones an MCP server asked. A question leaves this list the moment it is answered anywhere.
   */
  readonly asks: (sessionID?: SessionID) => Effect.Effect<ReadonlyArray<HarnessSnapshot.Ask>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/HarnessSnapshot") {}

const empty = (sessionID: SessionID): HarnessSnapshot.Info => ({
  sessionID,
  revision: 0,
  updated: 0,
  status: "idle",
  activity: { steps: 0 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
})

// The events the snapshot folds. Anything else is ignored.
const definitions = [
  SessionEvent.Execution.Started,
  SessionEvent.Execution.Succeeded,
  SessionEvent.Execution.Failed,
  SessionEvent.Execution.Interrupted,
  SessionEvent.Step.Ended,
  SessionEvent.Step.Failed,
  SessionEvent.UsageRecorded,
  SessionEvent.Compaction.Ended,
  SessionEvent.Capability.Blocked,
  SessionEvent.Capability.Resolved,
  SessionEvent.Clause.Updated,
  SessionStatusEvent.Status,
  Permission.Event.Asked,
  Permission.Event.Replied,
  Form.Event.Created,
  Form.Event.Replied,
  Form.Event.Cancelled,
  Orchestration.Event.RunStarted,
  Orchestration.Event.NodeStarted,
  Orchestration.Event.NodeEnded,
  Orchestration.Event.RunEnded,
  HarnessEvent.BudgetThreshold,
] as const

type Folded = Bus.SubscribePayload<typeof definitions>

/** Holds the questions no session owns, such as a form an MCP server asked outside any tool call. */
export const GLOBAL = SessionID.make("ses_global")

const ownerOf = (id: string) => (id === "global" ? GLOBAL : SessionID.make(id))

/** Which session an event changes, or undefined when it changes none. */
export const sessionOf = (event: Folded): SessionID | undefined => {
  switch (event.type) {
    case "orchestration.run.started":
      return event.data.callerSessionID
    case "orchestration.node.started":
      return event.data.parentSessionID
    case "orchestration.node.ended":
    case "orchestration.run.ended":
      return undefined // the parents are looked up by the producer, which saw the nodes start
    case "form.created":
      return ownerOf(event.data.form.sessionID)
    case "form.replied":
    case "form.cancelled":
      return ownerOf(event.data.sessionID)
    case "harness.budget.threshold":
      return event.data.identity.sessionID
    default:
      return event.data.sessionID
  }
}

const blockAsk = (block: { id: string; sessionID: SessionID; summary: string; tool?: string | null; since: number }): HarnessSnapshot.Ask => ({
  id: block.id,
  sessionID: block.sessionID,
  kind: "block",
  question: block.summary,
  consequence: block.tool ? `${block.tool} stays stopped until you answer` : "The session stays stopped until you answer",
  choices: [
    { id: "granted", label: "Allow" },
    { id: "denied", label: "Deny" },
  ],
  since: block.since,
})

/** A session the `subagent` tool started: not an orchestration node (its run reports it), nor a side call of the harness. */
const isHelper = (row: typeof SessionTable.$inferSelect) =>
  row.parent_id !== null && !Orchestration.isNodeSession(row.id) && !["compaction", "title", "summary"].includes(row.agent ?? "")

const helper = (row: typeof SessionTable.$inferSelect, state: HarnessSnapshot.Info["children"][number]["state"]): HarnessSnapshot.Info["children"][number] => ({
  sessionID: row.id,
  runID: OrchestrationLedger.directRunID(row.parent_id!),
  nodeID: Orchestration.NodeID.make(row.title?.trim() || row.id),
  role: "worker",
  state: state === "finished" && AgentMail.paused.has(row.id) ? "running" : state,
})

const HELPER_STATE = {
  "session.execution.started": "running",
  "session.execution.succeeded": "finished",
  "session.execution.failed": "failed",
  "session.execution.interrupted": "stopped",
} as const

const progressOf = (parts: HarnessSnapshot.Info["progress"]["parts"]): HarnessSnapshot.Info["progress"] => ({
  parts,
  open: parts.filter((item) => item.status === "open").length,
  satisfied: parts.filter((item) => item.status === "satisfied").length,
  waived: parts.filter((item) => item.status === "waived").length,
})

/** One event folded into a snapshot. Pure: the revision and the time are the producer's. */
export const fold = (info: HarnessSnapshot.Info, event: Folded): HarnessSnapshot.Info => {
  const without = <T extends { readonly id: string }>(items: ReadonlyArray<T>, id: string) => items.filter((item) => item.id !== id)
  switch (event.type) {
    case "session.execution.started":
      return { ...info, status: "busy" }
    case "session.execution.succeeded":
    case "session.execution.interrupted":
      return { ...info, status: "idle" }
    case "session.execution.failed":
      return { ...info, status: "error", activity: { ...info.activity, lastError: event.data.error.message } }
    case "session.status":
      return { ...info, status: event.data.status.type }
    case "session.step.ended": {
      const tokens = event.data.tokens
      return {
        ...info,
        activity: { steps: info.activity.steps + 1, lastStepAt: event.created, lastFinish: event.data.finish },
        context: {
          input: info.context.input + tokens.input,
          output: info.context.output + tokens.output,
          reasoning: info.context.reasoning + tokens.reasoning,
          cache: { read: info.context.cache.read + tokens.cache.read, write: info.context.cache.write + tokens.cache.write },
        },
      }
    }
    case "session.step.failed":
      return { ...info, activity: { ...info.activity, lastError: event.data.error.message } }
    case "session.usage.recorded":
      // Spend is read from the session projection when the snapshot is served; folding it only moves the revision.
      return info
    case "session.compaction.ended":
      return { ...info, checkpoint: { at: event.created, reason: event.data.reason } }
    case "session.capability.blocked":
      return {
        ...info,
        asks: [
          ...without(info.asks, event.data.blockID),
          blockAsk({ ...event.data, id: event.data.blockID, since: event.created }),
        ],
      }
    case "session.capability.resolved":
      return { ...info, asks: without(info.asks, event.data.blockID) }
    case "permission.asked":
      return {
        ...info,
        asks: [
          ...without(info.asks, event.data.id),
          {
            id: event.data.id,
            sessionID: event.data.sessionID,
            kind: "permission",
            question: event.data.message ?? `${event.data.action} ${event.data.resources.join(", ")}`,
            consequence: `Lets the session run ${event.data.action} on ${event.data.resources.join(", ")}`,
            choices: [
              { id: "once", label: "Allow once" },
              { id: "always", label: "Always allow" },
              { id: "reject", label: "Deny" },
            ],
            since: event.created,
          },
        ],
      }
    case "permission.replied":
      return { ...info, asks: without(info.asks, event.data.requestID) }
    case "form.created":
      return {
        ...info,
        asks: [
          ...without(info.asks, event.data.form.id),
          {
            id: event.data.form.id,
            sessionID: event.data.form.sessionID,
            kind: "form",
            question: event.data.form.title,
            choices: [],
            since: event.created,
          },
        ],
      }
    case "form.replied":
    case "form.cancelled":
      return { ...info, asks: without(info.asks, event.data.id) }
    case "session.clause.updated": {
      const previous = info.progress.parts.find((part) => part.id === event.data.clauseID)
      const part = {
        id: event.data.clauseID,
        text: event.data.text ?? previous?.text,
        status: event.data.status,
        evidence: event.data.evidence ?? previous?.evidence,
      }
      const parts = previous
        ? info.progress.parts.map((item) => (item.id === part.id ? part : item))
        : [...info.progress.parts, part]
      return { ...info, progress: progressOf(parts) }
    }
    case "orchestration.run.started":
      return { ...info, route: event.data.route }
    case "orchestration.node.started": {
      const child = {
        sessionID: event.data.sessionID,
        runID: event.data.runID,
        nodeID: event.data.nodeID,
        role: event.data.template,
        state: "running" as const,
      }
      return { ...info, children: [...info.children.filter((item) => item.sessionID !== child.sessionID), child] }
    }
    case "orchestration.node.ended":
      return {
        ...info,
        children: info.children.map((child) =>
          child.sessionID === event.data.sessionID ? { ...child, state: event.data.outcome } : child,
        ),
      }
    case "orchestration.run.ended":
      // A helper still running when its run ended was stopped with it and gets no verdict of its own.
      return { ...info, children: info.children.filter((child) => child.runID !== event.data.runID || child.state !== "running") }
    case "harness.budget.threshold":
      return {
        ...info,
        cost: {
          ...info.cost,
          budget: {
            scope: event.data.scope,
            ...(event.data.unit ? { unit: event.data.unit } : {}),
            used: event.data.used,
            limit: event.data.limit,
            percent: event.data.percent,
          },
        },
      }
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const stamp = yield* IdentityStamp.Service
    const db = (yield* Database.Service).db
    const snapshots = new Map<SessionID, HarnessSnapshot.Info>()

    // A session's children are linked two ways: a subagent by `parent_id`, an orchestration node (often in its own
    // worktree, so without `parent_id`) by its ledger row. A fork is a separate session and is not a child.
    const spent = (sessionID: SessionID) =>
      db
        .all<{ own: number; ownUnpriced: number; usd: number; unpriced: number; sessions: number }>(
          sql`
            WITH RECURSIVE tree(id) AS (
              SELECT id FROM session_v2 WHERE parent_id = ${sessionID}
              UNION SELECT session_id FROM orchestration_node WHERE parent_session_id = ${sessionID}
              UNION SELECT session_v2.id FROM session_v2 JOIN tree ON session_v2.parent_id = tree.id
              UNION SELECT orchestration_node.session_id FROM orchestration_node JOIN tree ON orchestration_node.parent_session_id = tree.id
            )
            SELECT
              coalesce((SELECT cost FROM session_v2 WHERE id = ${sessionID}), 0) AS own,
              coalesce((SELECT tokens_unpriced FROM session_v2 WHERE id = ${sessionID}), 0) AS ownUnpriced,
              coalesce(sum(cost), 0) AS usd,
              coalesce(sum(tokens_unpriced), 0) AS unpriced,
              count(*) AS sessions
            FROM session_v2 WHERE id IN (SELECT id FROM tree)
          `,
        )
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0] ?? { own: 0, ownUnpriced: 0, usd: 0, unpriced: 0, sessions: 0 }),
        )

    // The sessions above one, nearest first, through either link.
    const ancestors = (sessionID: SessionID) =>
      db
        .all<{ id: SessionID }>(
          sql`
            WITH RECURSIVE up(id) AS (
              SELECT parent_id FROM session_v2 WHERE id = ${sessionID} AND parent_id IS NOT NULL
              UNION SELECT parent_session_id FROM orchestration_node WHERE session_id = ${sessionID}
              UNION SELECT session_v2.parent_id FROM session_v2 JOIN up ON session_v2.id = up.id WHERE session_v2.parent_id IS NOT NULL
              UNION SELECT orchestration_node.parent_session_id FROM orchestration_node JOIN up ON orchestration_node.session_id = up.id
            )
            SELECT id FROM up
          `,
        )
        .pipe(Effect.orDie)

    const served = (snapshot: HarnessSnapshot.Info) =>
      spent(snapshot.sessionID).pipe(
        Effect.map((row) => ({
          ...snapshot,
          cost: {
            ...snapshot.cost,
            usd: row.own,
            ...(row.ownUnpriced > 0 ? { unpricedTokens: row.ownUnpriced } : {}),
            ...(row.sessions > 0
              ? { children: { sessions: row.sessions, usd: row.usd, ...(row.unpriced > 0 ? { unpricedTokens: row.unpriced } : {}) } }
              : {}),
          },
        })),
      )
    // The newest durable position of each session that is already inside its snapshot, so a replay and a live event never count twice.
    const positions = new Map<SessionID, number>()
    // A node's parent, because `orchestration.node.ended` names only the node's own session.
    const parents = new Map<SessionID, SessionID>()

    const apply = Effect.fnUntraced(function* (sessionID: SessionID, event: Folded) {
      const before = snapshots.get(sessionID) ?? empty(sessionID)
      const now = yield* Clock.currentTimeMillis
      const next = { ...fold(before, event), revision: before.revision + 1, updated: now }
      snapshots.set(sessionID, next)
      return next
    })

    /**
     * The view of a session this process has heard nothing about, from the tables its events were committed to: a server
     * keeps no event log unless it is told to. Permissions and forms are not here, because they end with the process that asked.
     */
    const committed = Effect.fnUntraced(function* (sessionID: SessionID) {
      const session = yield* db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).get()
      if (!session) return empty(sessionID)
      const clauses = yield* db.select().from(SessionClauseTable).where(eq(SessionClauseTable.session_id, sessionID)).orderBy(asc(SessionClauseTable.seq)).all()
      const blocks = yield* db
        .select()
        .from(SessionBlockTable)
        .where(and(eq(SessionBlockTable.session_id, sessionID), isNull(SessionBlockTable.outcome)))
        .orderBy(asc(SessionBlockTable.time_created))
        .all()
      const nodes = yield* db
        .select({ node: OrchestrationNodeTable, ended: OrchestrationRunTable.outcome })
        .from(OrchestrationNodeTable)
        .innerJoin(OrchestrationRunTable, eq(OrchestrationRunTable.id, OrchestrationNodeTable.run_id))
        .where(eq(OrchestrationNodeTable.parent_session_id, sessionID))
        .orderBy(asc(OrchestrationNodeTable.time_created))
        .all()
      const helpers = (yield* db.select().from(SessionTable).where(eq(SessionTable.parent_id, sessionID)).orderBy(asc(SessionTable.time_created)).all())
        .filter((row) => row.time_busy !== null && isHelper(row))
        .map((row) =>
          helper(row, row.time_busy! > (row.time_idle ?? -1) ? "running" : row.idle_outcome === "succeeded" ? "finished" : row.idle_outcome === "interrupted" ? "stopped" : "failed"),
        )
      const used = session.tokens_input + session.tokens_output > 0
      return {
        ...empty(sessionID),
        // Revision 0 means nothing ever happened in the session.
        revision: used || session.idle_outcome || clauses.length + blocks.length + nodes.length + helpers.length > 0 ? 1 : 0,
        updated: session.time_updated,
        status: session.idle_outcome === "failed" ? "error" : "idle",
        children: [
          ...nodes
            .filter((row) => row.node.outcome !== null || row.ended === null)
            .map(({ node }) => ({ sessionID: node.session_id, runID: node.run_id, nodeID: node.node_id, role: node.template, state: node.outcome ?? ("running" as const) })),
          ...helpers,
        ],
        progress: progressOf(clauses.map((row) => ({ id: row.id, text: row.text, status: row.status, ...(row.evidence ? { evidence: row.evidence } : {}) }))),
        context: {
          input: session.tokens_input,
          output: session.tokens_output,
          reasoning: session.tokens_reasoning,
          cache: { read: session.tokens_cache_read, write: session.tokens_cache_write },
        },
        asks: blocks.map((row) => blockAsk({ id: row.id, sessionID, summary: row.summary, tool: row.tool, since: row.time_created })),
      } satisfies HarnessSnapshot.Info
    })

    const started = yield* Clock.currentTimeMillis
    const replay = Effect.fnUntraced(function* (sessionID: SessionID) {
      snapshots.set(sessionID, empty(sessionID))
      let live = false
      yield* bus.log({ aggregateID: sessionID, follow: false }).pipe(
        Stream.filter((item): item is Folded => !Bus.isSynced(item) && definitions.some((definition) => definition.type === item.type)),
        Stream.runForEach((event) => {
          if (event.durable) positions.set(sessionID, event.durable.seq)
          if (event.created >= started) live = true
          return apply(sessionID, event)
        }),
        Effect.ignore,
      )
      const base = yield* committed(sessionID).pipe(Effect.orElseSucceed(() => empty(sessionID)))
      const log = snapshots.get(sessionID) ?? base
      if (log.revision === 0) snapshots.set(sessionID, base)
      // A kept log lacks helpers (logged under their run) and whatever is older than the log, and a process that died never
      // logged its end. So the tables decide what they hold, and the log adds the rest: steps, last error, checkpoint.
      else if (base.revision > 0)
        snapshots.set(sessionID, {
          ...log,
          status: live ? log.status : base.status,
          children: base.children,
          progress: base.progress,
          context: base.context,
          asks: [...base.asks, ...log.asks.filter((ask) => ask.kind !== "block" && ask.since >= started)],
        })
      base.children.forEach((child) => parents.set(child.sessionID, sessionID))
    })
    // Several screens open one session at once: they all wait for the same replay, so none is served a half-built view, and
    // it runs in the service's scope, so a reader that leaves does not stop it for the others.
    const scope = yield* Effect.scope
    const hydrated = new Map<SessionID, Deferred.Deferred<void>>()
    const hydrate = (sessionID: SessionID) =>
      Effect.suspend(() => {
        const known = hydrated.get(sessionID)
        if (known) return Deferred.await(known)
        const done = Deferred.makeUnsafe<void>()
        hydrated.set(sessionID, done)
        return replay(sessionID).pipe(
          Effect.ensuring(Deferred.succeed(done, undefined)),
          Effect.forkIn(scope),
          Effect.andThen(Deferred.await(done)),
        )
      })

    yield* bus.subscribe(definitions).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (event.type === "orchestration.node.started") parents.set(event.data.sessionID, event.data.parentSessionID)
          if (event.type === "orchestration.run.ended") {
            for (const [sessionID, held] of snapshots) {
              if (!held.children.some((child) => child.runID === event.data.runID && child.state === "running")) continue
              const next = yield* apply(sessionID, event)
              yield* bus.publish(HarnessEvent.Updated, { identity: yield* stamp.of(sessionID), revision: next.revision })
            }
            return
          }
          const sessionID = event.type === "orchestration.node.ended" ? parents.get(event.data.sessionID) : sessionOf(event)
          if (sessionID === undefined) return
          yield* hydrate(sessionID)
          // Before the replay check below: hydrating the child may already hold this event, and its parent still has to hear it.
          if (event.type in HELPER_STATE) {
            const row = yield* db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).get()
            const held = row?.parent_id ? snapshots.get(row.parent_id) : undefined
            if (row && held && isHelper(row)) {
              const child = helper(row, HELPER_STATE[event.type as keyof typeof HELPER_STATE])
              const known = held.children.some((item) => item.sessionID === child.sessionID)
              const changed = {
                ...held,
                children: known ? held.children.map((item) => (item.sessionID === child.sessionID ? child : item)) : [...held.children, child],
                revision: held.revision + 1,
                updated: yield* Clock.currentTimeMillis,
              }
              snapshots.set(held.sessionID, changed)
              yield* bus.publish(HarnessEvent.Updated, { identity: yield* stamp.of(held.sessionID), revision: changed.revision })
            }
          }
          const seen = positions.get(sessionID)
          if (event.durable?.aggregateID === sessionID) {
            if (seen !== undefined && event.durable.seq <= seen) return
            positions.set(sessionID, event.durable.seq)
          }
          const next = yield* apply(sessionID, event)
          yield* bus.publish(HarnessEvent.Updated, { identity: yield* stamp.of(sessionID), revision: next.revision })
          if (event.type !== "session.step.ended" && event.type !== "session.step.failed" && event.type !== "session.usage.recorded") return
          // A child's spend changes every snapshot above it; only those already served need a newer revision.
          for (const parent of yield* ancestors(sessionID)) {
            const held = snapshots.get(parent.id)
            if (!held) continue
            const bumped = { ...held, revision: held.revision + 1, updated: yield* Clock.currentTimeMillis }
            snapshots.set(parent.id, bumped)
            yield* bus.publish(HarnessEvent.Updated, { identity: yield* stamp.of(parent.id), revision: bumped.revision })
          }
        }).pipe(Effect.ignore),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    return Service.of({
      get: (sessionID) => hydrate(sessionID).pipe(Effect.flatMap(() => served(snapshots.get(sessionID) ?? empty(sessionID)))),
      asks: (sessionID) =>
        (sessionID === undefined
          ? // A block outlives the process that asked it, so sessions nobody has opened since the start are read first.
            db.selectDistinct({ id: SessionBlockTable.session_id }).from(SessionBlockTable).where(isNull(SessionBlockTable.outcome)).all().pipe(
              Effect.orDie,
              Effect.flatMap((rows) => Effect.forEach(rows, (row) => hydrate(row.id), { discard: true })),
            )
          : hydrate(sessionID)
        ).pipe(
          Effect.map(() =>
            [...(sessionID === undefined ? snapshots.values() : [snapshots.get(sessionID)])]
              .flatMap((snapshot) => snapshot?.asks ?? [])
              .toSorted((a, b) => a.since - b.since),
          ),
        ),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Bus.node, IdentityStamp.node, Database.node] })
