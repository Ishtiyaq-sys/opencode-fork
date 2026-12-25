/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { OrchestrationTree, readRuns, type Run } from "../../src/feature-plugins/sidebar/orchestration"
import { agentInspection, boardSummary, byRepository } from "../../src/feature-plugins/system/board"
import { floorRows } from "../../src/feature-plugins/system/floor"
import { nodeState } from "../../src/feature-plugins/sidebar/orchestration-motion"
import { nexusSnapshot } from "../../src/companion/nexus"
import { amendPlan } from "../../src/feature-plugins/system/run-edit"
import { createApi, createFetch, json } from "../fixture/tui-client"

const color = RGBA.fromInts(200, 200, 200)
const feedback = { base: color }
const theme = {
  text: { base: color, muted: color, feedback: { success: feedback, error: feedback, warning: feedback, info: feedback } },
} as unknown as Context["theme"]

const node = (over: Partial<Run["nodes"][number]> = {}): Run["nodes"][number] => ({
  sessionID: "ses_w",
  runID: "orn_1",
  parentSessionID: "ses_c",
  nodeID: "W1",
  template: "worker",
  tier: "cheap",
  hops: 1,
  tainted: false,
  verifierSessionIDs: [],
  timeCreated: 0,
  ...over,
})
const run = (over: Partial<Run["run"]>, nodes: Run["nodes"] = [node()]): Run => ({
  run: { id: "orn_1", callerSessionID: "ses_c", mission: "m", route: "fast", timeCreated: 0, ...over },
  nodes,
  workOrders: [],
})

function fakeContext(blocks: () => Response) {
  const requested: string[] = []
  const transport = createFetch(async (url) => {
    if (url.pathname === "/api/experimental/orchestration/runs") {
      requested.push(url.searchParams.get("sessionID") ?? "")
      return json({
        location: { directory: "/repo" },
        data: [run({ id: "orn_a", outcome: "passed" }), run({ id: "orn_b" }), run({ id: "orn_c" })],
      })
    }
    if (url.pathname === "/api/experimental/block") return blocks()
    return undefined
  })
  const context = {
    client: createApi(transport.fetch),
    data: { session: { get: () => undefined } },
  } as unknown as Context
  return { context, requested }
}

test("the loader reads the session's newest runs and which sessions wait for a person", async () => {
  const fixture = fakeContext(() => json([{ sessionID: "ses_w" }]))
  const out = await readRuns(fixture.context, "ses_c", 2)
  expect(fixture.requested).toEqual(["ses_c"])
  expect(out.runs.map((item) => item.run.id)).toEqual(["orn_a", "orn_b"])
  expect([...out.blocked]).toEqual(["ses_w"])
})

test("a failed block read keeps the runs and loses only the waiting state", async () => {
  const fixture = fakeContext(() => json({ _tag: "ServiceUnavailableError" }, { status: 503 }))
  const out = await readRuns(fixture.context, "ses_c", 5)
  expect(out.runs).toHaveLength(3)
  expect(out.blocked.size).toBe(0)
})

test("the board counts outcomes, running nodes and repositories, and puts the caller's repository first", () => {
  const runs = [
    run({ id: "orn_1", directory: "/work/web", outcome: "failed" }),
    run({ id: "orn_2" }, [node(), node({ outcome: "passed" })]),
    run({ id: "orn_3", directory: "/work/api", outcome: "passed" }),
    run({ id: "orn_4", directory: "/work/api", outcome: "escalated" }),
  ]
  expect(boardSummary(runs)).toEqual({ runs: 4, running: 1, passed: 1, failed: 1, escalated: 1, finished: 0, stopped: 0, repositories: 3 })
  expect(byRepository(runs).map((group) => [group.label, group.runs.map((item) => item.run.id)])).toEqual([
    ["this repository", ["orn_2"]],
    ["api", ["orn_3", "orn_4"]],
    ["web", ["orn_1"]],
  ])
})

test("a stopped helper is shown as one that can be continued, never as a failure", async () => {
  const stopped = run({ id: "orn_stopped", outcome: "stopped" }, [node({ outcome: "stopped", summary: "Stopped; its conversation is kept, so it can be continued" })])
  expect(boardSummary([stopped])).toMatchObject({ failed: 0, stopped: 1 })
  expect(nodeState(stopped.nodes[0]!, 0)).toBe("stopped")
  expect(nexusSnapshot(stopped, 1)).toMatchObject({ status: "cancelled" })
  const rows = floorRows({
    members: [{ sessionID: "ses_helper", parentID: "ses_c", part: 1, title: "Tea history" }] as never,
    statusOf: () => "idle",
    messagesOf: () => [],
    blocked: new Set(),
    outcomeOf: () => "stopped",
    now: 0,
  })
  expect(rows[0]).toMatchObject({ state: "stopped", finished: true })
})

