/** @jsxImportSource @opentui/solid */
import { expect, jest, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { Config, ConfigProvider, useConfig } from "../../src/config"
import { OrchestrationTree, type Run } from "../../src/feature-plugins/sidebar/orchestration"
import {
  changes,
  checking,
  glyph,
  HANDOFF_MS,
  nodeState,
  TICK_MS,
  ticker,
} from "../../src/feature-plugins/sidebar/orchestration-motion"

const color = RGBA.fromInts(200, 200, 200)
const feedback = { base: color }
const theme = {
  text: { base: color, muted: color, feedback: { success: feedback, error: feedback, warning: feedback, info: feedback } },
} as unknown as Context["theme"]

const node = (over: Partial<Run["nodes"][number]>): Run["nodes"][number] => ({
  sessionID: "ses_w",
  runID: "orn_1",
  parentSessionID: "ses_l",
  nodeID: "W1",
  template: "worker",
  tier: "cheap",
  hops: 2,
  tainted: false,
  verifierSessionIDs: [],
  timeCreated: 0,
  ...over,
})
const run = (nodes: Run["nodes"], over: Partial<Run["run"]> = {}): Run => ({
  run: { id: "orn_1", callerSessionID: "ses_c", mission: "m", route: "hierarchy", timeCreated: 0, ...over },
  nodes,
  workOrders: [],
})
const lead = node({ sessionID: "ses_l", parentSessionID: "ses_c", nodeID: "L1", template: "lead", tier: "frontier", hops: 1 })

test("each role and situation has its own state, so each moves differently", () => {
  const late = HANDOFF_MS + 1
  expect(nodeState(node({}), 100)).toBe("handoff")
  expect(nodeState(node({}), late)).toBe("working")
  expect(nodeState(lead, late)).toBe("conducting")
  expect(nodeState(node({ template: "verifier" }), late)).toBe("checking")
  expect(nodeState(node({}), late, new Set(["ses_w"]))).toBe("waiting")
  expect(nodeState(node({ outcome: "passed" }), late, new Set(["ses_w"]))).toBe("passed")
  expect(glyph("working", 0)).not.toBe(glyph("working", 1))
  expect(glyph("checking", 0)).not.toBe(glyph("working", 0))
  expect(glyph("passed", 0)).toBe(glyph("passed", 7))
})

test("a verifier names the node it is checking", () => {
  const verifier = node({ sessionID: "ses_v", parentSessionID: "ses_w", nodeID: "V1", template: "verifier" })
  const r = run([lead, node({}), verifier])
  expect(checking(r, verifier)).toBe("W1")
  expect(checking(r, node({}))).toBeUndefined()
})

test("the feed names each start, hand-off, retry, taint, verification and ending, and nothing on a baseline", () => {
  const a = run([lead])
  expect(changes(undefined, [a])).toEqual([])
  expect(changes([a], [a])).toEqual([])
  expect(changes([], [a])).toEqual(["run started · hierarchy", "caller ▸ L1 (lead)"])
  const b = run([lead, node({})])
  expect(changes([a], [b])).toEqual(["L1 ▸ W1 (worker)"])
  const c = run([lead, node({ attempts: 2, tainted: true, verifierSessionIDs: ["ses_v"], outcome: "failed" })], {
    outcome: "failed",
    reason: "budget",
  })
  expect(changes([b], [c])).toEqual(["W1 failed", "W1 tainted", "W1 retry ×2", "W1 sent to verify", "run failed (budget)"])
})

test("a running tree animates, a waiting node says so, and the feed shows under the runs", async () => {
  const live = run([lead, node({ timeCreated: 0 }), node({ sessionID: "ses_v", parentSessionID: "ses_w", nodeID: "V1", template: "verifier" })])
  const render = (tick: number) =>
    testRender(
      () => (
        <OrchestrationTree
          theme={theme}
          runs={[live]}
          now={10_000}
          tick={tick}
          blocked={new Set(["ses_w"])}
          feed={["L1 ▸ W1 (worker)"]}
        />
      ),
      { width: 70, height: 12 },
    )
  const first = await render(0)
  const second = await render(1)
  try {
    await first.renderOnce()
    await second.renderOnce()
    const frame = first.captureCharFrame()
    expect(frame).toContain("needs you")
    expect(frame).toContain("verifies W1")
    expect(frame).toContain("· L1 ▸ W1 (worker)")
    expect(frame).toContain("◆")
    expect(second.captureCharFrame()).not.toBe(frame)
  } finally {
    first.renderer.destroy()
    second.renderer.destroy()
  }
})

test("ticker obeys the animations config, creates no timer when disabled, and toggles live", async () => {
  jest.useFakeTimers()
  let current: Config.Info = { animations: false }
  const service: Config.Interface = {
    get: async () => current,
    update: async (mutate) => {
      const draft: Record<string, unknown> = { ...current }
      mutate(draft)
      current = draft as Config.Info
      return current
    },
  }
  let toggle: ((enabled: boolean) => Promise<void>) | undefined
  function Probe() {
    const config = useConfig()
    toggle = async (enabled: boolean) => {
      await config.update((draft) => {
        draft.animations = enabled
      })
    }
    const tick = ticker(() => true)
    return <text>{`tick:${tick()} glyph:${glyph("working", tick())}`}</text>
  }
  const app = await testRender(
    () => (
      <ConfigProvider config={Config.resolve(current, { terminalSuspend: true })} service={service}>
        <Probe />
      </ConfigProvider>
    ),
    { width: 40, height: 4 },
  )
  try {
    await app.renderOnce()
    expect(jest.getTimerCount()).toBe(0)
    const staticFrame = app.captureCharFrame()
    expect(staticFrame).toContain(`tick:0 glyph:${glyph("working", 0)}`)

    jest.advanceTimersByTime(TICK_MS * 4)
    await app.renderOnce()
    expect(jest.getTimerCount()).toBe(0)
    expect(app.captureCharFrame()).toBe(staticFrame)

    // Turning animations on while running starts the timer and advances frames without a restart.
    await toggle!(true)
    expect(jest.getTimerCount()).toBe(1)
    jest.advanceTimersByTime(TICK_MS * 3)
    await app.renderOnce()
    const animatedFrame = app.captureCharFrame()
    expect(animatedFrame).toContain(`tick:3 glyph:${glyph("working", 3)}`)
    expect(animatedFrame).not.toBe(staticFrame)

    // Turning animations back off clears the timer immediately and returns to the stable static frame.
    await toggle!(false)
    await app.renderOnce()
    expect(jest.getTimerCount()).toBe(0)
    expect(app.captureCharFrame()).toBe(staticFrame)
    jest.advanceTimersByTime(TICK_MS * 4)
    await app.renderOnce()
    expect(jest.getTimerCount()).toBe(0)
    expect(app.captureCharFrame()).toBe(staticFrame)
  } finally {
    app.renderer.destroy()
    jest.useRealTimers()
  }
})
