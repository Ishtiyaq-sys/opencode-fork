export * as LaptopDaemon from "./daemon.js"

import { spawn } from "child_process"
import { readFile } from "fs/promises"
import { Clock, Context, Deferred, Duration, Effect, Fiber, Option, Ref, Schedule, Schema } from "effect"
import { Session } from "../../session.js"
import type { SessionSchema } from "../../session/schema.js"
import { LaptopHandoff } from "./handoff.js"
import { LaptopPanic } from "./panic.js"
import type { LaptopSandbox } from "./sandbox.js"
import { LaptopTriggers } from "./triggers.js"
import { LaptopVirtual } from "./virtual.js"
import { LaptopVision } from "./vision.js"

/**
 * A wake-up rule (`H4.5.1`): every `every`, run the deterministic `check`. A quiet check (exit 0, no output) costs nothing;
 * output means there is work, and only then does the laptop Session's model wake with `prompt` plus that output.
 */
export interface Trigger {
  readonly id: string
  readonly every: Duration.Duration
  readonly check: string
  readonly prompt: string
  /** An event source (cron, file watcher, calendar) instead of a shell `check`. */
  readonly source?: LaptopTriggers.Source
}

export interface Tick {
  readonly trigger: string
  readonly woke: boolean
  /** `quiet` and `error` never cost anything; `capped`, `quiet_hours` and `declined` found work but did not wake the model. */
  readonly detail: "quiet" | "error" | "work" | "capped" | "declined" | "quiet_hours"
}

/** The nightly budget (`H4.5.2`, `F6`): how often, when, and how readily triggers may wake the large model. */
export interface Policy {
  readonly maxWakes: number
  /** Local-time quiet window during which background triggers defer without waking the model (`F6`). */
  readonly quietHours?: LaptopTriggers.QuietHours
  /** A cheap model's yes/no on whether this output needs the large model. */
  readonly triage?: (sessionID: SessionSchema.ID, text: string) => Effect.Effect<boolean>
}

export const WINDOW = Duration.hours(24)

/** Whether another wake fits in the rolling window; pure so the budget rule is testable. */
export const admits = (wakes: ReadonlyArray<number>, now: number, maxWakes: number) =>
  wakes.filter((at) => now - at < Duration.toMillis(WINDOW)).length < maxWakes

/** Decides from a check's result whether to wake the model; pure, so the nightly budget rule is testable. */
export const decide = (result: { readonly ok: boolean; readonly output: string }) =>
  !result.ok ? ("error" as const) : result.output.trim().length === 0 ? ("quiet" as const) : ("work" as const)

// ---- heartbeat, supervisor & watchdog (F2) ---------------------------------------------------------------------------

export const Heartbeat = Schema.Struct({
  taskID: Schema.String,
  sessionID: Schema.String,
  workspaceID: Schema.optionalKey(Schema.String),
  step: Schema.Int,
  at: Schema.Number,
  pid: Schema.Int,
  status: Schema.Literals(["starting", "running", "waiting", "completed", "failed"]),
  note: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "LaptopDaemon.Heartbeat" })
export type Heartbeat = typeof Heartbeat.Type

const decodeHeartbeat = Schema.decodeUnknownOption(Schema.fromJsonString(Heartbeat))

/** Reads the latest heartbeat written by an agent, or undefined when missing/corrupt (`F2`). */
export const readHeartbeat = (file: string): Effect.Effect<Heartbeat | undefined> =>
  Effect.promise(async () => {
    const text = await readFile(file, "utf8").catch(() => undefined)
    if (!text) return undefined
    const decoded = decodeHeartbeat(text)
    return Option.isSome(decoded) ? decoded.value : undefined
  })

export interface SupervisedAgent {
  readonly pid: number
  readonly isAlive: () => boolean
  readonly kill: (sig?: NodeJS.Signals) => Effect.Effect<void>
}

