import { describe, expect } from "bun:test"
import { Context, Effect, Fiber, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import { eq } from "drizzle-orm"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { OrchestrationNodeTable, OrchestrationRunTable } from "@opencode/core/orchestration/sql"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { SessionBlockTable, SessionClauseTable, SessionTable } from "@opencode/core/session/sql"
import { Agent } from "@opencode/core/agent"
import { Orchestration } from "@opencode/schema/orchestration"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { HarnessSnapshot } from "@opencode/core/harness/snapshot"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { SessionEvent } from "@opencode/core/session/event"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { HarnessIdentity } from "@opencode/schema/harness-identity"
import { Form } from "@opencode/schema/form"
import { Permission } from "@opencode/schema/permission"
import { SessionID } from "@opencode/schema/session-id"
import { SessionStatusEvent } from "@opencode/schema/session-status-event"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Bus.node, Database.node, IdentityStamp.node, HarnessSnapshot.node]), [Global.node.replace(tempGlobalLayer)]),
)
// The local server keeps the event log.
const logged = testEffect(
  AppNodeBuilder.build(LayerNode.group([Bus.node, Database.node, IdentityStamp.node, HarnessSnapshot.node]), [
    Global.node.replace(tempGlobalLayer),
    Bus.node.replace(Bus.configured({ persist: true })),
  ]),
)
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true })
// Waits for the producer to announce `count` revisions: a fixed number of yields is not enough when the replay reads
// the database under load. Subscribe before publishing, join after.
const announced = (count: number) =>
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const fiber = yield* bus.subscribe(HarnessEvent.Updated).pipe(Stream.take(count), Stream.runDrain, Effect.forkChild)
    yield* settle
    return Fiber.join(fiber)
  })

const addSession = (id: SessionID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).onConflictDoNothing().run().pipe(Effect.orDie)
    yield* db
      .insert(SessionTable)
      .values({
        id, project_id: Project.ID.global, slug: id, directory: "/project", title: id, version: "t", agent: Agent.ID.make("test"),
        idle_outcome: "failed", tokens_input: 700, tokens_output: 30,
      })
      .run()
      .pipe(Effect.orDie)
  })

