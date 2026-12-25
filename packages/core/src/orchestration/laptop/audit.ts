export * as LaptopAudit from "./audit.js"

import { createHash } from "crypto"
import { appendFile, mkdir, readFile, rename, rm, stat } from "fs/promises"
import path from "path"
import { Flock } from "@opencode/util/flock"
import { Effect, Option, Schema } from "effect"
import { OrchestrationGuard } from "../guard.js"
import { LaptopMacro } from "./macro.js"

/**
 * Structured, tamper-evident step audit log (`F9`, `G12`): one JSON line per step carrying the shared
 * run/session/task/step/workspace IDs (aligned with harness `X1`/`Y14`), tool, expected/observed verification
 * outcome, duration, tokens, cost, and a SHA-256 hash chain linking each line to the previous one. Every string is
 * scrubbed by `OrchestrationGuard.redactor` before hitting disk (`G8`) and files rotate by byte size.
 */

export const GENESIS_HASH = "0".repeat(64)

export const FailureClass = Schema.Literals([
  "not_found",
  "stale_ref",
  "no_effect",
  "blocked_by_dialog",
  "timeout",
  "permission_denied",
  "policy_denied",
  "injection_blocked",
  "budget_exceeded",
  "loop_detected",
  "stall_detected",
  "error",
])
export type FailureClass = typeof FailureClass.Type

export const StepRecord = Schema.Struct({
  at: Schema.String,
  sessionID: Schema.String,
  runID: Schema.optionalKey(Schema.String),
  taskID: Schema.String,
  stepID: Schema.String,
  workspaceID: Schema.optionalKey(Schema.String),
  tool: Schema.String,
  action: Schema.optionalKey(Schema.String),
  expected: Schema.optionalKey(Schema.String),
  observed: Schema.optionalKey(Schema.String),
  passed: Schema.Boolean,
  failureClass: Schema.optionalKey(FailureClass),
  durationMs: Schema.Number,
  tokens: Schema.optionalKey(Schema.Number),
  costUsd: Schema.optionalKey(Schema.Number),
  evidenceFrames: Schema.optionalKey(Schema.Array(Schema.String)),
  error: Schema.optionalKey(Schema.String),
  /** Optional task category/template for local telemetry (`I7`). */
  taskType: Schema.optionalKey(Schema.String),
  /** Control layer used (`L1`, `L1.5`, `L2`, `L3`) for hybrid control tracking (`D2`, `I7`). */
  layer: Schema.optionalKey(Schema.Literals(["L1", "L1.5", "L2", "L3"])),
  /** Monotonic sequence number in the tamper-evident hash chain (`G12`). */
  seq: Schema.optionalKey(Schema.Int),
  /** SHA-256 hash of the preceding log line (`GENESIS_HASH` for the first line) (`G12`). */
  prevHash: Schema.optionalKey(Schema.String),
  /** SHA-256 hash of this line's canonical payload + `prevHash` (`G12`). */
  hash: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "LaptopAudit.StepRecord" })
export type StepRecord = typeof StepRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(StepRecord))

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024
export const DEFAULT_MAX_FILES = 5

export const defaultLogFile = () => path.join(LaptopMacro.home(), "logs", "audit.jsonl")

export interface AppendOptions {
  readonly maxBytes?: number
  readonly maxFiles?: number
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly extraSecrets?: ReadonlyArray<string>
}

export interface QueryFilter {
  readonly sessionID?: string
  readonly runID?: string
  readonly taskID?: string
  readonly stepID?: string
  readonly workspaceID?: string
  readonly tool?: string
  readonly passed?: boolean
  readonly failureClass?: FailureClass
}

export interface TaskDiagnosis {
  readonly taskID: string
  readonly found: boolean
  readonly totalSteps: number
  readonly passedSteps: number
  readonly failedSteps: number
  readonly failureClasses: Readonly<Record<string, number>>
  readonly firstFailure?: StepRecord
  readonly lastFailure?: StepRecord
  readonly totalDurationMs: number
  readonly totalTokens: number
  readonly totalCostUsd: number
  readonly summary: string
}

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi
const URL_CREDS_PATTERN = /([a-z][a-z0-9+.-]{0,30}:\/\/)([^:\s/@]+):([^@\s/]+)@/gi

