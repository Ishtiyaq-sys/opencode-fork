import { expect, test } from "bun:test"
import { BUDGETS, clampVisualFps, createPerfTracker, isVisualEvent, VISUAL_FPS_CHOICES } from "../src/util/perf-budget"

test("visual FPS ceiling enforces maximum 8 FPS across all choices and inputs", () => {
  expect(BUDGETS.visualMaxFps).toBe(8)
  expect(BUDGETS.visualMinIntervalMs).toBe(125)
  expect(Math.max(...VISUAL_FPS_CHOICES)).toBe(8)
  expect(clampVisualFps(undefined)).toBe(8)
  expect(clampVisualFps(Number.NaN)).toBe(8)
  expect(clampVisualFps(0)).toBe(1)
  expect(clampVisualFps(-5)).toBe(1)
  expect(clampVisualFps(4)).toBe(4)
  expect(clampVisualFps(8)).toBe(8)
  expect(clampVisualFps(12)).toBe(8)
  expect(clampVisualFps(20)).toBe(8)
  expect(clampVisualFps(60)).toBe(8)
})

test("tracks home first paint, input latency, event-to-screen latency, visual FPS, chat mount, and adaptive context budget", () => {
  const tracker = createPerfTracker(false)
  const initial = tracker.snapshot(1_000)
  expect(initial.budgets.find((item) => item.id === "first_paint")?.status).toBe("unmeasured")
  expect(initial.budgets.find((item) => item.id === "input")?.status).toBe("unmeasured")
  expect(initial.budgets.find((item) => item.id === "event_to_screen")?.status).toBe("unmeasured")
  expect(initial.budgets.find((item) => item.id === "visual_fps")?.status).toBe("pass")

  // Home first paint: 145 ms (< 300 ms budget); subsequent calls do not overwrite first paint.
  tracker.markTuiStart(1_000)
  tracker.markHomeFirstPaint(1_145)
  tracker.markHomeFirstPaint(1_900)

  // Input latency: samples well below 50 ms.
  for (const ms of [...Array(15).fill(9), 4, 8, 12, 15, 22]) tracker.recordInputLatency(ms)

  // Event-to-screen latency: earliest pending event to next frame.
  tracker.markEventReceived(2_000)
  tracker.markEventReceived(2_010)
  tracker.markFrameRendered(2_045)
  tracker.markEventReceived(2_100)
  tracker.markFrameRendered(2_160)
  for (let i = 0; i < 18; i++) {
    tracker.markEventReceived(2_200 + i * 20)
    tracker.markFrameRendered(2_210 + i * 20)
  }

  // Visual frames: 6 frames in 1 second (<= 8 FPS).
  for (let i = 0; i < 6; i++) tracker.recordVisualFrame("companion", 3_000 + i * 160)

  // Chat mount budget: 2,000 messages with bounded mounted rows.
  tracker.recordChatMount({ sessionID: "ses_2k", totalMessages: 2_000, mountedRows: 42, totalRows: 2_000 })

  // Adaptive startup context budget: a small request.
  tracker.recordStartupContext({
    totalTokens: 5_200,
    softTargetTokens: 8_000,
    effectiveBudgetTokens: 8_000,
    maxAllowedInputTokens: 120_000,
    outputReserve: 8_000,
    mode: "direct",
    exceededSoftTarget: false,
    withinModelLimit: true,
  })

  const snap = tracker.snapshot(3_900)
  expect(snap.homeFirstPaintMs).toBe(145)
  expect(snap.input.count).toBe(20)
  expect(snap.input.max).toBe(22)
  expect(snap.eventToScreen.count).toBe(20)
  expect(snap.eventToScreen.max).toBe(60)
  expect(snap.visual.observedFps).toBeLessThanOrEqual(8)
  expect(snap.chat?.totalMessages).toBe(2_000)
  expect(snap.chat?.mountedRows).toBe(42)

  for (const id of ["first_paint", "input", "event_to_screen", "visual_fps", "chat_messages", "startup_context"] as const)
    expect(snap.budgets.find((item) => item.id === id)?.status).toBe("pass")
})

