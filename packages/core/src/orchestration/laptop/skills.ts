export * as LaptopSkills from "./skills.js"

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs"
import path from "path"
import { LaptopAudit } from "./audit.js"
import { LaptopMacro } from "./macro.js"

/**
 * Macro-to-draft-skill publisher (`I3`, aligned with harness skill pool `P1` / `X18`):
 * Learned desktop macros enter the local skill pool as **drafts** (`status: draft`, `admitted: false`) awaiting
 * explicit owner admission (`/admit`). Retired macros cannot be admitted until repaired.
 */

export interface SkillDraftRecord {
  readonly name: string
  readonly status: "draft" | "admitted"
  readonly version: number
  readonly skillFile: string
  readonly macroName: string
  readonly placeholders: ReadonlyArray<string>
}

const safeName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "skill"

export const skillsRoot = (rootDir = path.join(LaptopMacro.home(), "skills")) => rootDir

export const draftSkillFile = (name: string, rootDir?: string) =>
  path.join(skillsRoot(rootDir), "drafts", safeName(name), "SKILL.md")

export const admittedSkillFile = (name: string, rootDir?: string) =>
  path.join(skillsRoot(rootDir), "admitted", safeName(name), "SKILL.md")

/** Renders a reviewed macro as a draft `SKILL.md` document (secrets are never written). */
export const formatSkillMarkdown = (
  macro: LaptopMacro.Macro,
  options: { readonly description?: string; readonly status: "draft" | "admitted" },
): string => {
  const review = LaptopMacro.reviewDraft(macro)
  const desc = LaptopAudit.redactText(
    options.description ?? `Deterministic desktop skill compiled from macro "${macro.name}" (${review.stepCount} steps, zero model calls on replay).`,
  )
  const paramLines =
    review.placeholders.length > 0
      ? review.placeholders.map((p) => {
          const isSecret = review.secrets.includes(p)
          const def = isSecret ? "(secret — supply at runtime)" : review.defaults[p] ? `default: \`${LaptopAudit.redactText(review.defaults[p]!)}\`` : "(required)"
          return `- \`{{${p}}}\`: ${def}`
        })
      : ["- None"]
  const stepLines = review.steps.map((s) => `${s.index + 1}. \`${s.tool}\` — ${LaptopAudit.redactText(s.summary)}`)
  return [
    "---",
    `name: ${safeName(macro.name)}`,
    `description: ${desc}`,
    `status: ${options.status}`,
    `admitted: ${options.status === "admitted"}`,
    `macro: ${macro.name}`,
    `version: ${review.version}`,
    "---",
    "",
    `# ${macro.name} (v${review.version})`,
    "",
    desc,
    "",
    "## Parameters",
    ...paramLines,
    "",
    "## Replay Steps (Zero Model Calls)",
    ...stepLines,
    "",
    ...(options.status === "draft"
      ? ["> Draft skill awaiting explicit owner review and `/admit` before automatic activation."]
      : ["> Admitted skill: replay via `laptop_macro` with zero model calls."]),
    "",
  ].join("\n")
}

/** Publishes a macro into the skill pool as a draft awaiting `/admit` (`I3`). */
export const publishDraft = (
  macro: LaptopMacro.Macro,
  options: { readonly description?: string; readonly rootDir?: string } = {},
): { readonly ok: true; readonly record: SkillDraftRecord } | { readonly ok: false; readonly error: string } => {
  if (macro.status === "retired") {
    return { ok: false, error: `Cannot publish retired macro "${macro.name}" as a skill; repair it first` }
  }
  if (macro.steps.length === 0) {
    return { ok: false, error: `Macro "${macro.name}" has zero steps` }
  }
  const file = draftSkillFile(macro.name, options.rootDir)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, formatSkillMarkdown(macro, { description: options.description, status: "draft" }), { mode: 0o600 })
  const review = LaptopMacro.reviewDraft(macro)
  return {
    ok: true,
    record: {
      name: safeName(macro.name),
      status: "draft",
      version: review.version,
      skillFile: file,
      macroName: macro.name,
      placeholders: review.placeholders,
    },
  }
}

/** Admits a draft skill (`/admit`), moving it from `drafts/` to `admitted/` (`I3`). */
export const admitDraft = (
  name: string,
  rootDir?: string,
): { readonly ok: true; readonly skillFile: string } | { readonly ok: false; readonly error: string } => {
  const src = draftSkillFile(name, rootDir)
  if (!existsSync(src)) return { ok: false, error: `No draft skill named "${name}"` }
  const content = readFileSync(src, "utf8")
    .replace(/^status: draft$/m, "status: admitted")
    .replace(/^admitted: false$/m, "admitted: true")
    .replace(/> Draft skill awaiting explicit owner review and `\/admit` before automatic activation\./, "> Admitted skill: replay via `laptop_macro` with zero model calls.")
  const dest = admittedSkillFile(name, rootDir)
  mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
  writeFileSync(dest, content, { mode: 0o600 })
  rmSync(path.dirname(src), { recursive: true, force: true })
  return { ok: true, skillFile: dest }
}

/** Lists draft and admitted laptop skills in the local skill pool (`I3`). */
export const listSkills = (rootDir?: string): { readonly drafts: ReadonlyArray<string>; readonly admitted: ReadonlyArray<string> } => {
  const scan = (sub: "drafts" | "admitted") => {
    const dir = path.join(skillsRoot(rootDir), sub)
    if (!existsSync(dir)) return []
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(path.join(dir, d.name, "SKILL.md")))
      .map((d) => d.name)
      .toSorted()
  }
  return { drafts: scan("drafts"), admitted: scan("admitted") }
}

