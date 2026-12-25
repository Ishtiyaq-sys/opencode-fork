export * as LaptopMacro from "./macro.js"

import path from "path"
import { Effect, Option, Schema } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import { OrchestrationHome } from "../home.js"

/** One recorded laptop action (`H4.4.1`). */
export interface Step {
  readonly tool: string
  readonly input: unknown
}

export interface TraceEntry extends Step {
  readonly ok: boolean
}

export const MacroStats = Schema.Struct({
  runs: Schema.Int,
  successes: Schema.Int,
  failures: Schema.Int,
  consecutiveFailures: Schema.Int,
  lastRunAt: Schema.optionalKey(Schema.String),
  retiredReason: Schema.optionalKey(Schema.String),
})
export type MacroStats = typeof MacroStats.Type

export const Macro = Schema.Struct({
  name: Schema.String,
  steps: Schema.Array(Schema.Struct({ tool: Schema.String, input: Schema.Unknown })),
  /** Defaults for `{{name}}` placeholders in the steps; a skill learned from a demonstration is generalised this way. */
  params: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** Placeholders that must be given at replay and are never stored (passwords typed in a demonstration). */
  secrets: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Monotonic macro revision (`E3`). Defaults to 1. */
  version: Schema.optionalKey(Schema.Int),
  /** Tool schema version active when this macro was recorded (`J2`). Defaults to `"1.0"`. */
  schemaVersion: Schema.optionalKey(Schema.String),
  /** Unreliable macros are automatically retired (`I3`, `E3`). Defaults to `"active"`. */
  status: Schema.optionalKey(Schema.Literals(["active", "retired"])),
  /** Reliability counters for automatic retirement (`I3`, `E3`). */
  stats: Schema.optionalKey(MacroStats),
}).annotate({ identifier: "LaptopMacro.Macro" })
export type Macro = typeof Macro.Type

const decodeMacro = Schema.decodeUnknownOption(Schema.fromJsonString(Macro))

/** Tools whose calls only observe; a macro keeps the actions and drops the looking (`H4.4.2`). */
const OBSERVATIONS: ReadonlySet<string> = new Set([
  ...["laptop_screen", "laptop_verify", "laptop_find", "laptop_doctor", "laptop_recall", "read", "glob", "grep"],
  // Bookkeeping of the session that recorded it; a replay has no way to run these.
  ...["laptop_macro", "laptop_plan", "laptop_task", "laptop_memory", "laptop_trigger", "laptop_gateway"],
])
const readsSystem = (input: { readonly action?: string; readonly level?: number } | undefined) =>
  ["windows", "desktops", "clipboard_read"].includes(String(input?.action)) || (input?.action === "volume" && input.level === undefined)
const isObservation = (step: Step) =>
  OBSERVATIONS.has(step.tool) ||
  (step.tool === "laptop_browser" && (step.input as { action?: string } | undefined)?.action === "snapshot") ||
  (step.tool === "laptop_desktop" && ["apps", "tree", "snapshot", "expand", "value"].includes(String((step.input as { action?: string })?.action))) ||
  (step.tool === "laptop_system" && readsSystem(step.input as { action?: string; level?: number } | undefined))

/** Compiles a session's trace into a deterministic macro: successful actions only, in order. */
export const compile = (name: string, trace: ReadonlyArray<TraceEntry>): Macro => ({
  name,
  steps: trace
    .filter((entry) => entry.ok && !isObservation(entry))
    .map((entry) => ({ tool: entry.tool, input: entry.input })),
})

const PLACEHOLDER = /\{\{([a-z0-9_]+)\}\}/g

/** Every `{{name}}` in a step input, deep. */
export const placeholders = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [...value.matchAll(PLACEHOLDER)].flatMap((match) => (match[1] ? [match[1]] : []))
    : Array.isArray(value)
      ? value.flatMap(placeholders)
      : typeof value === "object" && value !== null
        ? Object.values(value).flatMap(placeholders)
        : []

