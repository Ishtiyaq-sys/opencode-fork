export * as RuntimeScheduler from "./scheduler.js"

import os from "node:os"
import { randomUUID } from "node:crypto"
import { and, desc, eq, inArray, lt, notInArray } from "drizzle-orm"
import { Cause, Clock, Context, Deferred, Effect, Exit, Layer, Ref, Schema, Scope, Semaphore } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Runtime } from "@opencode/schema/runtime"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { RuntimeOperationTable } from "./sql.js"
import { ControlHalt } from "../control/halt.js"
import { OrchestrationLedger } from "../orchestration/ledger.js"

/**
 * `§11`: the shared runtime's scheduler. Background work runs as durable operations admitted by priority class:
 * interactive sessions and required foreground work first, then verification, evolution, candidate builds, indexing,
 * learning, consolidation and backup checks. While interactive work runs, background classes wait; a background
 * operation that has waited past the aging interval gets one slot so it is never starved. Capacity follows the machine
 * (CPU count, load and free memory). Each class's queue is bounded, so a flood of background work is refused rather than
 * buffered without end. No lock is held while an operation runs: admission only decides when it starts, and `exclusive`
 * serializes the few operations that genuinely conflict (release activation and rollback, migrations).
 */

export const ORDER: ReadonlyArray<Runtime.OperationClass> = [
  "interactive",
  "foreground",
  "verification",
  "evolution",
  "candidate_build",
  "indexing",
  "learning",
  "consolidation",
  "backup",
]
const FOREGROUND: ReadonlySet<Runtime.OperationClass> = new Set(["interactive", "foreground", "verification"])
/** A waiting background operation moves up one class per interval, and once it has waited one it may run beside interactive work. */
export const AGING_MS = 60_000
export const POLL_MS = 500
export const QUEUE_LIMIT = 64
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const BOOST = 3

export class QueueFullError extends Schema.TaggedError<QueueFullError>()("RuntimeScheduler.QueueFullError", {
  class: Runtime.OperationClass,
  limit: Schema.Number,
}) {}

export interface Waiting {
  readonly id: string
  readonly class: Runtime.OperationClass
  readonly enqueued: number
}

export interface Machine {
  readonly cpus: number
  readonly load: number
  readonly freeRatio: number
}

/** Concurrent operations the machine takes now, and whether load or memory is what limits it. Pure. */
export const capacityOf = (machine: Machine) => {
  const base = Math.min(8, Math.max(1, machine.cpus - 1))
  const strained = machine.load / Math.max(1, machine.cpus) > 1.5 || machine.freeRatio < 0.08
  return { capacity: strained ? 1 : base, strained }
}

const isBackground = (cls: Runtime.OperationClass, boosted: ReadonlySet<Runtime.OperationClass>) =>
  !FOREGROUND.has(cls) && !boosted.has(cls)

/** Effective rank: lower runs first. A boost moves a class up; waiting moves it up one class per aging interval. */
export const rankOf = (item: Waiting, boosted: ReadonlySet<Runtime.OperationClass>, now: number) => {
  const base = ORDER.indexOf(item.class) - (boosted.has(item.class) ? BOOST : 0)
  // Aging lifts background work toward the first background class, never above verification or interactive work.
  const floor = Math.min(base, ORDER.indexOf("evolution"))
  return Math.max(floor, base - Math.floor(Math.max(0, now - item.enqueued) / AGING_MS))
}

/** Which waiting operations start now, and why the rest wait. Pure. */
export const plan = (input: {
  readonly waiting: ReadonlyArray<Waiting>
  readonly running: ReadonlyArray<Runtime.OperationClass>
  readonly interactive: boolean
  readonly capacity: number
  readonly strained: boolean
  readonly boosted: ReadonlySet<Runtime.OperationClass>
  readonly now: number
  /** A Stop-All's halt: only interactive and foreground work starts until the person resumes. */
  readonly halted?: boolean
}) => {
  const order = input.waiting.toSorted(
    (a, b) => rankOf(a, input.boosted, input.now) - rankOf(b, input.boosted, input.now) || a.enqueued - b.enqueued,
  )
  const admit: string[] = []
  const holds = new Map<Runtime.OperationClass, Runtime.Hold>()
  let running = input.running.length
  let background = input.running.filter((cls) => isBackground(cls, input.boosted)).length
  for (const item of order) {
    if (input.halted && item.class !== "interactive" && item.class !== "foreground") {
      if (!holds.has(item.class)) holds.set(item.class, "halted")
      continue
    }
    if (running >= input.capacity) {
      if (!holds.has(item.class)) holds.set(item.class, input.strained ? "load" : "capacity")
      continue
    }
    if (input.interactive && isBackground(item.class, input.boosted)) {
      const aged = input.now - item.enqueued >= AGING_MS
      if (!aged || background > 0) {
        if (!holds.has(item.class)) holds.set(item.class, "interactive")
        continue
      }
    }
    admit.push(item.id)
    running++
    if (isBackground(item.class, input.boosted)) background++
  }
  return { admit, holds }
}