/** Spawns a real OS subprocess as a `SupervisedAgent` with process-group termination (`F2`). */
export const spawnChildAgent = (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string; readonly env?: Readonly<Record<string, string | undefined>> } = {},
): Effect.Effect<SupervisedAgent> =>
  Effect.sync(() => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ? LaptopVision.mergedEnv(options.env) : LaptopVision.mergedEnv({}),
      stdio: ["ignore", "ignore", "ignore"],
      detached: true,
    })
    const pid = child.pid ?? 0
    child.unref()
    return {
      pid,
      isAlive: () => child.exitCode === null && LaptopVirtual.isPidAlive(pid),
      kill: (sig = "SIGTERM") =>
        Effect.gen(function* () {
          if (pid <= 0) return
          const send = (s: NodeJS.Signals) => {
            try {
              process.kill(-pid, s)
            } catch {
              // ignore
            }
            try {
              process.kill(pid, s)
            } catch {
              // ignore
            }
          }
          send(sig)
          if (sig === "SIGKILL") return
          yield* Effect.suspend(() => (child.exitCode !== null || !LaptopVirtual.isPidAlive(pid) ? Effect.void : Effect.fail("alive"))).pipe(
            Effect.retry({ schedule: Schedule.spaced(Duration.millis(20)), times: 20 }),
            Effect.catch(() => Effect.sync(() => send("SIGKILL"))),
          )
        }),
    } satisfies SupervisedAgent
  })

export interface SupervisorEvent {
  readonly at: number
  readonly kind:
    | "started"
    | "hang_detected"
    | "crash_detected"
    | "restarted"
    | "budget_stopped"
    | "panic_stopped"
    | "suspend_resume"
    | "stopped"
    | "resources_released"
  readonly detail: string
}

export interface SupervisorStatus {
  readonly state: "idle" | "running" | "restarting" | "stopped"
  readonly attempts: number
  readonly restarts: number
  readonly agentPid?: number
  readonly lastHeartbeat?: Heartbeat
  readonly lastHeartbeatAgeMs?: number
  readonly heartbeatTimeoutMs: number
  readonly stopReason?: string
  readonly budget?: LaptopTriggers.BudgetVerdict
  readonly panicEngaged: boolean
  readonly resourcesReleased: boolean
  readonly events: ReadonlyArray<SupervisorEvent>
}

export interface SupervisorConfig {
  readonly heartbeatFile: string
  readonly heartbeatTimeoutMs: number
  readonly pollIntervalMs?: number
  readonly maxRestarts?: number
  readonly budget?: LaptopTriggers.BudgetLimits
  readonly spawnAgent: (attempt: number) => Effect.Effect<SupervisedAgent>
  /** Always invoked once on every stop/crash/hang/budget/panic exit path to release workspaces, scopes and inhibitors. */
  readonly onReleaseResources?: (reason: string) => Effect.Effect<void>
  readonly onEvent?: (event: SupervisorEvent) => Effect.Effect<void>
}

export interface SupervisorHandle {
  readonly start: () => Effect.Effect<void>
  readonly stop: (reason?: string) => Effect.Effect<void>
  readonly recordStep: (delta: {
    readonly steps?: number
    readonly tokens?: number
    readonly costUsd?: number
    readonly passed?: boolean
  }) => Effect.Effect<LaptopTriggers.BudgetVerdict>
  readonly status: () => Effect.Effect<SupervisorStatus>
  readonly waitForExit: () => Effect.Effect<SupervisorStatus>
}

/**
 * Independent supervisor and watchdog (`F2`): monitors an agent via file heartbeats without help from the agent
 * process, restarts hung or crashed agents up to `maxRestarts`, enforces `F4` budgets and the `LaptopPanic` kill
 * switch, tolerates host suspend/resume clock jumps (`F5`), and releases resources on every exit path.
 */
