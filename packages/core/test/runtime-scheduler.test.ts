import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { ProjectTable } from "@opencode/core/project/sql"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { RuntimeOperationTable } from "@opencode/core/runtime/sql"
import { SessionViewState } from "@opencode/core/runtime/view-state"
import { Session } from "@opencode/core/session"
import { SessionTable } from "@opencode/core/session/sql"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, RuntimeScheduler.node, SessionViewState.node]), [
    Database.node.replace(Database.configured({ path: ":memory:" })),
    Global.node.replace(tempGlobalLayer),
  ]),
)

const now = 1_000_000
const none = new Set<never>()

describe("RuntimeScheduler.plan", () => {
  it.effect("holds background work while interactive work runs, and admits foreground work", () =>
    Effect.sync(() => {
      const result = RuntimeScheduler.plan({
        waiting: [
          { id: "idx", class: "indexing", enqueued: now - 1_000 },
          { id: "ver", class: "verification", enqueued: now - 1_000 },
        ],
        running: [],
        interactive: true,
        capacity: 4,
        strained: false,
        boosted: none,
        now,
      })
      expect(result.admit).toEqual(["ver"])
      expect(result.holds.get("indexing")).toBe("interactive")
    }),
  )

  it.effect("gives one aged background operation a slot beside interactive work, so it is never starved", () =>
    Effect.sync(() => {
      const aged = now - RuntimeScheduler.AGING_MS
      const result = RuntimeScheduler.plan({
        waiting: [
          { id: "learn", class: "learning", enqueued: aged },
          { id: "cons", class: "consolidation", enqueued: aged },
        ],
        running: [],
        interactive: true,
        capacity: 4,
        strained: false,
        boosted: none,
        now,
      })
      expect(result.admit).toEqual(["learn"])
      expect(result.holds.get("consolidation")).toBe("interactive")
    }),
  )

  it.effect("runs everything by priority within capacity when nothing interactive runs, and a boost moves a class up", () =>
    Effect.sync(() => {
      const waiting = [
        { id: "backup", class: "backup" as const, enqueued: now - 10 },
        { id: "evolve", class: "evolution" as const, enqueued: now },
        { id: "index", class: "indexing" as const, enqueued: now - 5 },
      ]
      const idle = RuntimeScheduler.plan({ waiting, running: [], interactive: false, capacity: 2, strained: false, boosted: none, now })
      expect(idle.admit).toEqual(["evolve", "index"])
      expect(idle.holds.get("backup")).toBe("capacity")
      // The person prioritized evolution: it runs beside interactive work, the rest waits.
      const boosted = RuntimeScheduler.plan({ waiting, running: [], interactive: true, capacity: 2, strained: false, boosted: new Set(["evolution"]), now })
      expect(boosted.admit).toEqual(["evolve"])
      const strained = RuntimeScheduler.plan({ waiting, running: ["foreground"], interactive: false, capacity: 1, strained: true, boosted: none, now })
      expect(strained.admit).toEqual([])
      expect(strained.holds.get("evolution")).toBe("load")
    }),
  )

  it.effect("aging never lifts background work above verification or interactive work", () =>
    Effect.sync(() => {
      const ancient = { id: "b", class: "backup" as const, enqueued: now - 100 * RuntimeScheduler.AGING_MS }
      expect(RuntimeScheduler.rankOf(ancient, none, now)).toBe(RuntimeScheduler.ORDER.indexOf("evolution"))
      const result = RuntimeScheduler.plan({
        waiting: [ancient, { id: "v", class: "verification", enqueued: now }],
        running: [],
        interactive: false,
        capacity: 1,
        strained: false,
        boosted: none,
        now,
      })
      expect(result.admit).toEqual(["v"])
    }),
  )

  it.effect("drops capacity to one under heavy load or low memory", () =>
    Effect.sync(() => {
      expect(RuntimeScheduler.capacityOf({ cpus: 8, load: 1, freeRatio: 0.5 })).toEqual({ capacity: 7, strained: false })
      expect(RuntimeScheduler.capacityOf({ cpus: 8, load: 16, freeRatio: 0.5 })).toEqual({ capacity: 1, strained: true })
      expect(RuntimeScheduler.capacityOf({ cpus: 8, load: 1, freeRatio: 0.02 })).toEqual({ capacity: 1, strained: true })
    }),
  )
})

