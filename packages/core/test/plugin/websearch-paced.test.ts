import { expect } from "bun:test"
import { WebSearchMcp } from "@opencode/core/plugin/websearch/mcp"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { testEffect } from "../lib/effect"
import { TestWebSearch } from "../lib/websearch"

const it = testEffect(Layer.empty)

it.effect("a burst of searches goes two at a time, and a short refusal is waited out", () =>
  Effect.gen(function* () {
    const seen = { now: 0, most: 0, asked: 0 }
    const search = Effect.gen(function* () {
      seen.now++
      seen.most = Math.max(seen.most, seen.now)
      yield* Effect.sleep("100 millis")
      seen.now--
      if (++seen.asked === 3) return yield* Effect.fail(TestWebSearch.httpError(429))
      return "found"
    })
    const running = yield* Effect.forkChild(Effect.all(Array.from({ length: 6 }, () => WebSearchMcp.paced("https://burst.example/mcp", search)), { concurrency: "unbounded" }))
    yield* TestClock.adjust("30 seconds")
    expect(yield* Fiber.join(running)).toEqual(Array(6).fill("found"))
    expect(seen).toMatchObject({ most: 2, asked: 7 })
  }),
)

it.effect("a long refusal, and any other failure, is passed on at once", () =>
  Effect.gen(function* () {
    const asked = { count: 0 }
    const fail = (error: unknown) => WebSearchMcp.paced("https://long.example/mcp", Effect.sync(() => asked.count++).pipe(Effect.andThen(Effect.fail(error)))).pipe(Effect.flip)
    yield* fail(TestWebSearch.httpError(429, "3600"))
    yield* fail(TestWebSearch.httpError(500))
    expect(asked.count).toBe(2)
  }),
)