export const createSupervisor = (config: SupervisorConfig): Effect.Effect<SupervisorHandle> =>
  Effect.gen(function* () {
    const pollMs = config.pollIntervalMs ?? 100
    const maxRestarts = config.maxRestarts ?? 2
    const doneDeferred = yield* Deferred.make<SupervisorStatus>()

    const stateRef = yield* Ref.make<{
      readonly state: SupervisorStatus["state"]
      readonly attempts: number
      readonly restarts: number
      readonly agent?: SupervisedAgent
      readonly lastHeartbeat?: Heartbeat
      readonly lastProgressWallMs: number
      readonly lastPollWallMs: number
      readonly stopReason?: string
      readonly budgetState: LaptopTriggers.BudgetState
      readonly resourcesReleased: boolean
      readonly events: ReadonlyArray<SupervisorEvent>
      readonly fiber?: Fiber.Fiber<void>
    }>({
      state: "idle",
      attempts: 0,
      restarts: 0,
      lastProgressWallMs: Date.now(),
      lastPollWallMs: Date.now(),
      budgetState: LaptopTriggers.createBudget(config.budget ?? {}),
      resourcesReleased: false,
      events: [],
    })

    const emit = (kind: SupervisorEvent["kind"], detail: string) =>
      Effect.gen(function* () {
        const event: SupervisorEvent = { at: Date.now(), kind, detail }
        yield* Ref.update(stateRef, (current) => ({ ...current, events: [...current.events, event].slice(-100) }))
        if (config.onEvent) yield* config.onEvent(event).pipe(Effect.ignore)
      })

    const releaseOnce = (reason: string) =>
      Effect.gen(function* () {
        const shouldRelease = yield* Ref.modify(stateRef, (current) =>
          current.resourcesReleased
            ? ([false, current] as const)
            : ([true, { ...current, resourcesReleased: true }] as const),
        )
        if (!shouldRelease) return
        if (config.onReleaseResources) yield* config.onReleaseResources(reason).pipe(Effect.ignore)
        yield* emit("resources_released", reason)
      })

    const buildStatus = (): Effect.Effect<SupervisorStatus> =>
      Ref.get(stateRef).pipe(
        Effect.map((current) => {
          const now = Date.now()
          const verdict = LaptopTriggers.evaluateBudget(current.budgetState, now)
          return {
            state: current.state,
            attempts: current.attempts,
            restarts: current.restarts,
            ...(current.agent ? { agentPid: current.agent.pid } : {}),
            ...(current.lastHeartbeat ? { lastHeartbeat: current.lastHeartbeat } : {}),
            ...(current.lastHeartbeat ? { lastHeartbeatAgeMs: Math.max(0, now - current.lastHeartbeat.at) } : {}),
            heartbeatTimeoutMs: config.heartbeatTimeoutMs,
            ...(current.stopReason ? { stopReason: current.stopReason } : {}),
            budget: verdict,
            panicEngaged: LaptopPanic.engaged(),
            resourcesReleased: current.resourcesReleased,
            events: current.events,
          }
        }),
      )

    const finish = (reason: string) =>
      Effect.gen(function* () {
        const current = yield* Ref.get(stateRef)
        if (current.agent && current.agent.isAlive()) {
          yield* current.agent.kill("SIGTERM")
        }
        yield* Ref.update(stateRef, (st) => ({
          ...st,
          state: "stopped" as const,
          stopReason: st.stopReason ?? reason,
          agent: undefined,
        }))
        yield* releaseOnce(reason)
        yield* emit("stopped", reason)
        const finalStatus = yield* buildStatus()
        yield* Deferred.succeed(doneDeferred, finalStatus).pipe(Effect.ignore)
      })

    const launchAttempt = (attempt: number) =>
      Effect.gen(function* () {
        const now = Date.now()
        const agent = yield* config.spawnAgent(attempt)
        yield* Ref.update(stateRef, (st) => ({
          ...st,
          state: "running" as const,
          attempts: attempt,
          agent,
          lastProgressWallMs: now,
          lastPollWallMs: now,
        }))
        yield* emit(attempt === 1 ? "started" : "restarted", `attempt=${attempt} pid=${agent.pid}`)
      })

    const watchStep: Effect.Effect<boolean> = Effect.gen(function* () {
      const current = yield* Ref.get(stateRef)
      if (current.state === "stopped") return false
      const now = Date.now()

      // 1. Panic switch always wins immediately.
      if (LaptopPanic.engaged()) {
        yield* emit("panic_stopped", LaptopPanic.REFUSAL)
        yield* finish("panic")
        return false
      }

      // 2. Suspend/resume detection: grant one fresh heartbeat window after host sleep instead of false-killing.
      const jump = LaptopHandoff.detectSuspendResume(current.lastPollWallMs, now, pollMs, Math.max(15_000, config.heartbeatTimeoutMs * 2))
      if (jump.suspended) {
        yield* Ref.update(stateRef, (st) => ({ ...st, lastProgressWallMs: now, lastPollWallMs: now }))
        yield* emit("suspend_resume", `wall-clock jumped ${jump.gapMs}ms; resetting heartbeat grace window`)
        return true
      }
      yield* Ref.update(stateRef, (st) => ({ ...st, lastPollWallMs: now }))

      // 3. Budget hard stop (F4).
      const verdict = LaptopTriggers.evaluateBudget(current.budgetState, now)
      if (verdict.stopped) {
        yield* emit("budget_stopped", verdict.reason ?? `exceeded ${verdict.exceededLimit ?? "budget"}`)
        yield* finish(verdict.reason ?? `budget:${verdict.exceededLimit ?? "exceeded"}`)
        return false
      }

      // 4. Read independent file-based heartbeat.
      const hb = yield* readHeartbeat(config.heartbeatFile)
      let progressAt = current.lastProgressWallMs
      if (hb) {
        const newer = !current.lastHeartbeat || hb.at > current.lastHeartbeat.at || hb.step > current.lastHeartbeat.step
        progressAt = Math.max(progressAt, hb.at)
        if (newer) {
          yield* Ref.update(stateRef, (st) => ({ ...st, lastHeartbeat: hb, lastProgressWallMs: progressAt }))
        }
        if (hb.status === "completed") {
          yield* finish("completed")
          return false
        }
      }

      // 5. Check agent liveness and heartbeat timeout.
      const agent = current.agent
      const agentAlive = agent ? agent.isAlive() : false
      const timedOut = now - progressAt > config.heartbeatTimeoutMs

      if (!agentAlive || timedOut) {
        if (timedOut && agent) {
          yield* emit("hang_detected", `pid=${agent.pid} silent for ${now - progressAt}ms (timeout=${config.heartbeatTimeoutMs}ms)`)
          // A SIGSTOP'd or wedged process ignores SIGTERM; escalate to SIGKILL directly.
          yield* agent.kill("SIGKILL")
        } else if (!agentAlive) {
          yield* emit("crash_detected", `pid=${agent?.pid ?? 0} exited unexpectedly`)
        }
        const nextRestarts = current.restarts + 1
        if (nextRestarts > maxRestarts) {
          const reason = timedOut ? "hung_max_restarts" : "crashed_max_restarts"
          yield* finish(reason)
          return false
        }
        yield* Ref.update(stateRef, (st) => ({ ...st, state: "restarting" as const, restarts: nextRestarts }))
        yield* launchAttempt(current.attempts + 1)
      }

      return true
    })

    const start = () =>
      Effect.gen(function* () {
        const current = yield* Ref.get(stateRef)
        if (current.state === "running") return
        yield* launchAttempt(1)
        const loop = Effect.gen(function* () {
          while (true) {
            const keepGoing = yield* watchStep
            if (!keepGoing) return
            yield* Effect.sleep(Duration.millis(pollMs))
          }
        }).pipe(Effect.ensuring(releaseOnce("supervisor_exit")))
        const fiber = yield* Effect.forkDetach(loop)
        yield* Ref.update(stateRef, (st) => ({ ...st, fiber }))
      })

    const stop = (reason = "stopped_by_caller") =>
      Effect.gen(function* () {
        const current = yield* Ref.get(stateRef)
        if (current.fiber) yield* Fiber.interrupt(current.fiber).pipe(Effect.ignore)
        yield* finish(reason)
      })

    const recordStep: SupervisorHandle["recordStep"] = (delta) =>
      Effect.gen(function* () {
        const now = Date.now()
        const updated = yield* Ref.modify(stateRef, (st) => {
          const next = LaptopTriggers.recordBudgetUsage(st.budgetState, delta, now)
          return [next, { ...st, budgetState: next }] as const
        })
        const verdict = LaptopTriggers.evaluateBudget(updated, now)
        if (verdict.stopped) {
          yield* emit("budget_stopped", verdict.reason ?? "budget exceeded")
          yield* stop(verdict.reason ?? `budget:${verdict.exceededLimit ?? "exceeded"}`)
        }
        return verdict
      })

    return {
      start,
      stop,
      recordStep,
      status: buildStatus,
      waitForExit: () => Deferred.await(doneDeferred),
    } satisfies SupervisorHandle
  })

