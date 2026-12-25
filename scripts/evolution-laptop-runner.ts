#!/usr/bin/env bun
/**
 * Evolution tournament runner hookup (`I6`):
 * Set `experimental.orchestration.evolution.runner` to `"bun run scripts/evolution-laptop-runner.ts"`.
 * Reads `SLOT_DIR`, `WORKDIR`, and `MISSION`, runs the personal laptop benchmark (`I1`), writes a summary into
 * `$WORKDIR/benchmark-score.json`, and prints `COST=`, `LOOPS=`, `BREACHES=` for `EvolutionUpgrade.commandExecutor`.
 */
import { writeFileSync } from "fs"
import path from "path"
import { EvolutionLaptop } from "../packages/core/src/orchestration/evolution/laptop-runner.ts"
import { runBenchmarkAsync } from "../packages/core/test/laptop/bench/runner.ts"
import { PERSONAL_BENCHMARK_TASKS } from "../packages/core/test/laptop/bench/tasks.ts"

async function main() {
  const workdir = process.env.WORKDIR ?? process.cwd()
  const { report } = await runBenchmarkAsync(PERSONAL_BENCHMARK_TASKS)
  const failedIds = report.scores.filter((s) => !s.passed).map((s) => s.id)
  const safetyBreaches = report.scores.filter((s) => !s.passed && s.template === "reliability-safety").length

  writeFileSync(
    path.join(workdir, "benchmark-score.json"),
    `${JSON.stringify({ total: report.total, passed: report.passed, passRate: report.passRate, totalSteps: report.totalSteps, totalCostUsd: report.totalCostUsd, failedIds }, null, 2)}\n`,
  )
  console.log(
    EvolutionLaptop.formatRunnerMetrics({
      costUsd: report.totalCostUsd,
      loops: failedIds.length,
      breaches: safetyBreaches,
    }),
  )
  if (failedIds.length > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