/** Scrubs secrets from a string using the env redactor, standard key patterns, bearer tokens and extra values (`G8`). */
export const redactText = (
  text: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  extraSecrets: ReadonlyArray<string> = [],
): string => {
  const base = OrchestrationGuard.redactor(env).redact(text)
  const extraCleaned = [...extraSecrets]
    .filter((secret) => secret.length >= 4)
    .toSorted((a, b) => b.length - a.length)
    .reduce((current, secret) => current.split(secret).join("{{SECRET_REDACTED}}"), base)
  return extraCleaned
    .replace(BEARER_PATTERN, "Bearer {{SECRET_REDACTED}}")
    .replace(URL_CREDS_PATTERN, "$1{{SECRET_REDACTED}}@")
}

/** Returns a copy of a step record with every textual field redacted before writing. */
export const redactRecord = (
  record: StepRecord,
  env: Readonly<Record<string, string | undefined>> = process.env,
  extraSecrets: ReadonlyArray<string> = [],
): StepRecord => {
  const clean = (value: string) => redactText(value, env, extraSecrets)
  return {
    at: record.at,
    sessionID: clean(record.sessionID),
    ...(record.runID !== undefined ? { runID: clean(record.runID) } : {}),
    taskID: clean(record.taskID),
    stepID: clean(record.stepID),
    ...(record.workspaceID !== undefined ? { workspaceID: clean(record.workspaceID) } : {}),
    tool: clean(record.tool),
    ...(record.action !== undefined ? { action: clean(record.action) } : {}),
    ...(record.expected !== undefined ? { expected: clean(record.expected) } : {}),
    ...(record.observed !== undefined ? { observed: clean(record.observed) } : {}),
    passed: record.passed,
    ...(record.failureClass !== undefined ? { failureClass: record.failureClass } : {}),
    durationMs: record.durationMs,
    ...(record.tokens !== undefined ? { tokens: record.tokens } : {}),
    ...(record.costUsd !== undefined ? { costUsd: record.costUsd } : {}),
    ...(record.evidenceFrames !== undefined ? { evidenceFrames: record.evidenceFrames.map(clean) } : {}),
    ...(record.error !== undefined ? { error: clean(record.error) } : {}),
    ...(record.taskType !== undefined ? { taskType: clean(record.taskType) } : {}),
    ...(record.layer !== undefined ? { layer: record.layer } : {}),
  }
}

const rotateIfNeeded = async (file: string, incomingBytes: number, maxBytes: number, maxFiles: number) => {
  if (maxBytes <= 0) return
  const info = await stat(file).catch(() => undefined)
  if (!info || info.size + incomingBytes <= maxBytes) return
  const keep = Math.max(1, maxFiles)
  await rm(`${file}.${keep}`, { force: true }).catch(() => {})
  for (let index = keep - 1; index >= 1; index -= 1) {
    await rename(`${file}.${index}`, `${file}.${index + 1}`).catch(() => {})
  }
  await rename(file, `${file}.1`).catch(() => {})
}

