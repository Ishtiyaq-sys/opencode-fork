import { expect, setDefaultTimeout, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

// The first test pays for loading and rendering the whole TUI, which can pass 5s on a busy machine.
setDefaultTimeout(30_000)

const sessionID = "ses_intel"
const location = { directory }
type Seen = { readonly path: string; readonly body: Record<string, unknown>; readonly client: string | null }

const sessionRoutes = async (url: URL) => {
  if (url.pathname === `/api/session/${sessionID}`)
    return json({
      data: {
        id: sessionID,
        projectID: "project",
        title: "Intelligence fixture",
        agent: "build",
        model: { providerID: "demo", id: "model" },
        location,
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 0, updated: 0 },
      },
    })
  if (url.pathname === `/api/session/${sessionID}/message`)
    return json({ data: [{ id: "m1", type: "user", text: "Hello studio", time: { created: 1 } }], cursor: {} })
  if (url.pathname === `/api/session/${sessionID}/inbox`) return json({ data: [] })
  if (url.pathname === "/api/agent")
    return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
  if (url.pathname === "/api/provider") return json({ location, data: [{ id: "demo", name: "Demo" }] })
  if (url.pathname === "/api/model")
    return json({ location, data: [{ id: "model", providerID: "demo", name: "Demo Model", variants: [] }] })
  return undefined
}

const record = async (seen: Seen[], url: URL, req: Request) => {
  seen.push({
    path: url.pathname,
    body: (await req.json().catch(() => ({}))) as Record<string, unknown>,
    client: req.headers.get("x-opencode-client"),
  })
}

const hit = {
  handle: "knowledge://doc_1#c1",
  documentID: "doc_1",
  path: "notes.md",
  provenance: "file",
  format: "markdown",
  label: "Notes",
  locator: { lines: "1-2" },
  snippet: "The OSPREY rollout starts in March",
  score: 1,
  revision: 3,
  indexedAt: Date.now() - 60_000,
  stale: false,
  verified: false,
  alsoIn: [],
}

const procedure = {
  id: "proc_1",
  version: 2,
  projectID: "project",
  name: "Run migrations before tests",
  purpose: "Tests need the schema",
  polarity: "do",
  applicability: { skill: "backend" },
  prerequisites: [],
  capabilities: [],
  steps: ["bun run migrate"],
  limitations: [],
  failureConditions: [],
  verification: [],
  evidence: ["evd_1"],
  sources: [],
  origin: "execution",
  confidence: 0.8,
  status: "verified",
  uses: 3,
  successes: 3,
  failures: 0,
  parentVersion: 1,
  timeCreated: 1,
  timeUpdated: 2,
}

