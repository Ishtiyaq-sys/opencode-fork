import { expect, test } from "bun:test"
import { ScoutTick } from "@opencode/core/orchestration/evolution/scout-tick"
import { decodeCodeResult } from "@opencode/schema/automation"

const DAY = 86_400_000
const pains = (text: string, n: number, now: number) => Array.from({ length: n }, (_, i) => ({ text: `${text} ${i}`, at: now - i * 1000 }))
const run = (input: ScoutTick.Input) => new Function("input", ScoutTick.code)(input)

test("proposes a recurring failure once, groups digits together, and stays quiet after", () => {
  const now = 10 * DAY
  const first = run({ now, args: { pains: pains("timeout after 30s in step", 3, now) } })
  expect(first.send.prompt).toContain("(3x) timeout after 30s")
  expect(first.state.seen).toHaveLength(1)
  const later = run({ now: now + 2 * 3_600_000, state: first.state, args: { pains: pains("timeout after 30s in step", 4, now) } })
  expect(later.send).toBeUndefined()
})

test("honors the gap between ticks, the window and the per-tick limit", () => {
  const now = 10 * DAY
  const tooSoon = run({ now, state: { seen: [], lastRun: now - 1000 }, args: { pains: pains("boom", 5, now) } })
  expect(tooSoon.send).toBeUndefined()
  expect(tooSoon.state.lastRun).toBe(now - 1000)
  expect(run({ now, args: { pains: pains("old failure", 5, now - 8 * DAY) } }).send).toBeUndefined()
  const many = ["alpha", "beta", "gamma", "delta"].flatMap((word) => pains(`${word} broke`, 3, now))
  expect(run({ now, args: { pains: many, maxPerTick: 2 } }).send.prompt.split("\n").filter((line: string) => line.startsWith("- "))).toHaveLength(2)
})

test("the result is a valid automation code result", () => {
  const now = 10 * DAY
  const result = run({ now, args: { pains: pains("boom", 3, now), subagent: "explore" } })
  expect(decodeCodeResult(result)._tag).toBe("Success")
})