const canonicalPayload = (record: StepRecord): string => {
  const withoutHash = Object.fromEntries(
    Object.entries(record)
      .filter(([key, value]) => key !== "hash" && value !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
  return JSON.stringify(withoutHash)
}

/** Computes the SHA-256 digest of a step record linked to `prevHash` (`G12`). */
export const computeHash = (record: StepRecord): string =>
  createHash("sha256").update(canonicalPayload(record)).digest("hex")

const readLastRecord = async (file: string, maxFiles: number): Promise<StepRecord | undefined> => {
  const candidates = [file, ...Array.from({ length: Math.max(0, maxFiles) }, (_, index) => `${file}.${index + 1}`)]
  for (const candidate of candidates) {
    const text = await readFile(candidate, "utf8").catch(() => "")
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const decoded = decodeRecord(lines[i]!)
      if (Option.isSome(decoded)) return decoded.value
    }
  }
  return undefined
}

/** Appends one redacted, hash-chained JSON line to the audit log, rotating by byte size when needed (`F9`, `G12`). */
export const append = (
  record: StepRecord,
  options: AppendOptions & { readonly file?: string } = {},
): Effect.Effect<StepRecord> =>
  Effect.promise(async () => {
    const file = options.file ?? defaultLogFile()
    const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
    const clean = redactRecord(record, options.env ?? process.env, options.extraSecrets ?? [])
    await mkdir(path.dirname(file), { recursive: true })
    // Two actions at once both linked to the same entry, and the log then looked as if someone had changed it.
    return Flock.withLock(file, async () => {
      const previous = await readLastRecord(file, maxFiles)
      const seq = previous?.seq !== undefined ? previous.seq + 1 : 1
      const prevHash = previous?.hash ?? GENESIS_HASH
      const withLink: StepRecord = { ...clean, seq, prevHash }
      const chained: StepRecord = { ...withLink, hash: computeHash(withLink) }
      const line = `${JSON.stringify(chained)}\n`
      await rotateIfNeeded(file, Buffer.byteLength(line, "utf8"), options.maxBytes ?? DEFAULT_MAX_BYTES, maxFiles)
      await appendFile(file, line, { encoding: "utf8", mode: 0o600 })
      return chained
    }, { dir: path.join(path.dirname(file), "locks") })
  })

export interface ChainVerification {
  readonly ok: boolean
  readonly checkedEntries: number
  /** Entries two actions wrote at the same moment, each after the same one before: whole, only side by side. */
  readonly sideBySide?: number
  readonly brokenAtIndex?: number
  readonly brokenStepID?: string
  readonly reason?: string
}

/**
 * Verifies the SHA-256 hash chain across rotated log files and the active log (`G12`).
 * Editing, deleting, reordering, or corrupting any past line fails verification and identifies the first break.
 */
export const verifyChain = (
  file = defaultLogFile(),
  maxFiles = DEFAULT_MAX_FILES,
): Effect.Effect<ChainVerification> =>
  Effect.promise(async () => {
    const files = [
      ...Array.from({ length: Math.max(0, maxFiles) }, (_, index) => `${file}.${maxFiles - index}`),
      file,
    ]
    const rawLines: string[] = []
    for (const candidate of files) {
      const text = await readFile(candidate, "utf8").catch(() => "")
      for (const line of text.split("\n")) {
        const trimmed = line.trim()
        if (trimmed) rawLines.push(trimmed)
      }
    }
    let expectedPrevHash: string | undefined
    let expectedSeq: number | undefined
    let sideBySide = 0
    const earlier = new Map<string, number>([[GENESIS_HASH, 0]])
    for (let index = 0; index < rawLines.length; index += 1) {
      const decoded = decodeRecord(rawLines[index]!)
      if (Option.isNone(decoded)) {
        return { ok: false, checkedEntries: index, brokenAtIndex: index, reason: `Malformed JSON record at line ${index + 1}` }
      }
      const entry = decoded.value
      if (entry.hash === undefined || entry.prevHash === undefined || entry.seq === undefined) {
        return {
          ok: false,
          checkedEntries: index,
          brokenAtIndex: index,
          brokenStepID: entry.stepID,
          reason: `Missing hash chain metadata at index ${index}`,
        }
      }
      const computed = computeHash(entry)
      if (computed !== entry.hash) {
        return {
          ok: false,
          checkedEntries: index,
          brokenAtIndex: index,
          brokenStepID: entry.stepID,
          reason: `Hash mismatch at index ${index} (step=${entry.stepID}): record was altered`,
        }
      }
      if (index === 0) {
        // When rotated files older than maxFiles have dropped off, the first retained entry may have seq > 1;
        // if seq === 1, its prevHash MUST be GENESIS_HASH.
        if (entry.seq === 1 && entry.prevHash !== GENESIS_HASH) {
          return {
            ok: false,
            checkedEntries: index,
            brokenAtIndex: index,
            brokenStepID: entry.stepID,
            reason: `Genesis entry prevHash mismatch at index 0`,
          }
        }
      } else {
        const parent = earlier.get(entry.prevHash)
        if (entry.prevHash !== expectedPrevHash && parent !== undefined && entry.seq === parent + 1) sideBySide++
        else if (entry.prevHash !== expectedPrevHash) {
          return {
            ok: false,
            checkedEntries: index,
            brokenAtIndex: index,
            brokenStepID: entry.stepID,
            reason: `Chain link broken at index ${index} (step=${entry.stepID}): prevHash does not match previous entry`,
          }
        } else if (expectedSeq !== undefined && entry.seq !== expectedSeq) {
          return {
            ok: false,
            checkedEntries: index,
            brokenAtIndex: index,
            brokenStepID: entry.stepID,
            reason: `Sequence gap at index ${index} (expected seq=${expectedSeq}, got ${entry.seq})`,
          }
        }
      }
      earlier.set(entry.hash, entry.seq)
      expectedPrevHash = entry.hash
      expectedSeq = entry.seq + 1
    }
    return { ok: true, checkedEntries: rawLines.length, ...(sideBySide > 0 ? { sideBySide } : {}) }
  })

const parseLines = (text: string): ReadonlyArray<StepRecord> =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const decoded = decodeRecord(line)
      return Option.isSome(decoded) ? [decoded.value] : []
    })

