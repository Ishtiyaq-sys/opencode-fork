export * as EvolutionReport from "./report.js"

import type { HarnessVersions } from "../../version/record.js"

/**
 * `V20`: the monthly proof that evolving helps, from records that already exist: the run ledger (pass rate), the budget
 * ledger (cost per success) and the version record (rollbacks, kept and discarded changes). Pure, so the numbers are checkable.
 */

export const MONTH = 30 * 24 * 60 * 60 * 1000

export interface Input {
  readonly since: number
  readonly outcomes: ReadonlyArray<string | undefined>
  /** Dollars spent in the period. */
  readonly cost: number
  readonly versions: ReadonlyArray<HarnessVersions.Entry>
}

export const build = (input: Input) => {
  const ended = input.outcomes.filter((outcome) => outcome !== undefined)
  const passed = ended.filter((outcome) => outcome === "passed").length
  const recent = input.versions.filter((version) => version.time_created >= input.since)
  const changes = recent.filter((version) => version.kind !== "rollback")
  return {
    runs: ended.length,
    passRate: ended.length === 0 ? undefined : passed / ended.length,
    costPerSuccess: passed === 0 ? undefined : input.cost / passed,
    rollbacks: recent.filter((version) => version.kind === "rollback").length,
    kept: changes.filter((version) => version.status === "kept").length,
    discarded: changes.filter((version) => version.status === "rolled_back" || version.status === "quarantined").length,
    trial: changes.filter((version) => version.status === "trial").length,
  }
}

export const render = (report: ReturnType<typeof build>, since: number) =>
  [
    `Since ${new Date(since).toISOString().slice(0, 10)}:`,
    `- runs ended: ${report.runs}, passed: ${report.passRate === undefined ? "n/a" : `${Math.round(report.passRate * 100)}%`}`,
    `- cost per success: ${report.costPerSuccess === undefined ? "n/a" : `$${report.costPerSuccess.toFixed(2)}`}`,
    `- harness changes kept: ${report.kept}, discarded: ${report.discarded}, still on trial: ${report.trial}`,
    `- rollbacks: ${report.rollbacks}`,
  ].join("\n")