describe("G1: one snapshot per session", () => {
  it.effect("folds events into one revisioned view, announces each revision, and get returns the same view", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const snapshots = yield* HarnessSnapshot.Service
      const sessionID = SessionID.make("ses_snapshot_fold")
      const announced = yield* bus.subscribe(HarnessEvent.Updated).pipe(Stream.take(3), Stream.runCollect, Effect.forkChild)
      yield* settle

      yield* bus.publish(SessionStatusEvent.Status, { sessionID, status: { type: "busy" } })
      yield* bus.publish(Permission.Event.Asked, {
        id: Permission.ID.create(),
        sessionID,
        action: "bash",
        resources: ["rm -rf build"],
      })
      yield* bus.publish(HarnessEvent.BudgetThreshold, {
        identity: {
          person: HarnessIdentity.PersonID.create(),
          chain: HarnessIdentity.ChainID.fromRoot(sessionID),
          sessionID,
        },
        scope: "session",
        used: 8,
        limit: 10,
        percent: 80,
      })
      const revisions = Array.from(yield* Fiber.join(announced)).map((event) => event.data.revision)
      expect(revisions).toEqual([1, 2, 3])

      const snapshot = yield* snapshots.get(sessionID)
      expect(snapshot.status).toBe("busy")
      expect(snapshot.asks.map((ask) => [ask.kind, ask.question])).toEqual([["permission", "bash rm -rf build"]])
      expect(snapshot.cost.budget).toEqual({ scope: "session", used: 8, limit: 10, percent: 80 })
      expect(snapshot.revision).toBe(3)

      expect(yield* snapshots.get(sessionID)).toEqual(snapshot)
    }),
  )

  it.effect("a session first read by several screens at once is the same whole view for each, live events included", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const sessionID = SessionID.make("ses_snapshot_cold")
      const running = yield* announced(40)
      for (let turn = 0; turn < 20; turn++) {
        yield* bus.publish(SessionEvent.Execution.Started, { sessionID })
        yield* bus.publish(SessionEvent.Execution.Failed, { sessionID, error: { type: "unknown", message: `turn ${turn}` } })
      }
      yield* running
      yield* addSession(sessionID)
      // A server that just started: the log is there, the memory is empty.
      const restarted = Context.get(yield* Layer.build(Layer.fresh(HarnessSnapshot.layer)), HarnessSnapshot.Service)
      const views = yield* Effect.all([restarted.get(sessionID), restarted.get(sessionID), restarted.get(sessionID)], { concurrency: "unbounded" })
      expect(views.map((view) => [view.revision, view.status, view.activity.lastError])).toEqual(Array(3).fill([1, "error", undefined]))
    }),
  )

  it.effect("after a restart the view comes from what was committed: outcome, parts, open blocks and helpers", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const sessionID = SessionID.make("ses_snapshot_restart")
      yield* addSession(sessionID)
      yield* db.insert(SessionClauseTable).values([
        { session_id: sessionID, id: "c1", text: "Add the endpoint", status: "satisfied", evidence: "test passed", seq: 1, time_updated: 1 },
        { session_id: sessionID, id: "c2", text: "Write the docs", status: "open", seq: 2, time_updated: 2 },
      ]).run().pipe(Effect.orDie)
      yield* db.insert(SessionBlockTable).values([
        { id: "blk_open", session_id: sessionID, tool: "github", kind: "credential", summary: "Needs a token", time_created: 5 },
        { id: "blk_done", session_id: sessionID, tool: "github", kind: "credential", summary: "Old", outcome: "granted", time_created: 4 },
      ]).run().pipe(Effect.orDie)
      const restarted = Context.get(yield* Layer.build(Layer.fresh(HarnessSnapshot.layer)), HarnessSnapshot.Service)
      // The inbox of every session finds the question although nobody has opened its session yet.
      expect((yield* restarted.asks()).map((ask) => ask.id)).toEqual(["blk_open"])
      expect(yield* restarted.get(sessionID)).toMatchObject({
        revision: 1,
        status: "error",
        progress: { open: 1, satisfied: 1, waived: 0 },
        asks: [{ id: "blk_open", kind: "block", question: "Needs a token" }],
        context: { input: 700, output: 30 },
      })
    }),
  )

  logged.effect("with a kept event log, a restart still shows what was committed, and nothing the old process left hanging", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const sessionID = SessionID.make("ses_snapshot_logged")
      yield* addSession(sessionID)
      yield* db.insert(SessionBlockTable).values([{ id: "blk_logged", session_id: sessionID, tool: "github", kind: "credential", summary: "Needs a token", time_created: 5 }]).run().pipe(Effect.orDie)
      // The process died in the middle of this run, so its end was never logged.
      yield* bus.publish(SessionEvent.Execution.Started, { sessionID })
      yield* TestClock.adjust("1 minute")
      const restarted = Context.get(yield* Layer.build(Layer.fresh(HarnessSnapshot.layer)), HarnessSnapshot.Service)
      expect(yield* restarted.get(sessionID)).toMatchObject({ status: "error", asks: [{ id: "blk_logged" }], context: { input: 700, output: 30 } })
      expect((yield* restarted.get(sessionID)).revision).toBeGreaterThan(0)
      // A run of this process is really running.
      const next = yield* announced(1)
      yield* bus.publish(SessionEvent.Execution.Started, { sessionID })
      yield* next
      expect((yield* restarted.get(sessionID)).status).toBe("busy")
    }),
  )

  it.effect("a run that ends leaves no helper behind as running", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const snapshots = yield* HarnessSnapshot.Service
      const sessionID = SessionID.make("ses_snapshot_run_end")
      const runID = Orchestration.RunID.make("orn_run_end")
      const seen = yield* announced(3)
      const node = (id: string) => ({
        runID, sessionID: SessionID.make(id), parentSessionID: sessionID, nodeID: Orchestration.NodeID.make("work"),
        template: "worker" as const, tier: "cheap" as const, hops: 0,
      })
      yield* bus.publish(Orchestration.Event.NodeStarted, node("ses_child_a") as never)
      yield* bus.publish(Orchestration.Event.NodeStarted, node("ses_child_b") as never)
      yield* bus.publish(Orchestration.Event.RunEnded, { runID, outcome: "failed", reason: "interrupted" } as never)
      yield* seen
      expect((yield* snapshots.get(sessionID)).children).toEqual([])
    }),
  )

  it.effect("keeps sessions apart and answers an unknown session with an empty view", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const snapshots = yield* HarnessSnapshot.Service
      const one = SessionID.make("ses_snapshot_one")
      const two = SessionID.make("ses_snapshot_two")
      const busy = yield* announced(1)
      yield* bus.publish(SessionStatusEvent.Status, { sessionID: one, status: { type: "busy" } })
      yield* busy
      expect((yield* snapshots.get(one)).status).toBe("busy")
      expect(yield* snapshots.get(two)).toMatchObject({ status: "idle", revision: 0, asks: [], children: [] })
    }),
  )
})

