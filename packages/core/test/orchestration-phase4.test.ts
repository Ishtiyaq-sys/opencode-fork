import { describe, expect, test } from "bun:test"
import { TestLLM } from "@opencode/ai/testing"
import { OrchestrationBridge } from "@opencode/core/orchestration/bridge"
import { OrchestrationContract } from "@opencode/core/orchestration/contract"
import { OrchestrationData } from "@opencode/core/orchestration/data"
import { OrchestrationRegistry } from "@opencode/core/orchestration/registry"
import { OrchestrationRouter } from "@opencode/core/orchestration/router"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { OrchestrationSvg } from "@opencode/core/orchestration/svg"
import { OrchestrationTasks } from "@opencode/core/orchestration/tasks"
import { Permission } from "@opencode/core/permission"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Exit, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { nodeSessions, orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)
const PLUMBING = "Install and repair household plumbing pipes and fixtures"
const ACCOUNTING = "Audit the company financial statements and prepare the tax filings"
const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })
const verdict = (id: string, pass: boolean) => TestLLM.toolCall(id, "orchestration_verdict", { pass, findings: [] })
const workOrder = (id: string, safety: ReadonlyArray<string>) =>
  TestLLM.toolCall(id, "orchestration_work_order", {
    title: "Replace kitchen sink trap",
    steps: ["Remove the old trap", "Fit the new trap and check for leaks"],
    safety,
  })

describe("Phase 4: ROOT-C4 classification", () => {
  test("licensed, physical and plain nodes", () => {
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("29-1171.00") }).license).toBe("EXT-C4-10")
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("23-1011.00") }).license).toBe("EXT-C4-11")
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("17-2051.00") }).license).toBe("EXT-C4-12")
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("13-2011.00") }).license).toBe("EXT-C4-13")
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("47-2152.00") })).toEqual({ physical: true })
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("EXT-C4-05") }).physical).toBe(true)
    expect(OrchestrationBridge.classify({ id: Orchestration.NodeID.make("15-1252.00") })).toEqual({ physical: false })
  })

  test("emergency markers and a clean set", () => {
    expect(OrchestrationBridge.emergency("My father has chest pain and is not breathing")).toContain("medical")
    expect(OrchestrationBridge.emergency("I want to kill myself")).toContain("self-harm")
    expect(OrchestrationBridge.emergency("There is a gas leak in the kitchen")).toContain("fire-hazmat")
    expect(OrchestrationBridge.emergency("Write a fire safety checklist for the office")).toEqual([])
    expect(OrchestrationBridge.emergency("Fix the pipes that are leaking")).toEqual([])
  })

  test("idempotency keys ignore case and spacing and separate runs", () => {
    const key = OrchestrationBridge.idempotencyKey("orn_1", "47-2152.00", "Replace  Sink Trap")
    expect(OrchestrationBridge.idempotencyKey("orn_1", "47-2152.00", "replace sink trap")).toBe(key)
    expect(OrchestrationBridge.idempotencyKey("orn_2", "47-2152.00", "replace sink trap")).not.toBe(key)
  })
})

