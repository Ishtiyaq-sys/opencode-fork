export const BUDGETS = {
  inputLatencyMs: 50,
  homeFirstPaintMs: 300,
  eventToScreenMs: 250,
  visualMaxFps: 8,
  visualMinIntervalMs: Math.ceil(1000 / 8),
  chatTargetMessages: 2_000,
  chatMaxMountedRows: 250,
} as const

export const VISUAL_FPS_CHOICES = [2, 4, 6, 8] as const

const MAX_SAMPLES = 200
const VISUAL_WINDOW_MS = 1_000
/** Ignore idle gaps > 2 s where a no-op keypress or non-visual event never scheduled a render. */
const STALE_PENDING_MS = 2_000

const VISUAL_EVENT_PREFIXES = ["session.", "permission.", "form.", "orchestration.", "control.", "harness."] as const

/** Returns true for events expected to update the live terminal UI rather than background catalogs. */
export function isVisualEvent(type: string): boolean {
  return VISUAL_EVENT_PREFIXES.some((prefix) => type.startsWith(prefix))
}

/** Enforces the visual-system 8 FPS ceiling across Companion, Nexus, and sprite animations. */
export function clampVisualFps(fps: number | undefined): number {
  if (fps === undefined || !Number.isFinite(fps)) return BUDGETS.visualMaxFps
  return Math.max(1, Math.min(BUDGETS.visualMaxFps, Math.round(fps)))
}

export type BudgetStatus = "pass" | "warn" | "over" | "unmeasured"

export type BudgetID =
  | "input"
  | "first_paint"
  | "event_to_screen"
  | "visual_fps"
  | "chat_messages"
  | "startup_context"
  | "event_loop"

export interface LatencyStats {
  readonly count: number
  readonly p50: number
  readonly p95: number
  readonly max: number
}

export interface ChatMountStats {
  readonly sessionID: string
  readonly totalMessages: number
  readonly mountedRows: number
  readonly totalRows: number
}

export interface StartupContextStats {
  readonly totalTokens: number
  readonly softTargetTokens: number
  readonly effectiveBudgetTokens: number
  readonly maxAllowedInputTokens: number
  readonly outputReserve: number
  readonly mode: string
  readonly exceededSoftTarget: boolean
  readonly withinModelLimit: boolean
}

export interface VisualStats {
  readonly capFps: number
  readonly observedFps: number
  readonly sources: Readonly<Record<string, number>>
}

export interface BudgetCheck {
  readonly id: BudgetID
  readonly label: string
  readonly target: string
  readonly measured: string
  readonly detail: string
  readonly status: BudgetStatus
}

export interface PerfSnapshot {
  readonly homeFirstPaintMs: number | undefined
  readonly input: LatencyStats
  readonly eventToScreen: LatencyStats
  readonly visual: VisualStats
  readonly chat: ChatMountStats | undefined
  readonly startupContext: StartupContextStats | undefined
  readonly budgets: ReadonlyArray<BudgetCheck>
}

function stats(samples: ReadonlyArray<number>): LatencyStats {
  if (samples.length === 0) return { count: 0, p50: 0, p95: 0, max: 0 }
  const sorted = samples.toSorted((a, b) => a - b)
  const at = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0
  return {
    count: sorted.length,
    p50: at(0.5),
    p95: at(0.95),
    max: sorted.at(-1) ?? 0,
  }
}

function pushBounded(target: number[], value: number) {
  if (!Number.isFinite(value)) return
  target.push(Math.max(0, value))
  if (target.length > MAX_SAMPLES) target.shift()
}

/** With fewer samples than this the 95th percentile is just the slowest one, such as the first events of a start. */
const MIN_SAMPLES = 20

