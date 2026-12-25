export * as LaptopTriggers from "./triggers.js"

import { isQuietHours, type QuietHours } from "@opencode/util/quiet-hours"
import { readFile, readdir, stat } from "fs/promises"
import path from "path"
import { Effect } from "effect"
import type { Model } from "@opencode/schema/model"
import type { LaptopSettings } from "./settings.js"

/**
 * Event sources for the always-on daemon (`H4.5`, feature #13): cron schedules, file watchers and calendar reminders. Each
 * `evaluate` is a deterministic, model-free check: empty output means nothing to do, and only output can wake the model.
 */

export type Source =
  | { readonly kind: "cron"; readonly expression: string }
  | { readonly kind: "watch"; readonly path: string; readonly pattern?: string }
  | { readonly kind: "calendar"; readonly file: string; readonly leadMinutes?: number }

/** What a source remembers between ticks so it fires once per event, not once per tick. */
export interface State {
  readonly minute?: number
  readonly files?: Readonly<Record<string, string>>
  readonly seen?: ReadonlyArray<string>
}

// ---- cron ------------------------------------------------------------------------------------------------------------

interface Field {
  readonly values: ReadonlySet<number>
  readonly any: boolean
}

const RANGES = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
] as const

const field = (text: string, min: number, max: number): Field | undefined => {
  const values = text.split(",").flatMap((part) => {
    const [range, stepText] = part.split("/")
    const step = stepText === undefined ? 1 : Number(stepText)
    if (!Number.isInteger(step) || step < 1 || !range) return [undefined]
    const [from, to] =
      range === "*"
        ? [min, max]
        : range.includes("-")
          ? range.split("-").map(Number)
          : stepText === undefined
            ? [Number(range), Number(range)]
            : [Number(range), max]
    if (from === undefined || to === undefined || !Number.isInteger(from) || !Number.isInteger(to) || from < min || to > max || from > to)
      return [undefined]
    return Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step)
  })
  return values.includes(undefined) ? undefined : { values: new Set(values as number[]), any: text === "*" }
}

/** A parsed five-field cron expression (`m h dom mon dow`), or undefined when it is malformed. */
export const parseCron = (expression: string) => {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return undefined
  const fields = parts.map((part, index) => field(part, RANGES[index]![0], RANGES[index]![1]))
  return fields.every((item) => item !== undefined) ? (fields as ReadonlyArray<Field>) : undefined
}

/** Whether a date falls on a schedule; day-of-month and day-of-week combine with OR when both are restricted, as in cron. */
export const cronMatches = (fields: ReadonlyArray<Field>, date: Date) => {
  const [minute, hour, dom, month, dow] = fields as [Field, Field, Field, Field, Field]
  const weekday = date.getDay()
  const domOk = dom.values.has(date.getDate())
  const dowOk = dow.values.has(weekday) || (weekday === 0 && dow.values.has(7))
  const day = dom.any || dow.any ? domOk && dowOk : domOk || dowOk
  return minute.values.has(date.getMinutes()) && hour.values.has(date.getHours()) && month.values.has(date.getMonth() + 1) && day
}

// ---- iCalendar -------------------------------------------------------------------------------------------------------

export interface Event {
  readonly uid: string
  readonly summary: string
  readonly start: Date
  readonly rule?: string
}

const unfold = (text: string) => text.replace(/\r?\n[ \t]/g, "")

/** `20261127T093000Z` is UTC, `20261127T093000` is local time, `20261127` is an all-day event starting at local midnight. */
export const parseIcsDate = (value: string) => {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(value.trim())
  if (!match) return undefined
  const [, year, month, day, hour, minute, second, utc] = match.map((part) => part) as string[]
  const numbers = [year, month, day, hour ?? "0", minute ?? "0", second ?? "0"].map(Number) as [number, number, number, number, number, number]
  return utc === "Z"
    ? new Date(Date.UTC(numbers[0], numbers[1] - 1, numbers[2], numbers[3], numbers[4], numbers[5]))
    : new Date(numbers[0], numbers[1] - 1, numbers[2], numbers[3], numbers[4], numbers[5])
}

