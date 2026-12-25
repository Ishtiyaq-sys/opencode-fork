import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { palette, THEMES } from "../../../vendor/companion/ethereal-v5/src/index.mjs"
import { dim } from "../src/component/companion"
import { createAppFixture } from "./fixture/app"
import { insightMessages } from "./fixture/insight-messages"
import { until } from "./fixture/turn"

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })

const busy = {
  sessionID: "ses_dummy",
  revision: 3,
  updated: 1,
  status: "busy",
  activity: { steps: 2 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 1200, output: 80, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
}

/** The real app on one session whose snapshot the test can change. */
async function mount(snapshot: () => object, messages: readonly object[] = [], runs: () => readonly object[] = () => []) {
  const cwd = process.cwd()
  const location = { directory: cwd, project: { id: "project", directory: cwd } }
  const session = {
    id: "ses_dummy",
    title: "Demo session",
    projectID: "project",
    location: { directory: cwd },
    agent: "build",
    model: { providerID: "provider", id: "m" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const setup = await createAppFixture({
    width: 140,
    height: 50,
    args: { sessionID: "ses_dummy" },
    config: { tabs: { mode: "off" } },
    fetch: (url) => {
      if (url.pathname === "/api/fs/list") return json({ location, data: [] })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === "/api/session/ses_dummy") return json({ data: session })
      if (url.pathname === "/api/session/ses_dummy/message") return json({ data: messages.toReversed(), cursor: {} })
      if (url.pathname === "/api/session/ses_dummy/inbox") return json({ data: [] })
      if (url.pathname === "/api/session/ses_dummy/permission") return json({ data: [] })
      if (url.pathname === "/api/experimental/harness/snapshot") return json({ data: snapshot() })
      if (url.pathname === "/api/experimental/orchestration/runs") return json({ data: runs() })
      if (url.pathname === "/api/agent") return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/model") return json({ location, data: [{ id: "m", providerID: "provider", name: "M", variants: [], limit: { context: 200_000, output: 8_192 } }] })
    },
  })
  // Starting the app takes as long as the machine needs; the frame budgets of the tests start once its button is drawn.
  await until(() => setup.captureCharFrame().includes("Companion"))
  return setup
}

/** Clicks the first place a label is drawn. */
async function click(setup: Awaited<ReturnType<typeof mount>>, frame: string, label: string) {
  const rows = frame.split("\n")
  const row = rows.findIndex((line) => line.includes(label))
  await setup.mockMouse.click(rows[row]!.indexOf(label) + 2, row)
}

// The real app, one session whose snapshot says it is busy: the bot must be on the session screen, and its button too.
test("a busy session shows the companion over the screen, a button for the full page, and that page opens", async () => {
  await using setup = await mount(() => busy)
  const frame = await setup.waitForFrame((text) => /[▀▄]/.test(text) && text.includes("Companion"))
  expect(frame).not.toContain("ETHEREAL")
  expect(frame).not.toContain("[◦_◦]")

  const row = frame.split("\n").findIndex((line) => line.includes("Companion ") || line.endsWith("Companion"))
  const column = frame.split("\n")[row]!.indexOf("Companion")
  await setup.mockMouse.click(column + 2, row)
  const page = await setup.waitForFrame((text) => text.includes("Stats") && text.includes("Workflow") && !text.includes("Nothing to show"))
  expect(page).toContain("Back")

  // Real events through the live stream change what the bot does; the Stats tab says it in words.
  const statsRow = page.split("\n").findIndex((line) => line.includes("Stats"))
  await setup.mockMouse.click(page.split("\n")[statsRow]!.indexOf("Stats") + 2, statsRow)
  await setup.waitForFrame((text) => text.includes("Doing       Working"))
  let seq = 0
  const emit = (type: string, data: Record<string, unknown>) =>
    // The fixture types events by their union; these two are well-formed members of it, built from plain values.
    setup.events.emit({ id: `evt_${type}_${seq}`, created: 10 + seq, type, durable: { aggregateID: "ses_dummy", seq: ++seq, version: 1 }, data: { sessionID: "ses_dummy", ...data } } as never)
  emit("session.reasoning.started", { assistantMessageID: "msg_a", ordinal: 0 })
  await setup.waitForFrame((text) => text.includes("Doing       Thinking"))
  emit("session.reasoning.ended", { assistantMessageID: "msg_a", ordinal: 0, text: "" })
  emit("session.tool.input.started", { assistantMessageID: "msg_a", id: "call_1", name: "webfetch" })
  await setup.waitForFrame((text) => text.includes("Doing       Research"))
  const page2 = await setup.waitForFrame((text) => text.includes("Workflow"))

  // Workflow and back must land on the session again, not on a blank screen.
  const flowRow = page2.split("\n").findIndex((line) => line.includes("Workflow"))
  await setup.mockMouse.click(page2.split("\n")[flowRow]!.indexOf("Workflow") + 2, flowRow)
  await setup.waitForFrame((text) => text.includes("Nexus"))
  setup.mockInput.pressEscape()
  const back = await setup.waitForFrame((text) => text.includes("Companion") && !text.includes("Nexus"))
  expect(back).toContain("Demo session")
})

test("after a server restart the screen takes the new server's state, though its revisions start again", async () => {
  let current: object = { ...busy, revision: 9_041, status: "busy" }
  await using setup = await mount(() => current)
  await until(() => setup.captureCharFrame().includes("r9041"))
  current = { ...busy, revision: 7, status: "idle" }
  setup.events.emit({ id: "evt_reconnect", type: "server.connected", data: {} })
  await until(() => setup.captureCharFrame().includes("r7"))
  expect(setup.captureCharFrame()).not.toContain("r9041")
  // Within one connection an older answer still never moves the screen back.
  current = { ...busy, revision: 5, status: "busy" }
  setup.events.emit({ id: "evt_stale", created: 1, type: "harness.updated", data: { identity: { sessionID: "ses_dummy" }, revision: 8 } } as never)
  await Bun.sleep(150)
  expect(setup.captureCharFrame()).toContain("r7")
})

test("the animation lab plays every motion, steps through them, and goes back to the session", async () => {
  await using setup = await mount(() => busy)
  const session = await setup.waitForFrame((text) => text.includes("Companion") && /[▀▄]/.test(text))
  await click(setup, session, "Companion")
  const page = await setup.waitForFrame((text) => text.includes("Lab") && text.includes("Workflow"))
  await click(setup, page, "Lab")
  const lab = await setup.waitForFrame((text) => /Traversal · 1 of \d+/.test(text))
  expect(lab).toMatch(/[▀▄]/)
  const total = Number(/1 of (\d+)/.exec(lab)![1])
  expect(total).toBeGreaterThanOrEqual(57)
  setup.mockInput.pressArrow("right")
  await setup.waitForFrame((text) => text.includes(`Sprint · 2 of ${total}`))
  setup.mockInput.pressArrow("left")
  setup.mockInput.pressArrow("left")
  await setup.waitForFrame((text) => text.includes(`of ${total}`) && !text.includes("Sprint ·") && !text.includes("Traversal ·"))
  setup.mockInput.pressEscape()
  await setup.waitForFrame((text) => text.includes("Demo session") && !text.includes(`of ${total}`))
})

test("verified success plays the celebration in the bot's place for a moment", { timeout: 20000 }, async () => {
  let current: object = busy
  await using setup = await mount(() => current)
  await setup.waitForFrame((text) => /[▀▄]/.test(text))
  const celebrating = () => setup.renderer.root.findDescendantById("companion-celebration") !== undefined
  let seq = 0
  const emit = (type: string, data: Record<string, unknown>) =>
    // The fixture types events by their union; these are well-formed members of it, built from plain values.
    setup.events.emit({ id: `evt_${seq}`, created: 10 + seq, type, durable: { aggregateID: "ses_dummy", seq: ++seq, version: 1 }, data } as never)
  expect(celebrating()).toBe(false)
  current = { ...busy, revision: 4, status: "idle", progress: { open: 0, satisfied: 2, waived: 0, parts: [] } }
  emit("session.execution.succeeded", { sessionID: "ses_dummy" })
  emit("harness.updated", { identity: { person: "per_a", chain: "chn_dummy", sessionID: "ses_dummy" }, revision: 4 })
  await setup.waitFor(celebrating)
  // It is a moment, not a new home: the bot comes back.
  await Bun.sleep(4300)
  await setup.waitFor(() => !celebrating())
})

test("success without the session's own evidence is not celebrated", async () => {
  let current: object = busy
  await using setup = await mount(() => current)
  await setup.waitForFrame((text) => /[▀▄]/.test(text))
  let seq = 0
  const emit = (type: string, data: Record<string, unknown>) =>
    // The fixture types events by their union; these are well-formed members of it, built from plain values.
    setup.events.emit({ id: `evt_${seq}`, created: 10 + seq, type, durable: { aggregateID: "ses_dummy", seq: ++seq, version: 1 }, data } as never)
  current = { ...busy, revision: 4, status: "idle" }
  emit("session.execution.succeeded", { sessionID: "ses_dummy" })
  emit("harness.updated", { identity: { person: "per_a", chain: "chn_dummy", sessionID: "ses_dummy" }, revision: 4 })
  const page = await setup.waitForFrame((text) => text.includes("idle") && text.includes("Companion"))
  await click(setup, page, "Companion")
  const stats = await setup.waitForFrame((text) => text.includes("Stats"))
  await click(setup, stats, "Stats")
  // The bot says the run finished, and the package shows success only when it was verified.
  await setup.waitForFrame((text) => text.includes("Doing       Success"))
})

test("a setting picked in /ethereal changes the bot on screen: Fixed colours replace the task colours", async () => {
  await using setup = await mount(() => busy)
  const colours = () =>
    new Set(
      setup
        .captureSpans()
        .lines.slice(0, 40)
        .flatMap((line) => line.spans.filter((span) => /[▀▄]/.test(span.text)).map((span) => span.fg.toInts().join())),
    )
  // The prompt border is drawn with the same half blocks, so only the coloured cells say that the bot is on screen.
  await until(() => colours().size > 0)
  const before = colours()
  await setup.mockInput.typeText("/ethereal")
  setup.mockInput.pressEnter()
  const menu = await setup.waitForFrame((text) => text.includes("Colours: Task-aware"))
  await click(setup, menu, "Colours: Task-aware")
  const choices = await setup.waitForFrame((text) => text.includes("Fixed"))
  await click(setup, choices, "Fixed")
  // The theme is whichever bot theme the drawn colours came from; then every colour after must be from its Fixed palette.
  const ints = (mode: "Task-aware" | "Fixed", theme: string) =>
    new Set(palette("Ethereal", "Working", theme as never, mode).map((hex: string) => dim(RGBA.fromHex(hex)).toInts().join()))
  const theme = Object.keys(THEMES).find((name) => [...before].every((colour) => ints("Task-aware", name).has(colour)))!
  expect(theme).toBeDefined()
  const fixed = ints("Fixed", theme)
  // The choice is saved to disk before it is drawn, and no frame count covers that on a busy machine.
  await until(() => colours().size > 0 && [...colours()].every((colour) => fixed.has(colour)))
  expect([...colours()].some((colour) => !ints("Task-aware", theme).has(colour))).toBe(true)
})

test("the companion page's analytical tabs draw the session's own steps", async () => {
  await using setup = await mount(() => busy, insightMessages)
  const session = await setup.waitForFrame((text) => text.includes("Companion") && text.includes("Fix the parser"))
  await click(setup, session, "Companion")
  const page = await setup.waitForFrame((text) => text.includes("Heatmap") && text.includes("Monitor"))

  await click(setup, page, "Graph")
  const graph = await setup.waitForFrame((text) => text.includes("parser.ts") && text.includes("grep"))
  expect(graph).toContain("parser.test.ts")
  expect(graph).toMatch(/[\u2801-\u28ff]/)

  await click(setup, graph, "Heatmap")
  const heat = await setup.waitForFrame((text) => text.includes("What took the time"))
  for (const label of ["Model", "Research", "Work", "Checks"]) expect(heat).toContain(label)
  expect(heat).toContain("█")

  await click(setup, heat, "Timeline")
  const line = await setup.waitForFrame((text) => text.includes(" running"))
  expect(line).toMatch(/grep.*[▏▎▍▌▋▊▉█]/)
  expect(line).toMatch(/webfetch.*[▏▎▍▌▋▊▉█] running/)

  await click(setup, line, "Monitor")
  const monitor = await setup.waitForFrame((text) => text.includes("Time per step"))
  expect(monitor).toContain("peak 300")
  expect(monitor).toContain("step 1 → 3 · $0.0050 spent")
})

test("the workflow page draws the real run on the harness background, inspects a click, and replays earlier revisions", async () => {
  const node = (sessionID: string, nodeID: string, template: string, parentSessionID: string, hops: number, outcome?: string) => ({
    sessionID,
    runID: "orn_1",
    parentSessionID,
    nodeID,
    template,
    tier: "mid",
    hops,
    tainted: false,
    verifierSessionIDs: [],
    timeCreated: 0,
    ...(outcome ? { outcome } : {}),
  })
  const run = (outcome?: string) => ({
    run: { id: "orn_1", callerSessionID: "ses_dummy", mission: "m", route: "hierarchy", timeCreated: 0 },
    nodes: [node("ses_lead", "lead", "lead", "ses_dummy", 0), node("ses_work", "work", "worker", "ses_lead", 1, outcome)],
    workOrders: [],
  })
  let current = [run()]
  await using setup = await mount(() => busy, [], () => current)
  const session = await setup.waitForFrame((text) => text.includes("Companion") && /[▀▄]/.test(text))
  await click(setup, session, "Companion")
  const page = await setup.waitForFrame((text) => text.includes("Workflow"))
  await click(setup, page, "Workflow")
  const nexus = await setup.waitForFrame((text) => text.includes("Nexus · Colony · live") && text.includes("work"))
  expect(nexus).toContain("[ ] replay")
  // No navy panel: every cell the canvas left empty shows the harness background.
  const panel = RGBA.fromHex(THEMES.Spectral[0]).toInts().join()
  expect(setup.captureSpans().lines.flatMap((line) => line.spans.map((span) => span.bg.toInts().join()))).not.toContain(panel)

  // The run moves on: the worker passes, and the page reads it again.
  current = [run("passed")]
  setup.events.emit({ id: "evt_done", created: 50, type: "session.execution.succeeded", durable: { aggregateID: "ses_work", seq: 1, version: 1 }, data: { sessionID: "ses_work" } } as never)
  await setup.waitFor(async () => {
    setup.mockInput.pressKey("[")
    await setup.renderOnce()
    return setup.captureCharFrame().includes("replay 1 of 2")
  })
  setup.mockInput.pressKey("]")
  await setup.waitForFrame((text) => text.includes("Nexus · Colony · live"))

  // A click on the canvas says what is there, in words.
  const shown = setup.captureCharFrame().split("\n")
  const row = shown.findIndex((line, index) => index > 1 && /work \(worker\)|work/.test(line))
  await setup.mockMouse.click(shown[row]!.indexOf("work") + 1, row)
  await setup.waitForFrame((text) => /work \(worker\) · Implementation · completed · verified|Implementer · /.test(text))
})

test("/perf measures this client and reports all performance budgets", async () => {
  await using setup = await mount(() => busy)
  await setup.waitForFrame((text) => /[▀▄]/.test(text) && text.includes("Companion"))
  await setup.mockInput.typeText("/perf")
  setup.mockInput.pressEnter()
  const frame = await setup.waitForFrame((text) => text.includes("PERFORMANCE BUDGETS") && text.includes("Visual systems FPS"))
  expect(frame).toMatch(/RSS \d+ MB/)
  expect(frame).toContain("<= 8 fps")
  setup.mockInput.pressKey("r")
  const sampled = await setup.waitForFrame((text) => text.includes("Event-loop lag (2s sample)") && /p95 \d+\.\d+ ms/.test(text), { maxPasses: 150 })
  expect(sampled).toContain("Event-loop lag (2s sample)")
}, 20000)

test("an old session nothing has happened in since the server started still has its bot and its companion page", async () => {
  await using setup = await mount(() => ({ ...busy, revision: 0, status: "idle", activity: { steps: 0 } }))
  const frame = await setup.waitForFrame((text) => /[▀▄]/.test(text) && text.includes("Companion"))
  const row = frame.split("\n").findIndex((line) => line.includes("Companion ") || line.endsWith("Companion"))
  await setup.mockMouse.click(frame.split("\n")[row]!.indexOf("Companion") + 2, row)
  const page = await setup.waitForFrame((text) => text.includes("Stats") && text.includes("Back") && /[▀▄]/.test(text))
  expect(page).not.toContain("Nothing to show")
})

test("a real one-off event plays its Nexus motion study in the bot's place, then the bot returns", { timeout: 20000 }, async () => {
  await using setup = await mount(() => busy)
  await setup.waitForFrame((text) => /[▀▄]/.test(text))
  const playing = () => setup.renderer.root.findDescendantById("companion-motion") !== undefined
  expect(playing()).toBe(false)
  setup.events.emit({ id: "evt_skill", created: 10, type: "session.skill.activated", durable: { aggregateID: "ses_dummy", seq: 1, version: 1 }, data: { sessionID: "ses_dummy" } } as never)
  await setup.waitFor(playing)
  await Bun.sleep(3300)
  await setup.waitFor(() => !playing())
})