describe("RuntimeScheduler service", () => {
  it.live("records an operation's progress and outcome, and a failure with its error", () =>
    Effect.gen(function* () {
      const scheduler = yield* RuntimeScheduler.Service
      const value = yield* scheduler.run({ class: "indexing", label: "scan" }, (handle) =>
        handle.progress({ done: 3, total: 10, detail: "src/a.ts" }).pipe(Effect.as(42)),
      )
      expect(value).toBe(42)
      const [done] = yield* scheduler.operations()
      expect(done).toMatchObject({ class: "indexing", label: "scan", status: "done", progress: { done: 3, total: 10 } })
      const failed = yield* scheduler.run({ class: "learning", label: "boom" }, () => Effect.fail("broken" as const)).pipe(Effect.flip)
      expect(failed).toBe("broken")
      const [row] = yield* scheduler.operations({ status: "failed" })
      expect(row?.label).toBe("boom")
      expect(row?.error).toContain("broken")
    }),
  )

  it.live("returns a durable id at once for submitted work and finishes it in the background", () =>
    Effect.gen(function* () {
      const scheduler = yield* RuntimeScheduler.Service
      const release = yield* Deferred.make<void>()
      const id = yield* scheduler.submit({ class: "candidate_build", label: "build candidate" }, () => Deferred.await(release))
      expect(id).toStartWith("rop_")
      yield* Effect.sleep("20 millis")
      expect((yield* scheduler.operations()).find((item) => item.id === id)?.status).toBe("running")
      yield* Deferred.succeed(release, undefined)
      const deadline = Date.now() + 2_000
      while ((yield* scheduler.operations()).find((item) => item.id === id)?.status !== "done" && Date.now() < deadline) yield* Effect.sleep("10 millis")
      expect((yield* scheduler.operations()).find((item) => item.id === id)?.status).toBe("done")
    }),
  )

  it.live("cancels a running operation and a queued one; a held class releases when interactive work ends", () =>
    Effect.gen(function* () {
      const scheduler = yield* RuntimeScheduler.Service
      const running = yield* scheduler.submit({ class: "verification", label: "long check" }, () => Effect.never)
      yield* Effect.sleep("20 millis")
      expect(yield* scheduler.cancel(running)).toBe(true)
      yield* Effect.sleep("20 millis")
      expect((yield* scheduler.operations()).find((item) => item.id === running)?.status).toBe("cancelled")

      yield* scheduler.setInteractive(true)
      const ran = yield* Deferred.make<void>()
      const held = yield* scheduler.submit({ class: "backup", label: "verify backup" }, () => Deferred.succeed(ran, undefined))
      const queued = yield* scheduler.submit({ class: "consolidation", label: "consolidate" }, () => Effect.void)
      yield* Effect.sleep("20 millis")
      expect(yield* scheduler.hold("backup")).toBe("interactive")
      expect((yield* scheduler.operations()).find((item) => item.id === held)?.status).toBe("queued")
      expect(yield* scheduler.cancel(queued)).toBe(true)
      yield* Effect.sleep("20 millis")
      expect((yield* scheduler.operations()).find((item) => item.id === queued)?.status).toBe("cancelled")
      yield* scheduler.setInteractive(false)
      yield* Deferred.await(ran).pipe(Effect.timeout("2 seconds"))
      expect(yield* scheduler.cancel("rop_unknown")).toBe(false)
    }),
  )

  it.live("interrupting the caller cancels its queued operation without starting it", () =>
    Effect.gen(function* () {
      const scheduler = yield* RuntimeScheduler.Service
      yield* scheduler.setInteractive(true)
      let started = false
      const fiber = yield* Effect.forkChild(scheduler.run({ class: "indexing", label: "held scan" }, () => Effect.sync(() => (started = true))))
      yield* Effect.sleep("20 millis")
      yield* Fiber.interrupt(fiber)
      yield* scheduler.setInteractive(false)
      yield* Effect.sleep("20 millis")
      expect(started).toBe(false)
      const [row] = yield* scheduler.operations()
      expect(row?.status).toBe("interrupted")
      // Its waiter and slot are gone: nothing is left running or queued.
      const classes = (yield* scheduler.status()).classes
      expect(classes.every((item) => item.running === 0 && item.queued === 0)).toBe(true)
    }),
  )

  it.live("bounds each class's queue", () =>
    Effect.gen(function* () {
      const scheduler = yield* RuntimeScheduler.Service
      yield* scheduler.setInteractive(true)
      for (let index = 0; index < RuntimeScheduler.QUEUE_LIMIT; index++) yield* scheduler.submit({ class: "backup", label: `b${index}` }, () => Effect.void)
      const refused = yield* scheduler.submit({ class: "backup", label: "one too many" }, () => Effect.void).pipe(Effect.flip)
      expect(refused).toBeInstanceOf(RuntimeScheduler.QueueFullError)
      // Other classes are unaffected.
      expect(yield* scheduler.submit({ class: "indexing", label: "scan" }, () => Effect.void)).toStartWith("rop_")
      yield* scheduler.setInteractive(false)
    }),
  )

  it.live("serializes operations that contend for the same key and leaves others concurrent", () =>
    Effect.gen(function* () {
      const scheduler = yield* RuntimeScheduler.Service
      const log: string[] = []
      const step = (name: string) => Effect.sync(() => log.push(`${name}:start`)).pipe(Effect.andThen(Effect.sleep("20 millis")), Effect.andThen(Effect.sync(() => log.push(`${name}:end`))))
      yield* Effect.all([scheduler.exclusive("release", step("activate")), scheduler.exclusive("release", step("rollback"))], { concurrency: "unbounded" })
      expect(log).toEqual(["activate:start", "activate:end", "rollback:start", "rollback:end"])
      log.length = 0
      yield* Effect.all([scheduler.exclusive("a", step("x")), scheduler.exclusive("b", step("y"))], { concurrency: "unbounded" })
      expect(log.slice(0, 2).toSorted()).toEqual(["x:start", "y:start"])
    }),
  )

  it.live("marks operations a stopped process left queued or running as interrupted at the next start", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      yield* db
        .insert(RuntimeOperationTable)
        .values({ id: "rop_stale", class: "indexing", label: "old scan", status: "running", time_created: Date.now() - 1_000, time_updated: Date.now() - 1_000 })
        .run()
      yield* Effect.scoped(Layer.build(Layer.fresh(RuntimeScheduler.layer)))
      const row = yield* db.select().from(RuntimeOperationTable).where(eq(RuntimeOperationTable.id, "rop_stale")).get()
      expect(row?.status).toBe("interrupted")
    }),
  )

  it.live("leaves an operation another live process runs alone, and settles one whose process is gone", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const gone = Bun.spawn(["true"])
      yield* Effect.promise(() => gone.exited)
      const row = (id: string, pid: number, created = Date.now()) => ({ id, class: "evolution" as const, label: id, status: "running" as const, pid, time_created: created, time_updated: created })
      // The parent is a live process other than this one; its record from before the machine started has no owner left.
      yield* db.insert(RuntimeOperationTable).values([row("rop_live", process.ppid), row("rop_gone", gone.pid), row("rop_reused_pid", process.ppid, 1)]).run()
      expect(yield* RuntimeScheduler.heldElsewhere(db)).toEqual(["rop_live"])
      expect(yield* RuntimeScheduler.heldElsewhere(db, ["learning"])).toEqual([])
      yield* Effect.scoped(Layer.build(Layer.fresh(RuntimeScheduler.layer)))
      const running = yield* db.select().from(RuntimeOperationTable).where(eq(RuntimeOperationTable.status, "running")).all()
      expect(running.map((item) => item.id)).toEqual(["rop_live"])
    }),
  )
})