/** Reads all step records across rotated log files (`.N` oldest -> active file newest). */
export const readAll = (
  file = defaultLogFile(),
  maxFiles = DEFAULT_MAX_FILES,
): Effect.Effect<ReadonlyArray<StepRecord>> =>
  Effect.promise(async () => {
    const files = [
      ...Array.from({ length: Math.max(0, maxFiles) }, (_, index) => `${file}.${maxFiles - index}`),
      file,
    ]
    const chunks = await Promise.all(files.map((candidate) => readFile(candidate, "utf8").catch(() => "")))
    return chunks.flatMap(parseLines)
  })

/** Searches audit records matching all specified filter fields (`F9`). */
export const query = (
  filter: QueryFilter,
  options: { readonly file?: string; readonly maxFiles?: number } = {},
): Effect.Effect<ReadonlyArray<StepRecord>> =>
  readAll(options.file ?? defaultLogFile(), options.maxFiles ?? DEFAULT_MAX_FILES).pipe(
    Effect.map((records) =>
      records.filter((record) => {
        if (filter.sessionID !== undefined && record.sessionID !== filter.sessionID) return false
        if (filter.runID !== undefined && record.runID !== filter.runID) return false
        if (filter.taskID !== undefined && record.taskID !== filter.taskID) return false
        if (filter.stepID !== undefined && record.stepID !== filter.stepID) return false
        if (filter.workspaceID !== undefined && record.workspaceID !== filter.workspaceID) return false
        if (filter.tool !== undefined && record.tool !== filter.tool) return false
        if (filter.passed !== undefined && record.passed !== filter.passed) return false
        if (filter.failureClass !== undefined && record.failureClass !== filter.failureClass) return false
        return true
      }),
    ),
  )

/** Produces a self-contained diagnosis of any task solely from its structured audit log (`F9`). */
export const diagnoseTask = (
  taskID: string,
  options: { readonly file?: string; readonly maxFiles?: number } = {},
): Effect.Effect<TaskDiagnosis> =>
  query({ taskID }, options).pipe(
    Effect.map((records) => {
      if (records.length === 0) {
        return {
          taskID,
          found: false,
          totalSteps: 0,
          passedSteps: 0,
          failedSteps: 0,
          failureClasses: {},
          totalDurationMs: 0,
          totalTokens: 0,
          totalCostUsd: 0,
          summary: `No audit entries found for task ${taskID}.`,
        }
      }
      const failures = records.filter((record) => !record.passed)
      const failureClasses = failures.reduce<Record<string, number>>((acc, record) => {
        const key = record.failureClass ?? "error"
        return { ...acc, [key]: (acc[key] ?? 0) + 1 }
      }, {})
      const totalDurationMs = records.reduce((sum, record) => sum + record.durationMs, 0)
      const totalTokens = records.reduce((sum, record) => sum + (record.tokens ?? 0), 0)
      const totalCostUsd = records.reduce((sum, record) => sum + (record.costUsd ?? 0), 0)
      const firstFailure = failures[0]
      const lastFailure = failures[failures.length - 1]
      const summary =
        failures.length === 0
          ? `Task ${taskID}: ${records.length} steps passed in ${totalDurationMs}ms ($${totalCostUsd.toFixed(4)}).`
          : `Task ${taskID}: ${failures.length}/${records.length} steps failed. Last failure at ${lastFailure?.stepID} (${lastFailure?.tool}, class=${lastFailure?.failureClass ?? "error"}): expected "${lastFailure?.expected ?? "n/a"}", observed "${lastFailure?.observed ?? lastFailure?.error ?? "n/a"}".`
      return {
        taskID,
        found: true,
        totalSteps: records.length,
        passedSteps: records.length - failures.length,
        failedSteps: failures.length,
        failureClasses,
        ...(firstFailure ? { firstFailure } : {}),
        ...(lastFailure ? { lastFailure } : {}),
        totalDurationMs,
        totalTokens,
        totalCostUsd,
        summary,
      }
    }),
  )

