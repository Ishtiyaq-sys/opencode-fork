import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import path from "path"
import { Effect, Scope } from "effect"
import { LaptopPlan } from "@opencode/core/orchestration/laptop/plan"
import { LaptopWorkspace } from "@opencode/core/orchestration/laptop/workspace"

/**
 * Personal benchmark harness (`I1`): runs real checkable tasks from clean workspace snapshots, scores success, steps,
 * elapsed time and cost, compares against the previous baseline run, prints a score table, and fails on regression.
 */

export type JobTemplate =
  | "file-organization"
  | "developer-chores"
  | "app-testing-qa"
  | "data-entry-forms"
  | "research-report"
  | "reliability-safety"

export interface BenchmarkTask {
  readonly id: string
  readonly title: string
  readonly template: JobTemplate
  readonly run: (ctx: {
    readonly workspace: LaptopWorkspace.Workspace
    readonly controls: LaptopWorkspace.MemoryWorkspaceControls
  }) => Effect.Effect<{ readonly passed: boolean; readonly steps: number; readonly costUsd?: number; readonly detail: string }, unknown>
}

export interface TaskScore {
  readonly id: string
  readonly title: string
  readonly template: JobTemplate
  readonly passed: boolean
  readonly steps: number
  readonly elapsedMs: number
  readonly costUsd: number
  readonly detail: string
}

export interface BenchmarkReport {
  readonly runAt: string
  readonly total: number
  readonly passed: number
  readonly passRate: number
  readonly totalSteps: number
  readonly totalElapsedMs: number
  readonly totalCostUsd: number
  readonly scores: ReadonlyArray<TaskScore>
}

export interface RegressionReport {
  readonly hasRegression: boolean
  readonly newlyFailed: ReadonlyArray<string>
  readonly newlyPassed: ReadonlyArray<string>
  readonly passRateDelta: number
  readonly stepsDelta: number
}

/** Runs every benchmark task inside a fresh snapshot-isolated workspace and returns a scored report. */
export const runBenchmark = (
  tasks: ReadonlyArray<BenchmarkTask>,
  options: { readonly baselineFile?: string } = {},
) =>
  Effect.gen(function* () {
    const scores: TaskScore[] = []
    for (const task of tasks) {
      const start = performance.now()
      const scope = yield* Scope.make()
      const outcome = yield* Effect.gen(function* () {
        const { workspace, controls } = yield* LaptopWorkspace.createMemory({ id: `bench_${task.id}` }).pipe(
          Scope.provide(scope),
        )
        const snap = yield* workspace.snapshot("clean")
        const planResult = LaptopPlan.create(task.title, [
          { id: "run", goal: task.title, expectedResult: `Benchmark task ${task.id} checkable outcome passes` },
        ])
        if (!planResult.ok) return { passed: false, steps: 0, costUsd: 0, detail: planResult.error }
        const res = yield* task.run({ workspace, controls })
        yield* workspace.revert(snap.id).pipe(Effect.ignore)
        return res
      }).pipe(
        Effect.ensuring(Scope.close(scope, { _tag: "Success", value: undefined } as never)),
        Effect.catch((error) =>
          Effect.succeed({ passed: false, steps: 1, costUsd: 0, detail: `Task crashed: ${String(error)}` }),
        ),
      )
      scores.push({
        id: task.id,
        title: task.title,
        template: task.template,
        passed: outcome.passed,
        steps: outcome.steps,
        elapsedMs: Math.round(performance.now() - start),
        costUsd: outcome.costUsd ?? 0,
        detail: outcome.detail,
      })
    }

    const passed = scores.filter((s) => s.passed).length
    const report: BenchmarkReport = {
      runAt: new Date().toISOString(),
      total: scores.length,
      passed,
      passRate: scores.length > 0 ? passed / scores.length : 0,
      totalSteps: scores.reduce((sum, s) => sum + s.steps, 0),
      totalElapsedMs: scores.reduce((sum, s) => sum + s.elapsedMs, 0),
      totalCostUsd: scores.reduce((sum, s) => sum + s.costUsd, 0),
      scores,
    }

    let previous: BenchmarkReport | undefined
    if (options.baselineFile && existsSync(options.baselineFile)) {
      previous = JSON.parse(readFileSync(options.baselineFile, "utf8")) as BenchmarkReport
    }
    const comparison = previous ? compareReports(previous, report) : undefined
    if (options.baselineFile) {
      mkdirSync(path.dirname(options.baselineFile), { recursive: true })
      writeFileSync(options.baselineFile, `${JSON.stringify(report, null, 2)}\n`)
    }
    return { report, comparison }
  })

/** Promise-returning convenience wrapper for standalone CLI scripts outside `packages/core` (`I2`, `I6`). */
export const runBenchmarkAsync = (
  tasks: ReadonlyArray<BenchmarkTask>,
  options: { readonly baselineFile?: string } = {},
): Promise<{ readonly report: BenchmarkReport; readonly comparison?: RegressionReport }> =>
  Effect.runPromise(runBenchmark(tasks, options))

/** Compares a current run against a previous baseline and flags any task that regressed from pass to fail. */
export const compareReports = (previous: BenchmarkReport, current: BenchmarkReport): RegressionReport => {
  const prevById = new Map(previous.scores.map((s) => [s.id, s]))
  const newlyFailed: string[] = []
  const newlyPassed: string[] = []
  for (const score of current.scores) {
    const prev = prevById.get(score.id)
    if (!prev) continue
    if (prev.passed && !score.passed) newlyFailed.push(score.id)
    if (!prev.passed && score.passed) newlyPassed.push(score.id)
  }
  return {
    hasRegression: newlyFailed.length > 0 || current.passRate < previous.passRate,
    newlyFailed,
    newlyPassed,
    passRateDelta: current.passRate - previous.passRate,
    stepsDelta: current.totalSteps - previous.totalSteps,
  }
}

/** Formats the benchmark score table and optional delta vs previous run (`I1`). */
export const formatScoreTable = (report: BenchmarkReport, comparison?: RegressionReport): string => {
  const pct = (report.passRate * 100).toFixed(1)
  const delta = comparison
    ? ` | vs prev: ${(comparison.passRateDelta * 100).toFixed(1)}% pass, ${comparison.stepsDelta >= 0 ? "+" : ""}${comparison.stepsDelta} steps${comparison.hasRegression ? ` [REGRESSION: ${comparison.newlyFailed.join(", ")}]` : " [OK]"}`
    : ""
  return [
    `Personal Benchmark (I1): ${report.passed}/${report.total} passed (${pct}%) | steps=${report.totalSteps} | time=${report.totalElapsedMs}ms | cost=$${report.totalCostUsd.toFixed(4)}${delta}`,
    "",
    "| ID | Template | Result | Steps | ms | Detail |",
    "| --- | --- | --- | ---: | ---: | --- |",
    ...report.scores.map(
      (s) => `| ${s.id} | ${s.template} | ${s.passed ? "PASS" : "FAIL"} | ${s.steps} | ${s.elapsedMs} | ${s.detail.replaceAll("|", "\\|")} |`,
    ),
  ].join("\n")
}