/** Fills placeholders from `values`; a placeholder with no value is left as written so the caller can report it. */
export const substitute = (value: unknown, values: Readonly<Record<string, string>>): unknown =>
  typeof value === "string"
    ? value.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole)
    : Array.isArray(value)
      ? value.map((item) => substitute(item, values))
      : typeof value === "object" && value !== null
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, values)]))
        : value

/** Placeholders a replay still lacks a value for. */
export const missing = (macro: Macro, values: Readonly<Record<string, string>> = {}) => {
  const given = { ...macro.params, ...values }
  return [...new Set(macro.steps.flatMap((step) => placeholders(step.input)))].filter((name) => given[name] === undefined)
}

/**
 * Replays a macro through deterministic executors, one step at a time, with no model call (`H4.4`, `J2`).
 * Optional `normalize` upgrades deprecated legacy tool names/fields so macros recorded months ago still replay.
 */
export const replay = <E>(
  macro: Macro,
  executors: Readonly<Record<string, (input: unknown) => Effect.Effect<unknown, E>>>,
  values: Readonly<Record<string, string>> = {},
  options: { readonly normalize?: (tool: string, input: unknown) => { readonly tool: string; readonly input: unknown } } = {},
) =>
  Effect.gen(function* () {
    const absent = missing(macro, values)
    if (absent.length > 0) return yield* Effect.fail({ step: 0, message: `Missing value for ${absent.map((name) => `{{${name}}}`).join(", ")}` } as const)
    const given = { ...macro.params, ...values }
    return yield* Effect.forEach(macro.steps, (step, index) => {
      const resolved = substitute(step.input, given)
      const normalized = options.normalize ? options.normalize(step.tool, resolved) : { tool: step.tool, input: resolved }
      const run = executors[normalized.tool]
      if (!run) return Effect.fail({ step: index, message: `No executor for ${normalized.tool}` } as const)
      return run(normalized.input).pipe(Effect.mapError((error) => ({ step: index, message: String(error) }) as const))
    })
  })

/** The skill registry (`H4.4.3`): macros saved by name under the harness home. */
export const home = OrchestrationHome.dir

const macroFile = (name: string) => path.join(home(), "macros", `${name.replace(/[^\w.-]+/g, "_")}.json`)

export const save = (macro: Macro) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    yield* fs.writeWithDirs(macroFile(macro.name), `${JSON.stringify(macro, null, 2)}\n`)
    return macroFile(macro.name)
  })

export const load = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const text = yield* fs.readFileStringSafe(macroFile(name))
    return text === undefined ? undefined : Option.getOrUndefined(decodeMacro(text))
  })

export const list = () =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const dir = path.join(home(), "macros")
    if (!(yield* fs.isDir(dir))) return []
    return (yield* fs.readDirectory(dir))
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -5))
      .toSorted()
  })

// ---- review, parameterize, reliability tracking & self-healing replay (`I3`, `E3`) -----------------------------------

/** Produces a human-reviewable summary of a macro draft before saving (`I3`). */
export const reviewDraft = (macro: Macro) => ({
  name: macro.name,
  version: macro.version ?? 1,
  status: macro.status ?? "active",
  stepCount: macro.steps.length,
  placeholders: [...new Set(macro.steps.flatMap((step) => placeholders(step.input)))],
  defaults: macro.params ?? {},
  secrets: macro.secrets ?? [],
  steps: macro.steps.map((step, index) => ({
    index,
    tool: step.tool,
    summary: JSON.stringify(step.input).slice(0, 140),
  })),
})

/** Edits or replaces one step in a macro draft and bumps its version (`I3`, `E3`). */
export const editStep = (macro: Macro, index: number, replacement: Step): Macro => ({
  ...macro,
  version: (macro.version ?? 1) + 1,
  steps: macro.steps.map((step, i) => (i === index ? replacement : step)),
})

