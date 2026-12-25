#!/usr/bin/env bun
/**
 * Scheduled / on-demand laptop calibration benchmark runner (`I1`, `I2`).
 * Usage:
 *   bun run scripts/laptop-benchmark.ts --suite personal [--out-dir <dir>]
 *   bun run scripts/laptop-benchmark.ts --suite osworld-2.0 --manifest <results.json>
 *   bun run scripts/laptop-benchmark.ts --suite desktop-delta --manifest <results.json>
 */
import { readFileSync } from "fs"
import { LaptopBenchmarks } from "../packages/core/src/orchestration/laptop/benchmarks.ts"
import { formatScoreTable, runBenchmarkAsync } from "../packages/core/test/laptop/bench/runner.ts"
import { PERSONAL_BENCHMARK_TASKS } from "../packages/core/test/laptop/bench/tasks.ts"

const args = process.argv.slice(2)
const arg = (flag: string) => {
  const idx = args.indexOf(flag)
  return idx >= 0 ? args[idx + 1] : undefined
}

const suite = (arg("--suite") ?? "personal") as LaptopBenchmarks.BenchmarkSuite
const outDir = arg("--out-dir")
const manifestPath = arg("--manifest")

async function main() {
  if (suite === "personal") {
    const { report, comparison } = await runBenchmarkAsync(PERSONAL_BENCHMARK_TASKS)
    const avgSteps = report.total > 0 ? report.totalSteps / report.total : 0
    const recorded = LaptopBenchmarks.recordCalibrationRun(
      {
        suite: "personal",
        total: report.total,
        passed: report.passed,
        avgSteps,
        totalCostUsd: report.totalCostUsd,
        elapsedMs: report.totalElapsedMs,
        notes: "Personal calibration run (I1/I2)",
      },
      outDir,
    )
    console.log(formatScoreTable(report, comparison))
    console.log(`\nRecorded calibration entry -> ${recorded.file}`)
    if (report.passed < report.total) process.exit(1)
    return
  }

  if (suite !== "osworld-2.0" && suite !== "desktop-delta") {
    console.error(`Unsupported --suite "${suite}". Use personal, osworld-2.0, or desktop-delta.`)
    process.exit(2)
  }
  if (!manifestPath) {
    console.error(`External suite "${suite}" requires --manifest <results.json>`)
    process.exit(2)
  }
  const parsed = LaptopBenchmarks.parseExternalManifest(suite, readFileSync(manifestPath, "utf8"))
  if (!parsed.ok) {
    console.error(parsed.error)
    process.exit(1)
  }
  const recorded = LaptopBenchmarks.recordCalibrationRun(parsed.summary, outDir)
  console.log(
    `Recorded ${suite} calibration score: ${recorded.entry.passed}/${recorded.entry.total} (${(recorded.entry.passRate * 100).toFixed(1)}%) -> ${recorded.file}`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
