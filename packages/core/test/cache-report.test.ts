import { expect, test } from "bun:test"
import { CacheReport } from "@opencode/core/cache-report"

const step = (session: string, input: number, read: number, tools: number): CacheReport.Step => ({ session, tokens: { input, cache: { read, write: 0 } }, tools })

test("the first step of a session is not judged and a step is grouped by the message before it", () => {
  const result = CacheReport.report([step("a", 1000, 0, 5), step("a", 100, 900, 0), step("a", 500, 500, 1), step("b", 1000, 0, 0)], { batch: 3 })
  expect(result.all.steps).toBe(2)
  expect(result.afterBatch).toEqual({ steps: 1, ratio: 0.9 })
  expect(result.afterSingle).toEqual({ steps: 1, ratio: 0.5 })
})

test("a gap is suspect only with enough steps on both sides and a margin", () => {
  const many = (afterBatchRead: number) => [
    ...Array.from({ length: 12 }, () => [step("s", 100, 900, 5), step("s", 1000 - afterBatchRead, afterBatchRead, 0)]).flat(),
    ...Array.from({ length: 12 }, () => [step("t", 100, 900, 0), step("t", 100, 900, 0)]).flat(),
  ]
  expect(CacheReport.report(many(100)).suspect).toBe(true)
  expect(CacheReport.report(many(900)).suspect).toBe(false)
  expect(CacheReport.report(many(100).slice(0, 6)).suspect).toBe(false)
})

test("no recorded tokens give no ratio instead of a divide by zero", () => {
  expect(CacheReport.report([step("a", 0, 0, 0), step("a", 0, 0, 0)]).all).toEqual({ steps: 1, ratio: undefined })
})