const replaceLiteral = (value: unknown, literal: string, token: string): unknown =>
  typeof value === "string"
    ? value.split(literal).join(token)
    : Array.isArray(value)
      ? value.map((item) => replaceLiteral(item, literal, token))
      : typeof value === "object" && value !== null
        ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaceLiteral(v, literal, token)]))
        : value

/** Parameterizes concrete literal values across macro steps into `{{param}}` placeholders (`I3`). */
export const parameterize = (
  macro: Macro,
  mapping: Readonly<Record<string, { readonly literal: string; readonly defaultValue?: string; readonly secret?: boolean }>>,
): Macro => {
  let steps = macro.steps
  const params: Record<string, string> = { ...(macro.params ?? {}) }
  const secrets = new Set(macro.secrets ?? [])
  for (const [param, spec] of Object.entries(mapping)) {
    const clean = param.toLowerCase().replace(/[^a-z0-9_]+/g, "_")
    if (!clean || !spec.literal) continue
    steps = steps.map((step) => ({ ...step, input: replaceLiteral(step.input, spec.literal, `{{${clean}}}`) }))
    if (spec.secret) {
      secrets.add(clean)
      delete params[clean]
    } else if (spec.defaultValue !== undefined) {
      params[clean] = spec.defaultValue
    } else {
      params[clean] = spec.literal
    }
  }
  return {
    ...macro,
    steps,
    params,
    ...(secrets.size > 0 ? { secrets: [...secrets] } : {}),
  }
}

/** Updates reliability counters and retires macros that repeatedly fail (`I3`, `E3`). */
export const recordRun = (
  macro: Macro,
  passed: boolean,
  options: { readonly retireAfterConsecutiveFailures?: number; readonly minSuccessRate?: number; readonly now?: string } = {},
): Macro => {
  const prev = macro.stats ?? { runs: 0, successes: 0, failures: 0, consecutiveFailures: 0 }
  const runs = prev.runs + 1
  const successes = prev.successes + (passed ? 1 : 0)
  const failures = prev.failures + (passed ? 0 : 1)
  const consecutiveFailures = passed ? 0 : prev.consecutiveFailures + 1
  const maxConsecutive = options.retireAfterConsecutiveFailures ?? 3
  const minRate = options.minSuccessRate ?? 0.5
  const rate = successes / runs
  const shouldRetire =
    !passed && (consecutiveFailures >= maxConsecutive || (runs >= 4 && rate < minRate))
  const retiredReason = shouldRetire
    ? consecutiveFailures >= maxConsecutive
      ? `Retired after ${consecutiveFailures} consecutive failures`
      : `Retired after success rate dropped to ${Math.round(rate * 100)}% over ${runs} runs`
    : prev.retiredReason
  return {
    ...macro,
    status: shouldRetire ? "retired" : (macro.status ?? "active"),
    stats: {
      runs,
      successes,
      failures,
      consecutiveFailures,
      lastRunAt: options.now ?? new Date().toISOString(),
      ...(retiredReason ? { retiredReason } : {}),
    },
  }
}

export interface HealAttempt {
  readonly stepIndex: number
  readonly step: Step
  readonly resolvedInput: unknown
  readonly error: string
}

export interface HealResult {
  readonly output: unknown
  readonly repairedStep?: Step
  readonly note?: string
}

export interface SelfHealReport {
  readonly outputs: ReadonlyArray<unknown>
  readonly modelCalls: number
  readonly healedSteps: ReadonlyArray<{ readonly index: number; readonly original: Step; readonly repaired: Step; readonly note?: string }>
  readonly proposedMacro?: Macro
  readonly updatedMacro: Macro
}

/**
 * Self-healing macro replay (`E3`):
 * - Happy path: executes all steps deterministically with **0 model calls**.
 * - On step failure: calls `healStep` for **that step only**, continues deterministic replay for the rest,
 *   proposes a versioned repaired macro (`version + 1`), and updates reliability/retirement stats.
 */