export interface RunInput {
  readonly class: Runtime.OperationClass
  readonly label: string
  readonly projectID?: string
}

export interface Handle {
  readonly id: string
  /** Records progress on the durable operation. */
  readonly progress: (progress: Runtime.Progress) => Effect.Effect<void>
}

export interface Interface {
  /** Waits for admission, runs the operation as a durable record and returns its result. Interrupting the caller cancels it. */
  readonly run: <A, E, R>(input: RunInput, body: (handle: Handle) => Effect.Effect<A, E, R>) => Effect.Effect<A, E | QueueFullError, R>
  /** Starts an operation in the background and returns its durable id at once; progress is read with `operations`. */
  readonly submit: <E>(input: RunInput, body: (handle: Handle) => Effect.Effect<unknown, E>) => Effect.Effect<string, QueueFullError>
  readonly cancel: (id: string) => Effect.Effect<boolean>
  readonly prioritize: (cls: Runtime.OperationClass, boosted: boolean) => Effect.Effect<void>
  readonly status: (input?: { readonly limit?: number }) => Effect.Effect<Runtime.Status>
  readonly operations: (input?: { readonly status?: Runtime.OperationStatus; readonly limit?: number }) => Effect.Effect<ReadonlyArray<Runtime.Operation>>
  /** Why operations of a class are waiting now, if they are. */
  readonly hold: (cls: Runtime.OperationClass) => Effect.Effect<Runtime.Hold | undefined>
  /** Serializes operations that genuinely conflict, keyed by what they contend for. */
  readonly exclusive: <A, E, R>(key: string, body: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Follows interactive activity and the machine's load for the life of the process; the scheduler's one timer. */
  readonly watch: (interactive: Effect.Effect<boolean>) => Effect.Effect<void>
  /** Sets the interactive signal directly, as `watch` does on each poll. */
  readonly setInteractive: (busy: boolean) => Effect.Effect<void>
  /** Plans admissions again now, as after a Stop-All's halt is lifted. */
  readonly wake: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/RuntimeScheduler") {}

type Row = typeof RuntimeOperationTable.$inferSelect

const toOperation = (row: Row): Runtime.Operation => ({
  id: row.id,
  class: row.class,
  label: row.label,
  ...(row.project_id ? { projectID: row.project_id } : {}),
  status: row.status,
  ...(row.progress ? { progress: row.progress } : {}),
  ...(row.error ? { error: row.error } : {}),
  timeCreated: row.time_created,
  ...(row.time_started ? { timeStarted: row.time_started } : {}),
  ...(row.time_ended ? { timeEnded: row.time_ended } : {}),
})

const CPUS = os.cpus().length
const machine = (): Machine => ({
  cpus: CPUS,
  load: os.loadavg()[0] ?? 0,
  freeRatio: os.freemem() / Math.max(1, os.totalmem()),
})

/**
 * The queued and running operations another live process owns: a second OpenCode on the same data (`run --standalone`)
 * must not settle them, nor the missions and jobs they carry. A record from before this machine started has no owner left.
 */
export const heldElsewhere = (db: Database.Interface["db"], classes?: ReadonlyArray<Runtime.OperationClass>) =>
  operationsElsewhere(db, classes).pipe(Effect.map((rows) => rows.map((row) => row.id)))

/** The same operations with their label and status, to tell which release, verification or job each one carries. */
export const operationsElsewhere = (db: Database.Interface["db"], classes?: ReadonlyArray<Runtime.OperationClass>) =>
  db
    .select({ id: RuntimeOperationTable.id, label: RuntimeOperationTable.label, status: RuntimeOperationTable.status, class: RuntimeOperationTable.class, pid: RuntimeOperationTable.pid, created: RuntimeOperationTable.time_created })
    .from(RuntimeOperationTable)
    .where(inArray(RuntimeOperationTable.status, ["queued", "running"]))
    .all()
    .pipe(
      Effect.orDie,
      Effect.map((rows) =>
        rows
          .filter(
            (row) =>
              (!classes || classes.includes(row.class)) &&
              row.pid !== null &&
              row.pid !== process.pid &&
              row.created > Date.now() - os.uptime() * 1000 &&
              OrchestrationLedger.processAlive(row.pid),
          ),
      ),
    )

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const scope = yield* Scope.Scope
    const waiting = new Map<string, Waiting & { readonly ready: Deferred.Deferred<void> }>()
    const running = new Map<string, Runtime.OperationClass>()
    const cancels = new Map<string, Deferred.Deferred<void>>()
    const boosted = new Set<Runtime.OperationClass>()
    const locks = new Map<string, Semaphore.Semaphore>()
    const interactive = yield* Ref.make(false)
    const holds = yield* Ref.make(new Map<Runtime.OperationClass, Runtime.Hold>())
    const capacity = yield* Ref.make(capacityOf(machine()).capacity)

    // A stopped process's queued and running operations did not finish; another live process's still run.
    const started = yield* Clock.currentTimeMillis
    yield* db
      .update(RuntimeOperationTable)
      .set({ status: "interrupted", time_ended: started, time_updated: started })
      .where(and(inArray(RuntimeOperationTable.status, ["queued", "running"]), notInArray(RuntimeOperationTable.id, yield* heldElsewhere(db))))
      .run()
      .pipe(Effect.orDie)
    // Finished records are kept for a week, so the table stays small.
    yield* db
      .delete(RuntimeOperationTable)
      .where(and(lt(RuntimeOperationTable.time_created, started - RETENTION_MS), notInArray(RuntimeOperationTable.status, ["queued", "running"])))
      .run()
      .pipe(Effect.orDie)

    const publish = (id: string, cls: Runtime.OperationClass, status: Runtime.OperationStatus, progress?: Runtime.Progress) =>
      bus.publish(Runtime.Event.OperationChanged, { operationID: id, class: cls, status, ...(progress ? { progress } : {}) }).pipe(Effect.ignore)

    const pump = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const fit = capacityOf(machine())
      yield* Ref.set(capacity, fit.capacity)
      const result = plan({
        waiting: [...waiting.values()],
        running: [...running.values()],
        interactive: yield* Ref.get(interactive),
        capacity: fit.capacity,
        strained: fit.strained,
        boosted,
        now,
        halted: ControlHalt.halted(),
      })
      yield* Ref.set(holds, result.holds)
      for (const id of result.admit) {
        const item = waiting.get(id)
        if (!item) continue
        waiting.delete(id)
        running.set(id, item.class)
        yield* Deferred.succeed(item.ready, undefined)
      }
    })

    const finish = (id: string, cls: Runtime.OperationClass, exit: Exit.Exit<unknown, unknown>) =>
      Effect.gen(function* () {
        const cancelled = cancels.get(id)
        const requested = cancelled ? yield* Deferred.isDone(cancelled) : false
        waiting.delete(id)
        running.delete(id)
        cancels.delete(id)
        const status: Runtime.OperationStatus = Exit.isSuccess(exit)
          ? "done"
          : Cause.hasInterruptsOnly(exit.cause)
            ? requested
              ? "cancelled"
              : "interrupted"
            : "failed"
        const now = yield* Clock.currentTimeMillis
        yield* db
          .update(RuntimeOperationTable)
          .set({
            status,
            time_ended: now,
            time_updated: now,
            ...(status === "failed" && Exit.isFailure(exit) ? { error: Cause.pretty(exit.cause).slice(0, 2000) } : {}),
          })
          .where(eq(RuntimeOperationTable.id, id))
          .run()
          .pipe(Effect.orDie)
        yield* publish(id, cls, status)
        yield* pump
      })

    const reserve = (input: RunInput) =>
      Effect.gen(function* () {
        const queued = [...waiting.values()].filter((item) => item.class === input.class).length
        if (queued >= QUEUE_LIMIT) return yield* new QueueFullError({ class: input.class, limit: QUEUE_LIMIT })
        const id = `rop_${randomUUID()}`
        const now = yield* Clock.currentTimeMillis
        yield* db
          .insert(RuntimeOperationTable)
          .values({ id, class: input.class, label: input.label.slice(0, 200), project_id: input.projectID ?? null, status: "queued", pid: process.pid, time_created: now, time_updated: now })
          .run()
          .pipe(Effect.orDie)
        // Registered while the caller is uninterruptible (see `run`, `submit`), so `finish` always sees it.
        const ready = yield* Deferred.make<void>()
        waiting.set(id, { id, class: input.class, enqueued: now, ready })
        cancels.set(id, yield* Deferred.make<void>())
        yield* publish(id, input.class, "queued")
        return { id, ready }
      })

    const execute = <A, E, R>(
      input: RunInput,
      reserved: { readonly id: string; readonly ready: Deferred.Deferred<void> },
      body: (handle: Handle) => Effect.Effect<A, E, R>,
    ) => {
      const id = reserved.id
      const handle: Handle = {
        id,
        progress: (progress) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            yield* db.update(RuntimeOperationTable).set({ progress, time_updated: now }).where(eq(RuntimeOperationTable.id, id)).run().pipe(Effect.orDie)
            yield* publish(id, input.class, "running", progress)
          }),
      }
      const work = Effect.gen(function* () {
        yield* pump
        yield* Deferred.await(reserved.ready)
        // A cancel while queued releases the waiter too; it must not start.
        const signal = cancels.get(id)
        if (signal && (yield* Deferred.isDone(signal))) return yield* Effect.interrupt
        const now = yield* Clock.currentTimeMillis
        yield* db.update(RuntimeOperationTable).set({ status: "running", time_started: now, time_updated: now }).where(eq(RuntimeOperationTable.id, id)).run().pipe(Effect.orDie)
        yield* publish(id, input.class, "running")
        return yield* body(handle)
      })
      const cancel = cancels.get(id)
      return cancel ? Effect.raceFirst(work, Deferred.await(cancel).pipe(Effect.andThen(Effect.interrupt))) : work
    }

    // `finish` is attached outside `restore`, so an interrupt that arrives while the operation is being reserved still
    // settles its record, waiter and slot.
    const run: Interface["run"] = (input, body) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const reserved = yield* reserve(input)
          return yield* restore(execute(input, reserved, body)).pipe(Effect.onExit((exit) => finish(reserved.id, input.class, exit)))
        }),
      )

    const submit: Interface["submit"] = (input, body) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const reserved = yield* reserve(input)
          yield* Effect.forkIn(
            restore(execute(input, reserved, body)).pipe(
              Effect.onExit((exit) => finish(reserved.id, input.class, exit)),
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logWarning("runtime operation failed", { id: reserved.id, label: input.label, cause }),
              ),
            ),
            scope,
          )
          return reserved.id
        }),
      )

    const operations: Interface["operations"] = (input) =>
      db
        .select()
        .from(RuntimeOperationTable)
        .where(and(...(input?.status ? [eq(RuntimeOperationTable.status, input.status)] : [])))
        .orderBy(desc(RuntimeOperationTable.time_created))
        .limit(input?.limit ?? 50)
        .all()
        .pipe(Effect.orDie, Effect.map((rows) => rows.map(toOperation)))

    const setInteractive = (busy: boolean) =>
      Effect.gen(function* () {
        const before = yield* Ref.getAndSet(interactive, busy)
        if (before !== busy) yield* pump
      })

    return Service.of({
      run,
      submit,
      cancel: (id) =>
        Effect.gen(function* () {
          const signal = cancels.get(id)
          if (!signal) return false
          yield* Deferred.succeed(signal, undefined)
          // A queued operation leaves the queue at once; its caller sees the interruption.
          const queued = waiting.get(id)
          if (queued) {
            waiting.delete(id)
            yield* Deferred.succeed(queued.ready, undefined)
          }
          return true
        }),
      prioritize: (cls, on) =>
        Effect.gen(function* () {
          if (on) boosted.add(cls)
          if (!on) boosted.delete(cls)
          yield* pump
        }),
      status: (input) =>
        Effect.gen(function* () {
          const held = yield* Ref.get(holds)
          const waitingNow = [...waiting.values()]
          const runningNow = [...running.values()]
          return {
            interactive: yield* Ref.get(interactive),
            capacity: yield* Ref.get(capacity),
            classes: ORDER.map((cls) => {
              const hold = held.get(cls)
              return {
                class: cls,
                running: runningNow.filter((item) => item === cls).length,
                queued: waitingNow.filter((item) => item.class === cls).length,
                boosted: boosted.has(cls),
                ...(hold && waitingNow.some((item) => item.class === cls) ? { hold } : {}),
              }
            }),
            operations: yield* operations({ limit: input?.limit ?? 30 }),
          }
        }),
      operations,
      hold: (cls) =>
        Effect.gen(function* () {
          if (![...waiting.values()].some((item) => item.class === cls)) return undefined
          return (yield* Ref.get(holds)).get(cls)
        }),
      exclusive: (key, body) =>
        Effect.suspend(() => {
          const found = locks.get(key)
          const lock = found ?? Semaphore.makeUnsafe(1)
          if (!found) locks.set(key, lock)
          return lock.withPermit(body)
        }),
      watch: (busy) =>
        Effect.forever(
          Effect.gen(function* () {
            yield* setInteractive(yield* busy.pipe(Effect.orElseSucceed(() => false)))
            // Aging and load move without any event, so the poll re-plans too.
            if (waiting.size > 0) yield* pump
            yield* Effect.sleep(POLL_MS)
          }),
        ),
      setInteractive,
      wake: pump,
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node] })
