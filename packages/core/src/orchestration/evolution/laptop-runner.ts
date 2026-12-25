export * as EvolutionLaptop from "./laptop-runner.js"

/**
 * Evolution tournament hookup for Laptop Mode (`I6`):
 * Connects `experimental.orchestration.evolution.runner` to the laptop personal benchmark (`I1`), scoring candidate
 * green-slot upgrades against the blue baseline and gating promotion on zero regression.
 */

export interface SlotBenchmarkScore {
  readonly total: number
  readonly passed: number
  readonly passRate: number
  readonly totalSteps: number
  readonly totalCostUsd: number
  readonly failedIds: ReadonlyArray<string>
}

export interface UpgradeGateVerdict {
  readonly promote: boolean
  readonly passRateDelta: number
  readonly stepsDelta: number
  readonly costDelta: number
  readonly regressions: ReadonlyArray<string>
  readonly reasons: ReadonlyArray<string>
}

/** Evaluates a green candidate slot against the blue baseline and blocks promotion on any regression (`I6`). */
export const gateUpgrade = (blue: SlotBenchmarkScore, green: SlotBenchmarkScore): UpgradeGateVerdict => {
  const blueFailed = new Set(blue.failedIds)
  const regressions = green.failedIds.filter((id) => !blueFailed.has(id))
  const passRateDelta = green.passRate - blue.passRate
  const stepsDelta = green.totalSteps - blue.totalSteps
  const costDelta = green.totalCostUsd - blue.totalCostUsd
  const reasons: string[] = []

  if (regressions.length > 0) {
    reasons.push(`Regression on previously passing benchmark task(s): ${regressions.join(", ")}`)
  }
  if (green.passRate < blue.passRate) {
    reasons.push(`Pass rate dropped from ${(blue.passRate * 100).toFixed(1)}% to ${(green.passRate * 100).toFixed(1)}%`)
  }
  if (reasons.length === 0) {
    reasons.push(
      `No regressions (${green.passed}/${green.total} passed, steps ${stepsDelta >= 0 ? "+" : ""}${stepsDelta}, cost ${costDelta >= 0 ? "+" : ""}$${costDelta.toFixed(4)})`,
    )
  }

  return {
    promote: regressions.length === 0 && green.passRate >= blue.passRate,
    passRateDelta,
    stepsDelta,
    costDelta,
    regressions,
    reasons,
  }
}

/**
 * Formats stdout lines parsed by `EvolutionUpgrade.commandExecutor` (`COST=`, `LOOPS=`, `BREACHES=`) (`I6`).
 */
export const formatRunnerMetrics = (input: {
  readonly costUsd: number
  readonly loops: number
  readonly breaches: number
}): string => [`COST=${input.costUsd.toFixed(4)}`, `LOOPS=${Math.max(0, Math.round(input.loops))}`, `BREACHES=${Math.max(0, Math.round(input.breaches))}`].join("\n")

/** Recommended `experimental.orchestration.evolution.runner` command string pointing to this repo's benchmark runner. */
export const DEFAULT_RUNNER_COMMAND = "bun run scripts/evolution-laptop-runner.ts"
