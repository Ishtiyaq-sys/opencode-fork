import { expect, test } from "bun:test"
import { StewardBudget as B } from "@opencode/core/steward-budget"

const run = (times: number[], signature?: string) =>
  times.reduce<{ state: B.State; last?: B.Decision }>(
    (acc, now) => {
      const decision = B.wake(acc.state, now, signature)
      return { state: decision.ok ? decision.state : acc.state, last: decision }
    },
    { state: B.empty },
  )

test("caps wakes at 5 per 10 minutes and frees the window later", () => {
  const six = run([0, 1, 2, 3, 4, 5].map((n) => n * 1000))
  expect(six.last).toMatchObject({ ok: false, notify: false })
  expect(B.wake(six.state, 11 * 60_000).ok).toBe(true)
})

test("stops after 20 wakes since a prompt, notifies once, and a prompt resets it", () => {
  const gap = B.WINDOW_MS
  const twenty = run(Array.from({ length: 20 }, (_, n) => n * gap))
  expect(twenty.state.sincePrompt).toBe(20)
  const stopped = B.wake(twenty.state, 21 * gap)
  expect(stopped).toMatchObject({ ok: false, notify: true })
  expect(B.wake(B.prompted(twenty.state), 21 * gap).ok).toBe(true)
})

test("gives up on one failure after 3 attempts but still works on another", () => {
  const gap = B.WINDOW_MS
  const three = run([0, gap, 2 * gap], "ci:test:a")
  expect(three.last?.ok).toBe(true)
  expect(B.wake(three.state, 3 * gap, "ci:test:a")).toMatchObject({ ok: false, notify: true })
  expect(B.wake(three.state, 3 * gap, "ci:lint").ok).toBe(true)
})

test("poll interval follows CI duration, stretches when quota is low, and respects the floor", () => {
  expect(B.pollInterval({})).toBe(60_000)
  expect(B.pollInterval({ ciMs: 4 * 60_000 })).toBe(60_000)
  expect(B.pollInterval({ ciMs: 1000 })).toBe(B.MIN_INTERVAL_MS)
  expect(B.pollInterval({ ciMs: 4 * 60_000, remaining: 5, limit: 100 })).toBe(240_000)
  expect(B.pollInterval({ ciMs: 3_600_000 })).toBe(300_000)
})
