import { expect, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

async function clickLabel(
  setup: Awaited<ReturnType<typeof createAppFixture>>,
  frame: string,
  label: string,
) {
  const lines = frame.split("\n")
  const row = lines.findIndex((line) => line.includes(label))
  expect(row).toBeGreaterThanOrEqual(0)
  await setup.mockMouse.click(lines[row]!.indexOf(label) + 1, row)
}

test("/companion from Home opens Ethereal Companion Studio in global preview, shows Stats/Graph fallbacks, and Esc returns to Home", async () => {
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false },
    fetch: (url) => {
      if (url.pathname === "/api/experimental/session/stats")
        return json({
          data: {
            range: { from: 0, to: 0 },
            sessions: 1,
            subagents: 0,
            prompts: 1,
            steps: 1,
            tokens: { input: 600_000, output: 100_000, reasoning: 0, cache: { read: 0, write: 0 } },
            cost: 0,
            tools: { calls: 0, failed: 0, items: [] },
            activeDays: 1,
            streak: 1,
            activity: [],
            models: [],
          },
        })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))

  await setup.mockInput.typeText("/companion")
  await setup.waitForFrame((frame) => frame.includes("/companion"))
  setup.mockInput.pressEnter()

  const studio = await setup.waitForFrame(
    (frame) =>
      frame.includes("Home preview") &&
      frame.includes("Stage 2") &&
      frame.includes("700K tokens this month") &&
      frame.includes("Stats") &&
      frame.includes("Back"),
  )
  expect(studio).not.toContain("Loading this session")
  if (process.env.TERM && process.env.TERM !== "dumb") expect(studio).toMatch(/[▀▄]/)

  await clickLabel(setup, studio, "Stats")
  const stats = await setup.waitForFrame(
    (frame) => frame.includes("Home preview (no active session)") && frame.includes("Stage 2 of 10"),
  )
  expect(stats).toContain("700K tokens this month")

  await clickLabel(setup, stats, "Graph")
  await setup.waitForFrame((frame) =>
    frame.includes("No active session yet. Open or start a session to inspect live graph"),
  )

  setup.mockInput.pressEscape()
  const home = await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("Home preview"))
  expect(home).toContain("commands")
})

test("/nexus from Home shows a polished empty state when no workflows exist or session fetch fails, and Esc returns to Home", async () => {
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false },
    fetch: (url) => {
      if (url.pathname === "/api/session") return new Response("unavailable", { status: 500 })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))

  await setup.mockInput.typeText("/nexus")
  await setup.waitForFrame((frame) => frame.includes("/nexus"))
  setup.mockInput.pressEnter()

  const empty = await setup.waitForFrame(
    (frame) => frame.includes("Nexus · Colony · preview") && frame.includes("No workflow run yet"),
  )
  expect(empty).toContain("Start a session")

  setup.mockInput.pressKey("v")
  await setup.waitForFrame((frame) => frame.includes("Nexus · Neural universe · preview"))

  setup.mockInput.pressEscape()
  const home = await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("Nexus ·"))
  expect(home).toContain("commands")
})

test("/nexus from Home skips sessions without runs to preview the latest authorized historical workflow and Esc returns to Home", async () => {
  const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
  const newerEmptySession = {
    id: "ses_newer_no_run",
    title: "Quick chat",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 30, updated: 40 },
  }
  const latestWorkflowSession = {
    id: "ses_latest_workflow",
    title: "Build API",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 10, updated: 20 },
  }
  const historicalRun = {
    run: {
      id: "orn_hist_1",
      callerSessionID: latestWorkflowSession.id,
      mission: "Build API",
      route: "hierarchy",
      outcome: "passed",
      timeCreated: 10,
    },
    nodes: [
      {
        sessionID: "ses_lead",
        runID: "orn_hist_1",
        parentSessionID: latestWorkflowSession.id,
        nodeID: "lead",
        template: "lead",
        tier: "frontier",
        hops: 0,
        tainted: false,
        verifierSessionIDs: [],
        outcome: "passed",
        timeCreated: 10,
      },
      {
        sessionID: "ses_work",
        runID: "orn_hist_1",
        parentSessionID: "ses_lead",
        nodeID: "work",
        template: "worker",
        tier: "mid",
        hops: 1,
        tainted: false,
        verifierSessionIDs: ["ses_check"],
        outcome: "passed",
        timeCreated: 12,
      },
    ],
    workOrders: [],
  }
  const requestedParentFilters: Array<string | null> = []
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false },
    fetch: (url) => {
      if (url.pathname === "/api/session") {
        requestedParentFilters.push(url.searchParams.get("parentID"))
        return json({ data: [newerEmptySession, latestWorkflowSession], cursor: {} })
      }
      if (url.pathname === "/api/experimental/orchestration/runs") {
        const sid = url.searchParams.get("sessionID")
        if (sid === newerEmptySession.id) return new Response("forbidden", { status: 403 })
        return json({ location, data: sid === latestWorkflowSession.id ? [historicalRun] : [] })
      }
      if (url.pathname === "/api/experimental/block") return json([])
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))

  await setup.mockInput.typeText("/nexus")
  await setup.waitForFrame((frame) => frame.includes("/nexus"))
  setup.mockInput.pressEnter()

  const preview = await setup.waitForFrame(
    (frame) => frame.includes("Nexus · Colony · historical preview · Build API") && frame.includes("work"),
  )
  expect(preview).toContain("Build API")
  expect(requestedParentFilters).toContain("null")

  setup.mockInput.pressKey("v")
  await setup.waitForFrame((frame) => frame.includes("Nexus · Neural universe · historical preview"))

  setup.mockInput.pressEscape()
  const home = await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("Nexus ·"))
  expect(home).toContain("commands")
})

test("the Home companion shows what the harness does outside sessions, from real events, and drops it when they end", async () => {
  await using setup = await createAppFixture({ width: 120, height: 32, config: { animations: false } })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.mockInput.typeText("/companion")
  await setup.waitForFrame((frame) => frame.includes("/companion"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Home preview") && frame.includes("Back"))
  setup.events.emit({ id: "evt_halt", created: 1, type: "control.stop.finished", data: { reportID: "stop_1", scope: "global", halted: true, residual: 0 } } as never)
  await setup.waitForFrame((frame) => frame.includes("Home preview · Paused"))
  setup.events.emit({ id: "evt_resume", created: 2, type: "control.halt.changed", data: { halted: false } } as never)
  await setup.waitForFrame((frame) => frame.includes("Home preview") && !frame.includes("Paused"))
})