export const parseIcs = (text: string): ReadonlyArray<Event> =>
  unfold(text)
    .split(/BEGIN:VEVENT/i)
    .slice(1)
    .flatMap((block) => {
      const body = block.split(/END:VEVENT/i)[0] ?? ""
      const prop = (name: string) =>
        new RegExp(`^${name}(?:;[^:\\n]*)?:(.*)$`, "im").exec(body)?.[1]?.replace(/\r$/, "").trim()
      const start = prop("DTSTART") ? parseIcsDate(prop("DTSTART")!) : undefined
      if (!start) return []
      const rule = prop("RRULE")
      return [{ uid: prop("UID") ?? `${prop("SUMMARY")}@${start.toISOString()}`, summary: prop("SUMMARY") ?? "(no title)", start, ...(rule ? { rule } : {}) }]
    })

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

/** Occurrences of an event between two instants. Supports FREQ DAILY/WEEKLY/MONTHLY/YEARLY, INTERVAL, BYDAY (weekly) and UNTIL. */
export const occurrences = (event: Event, from: Date, to: Date): ReadonlyArray<Date> => {
  if (!event.rule) return event.start >= from && event.start <= to ? [event.start] : []
  const rule = Object.fromEntries(event.rule.split(";").map((part) => part.split("=") as [string, string]))
  const interval = Math.max(1, Number(rule.INTERVAL ?? 1))
  const until = rule.UNTIL ? parseIcsDate(rule.UNTIL) : undefined
  const days = rule.BYDAY ? rule.BYDAY.split(",").map((day) => DAYS.indexOf(day.slice(-2))) : [event.start.getDay()]
  // Walk the days of the window and keep those the rule produces; windows are minutes, so this is a handful of dates.
  const span = Math.ceil((to.getTime() - from.getTime()) / 86_400_000) + 1
  return Array.from({ length: span + 1 }, (_, offset) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset))
    .map(
      (day) =>
        new Date(day.getFullYear(), day.getMonth(), day.getDate(), event.start.getHours(), event.start.getMinutes(), event.start.getSeconds()),
    )
    .filter((candidate) => {
      if (candidate < event.start || (until && candidate > until) || candidate < from || candidate > to) return false
      const days_ = Math.round((candidate.getTime() - event.start.getTime()) / 86_400_000)
      const months = (candidate.getFullYear() - event.start.getFullYear()) * 12 + candidate.getMonth() - event.start.getMonth()
      if (rule.FREQ === "DAILY") return days_ % interval === 0
      if (rule.FREQ === "WEEKLY")
        return days.includes(candidate.getDay()) && Math.floor(days_ / 7) % interval === 0
      if (rule.FREQ === "MONTHLY") return candidate.getDate() === event.start.getDate() && months % interval === 0
      if (rule.FREQ === "YEARLY")
        return candidate.getMonth() === event.start.getMonth() && candidate.getDate() === event.start.getDate() && months % (12 * interval) === 0
      return false
    })
}

// ---- evaluation ------------------------------------------------------------------------------------------------------

const matches = (name: string, pattern: string | undefined) =>
  !pattern || new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(name)