describe("G2: one Needs-you list for every question", () => {
  it.effect("merges every session's questions, and a question answered anywhere leaves the list at once", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const snapshots = yield* HarnessSnapshot.Service
      const one = SessionID.make("ses_needs_one")
      const two = SessionID.make("ses_needs_two")
      const first = Permission.ID.create()
      const asked = yield* announced(2)
      yield* bus.publish(Permission.Event.Asked, { id: first, sessionID: one, action: "bash", resources: ["git push"] })
      yield* bus.publish(Permission.Event.Asked, { id: Permission.ID.create(), sessionID: two, action: "edit", resources: ["a.ts"] })
      yield* asked

      const all = yield* snapshots.asks()
      expect(all.map((ask) => [ask.sessionID, ask.kind, ask.question])).toEqual([
        [one, "permission", "bash git push"],
        [two, "permission", "edit a.ts"],
      ])
      expect(all[0]?.choices.map((choice) => choice.id)).toEqual(["once", "always", "reject"])
      expect(all[0]?.consequence).toBe("Lets the session run bash on git push")
      expect((yield* snapshots.asks(two)).length).toBe(1)

      // Answered from another terminal: the reply event is all it takes.
      const replied = yield* announced(1)
      yield* bus.publish(Permission.Event.Replied, { sessionID: one, requestID: first, reply: "once" })
      yield* replied
      expect((yield* snapshots.asks()).map((ask) => ask.sessionID)).toEqual([two])
      expect(yield* snapshots.asks(one)).toEqual([])
    }),
  )
})

describe("G2: forms and blocks", () => {
  it.effect("an MCP form owned by no session shows in the global list and leaves when it is cancelled", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const snapshots = yield* HarnessSnapshot.Service
      const id = Form.ID.create()
      const created = yield* announced(1)
      yield* bus.publish(Form.Event.Created, {
        form: { id, sessionID: "global", title: "docs is requesting input", fields: [{ key: "elicitation", type: "external", url: "https://example.test" }] },
      })
      yield* created
      expect((yield* snapshots.asks()).filter((ask) => ask.id === id).map((ask) => [ask.kind, ask.question, ask.choices])).toEqual([
        ["form", "docs is requesting input", []],
      ])
      const cancelled = yield* announced(1)
      yield* bus.publish(Form.Event.Cancelled, { id, sessionID: "global" })
      yield* cancelled
      expect((yield* snapshots.asks()).filter((ask) => ask.id === id)).toEqual([])
    }),
  )
})

describe("G1: fold", () => {
  const sessionID = SessionID.make("ses_snapshot_pure")
  const start = HarnessSnapshot.fold

  it.effect("counts steps, tokens and cost, and tracks the parts of a request", () =>
    Effect.gen(function* () {
      const base = { id: "evt_x" as never, created: 1_000, location: undefined }
      const stepped = start(yield* snapshotOf(sessionID), {
        ...base,
        type: "session.step.ended",
        durable: { aggregateID: sessionID, seq: 1, version: 1 },
        data: {
          sessionID,
          assistantMessageID: "msg_1",
          finish: "stop",
          cost: 0.25,
          tokens: { input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 3 } },
        },
      } as never)
      expect(stepped.activity).toMatchObject({ steps: 1, lastFinish: "stop", lastStepAt: 1_000 })
      expect(stepped.context).toEqual({ input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 3 } })
      // Spend is not folded: the session projection holds it (it also counts title, compaction and failed steps).
      expect(stepped.cost.usd).toBe(0)

      const declared = start(stepped, {
        ...base,
        type: "session.clause.updated",
        durable: { aggregateID: sessionID, seq: 2, version: 1 },
        data: { sessionID, clauseID: "c1", text: "write the file", status: "open" },
      } as never)
      const done = start(declared, {
        ...base,
        type: "session.clause.updated",
        durable: { aggregateID: sessionID, seq: 3, version: 1 },
        data: { sessionID, clauseID: "c1", status: "satisfied", evidence: "sha256:abc" },
      } as never)
      expect(declared.progress).toMatchObject({ open: 1, satisfied: 0 })
      expect(done.progress).toMatchObject({
        open: 0,
        satisfied: 1,
        parts: [{ id: "c1", text: "write the file", status: "satisfied", evidence: "sha256:abc" }],
      })
    }),
  )
})

