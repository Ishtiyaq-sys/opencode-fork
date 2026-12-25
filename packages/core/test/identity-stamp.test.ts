import { describe, expect } from "bun:test"
import { TestLLM } from "@opencode/ai/testing"
import { HarnessIdentity } from "@opencode/schema/harness-identity"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Layer, Stream } from "effect"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)

describe("X1: the ids every record carries", () => {
  it.effect("a run's ledger events carry the same person and chain, and the run and node they belong to", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w", "orchestration_done", { summary: "done" })],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const seen: Array<{ readonly type: string; readonly metadata?: Record<string, unknown> }> = []
      yield* h.bus.subscribe(Orchestration.Event.Definitions).pipe(
        Stream.runForEach((event) => Effect.sync(() => seen.push(event))),
        Effect.forkScoped({ startImmediately: true }),
      )
      const res = yield* h.callRun("ids-1", { writeScope: [], mission: "Install and repair household plumbing pipes and fixtures" })
      const runID = (yield* h.ledger.node(res.output.results[0]!.sessionID))!.run_id
      yield* Effect.yieldNow
      const stamped = seen.map((event) => event.metadata?.[HarnessIdentity.METADATA_KEY] as HarnessIdentity.Info | undefined)
      expect(stamped.length).toBeGreaterThanOrEqual(4)
      expect(stamped.every((identity) => identity !== undefined)).toBe(true)
      expect(new Set(stamped.map((identity) => identity!.person)).size).toBe(1)
      expect(new Set(stamped.map((identity) => identity!.chain)).size).toBe(1)
      expect(stamped.every((identity) => identity!.runID === runID)).toBe(true)
      expect(stamped.some((identity) => identity!.nodeID !== undefined)).toBe(true)
      // The chain is the caller's root session, so a person asking again from the same conversation stays in one chain.
      expect(stamped[0]!.chain).toBe(HarnessIdentity.ChainID.fromRoot(h.caller.id))
    }),
  )

  it.effect("the person is made once and read back, not remade", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const stamp = h.stamp
      const first = yield* stamp.person()
      expect(String(first).startsWith("per_")).toBe(true)
      expect(yield* stamp.person()).toBe(first)
      expect((yield* stamp.of(h.caller.id)).person).toBe(first)
    }),
  )
})