// ---- health status (F8) ----------------------------------------------------------------------------------------------

export interface HealthReport {
  readonly running: boolean
  readonly sessionID?: SessionSchema.ID
  readonly triggers: ReadonlyArray<string>
  readonly recentTicks: ReadonlyArray<Tick>
  readonly activeTask?: {
    readonly taskID: string
    readonly step: number
    readonly startedAt: number
    readonly elapsedMs: number
  }
  readonly workspace?: {
    readonly id: string
    readonly backend: string
    readonly alive: boolean
    readonly pid: number
  }
  readonly budget?: LaptopTriggers.BudgetVerdict
  readonly heartbeat: {
    readonly lastAt?: number
    readonly ageMs?: number
    readonly timeoutMs?: number
    readonly stale: boolean
    readonly status: string
  }
  readonly resources?: LaptopSandbox.ScopeStats
  readonly sleepInhibitor: {
    readonly active: boolean
    readonly why?: string
  }
  readonly queue: {
    readonly pendingCount: number
    readonly runningCount: number
    readonly completedCount: number
    readonly inQuietHours: boolean
  }
  readonly supervisor?: {
    readonly state: SupervisorStatus["state"]
    readonly attempts: number
    readonly restarts: number
    readonly stopReason?: string
  }
  readonly panicEngaged: boolean
}