/** Runs one source at `now`; returns its output (empty when quiet) and the state to remember. */
export const evaluate = (source: Source, state: State, now: Date): Effect.Effect<{ readonly output: string; readonly state: State }> =>
  Effect.promise(async () => {
    if (source.kind === "cron") {
      const fields = parseCron(source.expression)
      if (!fields) return { output: "", state }
      const minute = Math.floor(now.getTime() / 60_000)
      if (state.minute === minute || !cronMatches(fields, now)) return { output: "", state }
      return { output: `cron "${source.expression}" fired at ${now.toISOString()}`, state: { ...state, minute } }
    }
    if (source.kind === "watch") {
      const target = source.path
      const listing = await stat(target).then(
        async (info) =>
          info.isDirectory()
            ? await Promise.all(
                (await readdir(target)).filter((name) => matches(name, source.pattern)).map(async (name) => {
                  const entry = await stat(path.join(target, name)).catch(() => undefined)
                  return entry ? ([name, `${entry.mtimeMs}:${entry.size}`] as const) : undefined
                }),
              ).then((rows) => rows.flatMap((row) => (row ? [row] : [])))
            : [[path.basename(target), `${info.mtimeMs}:${info.size}`] as const],
        () => [] as ReadonlyArray<readonly [string, string]>,
      )
      const now_ = Object.fromEntries(listing)
      // The first look is only a baseline; files that were already there are not news.
      if (!state.files) return { output: "", state: { ...state, files: now_ } }
      const before = state.files
      const lines = [
        ...Object.keys(now_).filter((name) => !(name in before)).map((name) => `new: ${name}`),
        ...Object.keys(now_).filter((name) => name in before && before[name] !== now_[name]).map((name) => `changed: ${name}`),
        ...Object.keys(before).filter((name) => !(name in now_)).map((name) => `removed: ${name}`),
      ]
      return { output: lines.join("\n"), state: { ...state, files: now_ } }
    }
    const events = parseIcs(await readFile(source.file, "utf8").catch(() => ""))
    const lead = (source.leadMinutes ?? 10) * 60_000
    const seen = new Set(state.seen ?? [])
    const due = events
      .flatMap((event) =>
        occurrences(event, new Date(now.getTime() - 60_000), new Date(now.getTime() + lead)).map((start) => ({
          key: `${event.uid}@${start.toISOString()}`,
          line: `"${event.summary}" starts at ${start.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
        })),
      )
      .filter((item) => !seen.has(item.key))
    return {
      output: due.map((item) => item.line).join("\n"),
      state: { ...state, seen: [...(state.seen ?? []), ...due.map((item) => item.key)].slice(-200) },
    }
  })

// ---- budgets and hard stops (F4) -------------------------------------------------------------------------------------

export type BudgetLimitKind = "time" | "steps" | "tokens" | "cost" | "consecutive_failures"

export interface BudgetLimits {
  readonly maxDurationMs?: number
  readonly maxSteps?: number
  readonly maxTokens?: number
  readonly maxCostUsd?: number
  readonly maxConsecutiveFailures?: number
  /** Fraction (0..1) that triggers a soft warning before the hard stop. Defaults to 0.8. */
  readonly warnRatio?: number
}

export interface BudgetUsage {
  readonly startedAt: number
  readonly elapsedMs: number
  readonly steps: number
  readonly tokens: number
  readonly costUsd: number
  readonly consecutiveFailures: number
}

export interface BudgetWarning {
  readonly limit: BudgetLimitKind
  readonly used: number
  readonly max: number
  readonly ratio: number
  readonly message: string
}

export interface BudgetVerdict {
  readonly ok: boolean
  readonly stopped: boolean
  readonly exceededLimit?: BudgetLimitKind
  readonly reason?: string
  readonly warnings: ReadonlyArray<BudgetWarning>
  readonly usage: BudgetUsage
  readonly limits: BudgetLimits
}

export interface BudgetState {
  readonly limits: BudgetLimits
  readonly usage: BudgetUsage
}

/** Creates a ledger-compatible per-task budget tracker (`F4`, compatible with harness `X4`/`H9`). */
export const createBudget = (limits: BudgetLimits, startedAt = Date.now()): BudgetState => ({
  limits: {
    ...limits,
    warnRatio: limits.warnRatio ?? 0.8,
  },
  usage: {
    startedAt,
    elapsedMs: 0,
    steps: 0,
    tokens: 0,
    costUsd: 0,
    consecutiveFailures: 0,
  },
})

/** Records usage from one step and returns the updated budget state. */
export const recordBudgetUsage = (
  state: BudgetState,
  delta: {
    readonly steps?: number
    readonly tokens?: number
    readonly costUsd?: number
    readonly passed?: boolean
  },
  now = Date.now(),
): BudgetState => {
  const consecutiveFailures =
    delta.passed === false
      ? state.usage.consecutiveFailures + 1
      : delta.passed === true
        ? 0
        : state.usage.consecutiveFailures
  return {
    limits: state.limits,
    usage: {
      startedAt: state.usage.startedAt,
      elapsedMs: Math.max(0, now - state.usage.startedAt),
      steps: state.usage.steps + (delta.steps ?? 0),
      tokens: state.usage.tokens + (delta.tokens ?? 0),
      costUsd: state.usage.costUsd + (delta.costUsd ?? 0),
      consecutiveFailures,
    },
  }
}

const formatBudgetMetric = (kind: BudgetLimitKind, value: number): string => {
  if (kind === "time") return `${Math.round(value)}ms`
  if (kind === "cost") return `$${value.toFixed(4)}`
  return String(value)
}

/** Evaluates soft warnings (>= warnRatio, default 80%) and hard stops (>= 100%) naming the exact limit hit (`F4`). */
export const evaluateBudget = (state: BudgetState, now = Date.now()): BudgetVerdict => {
  const usage: BudgetUsage = {
    ...state.usage,
    elapsedMs: Math.max(state.usage.elapsedMs, Math.max(0, now - state.usage.startedAt)),
  }
  const warnRatio = state.limits.warnRatio ?? 0.8
  const checks: ReadonlyArray<{ readonly kind: BudgetLimitKind; readonly used: number; readonly max: number | undefined }> = [
    { kind: "time", used: usage.elapsedMs, max: state.limits.maxDurationMs },
    { kind: "steps", used: usage.steps, max: state.limits.maxSteps },
    { kind: "tokens", used: usage.tokens, max: state.limits.maxTokens },
    { kind: "cost", used: usage.costUsd, max: state.limits.maxCostUsd },
    { kind: "consecutive_failures", used: usage.consecutiveFailures, max: state.limits.maxConsecutiveFailures },
  ]
  const active = checks.filter((check): check is { readonly kind: BudgetLimitKind; readonly used: number; readonly max: number } =>
    check.max !== undefined && check.max > 0,
  )
  const warnings = active.flatMap((check) => {
    const ratio = check.used / check.max
    if (ratio < warnRatio) return []
    const pct = Math.round(ratio * 100)
    return [
      {
        limit: check.kind,
        used: check.used,
        max: check.max,
        ratio,
        message: `Budget warning: ${check.kind} at ${pct}% (${formatBudgetMetric(check.kind, check.used)} / ${formatBudgetMetric(check.kind, check.max)})`,
      },
    ]
  })
  const exceeded = active.find((check) => check.used >= check.max)
  if (exceeded) {
    const reason = `Budget hard stop: ${exceeded.kind} limit exceeded (${formatBudgetMetric(exceeded.kind, exceeded.used)} >= ${formatBudgetMetric(exceeded.kind, exceeded.max)})`
    return {
      ok: false,
      stopped: true,
      exceededLimit: exceeded.kind,
      reason,
      warnings,
      usage,
      limits: state.limits,
    }
  }
  return {
    ok: true,
    stopped: false,
    warnings,
    usage,
    limits: state.limits,
  }
}

/** Renders a concise human-readable budget summary for task completion reports and health status (`F4`, `F8`). */
export const formatBudgetReport = (verdict: BudgetVerdict): string => {
  const parts = [
    `elapsed=${Math.round(verdict.usage.elapsedMs)}ms${verdict.limits.maxDurationMs ? `/${verdict.limits.maxDurationMs}ms` : ""}`,
    `steps=${verdict.usage.steps}${verdict.limits.maxSteps ? `/${verdict.limits.maxSteps}` : ""}`,
    `tokens=${verdict.usage.tokens}${verdict.limits.maxTokens ? `/${verdict.limits.maxTokens}` : ""}`,
    `cost=$${verdict.usage.costUsd.toFixed(4)}${verdict.limits.maxCostUsd ? `/$${verdict.limits.maxCostUsd.toFixed(2)}` : ""}`,
    `failures=${verdict.usage.consecutiveFailures}${verdict.limits.maxConsecutiveFailures ? `/${verdict.limits.maxConsecutiveFailures}` : ""}`,
  ]
  const status = verdict.stopped ? `STOPPED (${verdict.exceededLimit})` : verdict.warnings.length > 0 ? "WARN" : "OK"
  return `[${status}] ${parts.join(" ")}`
}

// ---- quiet hours and priority task queue (F6) ------------------------------------------------------------------------

export { isQuietHours, type QuietHours }

export type TaskPriority = "urgent" | "high" | "normal" | "low"

const PRIORITY_WEIGHT: Readonly<Record<TaskPriority, number>> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
}

export interface QueuedTask {
  readonly id: string
  readonly workspaceId: string
  readonly prompt: string
  readonly priority: TaskPriority
  readonly enqueuedAt: number
  readonly sequence: number
  readonly source?: string
  readonly sessionID?: string
}

export interface CompletedTask {
  readonly id: string
  readonly workspaceId: string
  readonly status: "completed" | "failed" | "cancelled"
  readonly finishedAt: number
  readonly detail?: string
}

export interface TaskQueueState {
  readonly nextSequence: number
  readonly pending: ReadonlyArray<QueuedTask>
  readonly running: Readonly<Record<string, QueuedTask>>
  readonly history: ReadonlyArray<CompletedTask>
}

export const createQueue = (): TaskQueueState => ({
  nextSequence: 1,
  pending: [],
  running: {},
  history: [],
})

/** Adds a task to the priority queue (`F6`); rejects duplicate active/pending IDs by returning state unchanged. */
export const enqueueTask = (
  state: TaskQueueState,
  input: {
    readonly id: string
    readonly workspaceId: string
    readonly prompt: string
    readonly priority?: TaskPriority
    readonly enqueuedAt?: number
    readonly source?: string
    readonly sessionID?: string
  },
): TaskQueueState => {
  const alreadyExists =
    state.pending.some((item) => item.id === input.id) ||
    Object.values(state.running).some((item) => item.id === input.id)
  if (alreadyExists) return state
  const task: QueuedTask = {
    id: input.id,
    workspaceId: input.workspaceId,
    prompt: input.prompt,
    priority: input.priority ?? "normal",
    enqueuedAt: input.enqueuedAt ?? Date.now(),
    sequence: state.nextSequence,
    ...(input.source ? { source: input.source } : {}),
    ...(input.sessionID ? { sessionID: input.sessionID } : {}),
  }
  const pending = [...state.pending, task].toSorted((a, b) => {
    const diff = PRIORITY_WEIGHT[a.priority] - PRIORITY_WEIGHT[b.priority]
    return diff !== 0 ? diff : a.sequence - b.sequence
  })
  return {
    ...state,
    nextSequence: state.nextSequence + 1,
    pending,
  }
}

/**
 * Picks the highest-priority pending task whose workspace has no running task (`F6`).
 * Respects quiet hours: during quiet hours non-urgent tasks wait (or all tasks wait if `allowUrgentInQuietHours` is false).
 */
export const dequeueNextTask = (
  state: TaskQueueState,
  options: {
    readonly now?: Date
    readonly quietHours?: QuietHours
    readonly allowUrgentInQuietHours?: boolean
  } = {},
): { readonly task?: QueuedTask; readonly state: TaskQueueState; readonly deferredReason?: "quiet_hours" | "workspace_busy" } => {
  if (state.pending.length === 0) return { state }
  const quiet = isQuietHours(options.now ?? new Date(), options.quietHours)
  const allowUrgent = options.allowUrgentInQuietHours ?? true
  const eligible = state.pending.find((task) => {
    if (task.workspaceId in state.running) return false
    if (quiet && !(allowUrgent && task.priority === "urgent")) return false
    return true
  })
  if (!eligible) {
    const hasFreeWorkspace = state.pending.some((task) => !(task.workspaceId in state.running))
    return { state, deferredReason: quiet && hasFreeWorkspace ? "quiet_hours" : "workspace_busy" }
  }
  return {
    task: eligible,
    state: {
      ...state,
      pending: state.pending.filter((item) => item.id !== eligible.id),
      running: { ...state.running, [eligible.workspaceId]: eligible },
    },
  }
}

/** Marks a running task finished, freeing its workspace slot for the next queued task (`F6`). */
export const completeTask = (
  state: TaskQueueState,
  taskId: string,
  status: CompletedTask["status"] = "completed",
  detail?: string,
  finishedAt = Date.now(),
): TaskQueueState => {
  const entry = Object.entries(state.running).find(([, task]) => task.id === taskId)
  if (!entry) return state
  const [workspaceId] = entry
  const running = Object.fromEntries(Object.entries(state.running).filter(([ws]) => ws !== workspaceId))
  const record: CompletedTask = { id: taskId, workspaceId, status, finishedAt, ...(detail ? { detail } : {}) }
  return {
    ...state,
    running,
    history: [...state.history, record].slice(-200),
  }
}

export const queueSnapshot = (state: TaskQueueState, options: { readonly now?: Date; readonly quietHours?: QuietHours } = {}) => ({
  pending: state.pending,
  running: Object.values(state.running),
  pendingCount: state.pending.length,
  runningCount: Object.keys(state.running).length,
  completedCount: state.history.length,
  inQuietHours: isQuietHours(options.now ?? new Date(), options.quietHours),
})

// ---- per-step model routing and model-agnostic role selection (D6, J3) -----------------------------------------------

export type ModelRole = "planner" | "hard_step" | "observer" | "triage" | "heartbeat" | "grounder"

export interface ModelRouteDecision {
  readonly allowed: boolean
  readonly role: ModelRole
  readonly tier: "strong" | "cheap" | "grounder"
  readonly model?: Model.Ref
  readonly grounderCommand?: string
  readonly reason: string
  readonly budgetWarning?: string
  readonly stoppedByBudget?: boolean
}

/**
 * Selects the model for one laptop step by role (`D6`, `J3`):
 * - `observer`, `triage`, and `heartbeat` route to the cheap model (`models.observer ?? models.heartbeat ?? heartbeatModel`).
 * - `planner` and `hard_step` route to the strong planner model (`models.planner ?? fallbackModel`), automatically
 *   enforcing the `F4` per-task cost cap and surfacing soft warnings when cost crosses `warnRatio`.
 * - `grounder` routes to `models.grounder` / `models.grounderCommand` so swapping planner or grounder is a config change only.
 */
export const selectModelForStep = (input: {
  readonly role: ModelRole
  readonly models: LaptopSettings.Settings["models"]
  readonly fallbackModel?: Model.Ref
  readonly budget?: BudgetState
  readonly now?: number
}): ModelRouteDecision => {
  const verdict = input.budget ? evaluateBudget(input.budget, input.now) : undefined
  if (verdict?.stopped) {
    return {
      allowed: false,
      role: input.role,
      tier: input.role === "grounder" ? "grounder" : input.role === "planner" || input.role === "hard_step" ? "strong" : "cheap",
      reason: verdict.reason ?? `Budget exceeded (${verdict.exceededLimit ?? "limit"})`,
      stoppedByBudget: true,
    }
  }
  const costWarning = verdict?.warnings.find((w) => w.limit === "cost")?.message
  if (input.role === "grounder") {
    return {
      allowed: true,
      role: input.role,
      tier: "grounder",
      ...(input.models.grounder ? { model: input.models.grounder } : input.fallbackModel ? { model: input.fallbackModel } : {}),
      ...(input.models.grounderCommand ? { grounderCommand: input.models.grounderCommand } : {}),
      reason: input.models.grounderCommand
        ? `Local visual grounder command (${input.models.grounderCommand})`
        : input.models.grounder
          ? `Configured grounder model (${input.models.grounder})`
          : "Fallback model for visual grounding",
      ...(costWarning ? { budgetWarning: costWarning } : {}),
    }
  }
  if (input.role === "observer" || input.role === "triage" || input.role === "heartbeat") {
    const cheap = input.models.observer ?? input.models.heartbeat ?? input.fallbackModel
    return {
      allowed: true,
      role: input.role,
      tier: "cheap",
      ...(cheap ? { model: cheap } : {}),
      reason: input.models.observer
        ? `Cheap observer model for ${input.role}`
        : input.models.heartbeat
          ? `Cheap heartbeat model for ${input.role}`
          : `Fallback model for ${input.role}`,
      ...(costWarning ? { budgetWarning: costWarning } : {}),
    }
  }
  const planner = input.models.planner ?? input.fallbackModel
  return {
    allowed: true,
    role: input.role,
    tier: "strong",
    ...(planner ? { model: planner } : {}),
    reason: input.models.planner ? `Configured planner model for ${input.role}` : `Fallback model for ${input.role}`,
    ...(costWarning ? { budgetWarning: costWarning } : {}),
  }
}

/** Computes routed cost vs all-strong baseline cost for benchmark verification (`D6`). */
export const estimateRoutingSavings = (
  steps: ReadonlyArray<{ readonly role: ModelRole; readonly tokens: number }>,
  ratesUsdPerMillionTokens: { readonly strong: number; readonly cheap: number; readonly grounder?: number },
) => {
  let baselineUsd = 0
  let routedUsd = 0
  let cheapSteps = 0
  let strongSteps = 0
  let grounderSteps = 0
  for (const step of steps) {
    baselineUsd += (step.tokens / 1_000_000) * ratesUsdPerMillionTokens.strong
    if (step.role === "observer" || step.role === "triage" || step.role === "heartbeat") {
      routedUsd += (step.tokens / 1_000_000) * ratesUsdPerMillionTokens.cheap
      cheapSteps += 1
    } else if (step.role === "grounder") {
      routedUsd += (step.tokens / 1_000_000) * (ratesUsdPerMillionTokens.grounder ?? ratesUsdPerMillionTokens.cheap)
      grounderSteps += 1
    } else {
      routedUsd += (step.tokens / 1_000_000) * ratesUsdPerMillionTokens.strong
      strongSteps += 1
    }
  }
  const savedUsd = Math.max(0, baselineUsd - routedUsd)
  const savingsRatio = baselineUsd > 0 ? savedUsd / baselineUsd : 0
  return { baselineUsd, routedUsd, savedUsd, savingsRatio, cheapSteps, strongSteps, grounderSteps }
}