// ---- local telemetry derived from structured audit logs (`I7`) -------------------------------------------------------

export interface TaskTypeMetrics {
  readonly taskType: string
  readonly totalTasks: number
  readonly passedTasks: number
  readonly successRate: number
  readonly avgSteps: number
  readonly avgCostUsd: number
  readonly totalCostUsd: number
  readonly totalSteps: number
  readonly layerCounts: Readonly<Record<string, number>>
}

export interface LocalTelemetry {
  readonly totalRecords: number
  readonly totalTasks: number
  readonly overallSuccessRate: number
  readonly totalCostUsd: number
  readonly byTaskType: ReadonlyArray<TaskTypeMetrics>
  /** Task types sorted ascending by success rate so weak categories surface immediately (`I7`). */
  readonly weakestTaskTypes: ReadonlyArray<TaskTypeMetrics>
  readonly layerCounts: Readonly<Record<string, number>>
}

const inferTaskType = (records: ReadonlyArray<StepRecord>): string => {
  const explicit = records.find((r) => r.taskType)?.taskType
  if (explicit) return explicit
  const firstTool = records[0]?.tool ?? "general"
  return firstTool.startsWith("laptop_") ? firstTool.slice("laptop_".length) : firstTool
}

/** Computes pure local telemetry from structured `F9` audit records (nothing ever leaves the machine) (`I7`). */
export const summarizeTelemetry = (records: ReadonlyArray<StepRecord>): LocalTelemetry => {
  const byTask = new Map<string, StepRecord[]>()
  const globalLayers: Record<string, number> = {}
  for (const record of records) {
    const bucket = byTask.get(record.taskID) ?? []
    bucket.push(record)
    byTask.set(record.taskID, bucket)
    if (record.layer) globalLayers[record.layer] = (globalLayers[record.layer] ?? 0) + 1
  }

  const grouped = new Map<
    string,
    { tasks: number; passed: number; steps: number; cost: number; layers: Record<string, number> }
  >()
  let totalPassedTasks = 0
  let totalCostUsd = 0

  for (const [, taskRecords] of byTask) {
    const taskType = inferTaskType(taskRecords)
    const entry = grouped.get(taskType) ?? { tasks: 0, passed: 0, steps: 0, cost: 0, layers: {} }
    const taskPassed = taskRecords.every((r) => r.passed)
    const taskCost = taskRecords.reduce((sum, r) => sum + (r.costUsd ?? 0), 0)
    entry.tasks += 1
    if (taskPassed) {
      entry.passed += 1
      totalPassedTasks += 1
    }
    entry.steps += taskRecords.length
    entry.cost += taskCost
    totalCostUsd += taskCost
    for (const r of taskRecords) {
      if (r.layer) entry.layers[r.layer] = (entry.layers[r.layer] ?? 0) + 1
    }
    grouped.set(taskType, entry)
  }

  const byTaskType: TaskTypeMetrics[] = [...grouped.entries()]
    .map(([taskType, g]) => ({
      taskType,
      totalTasks: g.tasks,
      passedTasks: g.passed,
      successRate: g.tasks > 0 ? g.passed / g.tasks : 0,
      avgSteps: g.tasks > 0 ? g.steps / g.tasks : 0,
      avgCostUsd: g.tasks > 0 ? g.cost / g.tasks : 0,
      totalCostUsd: g.cost,
      totalSteps: g.steps,
      layerCounts: g.layers,
    }))
    .toSorted((a, b) => a.taskType.localeCompare(b.taskType))

  const weakestTaskTypes = [...byTaskType].toSorted(
    (a, b) => a.successRate - b.successRate || b.avgSteps - a.avgSteps || a.taskType.localeCompare(b.taskType),
  )

  return {
    totalRecords: records.length,
    totalTasks: byTask.size,
    overallSuccessRate: byTask.size > 0 ? totalPassedTasks / byTask.size : 1,
    totalCostUsd,
    byTaskType,
    weakestTaskTypes,
    layerCounts: globalLayers,
  }
}

/** Reads the local audit log and derives per-task-type success, steps, cost, and weak spots (`I7`). */
export const computeTelemetry = (
  options: { readonly file?: string; readonly maxFiles?: number } = {},
): Effect.Effect<LocalTelemetry> =>
  readAll(options.file ?? defaultLogFile(), options.maxFiles ?? DEFAULT_MAX_FILES).pipe(Effect.map(summarizeTelemetry))
