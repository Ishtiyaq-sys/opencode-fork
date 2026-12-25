export * as LaptopTemplates from "./templates.js"

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs"
import path from "path"
import { Option, Schema } from "effect"
import { LaptopMacro } from "./macro.js"
import type { LaptopTriggers } from "./triggers.js"

/**
 * Task intake and reusable job templates (`H6`): lets recurring laptop jobs start with one command,
 * carrying typed inputs, default access profile, budget limits, and domain/app allowlists.
 */

export const TemplateInputField = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  required: Schema.optionalKey(Schema.Boolean),
  defaultValue: Schema.optionalKey(Schema.String),
})
export type TemplateInputField = typeof TemplateInputField.Type

export const TaskTemplate = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  profile: Schema.Literals(["workspace", "home-ro", "full"]),
  budget: Schema.Struct({
    maxDurationMs: Schema.optionalKey(Schema.Number),
    maxSteps: Schema.optionalKey(Schema.Int),
    maxCostUsd: Schema.optionalKey(Schema.Number),
  }),
  inputs: Schema.Array(TemplateInputField),
  promptTemplate: Schema.String,
  allowDomains: Schema.optionalKey(Schema.Array(Schema.String)),
  allowApps: Schema.optionalKey(Schema.Array(Schema.String)),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
}).annotate({ identifier: "LaptopTemplates.TaskTemplate" })
export type TaskTemplate = typeof TaskTemplate.Type

const decodeTemplate = Schema.decodeUnknownOption(Schema.fromJsonString(TaskTemplate))

export const BUILTIN_TEMPLATES: ReadonlyArray<TaskTemplate> = [
  {
    id: "invoice-filing",
    name: "File monthly invoices",
    description: "Scan a downloads folder for PDF/CSV invoices, rename consistently, and stage summary CSV in outbox.",
    profile: "workspace",
    budget: { maxDurationMs: 20 * 60_000, maxSteps: 40, maxCostUsd: 1.5 },
    inputs: [
      { name: "source_dir", description: "Folder containing downloaded invoices", required: true },
      { name: "month", description: "Target month (YYYY-MM)", required: true },
    ],
    promptTemplate:
      "Inspect {{source_dir}} for invoices from {{month}}, normalize filenames to YYYY-MM-vendor-amount.pdf inside the workspace, and stage a CSV ledger in the outbox for review.",
    allowApps: ["libreoffice", "kdialog"],
    tags: ["files", "finance"],
  },
  {
    id: "research-dossier",
    name: "Web research dossier",
    description: "Research a topic across allowlisted domains and compile a cited Markdown brief.",
    profile: "workspace",
    budget: { maxDurationMs: 30 * 60_000, maxSteps: 60, maxCostUsd: 2.0 },
    inputs: [
      { name: "topic", description: "Research question or comparison topic", required: true },
      { name: "output_file", description: "Workspace output Markdown path", required: false, defaultValue: "dossier.md" },
    ],
    promptTemplate:
      "Research \"{{topic}}\" using only allowlisted domains, verify every claim against primary pages, and write a concise cited brief to {{output_file}}.",
    allowDomains: ["docs.python.org", "developer.mozilla.org", "en.wikipedia.org"],
    tags: ["research", "browser"],
  },
  {
    id: "web-form-entry",
    name: "Structured form entry",
    description: "Fill a multi-field web or desktop form from a local CSV/JSON file, pausing before final Submit.",
    profile: "workspace",
    budget: { maxDurationMs: 25 * 60_000, maxSteps: 50, maxCostUsd: 1.5 },
    inputs: [
      { name: "form_url", description: "URL of the form to fill", required: true },
      { name: "data_file", description: "Local CSV/JSON file with field values", required: true },
    ],
    promptTemplate:
      "Open {{form_url}}, fill the form fields using {{data_file}} with tree delta snapshots, verify every field, and pause for human confirmation before clicking Submit.",
    tags: ["forms", "browser"],
  },
  {
    id: "inbox-triage",
    name: "Inbox triage draft",
    description: "Read incoming messages, draft replies without sending, and present an approval card.",
    profile: "workspace",
    budget: { maxDurationMs: 20 * 60_000, maxSteps: 35, maxCostUsd: 1.0 },
    inputs: [{ name: "label", description: "Folder or label to triage", required: false, defaultValue: "Inbox" }],
    promptTemplate:
      "Review unread items in {{label}}, summarize urgent threads, prepare draft replies only (never send), and stage an approval card for human review.",
    tags: ["comms", "triage"],
  },
  {
    id: "app-qa-smoke",
    name: "Desktop / Web QA smoke check",
    description: "Launch an app in the nested desktop, exercise key flows, verify visual/AT-SPI states, and save evidence frames.",
    profile: "workspace",
    budget: { maxDurationMs: 20 * 60_000, maxSteps: 45, maxCostUsd: 1.5 },
    inputs: [
      { name: "target", description: "App command or local URL to test", required: true },
      { name: "checklist", description: "Key assertions to verify", required: true },
    ],
    promptTemplate:
      "Run a QA smoke pass against {{target}} in the isolated workspace, verify: {{checklist}}, capture masked before/after evidence frames, and generate a final report.",
    tags: ["qa", "testing"],
  },
  {
    id: "weekly-report",
    name: "Weekly operations report",
    description: "Aggregate workspace artifacts and recent metrics into a reviewable weekly summary.",
    profile: "home-ro",
    budget: { maxDurationMs: 25 * 60_000, maxSteps: 40, maxCostUsd: 1.5 },
    inputs: [{ name: "week", description: "ISO week or date range", required: true }],
    promptTemplate:
      "Compile the weekly summary for {{week}} from the designated workspace folders, list completed work and blockers, and stage the final Markdown report in the outbox.",
    tags: ["reporting"],
  },
]