export function createPerfTracker(fromSource = !import.meta.path.includes("$bunfs") && !import.meta.path.includes("~BUN")) {
  let tuiStartMs: number | undefined
  let homeFirstPaintMs: number | undefined
  let nonHomeMounted = false
  let pendingEventAt: number | undefined
  let pendingInputAt: number | undefined
  const inputSamples: number[] = []
  const eventSamples: number[] = []
  const visualFrames = new Map<string, { readonly source: string; stamps: number[] }>()
  let chat: ChatMountStats | undefined
  let startupContext: StartupContextStats | undefined

  const reset = () => {
    tuiStartMs = undefined
    homeFirstPaintMs = undefined
    nonHomeMounted = false
    pendingEventAt = undefined
    pendingInputAt = undefined
    inputSamples.length = 0
    eventSamples.length = 0
    visualFrames.clear()
    chat = undefined
    startupContext = undefined
  }

  const markTuiStart = (now = performance.now()) => {
    reset()
    tuiStartMs = now
  }

  const markNonHomeMounted = () => {
    if (homeFirstPaintMs === undefined) nonHomeMounted = true
  }

  const markHomeFirstPaint = (now = performance.now()) => {
    if (homeFirstPaintMs !== undefined || nonHomeMounted) return
    if (tuiStartMs === undefined) {
      homeFirstPaintMs = 0
      return
    }
    homeFirstPaintMs = Math.max(0, now - tuiStartMs)
  }

  const markInputStart = (now = performance.now()) => {
    if (pendingInputAt === undefined || now - pendingInputAt > STALE_PENDING_MS) pendingInputAt = now
  }

  const recordInputLatency = (ms: number) => {
    pushBounded(inputSamples, ms)
  }

  const markEventReceived = (now = performance.now()) => {
    if (pendingEventAt === undefined || now - pendingEventAt > STALE_PENDING_MS) pendingEventAt = now
  }

  const markFrameRendered = (now = performance.now()) => {
    if (pendingInputAt !== undefined) {
      const elapsed = Math.max(0, now - pendingInputAt)
      if (elapsed <= STALE_PENDING_MS) pushBounded(inputSamples, elapsed)
      pendingInputAt = undefined
    }
    if (pendingEventAt !== undefined) {
      const elapsed = Math.max(0, now - pendingEventAt)
      if (elapsed <= STALE_PENDING_MS) pushBounded(eventSamples, elapsed)
      pendingEventAt = undefined
    }
  }

  const recordVisualFrame = (source: string, now = performance.now(), instanceId?: string) => {
    const key = instanceId ? `${source}:${instanceId}` : source
    const entry = visualFrames.get(key) ?? { source, stamps: [] }
    entry.stamps.push(now)
    const cutoff = now - VISUAL_WINDOW_MS
    // Half-open (cutoff, now] window prevents exact 125 ms ticks from double-counting both endpoints as 9 fps.
    const trimmed = entry.stamps.filter((stamp) => stamp > cutoff)
    entry.stamps = trimmed.length > MAX_SAMPLES ? trimmed.slice(-MAX_SAMPLES) : trimmed
    visualFrames.set(key, entry)
  }

  const unregisterVisualSource = (source: string, instanceId: string) => {
    visualFrames.delete(`${source}:${instanceId}`)
  }

  const recordChatMount = (next: ChatMountStats) => {
    chat = next
  }

  const recordStartupContext = (next: StartupContextStats) => {
    startupContext = next
  }

  const snapshot = (now = performance.now()): PerfSnapshot => {
    const input = stats(inputSamples)
    const eventToScreen = stats(eventSamples)
    const cutoff = now - VISUAL_WINDOW_MS
    const sources: Record<string, number> = {}
    let observedFps = 0
    for (const [key, entry] of visualFrames.entries()) {
      const recent = entry.stamps.filter((stamp) => stamp > cutoff)
      if (recent.length === 0) {
        visualFrames.delete(key)
        continue
      }
      entry.stamps = recent
      // Aggregate max per-instance FPS for each visual system source rather than summing independent widgets.
      const prev = sources[entry.source] ?? 0
      if (recent.length > prev) sources[entry.source] = recent.length
      if (recent.length > observedFps) observedFps = recent.length
    }
    const visual: VisualStats = { capFps: BUDGETS.visualMaxFps, observedFps, sources }

    const budgets: BudgetCheck[] = [
      {
        id: "input",
        label: "Input latency",
        target: `< ${BUDGETS.inputLatencyMs} ms`,
        measured: input.count > 0 ? `p95 ${input.p95.toFixed(1)} ms` : "no input yet",
        detail:
          input.count > 0
            ? `p50 ${input.p50.toFixed(1)} ms · max ${input.max.toFixed(1)} ms (${input.count} samples${input.count < MIN_SAMPLES ? `, judged from ${MIN_SAMPLES}` : ""})`
            : "Press keys or re-sample to record live input latency",
        status:
          input.count < MIN_SAMPLES
            ? "unmeasured"
            : input.p95 < BUDGETS.inputLatencyMs
              ? "pass"
              : "over",
      },
      {
        id: "first_paint",
        label: "Home first paint",
        target: `< ${BUDGETS.homeFirstPaintMs} ms`,
        measured: homeFirstPaintMs !== undefined ? `${homeFirstPaintMs.toFixed(1)} ms` : "not recorded",
        detail:
          homeFirstPaintMs !== undefined
            ? `TUI startup to first Home frame render${fromSource ? "; from source this includes compiling the code, so it is not judged" : ""}`
            : nonHomeMounted
              ? "Session booted directly (--session); Home was not the startup route"
              : "Recorded automatically on Home mount",
        status:
          homeFirstPaintMs === undefined || fromSource
            ? "unmeasured"
            : homeFirstPaintMs < BUDGETS.homeFirstPaintMs
              ? "pass"
              : "over",
      },
      {
        id: "event_to_screen",
        label: "Event-to-screen latency",
        target: `< ${BUDGETS.eventToScreenMs} ms`,
        measured: eventToScreen.count > 0 ? `p95 ${eventToScreen.p95.toFixed(1)} ms` : "no events yet",
        detail:
          eventToScreen.count > 0
            ? `p50 ${eventToScreen.p50.toFixed(1)} ms · max ${eventToScreen.max.toFixed(1)} ms (${eventToScreen.count} frames${eventToScreen.count < MIN_SAMPLES ? `, judged from ${MIN_SAMPLES}` : ""})`
            : "Recorded on server UI event arrival to next rendered frame",
        status:
          eventToScreen.count < MIN_SAMPLES
            ? "unmeasured"
            : eventToScreen.p95 < BUDGETS.eventToScreenMs
              ? "pass"
              : "over",
      },
      {
        id: "visual_fps",
        label: "Visual systems FPS",
        target: `<= ${BUDGETS.visualMaxFps} fps`,
        measured: `${observedFps} / ${BUDGETS.visualMaxFps} fps`,
        detail:
          Object.keys(sources).length > 0
            ? Object.entries(sources)
                .map(([name, fps]) => `${name} ${fps} fps`)
                .join(" · ")
            : `All visual timers capped at ${BUDGETS.visualMaxFps} fps (${BUDGETS.visualMinIntervalMs} ms min interval)`,
        status: observedFps <= BUDGETS.visualMaxFps ? "pass" : "over",
      },
      {
        id: "chat_messages",
        label: "Chat transcript budget",
        target: `${BUDGETS.chatTargetMessages.toLocaleString()} msgs smooth`,
        measured: chat
          ? `${chat.mountedRows} mounted / ${chat.totalMessages.toLocaleString()} msgs`
          : "no session open",
        detail: chat
          ? `session ${chat.sessionID} · ${chat.totalRows.toLocaleString()} transcript rows (cap <= ${BUDGETS.chatMaxMountedRows} mounted)`
          : "Open a session to inspect active transcript virtualization",
        status: !chat ? "unmeasured" : chat.mountedRows <= BUDGETS.chatMaxMountedRows ? "pass" : "over",
      },
      {
        id: "startup_context",
        label: "Startup context budget",
        target: "the model's own window",
        measured: startupContext
          ? `${startupContext.totalTokens.toLocaleString()} / ${startupContext.effectiveBudgetTokens.toLocaleString()} tok`
          : "no diagnostics yet",
        detail: startupContext
          ? `mode ${startupContext.mode} · max ${startupContext.maxAllowedInputTokens.toLocaleString()} · reserve ${startupContext.outputReserve.toLocaleString()}`
          : "No fixed budget: the room is the model's window less its reply",
        status: !startupContext
          ? "unmeasured"
          : !startupContext.withinModelLimit
            ? "over"
            : startupContext.exceededSoftTarget
              ? "warn"
              : "pass",
      },
    ]

    return {
      homeFirstPaintMs,
      input,
      eventToScreen,
      visual,
      chat,
      startupContext,
      budgets,
    }
  }

  return {
    reset,
    markTuiStart,
    markNonHomeMounted,
    markHomeFirstPaint,
    markInputStart,
    recordInputLatency,
    markEventReceived,
    markFrameRendered,
    recordVisualFrame,
    unregisterVisualSource,
    recordChatMount,
    recordStartupContext,
    snapshot,
  }
}

export const perfTracker = createPerfTracker()