export const replayWithHeal = <E>(
  macro: Macro,
  executors: Readonly<Record<string, (input: unknown) => Effect.Effect<unknown, E>>>,
  options: {
    readonly values?: Readonly<Record<string, string>>
    readonly healStep?: (attempt: HealAttempt) => Effect.Effect<HealResult, { readonly message: string }>
    readonly retireAfterConsecutiveFailures?: number
  } = {},
): Effect.Effect<SelfHealReport, { readonly step: number; readonly message: string; readonly updatedMacro: Macro }> =>
  Effect.gen(function* () {
    if (macro.status === "retired") {
      return yield* Effect.fail({
        step: 0,
        message: `Macro "${macro.name}" is retired (${macro.stats?.retiredReason ?? "unreliable"}); repair or re-record before replaying`,
        updatedMacro: macro,
      })
    }
    const values = options.values ?? {}
    const absent = missing(macro, values)
    if (absent.length > 0) {
      return yield* Effect.fail({
        step: 0,
        message: `Missing value for ${absent.map((name) => `{{${name}}}`).join(", ")}`,
        updatedMacro: macro,
      })
    }
    const given = { ...macro.params, ...values }
    const outputs: unknown[] = []
    const healedSteps: Array<{ readonly index: number; readonly original: Step; readonly repaired: Step; readonly note?: string }> = []
    let modelCalls = 0
    let candidate = macro

    for (let index = 0; index < macro.steps.length; index++) {
      const step = macro.steps[index]!
      const run = executors[step.tool]
      if (!run) {
        const updatedMacro = recordRun(macro, false, { retireAfterConsecutiveFailures: options.retireAfterConsecutiveFailures })
        return yield* Effect.fail({ step: index, message: `No executor for ${step.tool}`, updatedMacro })
      }
      const resolvedInput = substitute(step.input, given)
      const outcome = yield* run(resolvedInput).pipe(
        Effect.map((value) => ({ ok: true as const, value })),
        Effect.catch((error) => Effect.succeed({ ok: false as const, error: String(error) })),
      )
      if (outcome.ok) {
        outputs.push(outcome.value)
        continue
      }
      if (!options.healStep) {
        const updatedMacro = recordRun(macro, false, { retireAfterConsecutiveFailures: options.retireAfterConsecutiveFailures })
        return yield* Effect.fail({ step: index, message: outcome.error, updatedMacro })
      }
      modelCalls += 1
      const healed = yield* options.healStep({ stepIndex: index, step, resolvedInput, error: outcome.error }).pipe(
        Effect.map((res) => ({ ok: true as const, res })),
        Effect.catch((err) => Effect.succeed({ ok: false as const, error: err.message })),
      )
      if (!healed.ok) {
        const updatedMacro = recordRun(macro, false, { retireAfterConsecutiveFailures: options.retireAfterConsecutiveFailures })
        return yield* Effect.fail({ step: index, message: `Step ${index + 1} failed and self-heal failed: ${healed.error}`, updatedMacro })
      }
      outputs.push(healed.res.output)
      if (healed.res.repairedStep) {
        healedSteps.push({
          index,
          original: step,
          repaired: healed.res.repairedStep,
          ...(healed.res.note ? { note: healed.res.note } : {}),
        })
        candidate = editStep(candidate, index, healed.res.repairedStep)
      }
    }

    const updatedMacro = recordRun(macro, true, { retireAfterConsecutiveFailures: options.retireAfterConsecutiveFailures })
    const proposedMacro =
      healedSteps.length > 0
        ? {
            ...candidate,
            version: (macro.version ?? 1) + 1,
            stats: updatedMacro.stats,
          }
        : undefined

    return {
      outputs,
      modelCalls,
      healedSteps,
      ...(proposedMacro ? { proposedMacro } : {}),
      updatedMacro,
    }
  })