/** Builds a unified health snapshot combining daemon, task, workspace, budget, heartbeat, scope, inhibitor and queue (`F8`). */
export const buildHealthReport = (input: {
  readonly daemon: {
    readonly running: boolean
    readonly sessionID?: SessionSchema.ID
    readonly triggers: ReadonlyArray<string>
    readonly ticks: ReadonlyArray<Tick>
  }
  readonly activeTask?: { readonly taskID: string; readonly step: number; readonly startedAt: number }
  readonly workspace?: { readonly id: string; readonly backend: string; readonly alive: boolean; readonly pid: number }
  readonly budget?: LaptopTriggers.BudgetVerdict
  readonly heartbeat?: Heartbeat
  readonly heartbeatTimeoutMs?: number
  readonly resources?: LaptopSandbox.ScopeStats
  readonly sleepInhibitor?: { readonly active: boolean; readonly why?: string }
  readonly queue?: LaptopTriggers.TaskQueueState
  readonly quietHours?: LaptopTriggers.QuietHours
  readonly supervisor?: SupervisorStatus
  readonly now?: number
}): HealthReport => {
  const now = input.now ?? Date.now()
  const hb = input.heartbeat ?? input.supervisor?.lastHeartbeat
  const timeoutMs = input.heartbeatTimeoutMs ?? input.supervisor?.heartbeatTimeoutMs
  const ageMs = hb ? Math.max(0, now - hb.at) : undefined
  const stale = ageMs !== undefined && timeoutMs !== undefined ? ageMs > timeoutMs : false
  const qSnap = input.queue
    ? LaptopTriggers.queueSnapshot(input.queue, { now: new Date(now), quietHours: input.quietHours })
    : {
        pendingCount: 0,
        runningCount: 0,
        completedCount: 0,
        inQuietHours: LaptopTriggers.isQuietHours(new Date(now), input.quietHours),
      }
  return {
    running: input.daemon.running,
    ...(input.daemon.sessionID ? { sessionID: input.daemon.sessionID } : {}),
    triggers: input.daemon.triggers,
    recentTicks: input.daemon.ticks.slice(-10),
    ...(input.activeTask
      ? {
          activeTask: {
            ...input.activeTask,
            elapsedMs: Math.max(0, now - input.activeTask.startedAt),
          },
        }
      : {}),
    ...(input.workspace ? { workspace: input.workspace } : {}),
    ...(input.budget ? { budget: input.budget } : {}),
    heartbeat: {
      ...(hb ? { lastAt: hb.at } : {}),
      ...(ageMs !== undefined ? { ageMs } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      stale,
      status: hb ? (stale ? "stale" : hb.status) : "none",
    },
    ...(input.resources ? { resources: input.resources } : {}),
    sleepInhibitor: input.sleepInhibitor ?? { active: false },
    queue: {
      pendingCount: qSnap.pendingCount,
      runningCount: qSnap.runningCount,
      completedCount: qSnap.completedCount,
      inQuietHours: qSnap.inQuietHours,
    },
    ...(input.supervisor
      ? {
          supervisor: {
            state: input.supervisor.state,
            attempts: input.supervisor.attempts,
            restarts: input.supervisor.restarts,
            ...(input.supervisor.stopReason ? { stopReason: input.supervisor.stopReason } : {}),
          },
        }
      : {}),
    panicEngaged: LaptopPanic.engaged(),
  }
}

/** Formats a health report into a concise readable block for CLI / tool output (`F8`). */
export const formatHealthReport = (report: HealthReport): string => {
  const lines = [
    `daemon=${report.running ? "running" : "stopped"} panic=${report.panicEngaged ? "ENGAGED" : "clear"} triggers=${report.triggers.length}`,
    report.activeTask
      ? `task=${report.activeTask.taskID} step=${report.activeTask.step} elapsed=${report.activeTask.elapsedMs}ms`
      : "task=idle",
    report.workspace
      ? `workspace=${report.workspace.id} (${report.workspace.backend}, pid=${report.workspace.pid}, alive=${report.workspace.alive})`
      : "workspace=none",
    report.budget ? `budget=${LaptopTriggers.formatBudgetReport(report.budget)}` : "budget=untracked",
    `heartbeat=${report.heartbeat.status}${report.heartbeat.ageMs !== undefined ? ` age=${report.heartbeat.ageMs}ms` : ""}${report.heartbeat.stale ? " STALE" : ""}`,
    report.resources
      ? `resources=${report.resources.unit} state=${report.resources.activeState} mem=${report.resources.memoryBytes ?? 0}B tasks=${report.resources.tasksCurrent ?? 0}`
      : "resources=unscoped",
    `inhibitor=${report.sleepInhibitor.active ? `active (${report.sleepInhibitor.why ?? "sleep"})` : "inactive"}`,
    `queue=pending:${report.queue.pendingCount} running:${report.queue.runningCount} completed:${report.queue.completedCount} quietHours=${report.queue.inQuietHours}`,
  ]
  if (report.supervisor) {
    lines.push(
      `supervisor=${report.supervisor.state} attempts=${report.supervisor.attempts} restarts=${report.supervisor.restarts}${report.supervisor.stopReason ? ` reason=${report.supervisor.stopReason}` : ""}`,
    )
  }
  return lines.join("\n")
}

export interface Interface {
  readonly start: (sessionID: SessionSchema.ID, triggers: ReadonlyArray<Trigger>) => Effect.Effect<void>
  readonly stop: () => Effect.Effect<void>
  readonly restart: () => Effect.Effect<void>
  readonly status: () => Effect.Effect<{
    readonly running: boolean
    readonly sessionID?: SessionSchema.ID
    readonly triggers: ReadonlyArray<string>
    readonly ticks: ReadonlyArray<Tick>
  }>
  /** Structured health report combining daemon, task, workspace, budget, heartbeat, scope, inhibitor & queue (`F8`). */
  readonly health: (context?: {
    readonly activeTask?: { readonly taskID: string; readonly step: number; readonly startedAt: number }
    readonly workspace?: { readonly id: string; readonly backend: string; readonly alive: boolean; readonly pid: number }
    readonly budget?: LaptopTriggers.BudgetVerdict
    readonly heartbeat?: Heartbeat
    readonly heartbeatTimeoutMs?: number
    readonly resources?: LaptopSandbox.ScopeStats
    readonly sleepInhibitor?: { readonly active: boolean; readonly why?: string }
    readonly supervisor?: SupervisorStatus
  }) => Effect.Effect<HealthReport>
  /** Enqueues a prioritized task into the daemon's per-workspace queue (`F6`). */
  readonly enqueue: (input: Parameters<typeof LaptopTriggers.enqueueTask>[1]) => Effect.Effect<LaptopTriggers.TaskQueueState>
  /** Dequeues the next eligible task respecting priority, one-per-workspace, and quiet hours (`F6`). */
  readonly dequeueNext: () => Effect.Effect<{
    readonly task?: LaptopTriggers.QueuedTask
    readonly deferredReason?: "quiet_hours" | "workspace_busy"
  }>
  /** Marks a running queued task finished so the next task for that workspace can start (`F6`). */
  readonly completeQueued: (
    taskId: string,
    status?: LaptopTriggers.CompletedTask["status"],
    detail?: string,
  ) => Effect.Effect<LaptopTriggers.TaskQueueState>
  /** Runs every trigger once now; the scheduler calls the same thing on each interval. */
  readonly tickAll: () => Effect.Effect<ReadonlyArray<Tick>>
}

/** Runs a check through the shell; the daemon's executor in production, replaceable in tests. */
export class Checker extends Context.Reference<(command: string) => Effect.Effect<{ ok: boolean; output: string }>>(
  "@opencode/LaptopDaemon/Checker",
  {
    defaultValue: () => (command: string) =>
      LaptopVision.exec("sh", ["-c", command]).pipe(
        Effect.map((output) => ({ ok: true, output })),
        Effect.orElseSucceed(() => ({ ok: false, output: "" })),
      ),
  },
) {}

/** Builds the daemon around the host's Session service; the laptop plugin owns one per Location. */
export const make = (
  sessions: Session.Interface,
  policy: () => Policy = () => ({ maxWakes: Number.POSITIVE_INFINITY }),
): Effect.Effect<Interface> =>
  Effect.gen(function* () {
    const state = yield* Ref.make<{
      readonly sessionID?: SessionSchema.ID
      readonly triggers: ReadonlyArray<Trigger>
      readonly fibers: ReadonlyArray<Fiber.Fiber<unknown>>
      readonly ticks: ReadonlyArray<Tick>
    }>({ triggers: [], fibers: [], ticks: [] })

    const sourceStates = yield* Ref.make<Readonly<Record<string, LaptopTriggers.State>>>({})
    const wakes = yield* Ref.make<ReadonlyArray<number>>([])
    const queueRef = yield* Ref.make<LaptopTriggers.TaskQueueState>(LaptopTriggers.createQueue())

    const evaluate = (trigger: Trigger) =>
      Effect.gen(function* () {
        if (!trigger.source) {
          const checker = yield* Checker
          return yield* checker(trigger.check)
        }
        const now = new Date(yield* Clock.currentTimeMillis)
        const before = (yield* Ref.get(sourceStates))[trigger.id] ?? {}
        const next = yield* LaptopTriggers.evaluate(trigger.source, before, now)
        yield* Ref.update(sourceStates, (states) => ({ ...states, [trigger.id]: next.state }))
        return { ok: true, output: next.output }
      })

    const tick = (sessionID: SessionSchema.ID, trigger: Trigger) =>
      Effect.gen(function* () {
        const result = yield* evaluate(trigger)
        const found = decide(result)
        const rules = policy()
        const now = yield* Clock.currentTimeMillis
        const text = `${trigger.prompt}\n\nCheck output:\n${result.output.slice(0, 4000)}`
        // Cheapest gates first: quiet hours and spent wake budgets skip even the cheap screening call.
        const verdict: Tick["detail"] =
          found !== "work"
            ? found
            : LaptopTriggers.isQuietHours(new Date(now), rules.quietHours)
              ? "quiet_hours"
              : !admits(yield* Ref.get(wakes), now, rules.maxWakes)
                ? "capped"
                : rules.triage && !(yield* rules.triage(sessionID, text))
                  ? "declined"
                  : "work"
        if (verdict === "work") {
          yield* Ref.update(wakes, (list) => [...list.filter((at) => now - at < Duration.toMillis(WINDOW)), now])
          yield* sessions.prompt({ sessionID, text }).pipe(Effect.ignore)
        }
        const entry: Tick = { trigger: trigger.id, woke: verdict === "work", detail: verdict }
        yield* Ref.update(state, (current) => ({ ...current, ticks: [...current.ticks, entry].slice(-100) }))
        return entry
      })

    const stop = () =>
      Effect.gen(function* () {
        const current = yield* Ref.get(state)
        yield* Effect.forEach(current.fibers, (fiber) => Fiber.interrupt(fiber), { discard: true })
        yield* Ref.update(state, (value) => ({ ...value, fibers: [] }))
      })

    const start: Interface["start"] = (sessionID, triggers) =>
      Effect.gen(function* () {
        yield* stop()
        const fibers = yield* Effect.forEach(triggers, (trigger) =>
          tick(sessionID, trigger).pipe(
            Effect.repeat(Schedule.spaced(trigger.every)),
            Effect.delay(trigger.every),
            Effect.forkDetach,
          ),
        )
        yield* Ref.update(state, (value) => ({ ...value, sessionID, triggers, fibers }))
      })

    const status: Interface["status"] = () =>
      Ref.get(state).pipe(
        Effect.map((current) => ({
          running: current.fibers.length > 0,
          ...(current.sessionID ? { sessionID: current.sessionID } : {}),
          triggers: current.triggers.map((trigger) => trigger.id),
          ticks: current.ticks,
        })),
      )

    return {
      start,
      stop,
      restart: () =>
        Effect.gen(function* () {
          const current = yield* Ref.get(state)
          if (current.sessionID) yield* start(current.sessionID, current.triggers)
        }),
      status,
      health: (context = {}) =>
        Effect.gen(function* () {
          const daemonStatus = yield* status()
          const queueState = yield* Ref.get(queueRef)
          const now = yield* Clock.currentTimeMillis
          return buildHealthReport({
            daemon: daemonStatus,
            ...context,
            queue: queueState,
            quietHours: policy().quietHours,
            now,
          })
        }),
      enqueue: (input) => Ref.updateAndGet(queueRef, (current) => LaptopTriggers.enqueueTask(current, input)),
      dequeueNext: () =>
        Effect.gen(function* () {
          const now = new Date(yield* Clock.currentTimeMillis)
          const rules = policy()
          return yield* Ref.modify(queueRef, (current) => {
            const next = LaptopTriggers.dequeueNextTask(current, { now, quietHours: rules.quietHours })
            return [
              {
                ...(next.task ? { task: next.task } : {}),
                ...(next.deferredReason ? { deferredReason: next.deferredReason } : {}),
              },
              next.state,
            ] as const
          })
        }),
      completeQueued: (taskId, outcome = "completed", detail) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          return yield* Ref.updateAndGet(queueRef, (current) =>
            LaptopTriggers.completeTask(current, taskId, outcome, detail, now),
          )
        }),
      tickAll: () =>
        Effect.gen(function* () {
          const current = yield* Ref.get(state)
          const sessionID = current.sessionID
          if (!sessionID) return []
          return yield* Effect.forEach(current.triggers, (trigger) => tick(sessionID, trigger))
        }),
    } satisfies Interface
  })