test("a run in another repository names it beside its outcome, under the given title", async () => {
  const app = await testRender(
    () => <OrchestrationTree theme={theme} title="api" runs={[run({ directory: "/work/api-server", outcome: "passed" })]} />,
    { width: 60, height: 6 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("api")
    expect(frame).toContain("fast · passed · in api-server")
    expect(frame).not.toContain("Orchestration")
  } finally {
    app.renderer.destroy()
  }
})

test("the board page lays out counts, one group per repository and the activity feed", async () => {
  const { BoardPage } = await import("../../src/feature-plugins/system/board")
  const transport = createFetch(async (url) => {
    if (url.pathname === "/api/experimental/orchestration/runs")
      return json({
        location: { directory: "/repo" },
        data: [
          run({ id: "orn_here", outcome: "passed", mission: "Fix the login form" }, [node({ outcome: "passed" })]),
          run({ id: "orn_api", directory: "/work/api-server", mission: "Add the invoice endpoint" }),
        ],
      })
    if (url.pathname === "/api/experimental/block") return json([])
    return undefined
  })
  const context = {
    client: createApi(transport.fetch),
    data: { session: { get: () => undefined }, on: () => () => {} },
    keymap: { layer: () => {} },
    theme: { ...theme, background: { base: RGBA.fromInts(0, 0, 0) } },
  } as unknown as Context
  const app = await testRender(() => <BoardPage context={context} sessionID="ses_c" onClose={() => {}} />, {
    width: 90,
    height: 24,
  })
  try {
    // The first read is asynchronous; render until it lands.
    const deadline = Date.now() + 5000
    let frame = ""
    while (Date.now() < deadline && !frame.includes("api-server")) {
      await app.renderOnce()
      frame = app.captureCharFrame()
      await Bun.sleep(10)
    }
    expect(frame).toContain("Orchestration board")
    expect(frame).toContain("2 runs")
    expect(frame).toContain("1 running")
    expect(frame).toContain("2 repositories")
    expect(frame).toContain("this repository")
    expect(frame).toContain("Fix the login form")
    expect(frame).toContain("fast · running · in api-server")
    expect(frame).toContain("/work/api-server")
  } finally {
    app.renderer.destroy()
  }
})

test("a starting orchestration_run call makes the sidebar read the ledger, and node events read it again without polling", async () => {
  const { createRoot } = await import("solid-js")
  const { watchRuns } = await import("../../src/feature-plugins/sidebar/orchestration")
  let reads = 0
  const transport = createFetch(async (url) => {
    if (url.pathname === "/api/experimental/orchestration/runs") {
      reads++
      // Before the call the ledger is empty; once it starts the run is there.
      return json({ location: { directory: "/repo" }, data: reads === 1 ? [] : [run({ outcome: "passed" })] })
    }
    if (url.pathname === "/api/experimental/block") return json([])
    return undefined
  })
  const handlers = new Map<string, (event: unknown) => void>()
  const context = {
    client: createApi(transport.fetch),
    data: {
      session: { get: () => undefined },
      on: (type: string, handler: (event: unknown) => void) => {
        handlers.set(type, handler)
        return () => handlers.delete(type)
      },
    },
  } as unknown as Context
  const settled = async (count: number) => {
    const deadline = Date.now() + 5000
    while (reads < count && Date.now() < deadline) await Bun.sleep(5)
  }
  await createRoot(async (dispose) => {
    const live = watchRuns(context, () => "ses_c", { runs: 3, feed: 4 })
    await settled(1)
    await Bun.sleep(20)
    expect(live.runs()).toEqual([])
    handlers.get("session.tool.input.started")!({ data: { sessionID: "ses_c", name: "orchestration_run", id: "call_1" } })
    await settled(2)
    await Bun.sleep(20)
    expect(live.runs().map((item) => item.run.id)).toEqual(["orn_1"])
    // Events of an unrelated session read nothing; events of the run's node and its child sessions do.
    handlers.get("session.tool.success")!({ data: { sessionID: "ses_other", id: "x" } })
    handlers.get("session.created")!({ data: { sessionID: "ses_new", parentID: "ses_other" } })
    await Bun.sleep(50)
    expect(reads).toBe(2)
    handlers.get("session.tool.success")!({ data: { sessionID: "ses_w", id: "x" } })
    await settled(3)
    handlers.get("session.created")!({ data: { sessionID: "ses_child", parentID: "ses_w" } })
    await settled(4)
    handlers.get("session.execution.succeeded")!({ data: { sessionID: "ses_w" } })
    await settled(5)
    // The call ending reads the final state once; nothing reads on a timer afterwards.
    handlers.get("session.tool.success")!({ data: { sessionID: "ses_c", id: "call_1" } })
    await settled(6)
    await Bun.sleep(100)
    const after = reads
    await Bun.sleep(2500)
    expect(reads).toBe(after)
    dispose()
  })
}, 15_000)

test("a run that automatic dispatch started, with no orchestration_run call seen, is read the moment the ledger announces it", async () => {
  const { createRoot } = await import("solid-js")
  const { watchRuns } = await import("../../src/feature-plugins/sidebar/orchestration")
  let reads = 0
  const transport = createFetch(async (url) => {
    if (url.pathname === "/api/experimental/orchestration/runs") {
      reads++
      return json({ location: { directory: "/repo" }, data: reads === 1 ? [] : [run({})] })
    }
    if (url.pathname === "/api/experimental/block") return json([])
    return undefined
  })
  // Several listeners may share an event type, as they do in the app.
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const handlers = { get: (type: string) => (event: unknown) => listeners.get(type)?.forEach((handler) => handler(event)) }
  const context = {
    client: createApi(transport.fetch),
    data: {
      session: { get: () => undefined },
      on: (type: string, handler: (event: unknown) => void) => {
        listeners.set(type, (listeners.get(type) ?? new Set()).add(handler))
        return () => listeners.get(type)?.delete(handler)
      },
    },
  } as unknown as Context
  const settled = async (count: number) => {
    const deadline = Date.now() + 5000
    while (reads < count && Date.now() < deadline) await Bun.sleep(5)
  }
  await createRoot(async (dispose) => {
    const live = watchRuns(context, () => "ses_c", { runs: 3, feed: 4 })
    await settled(1)
    // Another session's run reads nothing.
    handlers.get("orchestration.run.started")({ data: { runID: "orn_x", callerSessionID: "ses_other" } })
    await Bun.sleep(50)
    expect(reads).toBe(1)
    handlers.get("orchestration.run.started")({ data: { runID: "orn_1", callerSessionID: "ses_c" } })
    await settled(2)
    await Bun.sleep(20)
    expect(live.runs().map((item) => item.run.id)).toEqual(["orn_1"])
    handlers.get("orchestration.run.ended")({ data: { runID: "orn_1" } })
    await settled(3)
    expect(reads).toBe(3)
    dispose()
  })
}, 15_000)

test("subagents show as a run of their own, finished and never passed or verified", async () => {
  const direct = run({ id: "orn_ses_c", route: "direct", outcome: "finished", mission: "Compare options" }, [
    node({ nodeID: "First option", outcome: "finished", skill: "xlsx" }),
    node({ nodeID: "Second option", sessionID: "ses_x", outcome: "failed", summary: "Cancelled" }),
  ])
  expect(boardSummary([direct])).toMatchObject({ runs: 1, running: 0, passed: 0, finished: 1 })
  expect(agentInspection({ run: direct, node: direct.nodes[0]!, tasks: [], failures: [], blocked: new Set() })).toMatchObject({
    objective: "First option",
    skill: "xlsx",
    state: "finished",
    verification: "a subagent: nobody verified it",
    cancellable: false,
  })
  expect(nexusSnapshot(direct, 1)).toMatchObject({ status: "completed", verified: false, nodes: [{ state: "completed", verified: false }, { state: "failed" }] })
  const view = await testRender(() => <OrchestrationTree theme={theme} runs={[direct]} />, { width: 80, height: 10 })
  await view.renderOnce()
  const frame = view.captureCharFrame()
  expect(frame).toContain("subagents · finished")
  expect(frame).toContain("First option finished, not verified · xlsx")
  expect(frame).toContain("Second option Cancelled")
  view.renderer.destroy()
})

test("steering a subagent tells the subagent, as it has no contract to amend", async () => {
  const sent: Array<{ sessionID: string; text: string }> = []
  const context = { client: { session: { prompt: async (input: { sessionID: string; text: string }) => void sent.push(input) } } } as unknown as Context
  const direct = run({ route: "direct" })
  await amendPlan(context, direct, "use metric units", direct.nodes[0])
  await amendPlan(context, direct, "add a third one")
  expect(sent).toEqual([
    { sessionID: "ses_w", text: "use metric units" },
    { sessionID: "ses_c", text: "add a third one" },
  ])
})

test("inspecting an agent shows the sign-off and the work orders recorded for it, and no other agent's", () => {
  const signed: Run = {
    ...run({}, [node(), node({ sessionID: "ses_x", nodeID: "W2" })]),
    signoffs: [{ nodeID: "W1", gate: "licensed_cpa", decision: "approved", timeCreated: 0 }],
    workOrders: [{ key: "k", sessionID: "ses_w", nodeID: "W1", title: "Replace valve", steps: ["fit it"], safety: ["shut the water"], timeCreated: 0 }],
  }
  const inspect = (index: number) => agentInspection({ run: signed, node: signed.nodes[index]!, tasks: [], failures: [], blocked: new Set() })
  expect(inspect(0).signoffs[0]).toStartWith("licensed cpa approved")
  expect(inspect(0).workOrders).toEqual(["Replace valve: shut the water → fit it"])
  expect([inspect(1).signoffs, inspect(1).workOrders]).toEqual([[], []])
})