// ---- skill distillation from repeated traces (`I5`) ------------------------------------------------------------------

export interface DistillationResult {
  readonly ok: boolean
  readonly macro?: LaptopMacro.Macro
  readonly draft?: SkillDraftRecord
  readonly generalizedParams: ReadonlyArray<string>
  readonly sourceTraceCount: number
  readonly reason: string
}

const generalizeInputs = (
  inputs: ReadonlyArray<unknown>,
  params: Record<string, string>,
  counter: { n: number },
): unknown => {
  const first = inputs[0]
  if (typeof first === "string") {
    const allStrings = inputs.every((v): v is string => typeof v === "string")
    if (!allStrings) return first
    const unique = new Set(inputs)
    if (unique.size === 1) return first
    counter.n += 1
    const paramName = `arg_${counter.n}`
    params[paramName] = first
    return `{{${paramName}}}`
  }
  if (typeof first === "object" && first !== null && !Array.isArray(first)) {
    const objs = inputs.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v))
    if (objs.length !== inputs.length) return first
    const keys = Object.keys(first)
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      out[key] = generalizeInputs(
        objs.map((o) => o[key]),
        params,
        counter,
      )
    }
    return out
  }
  return first
}

/**
 * Distills a reusable parameterized macro & draft skill from two or more successful session traces sharing the same
 * tool-call sequence (`I5`). Varying string arguments automatically become `{{arg_N}}` placeholders.
 */
export const distillFromTraces = (input: {
  readonly name: string
  readonly traces: ReadonlyArray<ReadonlyArray<LaptopMacro.TraceEntry>>
  readonly description?: string
  readonly rootDir?: string
}): DistillationResult => {
  const compiled = input.traces
    .map((trace, i) => LaptopMacro.compile(`${input.name}-${i}`, trace))
    .filter((m) => m.steps.length > 0)
  if (compiled.length < 2) {
    return {
      ok: false,
      generalizedParams: [],
      sourceTraceCount: compiled.length,
      reason: "Need at least 2 non-empty successful traces to distill a skill",
    }
  }
  const sig = (m: LaptopMacro.Macro) => m.steps.map((s) => s.tool).join("|")
  const targetSig = sig(compiled[0]!)
  const matching = compiled.filter((m) => sig(m) === targetSig)
  if (matching.length < 2) {
    return {
      ok: false,
      generalizedParams: [],
      sourceTraceCount: matching.length,
      reason: "Traces do not share a common tool sequence",
    }
  }
  const params: Record<string, string> = {}
  const counter = { n: 0 }
  const steps: LaptopMacro.Step[] = matching[0]!.steps.map((step, stepIndex) => ({
    tool: step.tool,
    input: generalizeInputs(
      matching.map((m) => m.steps[stepIndex]!.input),
      params,
      counter,
    ),
  }))
  const macro: LaptopMacro.Macro = {
    name: input.name,
    version: 1,
    schemaVersion: "1.0",
    steps,
    params,
  }
  const published = publishDraft(macro, { description: input.description, rootDir: input.rootDir })
  if (!published.ok) {
    return {
      ok: false,
      macro,
      generalizedParams: Object.keys(params),
      sourceTraceCount: matching.length,
      reason: published.error,
    }
  }
  return {
    ok: true,
    macro,
    draft: published.record,
    generalizedParams: Object.keys(params),
    sourceTraceCount: matching.length,
    reason: `Distilled ${steps.length}-step skill with ${Object.keys(params).length} parameter(s) from ${matching.length} traces`,
  }
}

/**
 * Evaluates a distilled skill against baseline benchmark metrics before admitting (`I5`):
 * adopts ONLY when pass rate improves or holds steady with fewer steps/model calls (never on regression).
 */
export const evaluateDistilledSkill = (input: {
  readonly baseline: { readonly passRate: number; readonly avgSteps: number; readonly avgModelCalls: number }
  readonly withSkill: { readonly passRate: number; readonly avgSteps: number; readonly avgModelCalls: number }
}): { readonly adopt: boolean; readonly passRateDelta: number; readonly stepsSaved: number; readonly modelCallsSaved: number; readonly reason: string } => {
  const passRateDelta = input.withSkill.passRate - input.baseline.passRate
  const stepsSaved = input.baseline.avgSteps - input.withSkill.avgSteps
  const modelCallsSaved = input.baseline.avgModelCalls - input.withSkill.avgModelCalls
  if (passRateDelta < 0) {
    return {
      adopt: false,
      passRateDelta,
      stepsSaved,
      modelCallsSaved,
      reason: `Rejected: distilled skill regressed pass rate by ${(passRateDelta * 100).toFixed(1)}%`,
    }
  }
  const improved = passRateDelta > 0 || stepsSaved > 0 || modelCallsSaved > 0
  return {
    adopt: improved,
    passRateDelta,
    stepsSaved,
    modelCallsSaved,
    reason: improved
      ? `Adopted: passRate ${(passRateDelta * 100).toFixed(1)}%, stepsSaved=${stepsSaved.toFixed(1)}, modelCallsSaved=${modelCallsSaved.toFixed(1)}`
      : "Rejected: no measurable improvement over baseline",
  }
}