describe("Phase 4: ROOT-C4 gates in a run", () => {
  it.effect("an emergency halts the run before any node and hands off to emergency services", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const res = yield* h.callRun("emergency", { writeScope: [], mission: `${PLUMBING}; there is a gas leak in the kitchen` })
      expect(res.output.outcome).toBe("escalated")
      expect(res.output.results).toEqual([])
      expect(res.output.summary).toContain("emergency services")
      expect(yield* nodeSessions(h.store, h.caller.id)).toEqual([])
    }),
  )

  it.effect("a licensed node runs after sign-off and the decision is recorded", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [done("w", "books audited")],
        "orchestration-verifier": [verdict("v", true)],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("signoff-ok", { writeScope: [], mission: ACCOUNTING })
      expect(res.output.outcome).toBe("passed")
      const runID = (yield* h.ledger.node(res.output.results[0]!.sessionID))!.run_id
      const record = yield* h.ledger.record(runID)
      expect(record?.nodes.length).toBe(1)
      expect(record?.signoffs).toMatchObject([{ nodeID: record?.nodes[0]?.nodeID, decision: "approved" }])
    }),
  )

  it.effect("a rejected sign-off ends the caller's step and creates no node session", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { signoff: "reject" })
      const exit = yield* Effect.exit(h.callRun("signoff-no", { writeScope: [], mission: ACCOUNTING }))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(yield* nodeSessions(h.store, h.caller.id)).toEqual([])
    }),
  )

  it.effect("an unattended run never approves a licensed node", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { signoff: "none" })
      const res = yield* h
        .callRun("signoff-unattended", { writeScope: [], mission: ACCOUNTING })
        .pipe(Effect.provideService(Permission.Unattended, []))
      expect(res.output.outcome).toBe("failed")
      expect(res.output.results[0]?.summary).toContain("Sign-off by a licensed CPA")
      expect(yield* nodeSessions(h.store, h.caller.id)).toEqual([])
    }),
  )

  it.effect("a physical node's contract is dry-run only under the LOTO gate", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [done("w", "plan written")],
        "orchestration-verifier": [verdict("v", true)],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* h.callRun("physical", { writeScope: [], mission: PLUMBING })
      const worker = (yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-worker")!
      const text = JSON.stringify(worker.messages)
      expect(text).toContain(OrchestrationBridge.PHYSICAL_FORBIDDEN)
      expect(text).toContain("energy isolation (LOTO)")
    }),
  )

  it.effect("a work order without safety steps is refused and a retried order is not duplicated", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          workOrder("wo-unsafe", []),
          workOrder("wo-1", ["Shut off the water supply and drain the line", "Wear eye protection"]),
          workOrder("wo-retry", ["Shut off the water supply and drain the line", "Wear eye protection"]),
          done("w", "work order issued"),
        ],
        "orchestration-verifier": [verdict("v", true)],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("work-order", { writeScope: [], mission: PLUMBING })
      const worker = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-worker")
      const transcript = JSON.stringify(worker.at(-1)!.messages)
      expect(transcript).toContain("Refused by the LOTO gate")
      expect(transcript).toContain("Existing work order")
      const runID = (yield* h.ledger.node(res.output.results[0]!.sessionID))!.run_id
      expect((yield* h.ledger.record(runID))?.workOrders.length).toBe(1)
    }),
  )
})

describe("Phase 4: lazy hydration and SVG export", () => {
  test.skipIf(process.env.OPENCODE_ORCHESTRATION_DIR === undefined)(
    "every spawnable row of the real registry hydrates into a node prompt",
    async () => {
      const directory = process.env.OPENCODE_ORCHESTRATION_DIR!
      const registry = await Effect.runPromise(
        OrchestrationRegistry.parse(await Bun.file(`${directory}/AGENT_REGISTRY.tsv`).text()),
      )
      const tasks = await Effect.runPromise(
        OrchestrationTasks.parse(await Bun.file(`${directory}/MAP_occupation_task_dwa.tsv`).text()),
      )
      const loaded: OrchestrationData.Loaded = { registry, tasks, router: OrchestrationRouter.make(registry, tasks), packs: [] }
      const spawnable = [...registry.byTemplate("lead"), ...registry.byTemplate("worker")]
      expect(spawnable.length).toBe(4203)
      const prompts = await Effect.runPromise(
        Effect.forEach(spawnable, (node) =>
          OrchestrationRun.hydrate(
            loaded,
            node,
            node.template === "lead" ? "lead" : "worker",
            OrchestrationContract.make({ node, mission: "m", goal: "Plan the work" }),
          ),
        ),
      )
      expect(prompts.every((prompt) => prompt.includes("# CONTRACT v1"))).toBe(true)
    },
    60_000,
  )

  it.effect("the SVG export of a run is deterministic and shows every node", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-lead": [
          TestLLM.toolCall("l-del", "orchestration_delegate", { nodeID: "47-2152.00", task: "Fix pipes" }),
          done("l-done", "lead finished"),
        ],
        "orchestration-worker": [done("w", "pipes fixed")],
        "orchestration-verifier": [verdict("v-w", true), verdict("v-l", true), verdict("v-lens", true)],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("svg", { writeScope: [], mission: "Renovate building plumbing", target: "47-0000" })
      const manifest = yield* h.ledger.manifest((yield* h.ledger.node(res.output.results[0]!.sessionID))!.run_id)
      const first = OrchestrationSvg.render(manifest!)
      expect(OrchestrationSvg.render(manifest!)).toBe(first)
      expect(first.startsWith("<svg")).toBe(true)
      expect(first).toContain("47-0000")
      expect(first).toContain("47-2152.00")
      expect(first.match(/<rect x=/g)?.length).toBe(2)
      expect(first.match(/<path /g)?.length).toBe(1)
    }),
  )
})