export const templatesDir = () => path.join(LaptopMacro.home(), "templates")

const safeId = (id: string) => id.replace(/[^A-Za-z0-9._-]+/g, "_")

/** Saves a reusable task template to `<dir>/<id>.json` (`H6`). */
export const save = (template: TaskTemplate, dir = templatesDir()): string => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, `${safeId(template.id)}.json`)
  writeFileSync(file, `${JSON.stringify(template, null, 2)}\n`, { mode: 0o600 })
  return file
}

/** Lists all built-in templates merged with user-saved templates (user templates override matching IDs). */
export const list = (dir = templatesDir()): ReadonlyArray<TaskTemplate> => {
  const byId = new Map<string, TaskTemplate>(BUILTIN_TEMPLATES.map((tpl) => [tpl.id, tpl]))
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir)) {
      if (!entry.endsWith(".json")) continue
      const decoded = decodeTemplate(readFileSync(path.join(dir, entry), "utf8"))
      if (Option.isSome(decoded)) byId.set(decoded.value.id, decoded.value)
    }
  }
  return [...byId.values()]
}

export const get = (id: string, dir = templatesDir()): TaskTemplate | undefined =>
  list(dir).find((tpl) => tpl.id === id)

export interface InstantiatedTask {
  readonly taskID: string
  readonly templateId: string
  readonly name: string
  readonly prompt: string
  readonly profile: TaskTemplate["profile"]
  readonly budget: LaptopTriggers.BudgetLimits
  readonly allowDomains?: ReadonlyArray<string>
  readonly allowApps?: ReadonlyArray<string>
  readonly resolvedInputs: Readonly<Record<string, string>>
}

/** Instantiates a template by ID or object, validating all required inputs (`H6`). */
export const instantiate = (
  templateOrId: string | TaskTemplate,
  values: Readonly<Record<string, string>> = {},
  options: { readonly dir?: string; readonly taskID?: string } = {},
): { readonly ok: true; readonly task: InstantiatedTask } | { readonly ok: false; readonly error: string } => {
  const tpl = typeof templateOrId === "string" ? get(templateOrId, options.dir) : templateOrId
  if (!tpl) return { ok: false, error: `Unknown task template "${String(templateOrId)}"` }

  const resolved: Record<string, string> = {}
  const missing: string[] = []
  for (const field of tpl.inputs) {
    const val = values[field.name] ?? field.defaultValue
    if (val === undefined || val.trim() === "") {
      if (field.required !== false) missing.push(field.name)
      else resolved[field.name] = ""
    } else {
      resolved[field.name] = val
    }
  }
  if (missing.length > 0) {
    return { ok: false, error: `Template "${tpl.id}" is missing required inputs: ${missing.join(", ")}` }
  }

  const prompt = tpl.promptTemplate.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (whole, key: string) =>
    key in resolved ? resolved[key]! : whole,
  )
  const taskID = options.taskID ?? `tpl_${safeId(tpl.id)}_${Date.now().toString(36)}`
  return {
    ok: true,
    task: {
      taskID,
      templateId: tpl.id,
      name: tpl.name,
      prompt,
      profile: tpl.profile,
      budget: tpl.budget,
      ...(tpl.allowDomains ? { allowDomains: tpl.allowDomains } : {}),
      ...(tpl.allowApps ? { allowApps: tpl.allowApps } : {}),
      resolvedInputs: resolved,
    },
  }
}
