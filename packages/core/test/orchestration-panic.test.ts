import { describe, expect } from "bun:test"
import { TestLLM } from "@opencode/ai/testing"
import { LaptopPanic } from "@opencode/core/orchestration/laptop/panic"
import { Duration, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { withEnv } from "./fixture/env"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)

describe("Phase 7.4: the kill switch stops orchestration nodes (H5.5.1)", () => {
  it.effect("a stuck node is interrupted within a second of the sentinel appearing, long before its timeout", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const scripted = yield* scriptedLLM({ "orchestration-worker": [TestLLM.hangAfter()] })
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
            llm: scripted.llmContext,
            settings: { limits: { node_timeout: Duration.minutes(30) } },
          })
          const fiber = yield* h
            .callRun("panic", { writeScope: ["src/checkout/*"], unverifiable: "test fixture", mission: "Fix the failing checkout test in the billing service" })
            .pipe(Effect.forkChild({ startImmediately: true }))
          yield* scripted.llm.wait(1)
          yield* LaptopPanic.engage("test")
          yield* TestClock.adjust("1 second")
          // The run ends (interrupted or failed) instead of waiting out its 30-minute timeout; it never passes.
          const exit = yield* Fiber.await(fiber)
          expect(exit._tag === "Success" ? exit.value.output.outcome : "interrupted").not.toBe("passed")
        }),
      )
    }),
  )

  it.effect("a run asked for while the switch is engaged is refused before any node starts", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const scripted = yield* scriptedLLM({ "orchestration-worker": [TestLLM.hangAfter()] })
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
          yield* LaptopPanic.engage("test")
          const exit = yield* h
            .callRun("panic", { writeScope: ["src/checkout/*"], unverifiable: "test fixture", mission: "Fix the failing checkout test in the billing service" })
            .pipe(Effect.exit)
          expect(JSON.stringify(exit)).toContain("Kill switch engaged")
          expect(yield* scripted.llm.requests()).toHaveLength(0)
        }),
      )
    }),
  )
})

describe("2.0B: Agent Floor cancel", () => {
  it.effect("a worker interrupted from outside ends cancelled after one attempt, never retried or failed over", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({ "orchestration-worker": [TestLLM.hangAfter()] })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        llm: scripted.llmContext,
        settings: { limits: { node_timeout: Duration.minutes(30) } },
      })
      const fiber = yield* h
        .callRun("cancel", { writeScope: ["src/checkout/*"], unverifiable: "test fixture", mission: "Fix the failing checkout test in the billing service" })
        .pipe(Effect.forkChild({ startImmediately: true }))
      yield* scripted.llm.wait(1)
      const worker = (yield* h.store.list()).find((session) => session.id !== h.caller.id)!
      yield* h.sessions.interrupt(worker.id)
      const node = (yield* Fiber.join(fiber)).output.results[0]!
      expect(node.outcome).toBe("failed")
      expect(node.summary).toContain("Cancelled")
      expect(node.attempts).toBe(1)
      expect(yield* scripted.llm.requests()).toHaveLength(1)
    }),
  )
})
