/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { elapsed, OrchestrationTree, type Run } from "../../src/feature-plugins/sidebar/orchestration"

const color = RGBA.fromInts(200, 200, 200)
const feedback = { base: color }
const theme = {
  text: {
    base: color,
    muted: color,
    feedback: { success: feedback, error: feedback, warning: feedback, info: feedback },
  },
} as unknown as Context["theme"]

const run: Run = {
  run: {
    id: "orn_fixture",
    callerSessionID: "ses_fixture",
    mission: "Renovate the building",
    route: "hierarchy",
    outcome: "failed",
    reason: "budget",
    timeCreated: 0,
  },
  nodes: [
    {
      sessionID: "ses_orc_lead",
      runID: "orn_fixture",
      parentSessionID: "ses_fixture",
      nodeID: "47-0000",
      template: "lead",
      tier: "frontier",
      hops: 1,
      tainted: false,
      outcome: "failed",
      verifierSessionIDs: [],
      timeCreated: 0,
    },
    {
      sessionID: "ses_orc_worker",
      runID: "orn_fixture",
      parentSessionID: "ses_orc_lead",
      nodeID: "47-2152.00",
      template: "worker",
      tier: "cheap",
      hops: 2,
      tainted: false,
      outcome: "passed",
      verifierSessionIDs: [],
      timeCreated: 1,
    },
  ],
  workOrders: [],
}

test("renders the ledger's runs and nodes, indented by hop", async () => {
  const app = await testRender(() => <OrchestrationTree theme={theme} runs={[run]} />, { width: 60, height: 8 })
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Orchestration")
    expect(frame).toContain("hierarchy · failed (budget)")
    expect(frame).toContain("  • 47-0000")
    expect(frame).toContain("    • 47-2152.00")
    expect(frame).toContain("worker cheap")
  } finally {
    app.renderer.destroy()
  }
})

test("a narrow sidebar keeps every occupation id whole and shortens the template and tier label instead", async () => {
  const app = await testRender(() => <OrchestrationTree theme={theme} runs={[run]} />, { width: 22, height: 8 })
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("47-0000")
    expect(frame).toContain("47-2152.00")
    expect(frame).not.toContain("worker cheap")
    expect(frame.split("\n").every((line) => line.length <= 22)).toBe(true)
  } finally {
    app.renderer.destroy()
  }
})

test("renders nothing for a session without runs", async () => {
  const app = await testRender(() => <OrchestrationTree theme={theme} runs={[]} />, { width: 40, height: 4 })
  try {
    await app.renderOnce()
    expect(app.captureCharFrame().trim()).toBe("")
  } finally {
    app.renderer.destroy()
  }
})

test("shows the mission, retries, independent verification and taint per node", async () => {
  const detailed: Run = {
    ...run,
    nodes: [
      { ...run.nodes[1]!, attempts: 2, verifierSessionIDs: ["ses_orc_v1", "ses_orc_v2"] },
      { ...run.nodes[1]!, sessionID: "ses_orc_tainted", nodeID: "47-2111.00", tainted: true, outcome: undefined },
    ],
  }
  const app = await testRender(() => <OrchestrationTree theme={theme} runs={[detailed]} />, { width: 80, height: 8 })
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Renovate the building")
    expect(frame).toContain("worker cheap ×2 · 2 verified")
    expect(frame).toContain("tainted")
  } finally {
    app.renderer.destroy()
  }
})

test("collapsed shows only the header with what is still running; open shows the tree", async () => {
  const live: Run = {
    ...run,
    run: { ...run.run, outcome: undefined },
    nodes: [{ ...run.nodes[1]!, outcome: undefined }],
  }
  const app = await testRender(
    () => <OrchestrationTree theme={theme} runs={[live]} open={false} onToggle={() => undefined} />,
    { width: 60, height: 6 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("▶ Orchestration (1 running)")
    expect(frame).not.toContain("47-2152.00")
  } finally {
    app.renderer.destroy()
  }
})

test("a running node shows how long it has been running", async () => {
  const live: Run = {
    ...run,
    run: { ...run.run, outcome: undefined },
    nodes: [{ ...run.nodes[1]!, outcome: undefined, timeCreated: 1_000 }],
  }
  const app = await testRender(
    () => <OrchestrationTree theme={theme} runs={[live]} now={1_000 + 185_000} onToggle={() => undefined} />,
    { width: 60, height: 6 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("▼ Orchestration")
    expect(frame).toContain("worker cheap · 3m05s")
  } finally {
    app.renderer.destroy()
  }
})

test("elapsed time reads in seconds, minutes and hours", () => {
  expect(elapsed(42_000)).toBe("42s")
  expect(elapsed(185_000)).toBe("3m05s")
  expect(elapsed(3_720_000)).toBe("1h02m")
  expect(elapsed(-5)).toBe("0s")
})