test("flags over-budget measurements accurately and warns, not fails, when a caller sets its own target below the window", () => {
  const tracker = createPerfTracker(false)
  tracker.markTuiStart(100)
  tracker.markHomeFirstPaint(480)
  for (let i = 0; i < 20; i++) tracker.recordInputLatency(68)
  for (let i = 0; i < 20; i++) {
    tracker.markEventReceived(500 + i * 400)
    tracker.markFrameRendered(810 + i * 400)
  }
  // 12 visual frames in 1 second exceeds 8 FPS.
  for (let i = 0; i < 12; i++) tracker.recordVisualFrame("companion", 2_000 + i * 80)
  // Past a target the caller set, still within the real provider limit -> warn (adaptive), not over.
  tracker.recordStartupContext({
    totalTokens: 14_000,
    softTargetTokens: 8_000,
    effectiveBudgetTokens: 16_000,
    maxAllowedInputTokens: 120_000,
    outputReserve: 8_000,
    mode: "orchestrated",
    exceededSoftTarget: true,
    withinModelLimit: true,
  })

  const snap = tracker.snapshot(2_950)
  expect(snap.budgets.find((item) => item.id === "first_paint")?.status).toBe("over")
  expect(snap.budgets.find((item) => item.id === "input")?.status).toBe("over")
  expect(snap.budgets.find((item) => item.id === "event_to_screen")?.status).toBe("over")
  expect(snap.budgets.find((item) => item.id === "visual_fps")?.status).toBe("over")
  expect(snap.budgets.find((item) => item.id === "startup_context")?.status).toBe("warn")

  // Exceeding the real provider model limit IS over budget.
  tracker.recordStartupContext({
    totalTokens: 125_000,
    softTargetTokens: 8_000,
    effectiveBudgetTokens: 120_000,
    maxAllowedInputTokens: 120_000,
    outputReserve: 8_000,
    mode: "quality_first",
    exceededSoftTarget: true,
    withinModelLimit: false,
  })
  expect(tracker.snapshot(2_950).budgets.find((item) => item.id === "startup_context")?.status).toBe("over")

  // Unvirtualized 2,000 mounted rows fails chat_messages budget.
  tracker.recordChatMount({ sessionID: "ses_broken", totalMessages: 2_000, mountedRows: 2_000, totalRows: 2_000 })
  expect(tracker.snapshot(2_950).budgets.find((item) => item.id === "chat_messages")?.status).toBe("over")
})

test("per-instance visual buckets, half-open window, stale idle guards, and direct-session boot work accurately", () => {
  const tracker = createPerfTracker(false)
  tracker.markTuiStart(100)
  tracker.markNonHomeMounted()
  // Navigating to Home minutes later must not record uptime as startup Home first paint.
  tracker.markHomeFirstPaint(60_000)
  expect(tracker.snapshot(60_000).homeFirstPaintMs).toBeUndefined()

  // Stale pending marks from idle no-op keypresses/events (> 2s) are discarded; real slow frames (350ms) are recorded.
  tracker.markInputStart(1_000)
  tracker.markEventReceived(1_000)
  tracker.markFrameRendered(10_000)
  expect(tracker.snapshot(10_000).input.count).toBe(0)
  expect(tracker.snapshot(10_000).eventToScreen.count).toBe(0)

  tracker.markEventReceived(11_000)
  tracker.markFrameRendered(11_350)
  expect(tracker.snapshot(11_350).eventToScreen.max).toBe(350)
  expect(tracker.snapshot(11_350).budgets.find((item) => item.id === "event_to_screen")?.status).toBe("unmeasured")

  // Two independent 8 FPS sprites at exact 125 ms cadence stay <= 8 FPS (never summed to 16 or double-counted as 9).
  for (let i = 0; i <= 8; i++) {
    tracker.recordVisualFrame("bot-sprite", 20_000 + i * 125, "b1")
    tracker.recordVisualFrame("bot-sprite", 20_000 + i * 125, "b2")
  }
  const snap = tracker.snapshot(21_000)
  expect(snap.visual.sources["bot-sprite"]).toBe(8)
  expect(snap.visual.observedFps).toBe(8)
  expect(snap.budgets.find((item) => item.id === "visual_fps")?.status).toBe("pass")

  tracker.unregisterVisualSource("bot-sprite", "b1")
  tracker.unregisterVisualSource("bot-sprite", "b2")
  expect(tracker.snapshot(21_000).visual.observedFps).toBe(0)

  expect(isVisualEvent("session.text.delta")).toBe(true)
  expect(isVisualEvent("server.connected")).toBe(false)
  expect(isVisualEvent("model.updated")).toBe(false)
})

test("a start from source and a handful of keys are shown but not judged", () => {
  const tracker = createPerfTracker(true)
  tracker.markTuiStart(0)
  tracker.markHomeFirstPaint(2_000)
  for (let i = 0; i < 19; i++) tracker.recordInputLatency(90)
  const status = (id: string) => tracker.snapshot(3_000).budgets.find((item) => item.id === id)?.status
  expect([status("first_paint"), status("input")]).toEqual(["unmeasured", "unmeasured"])
  tracker.recordInputLatency(90)
  expect(status("input")).toBe("over")
})
