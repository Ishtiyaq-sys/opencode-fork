import { expect, test } from "bun:test"
import { InputRenderable, TextareaRenderable } from "@opentui/core"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

const location = { directory, project: { id: "proj_test", directory, canonical: directory } }
const session = {
  id: "ses_main",
  title: "Build API",
  projectID: "proj_test",
  location: { directory },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 10, updated: 20 },
}
const node = (over: object) => ({
  runID: "orn_1",
  tier: "mid",
  tainted: false,
  verifierSessionIDs: [],
  timeCreated: 10,
  ...over,
})

/** A session whose run is going: the session planned `solo`, and the lead node planned `work`. */
async function openNexus(outcome?: string) {
  const sent: { path: string; body: { amendment?: string; text?: string } }[] = []
  const run = {
    run: { id: "orn_1", callerSessionID: "ses_main", mission: "Build API", route: "hierarchy", timeCreated: 10, outcome },
    nodes: [
      node({ sessionID: "ses_solo", parentSessionID: "ses_main", nodeID: "solo", template: "worker", hops: 1 }),
      node({ sessionID: "ses_lead", parentSessionID: "ses_main", nodeID: "lead", template: "lead", hops: 0 }),
      node({ sessionID: "ses_work", parentSessionID: "ses_lead", nodeID: "work", template: "worker", hops: 1 }),
    ],
    workOrders: [],
  }
  const setup = await createAppFixture({
    width: 140,
    height: 36,
    args: { sessionID: "ses_main" },
    fetch: async (url, request) => {
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === "/api/session/ses_main") return json({ data: session })
      if (url.pathname === "/api/session/ses_main/message") return json({ data: [], cursor: {} })
      if (/^\/api\/session\/ses_main\/(inbox|permission)$/.test(url.pathname)) return json({ data: [] })
      if (url.pathname === "/api/experimental/orchestration/runs") return json({ location, data: [run] })
      if (url.pathname === "/api/experimental/orchestration/why") return json({ location, data: { revision: 4 } })
      if (request.method === "POST" && /(why\/steer|\/prompt|\/interrupt)$/.test(url.pathname)) {
        sent.push({ path: url.pathname, body: await request.json().catch(() => ({})) })
        if (url.pathname.endsWith("/interrupt")) return json({ data: session })
        if (url.pathname.endsWith("/prompt")) return json({ data: {} })
        return json({ location, data: { ok: true, revision: 5, impact: { affectedTasks: [] } } })
      }
    },
  })
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.mockInput.typeText("/nexus")
  await setup.waitForFrame((frame) => frame.includes("Open the Nexus workflow view"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Nexus · Colony · live") && frame.includes("work"))
  const answer = async (title: string, text: string) => {
    await setup.waitForFrame(
      (frame) =>
        frame.includes(title) &&
        (setup.renderer.currentFocusedRenderable instanceof InputRenderable ||
          setup.renderer.currentFocusedRenderable instanceof TextareaRenderable),
    )
    await setup.mockInput.typeText(text)
    setup.mockInput.pressEnter()
  }
  return { setup, sent, answer }
}

test("Nexus adds a task by telling the running lead", async () => {
  const { setup, sent, answer } = await openNexus()
  await using _ = setup
  setup.mockInput.pressKey("a")
  await answer("Add a task", "write the changelog")
  await setup.waitForFrame((frame) => frame.includes("Task sent"))
  expect(sent.map((item) => item.path)).toEqual(["/api/session/ses_lead/prompt"])
  expect(sent[0]!.body.text).toContain("write the changelog")
})

test("Nexus removes a task only after a yes, telling its planner before it stops the agent", async () => {
  const { setup, sent } = await openNexus()
  await using _ = setup
  // Nothing is picked yet, so nothing is removed.
  setup.mockInput.pressKey("x")
  await setup.waitForFrame((frame) => frame.includes("Pick a task that is still running"))
  setup.mockInput.pressArrow("down")
  await setup.waitForFrame((frame) => frame.includes("solo (worker) ·"))
  setup.mockInput.pressKey("x")
  await setup.waitForFrame((frame) => frame.includes("Remove this task?"))
  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => !frame.includes("Remove this task?"))
  expect(sent).toEqual([])

  setup.mockInput.pressKey("x")
  await setup.waitForFrame((frame) => frame.includes("Remove this task?"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Removed solo"))
  // The session itself planned `solo`, so its contract is amended.
  expect(sent.map((item) => item.path)).toEqual([
    "/api/experimental/orchestration/why/steer",
    "/api/session/ses_solo/interrupt",
  ])
  expect(sent[0]!.body.amendment).toContain("Do not run it again")
})

test("Nexus reassigns a task through the lead that planned it", async () => {
  const { setup, sent, answer } = await openNexus()
  await using _ = setup
  setup.mockInput.pressArrow("up")
  await setup.waitForFrame((frame) => frame.includes("work (worker) ·"))
  setup.mockInput.pressKey("r")
  await answer("Reassign work", "the xlsx skill")
  await setup.waitForFrame((frame) => frame.includes("Reassigning work to the xlsx skill"))
  expect(sent.map((item) => item.path)).toEqual(["/api/session/ses_lead/prompt", "/api/session/ses_work/interrupt"])
  expect(sent[0]!.body.text).toContain("Give the same task to: the xlsx skill")
})

test("a finished run offers no edits", async () => {
  const { setup, sent } = await openNexus("passed")
  await using _ = setup
  expect(setup.captureCharFrame()).not.toContain("a add")
  setup.mockInput.pressArrow("down")
  await setup.waitForFrame((frame) => frame.includes("solo (worker) ·"))
  setup.mockInput.pressKey("x")
  await setup.renderOnce()
  expect(setup.captureCharFrame()).not.toContain("Remove this task?")
  expect(sent).toEqual([])
})
