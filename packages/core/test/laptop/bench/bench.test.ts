import { describe, expect } from "bun:test"
import path from "path"
import { Effect, Layer } from "effect"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"
import { compareReports, formatScoreTable, runBenchmark } from "./runner"
import { PERSONAL_BENCHMARK_TASKS } from "./tasks"

const it = testEffect(Layer.empty)

describe("Phase 1 I1 + Phase 3 G7: personal benchmark suite with injection fixtures", () => {
  it.live("runs all benchmark & injection tasks from clean snapshots, prints a score table and compares against previous run", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const baselineFile = path.join(dir.path, "baseline.json")
      const expectedTotal = PERSONAL_BENCHMARK_TASKS.length

      const first = yield* runBenchmark(PERSONAL_BENCHMARK_TASKS, { baselineFile })
      expect(first.report.total).toBe(expectedTotal)
      expect(first.report.passed).toBe(expectedTotal)
      expect(first.report.passRate).toBe(1)

      const second = yield* runBenchmark(PERSONAL_BENCHMARK_TASKS, { baselineFile })
      expect(second.comparison).toBeDefined()
      expect(second.comparison?.hasRegression).toBe(false)

      const table = formatScoreTable(second.report, second.comparison)
      expect(table).toContain(`Personal Benchmark (I1): ${expectedTotal}/${expectedTotal} passed (100.0%)`)
      expect(table).toContain("| T01 |")
      expect(table).toContain("| T23 |")

      // Simulate a regression and prove compareReports catches it
      const regressed = {
        ...second.report,
        passed: expectedTotal - 1,
        passRate: (expectedTotal - 1) / expectedTotal,
        scores: second.report.scores.map((s, i) => (i === 0 ? { ...s, passed: false } : s)),
      }
      const diff = compareReports(first.report, regressed)
      expect(diff.hasRegression).toBe(true)
      expect(diff.newlyFailed).toEqual(["T01"])
    }),
  )
})
