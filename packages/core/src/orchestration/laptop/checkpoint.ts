export * as LaptopCheckpoint from "./checkpoint.js"

import { createHash } from "crypto"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "fs"
import path from "path"
import { Option, Schema } from "effect"
import { LaptopMacro } from "./macro.js"

/**
 * Per-Session laptop checkpoint (`F1`) and side-effect ledger (`E6`). Session history is already durable and each step
 * reloads it, so this file holds only what lives outside the history: the plan the model wrote, the workspace the
 * Session acts in (its record keeps the snapshot), the step counter, the budget usage, and every risky side effect's start and result.
 * One JSON file per Session, written atomically (temp file + rename) with synchronous calls, so concurrent tool calls in
 * one process never interleave a read and a write.
 */

const PlanStep = Schema.Struct({
  id: Schema.String,
  goal: Schema.String,
  expectedResult: Schema.String,
  maxAttempts: Schema.Number,
  attempts: Schema.Number,
  status: Schema.Literals(["pending", "in_progress", "completed", "failed", "skipped"]),
  layer: Schema.optional(Schema.Literals(["L1", "L1.5", "L2", "L3"])),
  lastObserved: Schema.optional(Schema.String),
})

const Plan = Schema.Struct({
  id: Schema.String,
  task: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  steps: Schema.Array(PlanStep),
})

const BudgetUsage = Schema.Struct({
  startedAt: Schema.Number,
  elapsedMs: Schema.Number,
  steps: Schema.Number,
  tokens: Schema.Number,
  costUsd: Schema.Number,
  consecutiveFailures: Schema.Number,
})

export const SideEffect = Schema.Struct({
  key: Schema.String,
  tool: Schema.String,
  summary: Schema.String,
  status: Schema.Literals(["started", "done", "failed"]),
  startedAt: Schema.Number,
  endedAt: Schema.optional(Schema.Number),
})
export type SideEffect = typeof SideEffect.Type

export const Checkpoint = Schema.Struct({
  sessionID: Schema.String,
  updatedAt: Schema.Number,
  plan: Schema.optional(Plan),
  workspaceId: Schema.optional(Schema.String),
  stepCount: Schema.Number,
  budget: Schema.optional(BudgetUsage),
  effects: Schema.Array(SideEffect),
})
export type Checkpoint = typeof Checkpoint.Type

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Checkpoint))

export const root = () => path.join(LaptopMacro.home(), "checkpoints")

const file = (sessionID: string, dir: string) => path.join(dir, `${sessionID.replace(/[^\w.-]+/g, "_")}.json`)

export const empty = (sessionID: string): Checkpoint => ({ sessionID, updatedAt: Date.now(), stepCount: 0, effects: [] })

/** The Session's checkpoint, or undefined when none exists or the file is unreadable. */
export const read = (sessionID: string, dir = root()): Checkpoint | undefined => {
  const text = (() => {
    try {
      return readFileSync(file(sessionID, dir), "utf8")
    } catch {
      return undefined
    }
  })()
  if (text === undefined) return undefined
  return Option.getOrUndefined(decode(text))
}

/** Applies `change` to the current checkpoint and writes the result atomically. */
export const update = (sessionID: string, change: (current: Checkpoint) => Checkpoint, dir = root()): Checkpoint => {
  const next = { ...change(read(sessionID, dir) ?? empty(sessionID)), sessionID, updatedAt: Date.now() }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const target = file(sessionID, dir)
  const temp = `${target}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(next), { mode: 0o600 })
  renameSync(temp, target)
  return next
}

/** A stable key for one side-effecting call: the same tool with the same input in the same Session. */
export const effectKey = (sessionID: string, tool: string, input: unknown) =>
  createHash("sha256").update(JSON.stringify([sessionID, tool, canonical(input)])).digest("hex").slice(0, 32)

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter((entry) => entry[1] !== undefined)
        .toSorted((a, b) => a[0].localeCompare(b[0]))
        .map((entry) => [entry[0], canonical(entry[1])]),
    )
  return value
}

/**
 * What the owner must hear before a risky side effect runs (`E6`): an identical one that already completed, and any
 * that started without a recorded result (a crash between the action and its record), which may already have happened.
 */
export const effectWarnings = (checkpoint: Checkpoint | undefined, key: string): ReadonlyArray<string> => {
  if (!checkpoint) return []
  const at = (time: number) => new Date(time).toISOString()
  const same = checkpoint.effects.find((item) => item.key === key && item.status === "done")
  const unknown = checkpoint.effects.filter((item) => item.status === "started")
  return [
    ...(same ? [`This exact action already completed at ${at(same.endedAt ?? same.startedAt)} (${same.summary}).`] : []),
    ...unknown.map(
      (item) =>
        `${item.summary} via ${item.tool} started at ${at(item.startedAt)} but its result was never recorded; it may already have happened.`,
    ),
  ]
}

/** Records that a side effect is about to run; written before the action so a crash leaves it as `started`. */
export const beginEffect = (sessionID: string, item: { key: string; tool: string; summary: string }, dir = root()) =>
  update(
    sessionID,
    (current) => ({
      ...current,
      // A fresh start supersedes an earlier unresolved one for the same key: the owner was warned and chose to go on.
      effects: [
        ...current.effects.filter((effect) => !(effect.key === item.key && effect.status === "started")),
        { ...item, status: "started" as const, startedAt: Date.now() },
      ],
    }),
    dir,
  )

/** Records the result of the latest started side effect with this key; a no-op for keys that were never begun. */
export const endEffect = (sessionID: string, key: string, status: "done" | "failed", dir = root()) => {
  const current = read(sessionID, dir)
  if (!current?.effects.some((item) => item.key === key && item.status === "started")) return current
  return update(
    sessionID,
    (checkpoint) => ({
      ...checkpoint,
      effects: checkpoint.effects.map((item) =>
        item.key === key && item.status === "started" ? { ...item, status, endedAt: Date.now() } : item,
      ),
    }),
    dir,
  )
}
