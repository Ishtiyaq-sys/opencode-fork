export * as LaptopBenchmarks from "./benchmarks.js"

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "fs"
import path from "path"
import { Option, Schema } from "effect"
import { LaptopMacro } from "./macro.js"

/**
 * Outside & personal benchmark calibration recorder (`I2`):
 * Records periodic calibration scores across the personal benchmark (`I1`) and external benchmarks (`OSWorld 2.0`,
 * `Desktop-Delta`) into `~/.opencode-harness/benchmarks/history.jsonl` so progress is tracked over time without
 * overfitting to any single external suite.
 */

export const BenchmarkSuite = Schema.Literals(["personal", "osworld-2.0", "desktop-delta"])
export type BenchmarkSuite = typeof BenchmarkSuite.Type

export const CalibrationEntry = Schema.Struct({
  recordedAt: Schema.String,
  suite: BenchmarkSuite,
  total: Schema.Int,
  passed: Schema.Int,
  passRate: Schema.Number,
  avgSteps: Schema.optionalKey(Schema.Number),
  totalCostUsd: Schema.optionalKey(Schema.Number),
  elapsedMs: Schema.optionalKey(Schema.Number),
  commit: Schema.optionalKey(Schema.String),
  notes: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "LaptopBenchmarks.CalibrationEntry" })
export type CalibrationEntry = typeof CalibrationEntry.Type

const decodeEntry = Schema.decodeUnknownOption(Schema.fromJsonString(CalibrationEntry))

export const historyFile = (rootDir = path.join(LaptopMacro.home(), "benchmarks")) => path.join(rootDir, "history.jsonl")

/** Appends one calibration run to `history.jsonl` (`I2`). */
export const recordCalibrationRun = (
  entry: Omit<CalibrationEntry, "recordedAt" | "passRate"> & { readonly recordedAt?: string },
  rootDir?: string,
): { readonly entry: CalibrationEntry; readonly file: string } => {
  const file = historyFile(rootDir)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const passRate = entry.total > 0 ? entry.passed / entry.total : 0
  const full: CalibrationEntry = {
    ...entry,
    recordedAt: entry.recordedAt ?? new Date().toISOString(),
    passRate,
  }
  appendFileSync(file, `${JSON.stringify(full)}\n`, { mode: 0o600 })
  return { entry: full, file }
}

/** Reads recorded calibration runs from `history.jsonl`, optionally filtered by suite (`I2`). */
export const readHistory = (suite?: BenchmarkSuite, rootDir?: string): ReadonlyArray<CalibrationEntry> => {
  const file = historyFile(rootDir)
  if (!existsSync(file)) return []
  const entries = readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const parsed = decodeEntry(line)
      return Option.isSome(parsed) ? [parsed.value] : []
    })
  return suite ? entries.filter((e) => e.suite === suite) : entries
}

/** Parses an external OSWorld 2.0 / Desktop-Delta JSON result manifest (`I2`). */
export const parseExternalManifest = (
  suite: Exclude<BenchmarkSuite, "personal">,
  jsonText: string,
): { readonly ok: true; readonly summary: Omit<CalibrationEntry, "recordedAt" | "passRate"> } | { readonly ok: false; readonly error: string } => {
  const Manifest = Schema.Struct({
    results: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        passed: Schema.Boolean,
        steps: Schema.optionalKey(Schema.Number),
        costUsd: Schema.optionalKey(Schema.Number),
      }),
    ),
    notes: Schema.optionalKey(Schema.String),
  })
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Manifest))(jsonText)
  if (Option.isNone(decoded)) {
    return { ok: false, error: `Invalid ${suite} manifest JSON (expected { results: [{ id, passed, steps?, costUsd? }] })` }
  }
  const rows = decoded.value.results
  const total = rows.length
  const passed = rows.filter((r) => r.passed).length
  const avgSteps = total > 0 ? rows.reduce((s, r) => s + (r.steps ?? 0), 0) / total : 0
  const totalCostUsd = rows.reduce((s, r) => s + (r.costUsd ?? 0), 0)
  return {
    ok: true,
    summary: {
      suite,
      total,
      passed,
      avgSteps,
      totalCostUsd,
      ...(decoded.value.notes ? { notes: decoded.value.notes } : {}),
    },
  }
}