const snapshotOf = (sessionID: SessionID) =>
  Effect.gen(function* () {
    const snapshots = yield* HarnessSnapshot.Service
    return yield* snapshots.get(sessionID)
  })

describe("1.4: spend from the projection, children rolled up", () => {
  it.effect("serves own spend, unpriced tokens, and every subagent and orchestration node below at any depth", () =>
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      const snapshots = yield* HarnessSnapshot.Service
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).onConflictDoNothing().run().pipe(Effect.orDie)
      const row = (id: string, values: { parent?: string; fork?: string; cost: number; unpriced?: number }) =>
        db
          .insert(SessionTable)
          .values({
            id: SessionID.make(id),
            project_id: Project.ID.global,
            slug: id,
            directory: "/project",
            title: id,
            version: "t",
            agent: Agent.ID.make("test"),
            cost: values.cost,
            tokens_unpriced: values.unpriced ?? 0,
            ...(values.parent ? { parent_id: SessionID.make(values.parent) } : {}),
            ...(values.fork ? { fork_session_id: SessionID.make(values.fork) } : {}),
          })
          .run()
          .pipe(Effect.orDie)
      yield* row("ses_roll_root", { cost: 1, unpriced: 40 })
      yield* row("ses_roll_sub", { parent: "ses_roll_root", cost: 0.5 })
      yield* row("ses_roll_subsub", { parent: "ses_roll_sub", cost: 0.25, unpriced: 7 })
      // An orchestration node in its own worktree has no parent_id; the ledger row links it.
      yield* row("ses_roll_node", { cost: 2 })
      yield* row("ses_roll_fork", { fork: "ses_roll_root", cost: 100 })
      const runID = Orchestration.RunID.create()
      yield* db.insert(OrchestrationRunTable).values({ id: runID, caller_session_id: SessionID.make("ses_roll_root"), mission: "m", route: "fast", directory: "/a" }).run().pipe(Effect.orDie)
      yield* db
        .insert(OrchestrationNodeTable)
        .values({ session_id: SessionID.make("ses_roll_node"), run_id: runID, parent_session_id: SessionID.make("ses_roll_root"), node_id: "n1" as never, template: "worker", tier: "inherit", hops: 1, tainted: false })
        .run()
        .pipe(Effect.orDie)

      const root = yield* snapshots.get(SessionID.make("ses_roll_root"))
      expect(root.cost.usd).toBe(1)
      expect(root.cost.unpricedTokens).toBe(40)
      // The fork is a separate session and is not counted.
      expect(root.cost.children).toEqual({ sessions: 3, usd: 2.75, unpricedTokens: 7 })

      const leaf = yield* snapshots.get(SessionID.make("ses_roll_subsub"))
      expect(leaf.cost.children).toBeUndefined()
      expect(leaf.cost.unpricedTokens).toBe(7)
    }),
  )

  logged.effect("a subagent joins and leaves its parent's children as it runs, also when the log is kept", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const { db } = yield* Database.Service
      const snapshots = yield* HarnessSnapshot.Service
      const parent = SessionID.make("ses_helper_parent")
      const child = SessionID.make("ses_helper_child")
      yield* addSession(parent)
      yield* addSession(child)
      yield* db.update(SessionTable).set({ parent_id: parent }).where(eq(SessionTable.id, child)).run().pipe(Effect.orDie)
      expect((yield* snapshots.get(parent)).children).toEqual([])
      for (const [definition, data, state] of [
        [SessionEvent.Execution.Started, { sessionID: child }, "running"],
        [SessionEvent.Execution.Interrupted, { sessionID: child, reason: "user" as const }, "stopped"],
        [SessionEvent.Execution.Succeeded, { sessionID: child }, "finished"],
      ] as const) {
        // The parent hears first; the child's own revision may or may not be announced, as its replay can already hold the event.
        const heard = yield* bus
          .subscribe(HarnessEvent.Updated)
          .pipe(Stream.filter((event) => event.data.identity.sessionID === parent), Stream.take(1), Stream.runDrain, Effect.forkChild)
        yield* settle
        yield* bus.publish(definition as typeof SessionEvent.Execution.Started, data as { readonly sessionID: typeof child })
        yield* Fiber.join(heard)
        expect((yield* snapshots.get(parent)).children).toMatchObject([{ sessionID: child, runID: `orn_${parent}`, state }])
      }
    }),
  )
})
