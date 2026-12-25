import { expect, test } from "bun:test"
import type { LearningEntry, LearningProcedure, LearningProcedureDetail, LearningStatus } from "@opencode/client"
import { createPatientFixture } from "./fixture/app"
import { json } from "./fixture/tui-client"

const status: LearningStatus = {
  enabled: true,
  paused: false,
  counts: { queued: 1, running: 0, paused: 0, cancelled: 0, done: 4, failed: 0 },
  entries: 2,
  byTrust: { untrusted: 0, observed: 1, verified: 1, confirmed: 0 },
  reuse: { uses: 3, successes: 2, failures: 1 },
  jobs: [
    {
      id: "ljob_1",
      kind: "run_outcome",
      projectID: "prj",
      payload: { runID: "orn_77" },
      status: "queued",
      attempts: 0,
      captured: 0,
      timeCreated: 1700000000000,
      timeUpdated: 1700000000000,
    },
  ],
}

const provenance = {
  kind: "verification_technique" as const,
  trust: "verified" as const,
  origin: "execution" as const,
  context: "verification of 01-0001.00",
  applicability: {},
  evidence: ["vev_1"],
  refs: [],
  observedAt: 1700000000000,
  uses: 2,
  successes: 2,
  failures: 0,
}

const entries: ReadonlyArray<LearningEntry> = [
  {
    handle: "memory://project:prj/learned:verification_technique:abc",
    scope: "project:prj",
    key: "learned:verification_technique:abc",
    kind: "verification_technique",
    text: "Verified worker with: `bun test test/csv.test.ts` (all exit 0).",
    trust: "verified",
    tier: "procedural",
    provenance,
    timeCreated: 1700000000000,
    timeUpdated: 1700000000000,
  },
]

const procedure: LearningProcedure = {
  id: "kproc_1",
  version: 2,
  projectID: "prj",
  name: "Stream CSV exports",
  purpose: "procedure learned from material the person taught",
  polarity: "do",
  applicability: {},
  prerequisites: [],
  capabilities: [],
  steps: ["Export CSV through the streaming writer"],
  limitations: [],
  failureConditions: [],
  verification: ["bun test test/csv.test.ts"],
  evidence: [],
  sources: [],
  origin: "user",
  confidence: 0.6,
  status: "candidate",
  uses: 0,
  successes: 0,
  failures: 0,
  parentVersion: 1,
  timeCreated: 1700000000000,
  timeUpdated: 1700000000000,
}

const detail: LearningProcedureDetail = {
  current: procedure,
  versions: [procedure, { ...procedure, version: 1, status: "superseded", reason: "consolidated from learned items" }],
  evaluations: [
    { id: "kpev_1", procedureID: "kproc_1", version: 1, kind: "reuse", passed: true, workload: "csv-export", runID: "orn_a", evidence: ["vev_a"], detail: "run orn_a passed (csv-export)", at: 1700000000000 },
  ],
}

test("/learning shows status, learned items, procedures with versions and evaluations; actions and teaching reach the backend", async () => {
  const actions: Array<Record<string, unknown>> = []
  const taught: Array<Record<string, unknown>> = []
  await using app = await createPatientFixture({
    width: 120,
    height: 36,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/learning/status") return json({ data: status })
      if (url.pathname === "/api/experimental/learning/entries") return json({ data: entries })
      if (url.pathname === "/api/experimental/learning/procedures") return json({ data: [procedure] })
      if (url.pathname === "/api/experimental/learning/procedure" && req.method === "GET") return json({ data: detail })
      if (url.pathname === "/api/experimental/learning/procedure" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>
        actions.push(body)
        return json({ data: { ...procedure, status: "verified" } })
      }
      if (url.pathname === "/api/experimental/learning/teach" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>
        taught.push(body)
        return json({ data: { ...status.jobs[0]!, id: "ljob_2", kind: "teach" } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))

  await app.mockInput.typeText("/learning")
  await app.waitForFrame((frame) => frame.includes("/learning"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("LEARNING STUDIO") && frame.includes("Reuse evidence") && frame.includes("learning on"))
  const overview = app.captureCharFrame()
  expect(overview).toContain("learning on")
  expect(overview).toContain("1 verified by evidence")
  expect(overview).toContain("3 uses in runs")

  app.mockInput.pressKey("2")
  await app.waitForFrame((frame) => frame.includes("bun test test/csv.test.ts") && frame.includes("verification technique"))

  app.mockInput.pressKey("3")
  await app.waitForFrame((frame) => frame.includes("Stream CSV exports") && frame.includes("EVALUATIONS (1)"))
  expect(app.captureCharFrame()).toContain("v1 superseded")
  app.mockInput.pressKey("a")
  await app.waitForFrame(() => actions.length === 1)
  expect(actions[0]).toMatchObject({ id: "kproc_1", action: "approve" })
  app.mockInput.pressKey("b")
  await app.waitForFrame(() => actions.length === 2)
  expect(actions[1]).toMatchObject({ id: "kproc_1", action: "rollback", version: 1 })
  // Retire takes a second press.
  app.mockInput.pressKey("x")
  await app.renderOnce()
  expect(actions).toHaveLength(2)
  app.mockInput.pressKey("x")
  await app.waitForFrame(() => actions.length === 3)
  expect(actions[2]).toMatchObject({ action: "retire" })

  app.mockInput.pressKey("e")
  await app.renderOnce()
  await app.mockInput.typeText(" and quote every field")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => actions.length === 4)
  expect(actions[3]).toMatchObject({ action: "correct", changes: { steps: ["Export CSV through the streaming writer and quote every field"] } })

  app.mockInput.pressKey("4")
  await app.waitForFrame((frame) => frame.includes("run outcome · queued") && frame.includes("orn_77"))

  app.mockInput.pressKey("5")
  await app.waitForFrame((frame) => frame.includes("Teach the harness"))
  app.mockInput.pressKey("i")
  await app.renderOnce()
  await app.mockInput.typeText("Invoices are generated by ops/invoice.ts")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => taught.length === 1)
  expect(taught[0]).toMatchObject({ text: "Invoices are generated by ops/invoice.ts" })
  await app.renderOnce()
  expect(taught).toHaveLength(1)

  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("LEARNING STUDIO"))
})

test("/learn opens the studio ready to teach; /why labels learned knowledge with its trust", async () => {
  const { isLearnedItem, learnedLabel } = await import("../src/feature-plugins/system/why")
  expect(isLearnedItem({ source: "learning:verified" })).toBe(true)
  expect(isLearnedItem({ source: "procedure:verified" })).toBe(true)
  expect(isLearnedItem({ source: "you" })).toBe(false)
  expect(learnedLabel({ source: "learning:confirmed", title: "learned:user_correction:abc", summary: "Use pnpm" })).toBe("user correction [confirmed]: Use pnpm")
  expect(learnedLabel({ source: "procedure:verified", title: "learned procedure: Stream CSV v2", summary: "" })).toBe("learned procedure: Stream CSV v2 [verified]")

  await using app = await createPatientFixture({
    width: 120,
    height: 36,
    fetch: async (url) => {
      if (url.pathname === "/api/experimental/learning/status") return json({ data: status })
      if (url.pathname === "/api/experimental/learning/entries") return json({ data: [] })
      if (url.pathname === "/api/experimental/learning/procedures") return json({ data: [] })
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/learn")
  await app.waitForFrame((frame) => frame.includes("/learn"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("LEARNING STUDIO") && frame.includes("Teach the harness"))
  expect(app.captureCharFrame()).toContain("Type, then Enter to submit")
})
