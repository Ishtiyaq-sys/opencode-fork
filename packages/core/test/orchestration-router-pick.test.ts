import { describe, expect } from "bun:test"
import { TestLLM } from "@opencode/ai/testing"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Layer, Stream } from "effect"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)

// Word overlap sends this to the accountants because of "report"; the plumbers are second on the shortlist.
const MISSION = "Prepare a PDF history report about plumbing"
const done = TestLLM.toolCall("w", "orchestration_done", { summary: "done" })
const pass = TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })

const run = (router: ReadonlyArray<ReturnType<typeof TestLLM.text>>, flags: Readonly<Record<string, boolean>>) =>
  Effect.gen(function* () {
    const scripted = yield* scriptedLLM({ "orchestration-router": router, "orchestration-worker": [done], "orchestration-verifier": [pass] })
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
    const started: Array<Orchestration.Pick | undefined> = []
    yield* h.bus.subscribe(Orchestration.Event.RunStarted).pipe(
      Stream.runForEach((event) => Effect.sync(() => started.push(event.data.pick))),
      Effect.forkScoped({ startImmediately: true }),
    )
    const res = yield* h.callRun("route-1", { writeScope: [], mission: MISSION })
    const runID = (yield* h.ledger.node(res.output.results[0]!.sessionID))!.run_id
    const nodes = (yield* h.ledger.nodes(runID)).filter((row) => row.template === "worker").map((row) => row.node_id)
    const asked = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-router").length
    return { nodes, started, asked }
  })

describe("S7: one cheap call chooses among the top five", () => {
  it.live("the model's choice replaces the word-overlap pick, and the choice and reason are recorded with the run", () =>
    Effect.gen(function* () {
      const seen = yield* run([TestLLM.text('{"id": "47-2152.00", "reason": "the topic is plumbing, report is the format"}', "r1")], { orch_router_pick: true })
      expect(seen.nodes.map(String)).toEqual(["47-2152.00"])
      expect(seen.asked).toBe(1)
      expect(String(seen.started[0]?.byOverlap)).toBe("13-2011.00")
      expect(String(seen.started[0]?.chosen)).toBe("47-2152.00")
      expect(seen.started[0]?.shortlist.length).toBeGreaterThanOrEqual(2)
      expect(seen.started[0]?.reason).toContain("plumbing")
    }),
  )

  it.live("an answer that is not on the shortlist keeps the word-overlap pick and records nothing", () =>
    Effect.gen(function* () {
      const seen = yield* run([TestLLM.text('{"id": "99-9999.00", "reason": "made up"}', "r2")], { orch_router_pick: true })
      expect(seen.nodes.map(String)).toEqual(["13-2011.00"])
      expect(seen.started[0]).toBeUndefined()
    }),
  )

  it.live("with the flag off the model is never asked", () =>
    Effect.gen(function* () {
      const seen = yield* run([], { orch_router_pick: false })
      expect(seen.nodes.map(String)).toEqual(["13-2011.00"])
      expect(seen.asked).toBe(0)
    }),
  )
})

describe("S7: the choice sees how each specialist did before", () => {
  it.live("after the plumbers pass once, the next question shows their record", () =>
    Effect.gen(function* () {
      const answer = (id: string) => TestLLM.text(`{"id": "47-2152.00", "reason": "plumbing"}`, id)
      const scripted = yield* scriptedLLM({
        "orchestration-router": [answer("r1"), answer("r2")],
        "orchestration-worker": [done, TestLLM.toolCall("w2", "orchestration_done", { summary: "done" })],
        "orchestration-verifier": [pass, TestLLM.toolCall("v2", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { orch_router_pick: true } })
      yield* h.callRun("route-a", { writeScope: [], mission: MISSION })
      yield* h.callRun("route-b", { writeScope: [], mission: MISSION })
      const asks = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-router").map((request) => JSON.stringify(request.messages))
      expect(asks.length).toBe(2)
      expect(asks[0]).not.toContain("passed 1 of 1")
      expect(asks[1]).toContain("passed 1 of 1 past tasks")
    }),
  )
})