test("/intelligence: a search shows the source region; attaching pins it to the session and forgetting needs a second press, both from the trusted interface", async () => {
  const seen: Seen[] = []
  await using app = await createAppFixture({
    width: 150,
    height: 40,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: async (url, req) => {
      const base = await sessionRoutes(url)
      if (base) return base
      if (url.pathname === "/api/experimental/knowledge/status")
        return json({
          location,
          data: {
            available: true,
            sources: [
              { id: "src_1", kind: "directory", root: directory, active: true, scanning: false, generation: 1 },
            ],
            documents: { indexed: 4 },
            chunks: 9,
            failures: [],
          },
        })
      if (url.pathname === "/api/experimental/learning/status")
        return json({
          location,
          data: {
            enabled: true,
            paused: false,
            counts: { queued: 0, running: 0, paused: 0, cancelled: 0, done: 1, failed: 0 },
            entries: 1,
            byTrust: { untrusted: 0, observed: 0, verified: 1, confirmed: 0 },
            reuse: { uses: 3, successes: 3, failures: 0 },
            jobs: [],
          },
        })
      if (url.pathname === "/api/experimental/learning/entries") return json({ location, data: [] })
      if (url.pathname === "/api/experimental/learning/procedures") return json({ location, data: [procedure] })
      if (url.pathname === "/api/experimental/learning/procedure" && req.method === "GET")
        return json({
          location,
          data: {
            current: procedure,
            versions: [procedure],
            evaluations: [
              {
                id: "ev1",
                procedureID: "proc_1",
                version: 2,
                kind: "reuse",
                passed: true,
                evidence: [],
                detail: "passed on reuse",
                at: Date.now() - 3_600_000,
              },
            ],
          },
        })
      if (url.pathname === "/api/experimental/learning/procedure" && req.method === "POST") {
        await record(seen, url, req)
        return json({ location, data: { ...procedure, status: "quarantined" } })
      }
      if (url.pathname === "/api/experimental/knowledge/search")
        return json({
          location,
          data: { hits: [hit], refinements: [], related: [], contradictions: [], notice: "retrieved, not verified" },
        })
      if (url.pathname === "/api/experimental/knowledge/read")
        return json({
          location,
          data: {
            documentID: "doc_1",
            path: "notes.md",
            format: "markdown",
            provenance: "file",
            revision: 3,
            content: "# Notes\nThe OSPREY rollout starts in March.",
            unit: "lines",
            totalUnits: 2,
            truncated: false,
            changed: false,
            verified: false,
          },
        })
      if (url.pathname === "/api/experimental/context/pin" && req.method === "POST") {
        await record(seen, url, req)
        return json({ location, data: [] })
      }
      if (url.pathname === "/api/experimental/knowledge/forget" && req.method === "POST") {
        await record(seen, url, req)
        return json({ location, data: { removed: 2 } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Hello studio"))
  await app.mockInput.typeText("/intelligence")
  await app.waitForFrame((frame) => frame.includes("/intelligence"))
  app.mockInput.pressEnter()
  await app.waitForFrame(
    (frame) => frame.includes("Intelligence Studio") && frame.includes("4 documents") && frame.includes("Graphiti"),
  )

  app.mockInput.pressKey("/")
  await app.renderOnce()
  await app.mockInput.typeText("OSPREY")
  app.mockInput.pressEnter()
  await app.waitForFrame(
    (frame) => frame.includes("notes.md · Notes") && frame.includes("The OSPREY rollout starts in March."),
  )
  expect(app.captureCharFrame()).toContain("retrieved, not verified")

  app.mockInput.pressKey("a")
  await app.waitForFrame(() => seen.some((item) => item.path.endsWith("/context/pin")))
  expect(seen.find((item) => item.path.endsWith("/context/pin"))).toMatchObject({
    body: { sessionID, handle: hit.handle, pinned: true },
    client: "tui",
  })

  app.mockInput.pressKey("f")
  await app.renderOnce()
  expect(seen.some((item) => item.path.endsWith("/forget"))).toBe(false)
  app.mockInput.pressKey("f")
  await app.waitForFrame(() => seen.some((item) => item.path.endsWith("/forget")))
  expect(seen.find((item) => item.path.endsWith("/forget"))).toMatchObject({
    body: { documentID: "doc_1" },
    client: "tui",
  })

  // Patterns: four sections on from Knowledge search.
  for (const _ of [1, 2, 3]) {
    app.mockInput.pressTab()
    await app.renderOnce()
  }
  await app.waitForFrame(
    (frame) => frame.includes("Run migrations before tests v2") && frame.includes("Last validation"),
  )
  expect(app.captureCharFrame()).toContain("skill backend")
  app.mockInput.pressKey("q")
  await app.waitForFrame(() => seen.some((item) => item.path.endsWith("/learning/procedure")))
  expect(seen.find((item) => item.path.endsWith("/learning/procedure"))).toMatchObject({
    body: { id: "proc_1", action: "quarantine" },
    client: "tui",
  })
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("Intelligence Studio") && frame.includes("Hello studio"))
})

const run = {
  run: {
    id: "orn_1",
    callerSessionID: sessionID,
    mission: "Ship invoicing",
    route: "hierarchy",
    timeCreated: Date.now() - 120_000,
  },
  nodes: [
    {
      sessionID: "ses_lead",
      runID: "orn_1",
      parentSessionID: sessionID,
      nodeID: "lead",
      template: "lead",
      tier: "cheap",
      hops: 0,
      tainted: false,
      verifierSessionIDs: [],
      timeCreated: Date.now() - 120_000,
    },
    {
      sessionID: "ses_node",
      runID: "orn_1",
      parentSessionID: "ses_lead",
      nodeID: "15-1252.00",
      template: "software-developer",
      tier: "cheap",
      hops: 1,
      tainted: false,
      verifierSessionIDs: [],
      skill: "backend",
      model: "openai/gpt-5-mini",
      attempts: 2,
      recovery: { attempt: 1, strategy: "reframe", reason: "same failure twice" },
      timeCreated: Date.now() - 100_000,
    },
  ],
  workOrders: [],
}
const task = {
  taskID: "tsk_1",
  runID: "orn_1",
  nodeID: "15-1252.00",
  sessionID: "ses_node",
  state: "recovery_replanning",
  mode: "orchestrated",
  attempt: 2,
  contractVersion: 1,
  goal: "Write the exporter",
  acceptance: ["Tests pass"],
  writeScope: ["src/*"],
  dependencies: [],
  evidenceIDs: [],
  history: [],
  checkpointed: false,
  timeCreated: 1,
  timeUpdated: 2,
}
const failure = {
  schemaVersion: 1,
  id: "flr_1",
  runID: "orn_1",
  nodeID: "15-1252.00",
  taskID: "tsk_1",
  sessionID: "ses_node",
  kind: "tool_error",
  failureClass: "tool_error",
  symptoms: ["bun test exited 1: 3 failing"],
  fingerprint: "fp",
  evidenceIDs: [],
  evidenceRefs: ["log://check/1"],
  attemptedStrategy: "replan",
  retryHistory: [],
  cause: {
    summary: "a missing fixture file",
    confidence: 0.7,
    status: "suspected",
    source: "classifier",
    evidenceIDs: [],
  },
  recovery: {
    status: "needs_you",
    reason: "the test database is not reachable",
    breaker: false,
    preserved: ["blackboard://orn_1/blk_a"],
    invalidated: [],
    reconciled: [],
    unknown: [],
  },
  timestamp: Date.now() - 30_000,
}

const orchestrationRoutes = (seen: Seen[]) => async (url: URL, req: Request) => {
  const base = await sessionRoutes(url)
  if (base) return base
  if (url.pathname === "/api/experimental/orchestration/runs") return json({ location, data: [run] })
  if (url.pathname === "/api/experimental/orchestration/run/orn_1/recovery") return json({ location, data: [failure] })
  if (url.pathname === "/api/experimental/orchestration/run/orn_1/tasks") return json({ location, data: [task] })
  if (url.pathname === "/api/experimental/orchestration/run/orn_1/recovery/insight")
    return json({
      location,
      data: {
        runID: "orn_1",
        timeline: [],
        steps: [],
        effectiveness: [],
        providers: [],
        tools: [],
        locks: [],
        issues: [],
      },
    })
  // Only the steering read names the run; the session's own /why reads get the fixture default.
  if (url.pathname === "/api/experimental/orchestration/why" && url.searchParams.get("runID") === "orn_1")
    return json({ location, data: { sessionID, runID: "orn_1", revision: 4 } })
  if (url.pathname === "/api/experimental/orchestration/why/steer" && req.method === "POST") {
    await record(seen, url, req)
    return json({
      location,
      data: { ok: true, revision: 5, impact: { affectedTasks: ["tsk_1"], invalidatedAssumptions: [] } },
    })
  }
  if (url.pathname === "/api/session/ses_node/interrupt" && req.method === "POST") {
    await record(seen, url, req)
    return json({ data: {} })
  }
  if (url.pathname === "/api/experimental/block") return json([])
  return undefined
}

test("/recovery shows the failed task, its cause, what is kept and what needs the person; retry steers and cancel takes a second press", async () => {
  const seen: Seen[] = []
  await using app = await createAppFixture({
    width: 150,
    height: 40,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: orchestrationRoutes(seen),
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Hello studio"))
  await app.mockInput.typeText("/recovery")
  await app.waitForFrame((frame) => frame.includes("/recovery"))
  // A command that takes arguments completes to "/recovery " first; the second Enter runs it.
  app.mockInput.pressEnter()
  await app.renderOnce()
  app.mockInput.pressEnter()
  await app.waitForFrame(
    (frame) =>
      frame.includes("Write the exporter") && frame.includes("waiting for you: the test database is not reachable"),
  )
  const frame = app.captureCharFrame()
  expect(frame).toContain("suspected (70%): a missing fixture file")
  expect(frame).toContain("blackboard://orn_1/blk_a")
  expect(frame).toContain("bun test exited 1")

  app.mockInput.pressKey("r")
  await app.waitForFrame(() => seen.some((item) => item.path.endsWith("/why/steer")))
  const steer = seen.find((item) => item.path.endsWith("/why/steer"))!
  expect(steer.client).toBe("tui")
  expect(steer.body).toMatchObject({ sessionID, runID: "orn_1", expectedRevision: 4 })
  expect(String(steer.body.amendment)).toContain('Retry "Write the exporter"')
  await app.waitForFrame((frame) => frame.includes("1 task to redo"))
  app.mockInput.pressKey("s")
  await app.waitForFrame(() => seen.filter((item) => item.path.endsWith("/why/steer")).length === 2)
  expect(String(seen.filter((item) => item.path.endsWith("/why/steer"))[1]?.body.amendment)).toContain(
    "from its last checkpoint",
  )

  app.mockInput.pressKey("c")
  await app.renderOnce()
  expect(seen.some((item) => item.path.endsWith("/ses_node/interrupt"))).toBe(false)
  app.mockInput.pressKey("c")
  await app.waitForFrame(() => seen.some((item) => item.path.endsWith("/ses_node/interrupt")))
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => frame.includes("Hello studio") && !frame.includes("Strategies tried"))
})

test("/board: an agent can be inspected (skill, model, objective, recovery) and its task cancelled with a second press", async () => {
  const seen: Seen[] = []
  await using app = await createAppFixture({
    width: 150,
    height: 45,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: orchestrationRoutes(seen),
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Hello studio"))
  await app.mockInput.typeText("/board")
  await app.waitForFrame((frame) => frame.includes("/board"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Orchestration board") && frame.includes("j/k agent"))
  app.mockInput.pressKey("j")
  await app.renderOnce()
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("skill backend") && frame.includes("Write the exporter"))
  const frame = app.captureCharFrame()
  expect(frame).toContain("model openai/gpt-5-mini")
  expect(frame).toContain("recovery attempt 1: reframe")
  expect(frame).toContain("failed: tool error")
  app.mockInput.pressKey("c")
  await app.renderOnce()
  expect(seen.some((item) => item.path.endsWith("/ses_node/interrupt"))).toBe(false)
  app.mockInput.pressKey("c")
  await app.waitForFrame(() => seen.some((item) => item.path.endsWith("/ses_node/interrupt")))
})