describe("SessionViewState", () => {
  it.effect("saves presentational state with optimistic revisions across terminals", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const views = yield* SessionViewState.Service
      const sessionID = Session.ID.make("ses_view_state")
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).run()
      yield* db.insert(SessionTable).values({ id: sessionID, project_id: Project.ID.global, slug: "view", directory: AbsolutePath.make("/project"), title: "View", version: "test" }).run()

      expect(yield* views.get(sessionID)).toEqual({ sessionID, state: {}, revision: 0 })
      const first = yield* views.put(sessionID, { revision: 0, state: { sidebar: true, panel: { plugin: "why", name: "why" } } })
      expect(first).toEqual({ saved: true, record: { sessionID, state: { sidebar: true, panel: { plugin: "why", name: "why" } }, revision: 1 } })
      // A second terminal that still holds revision 0 is refused and handed the current record.
      const stale = yield* views.put(sessionID, { revision: 0, state: { sidebar: false } })
      expect(stale.saved).toBe(false)
      expect(stale.record.revision).toBe(1)
      expect(stale.record.state.sidebar).toBe(true)
      const second = yield* views.put(sessionID, { revision: 1, state: { sidebar: false, focus: "right" } })
      expect(second.record.revision).toBe(2)
      expect((yield* views.get(sessionID)).state).toEqual({ sidebar: false, focus: "right" })

      const missing = yield* views.get(Session.ID.make("ses_missing")).pipe(Effect.flip)
      expect(missing).toBeInstanceOf(SessionViewState.NotFoundError)
    }),
  )
})
