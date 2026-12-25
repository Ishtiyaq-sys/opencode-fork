export * as Recipe from "./recipe.js"

import { Glob } from "bun"
import { mkdir, stat } from "node:fs/promises"
import path from "node:path"

/**
 * Reusable command recipes (`E4`): turn a finished session into a parameterized
 * markdown command file under `.opencode/commands/<name>.md`, compatible with
 * `ConfigCommandPlugin`.
 */

export interface RecipeParam {
  readonly name: string
  readonly description?: string
}

export interface SaveRecipeInput {
  readonly name: string
  readonly description: string
  readonly steps: readonly string[]
  readonly params?: readonly RecipeParam[]
  readonly agent?: string
}

export interface RecipeSummary {
  readonly name: string
  readonly path: string
  readonly description: string
  readonly agent?: string
  readonly params: readonly string[]
  readonly template: string
}

interface Call {
  readonly tool: string
  readonly input: unknown
  readonly outcome?: unknown
}

/** Signs a command file acts on ($1, !`shell`, @file) are written as JSON escapes: the same text, never acted on.
 * The runs of a chat that an independent verifier passed, as steps of a command: the same missions, scopes and checks again. */
export function workflowSteps(calls: readonly Call[]): string[] {
  const passed = calls.filter((call) => call.tool === "orchestration_run" && call.outcome === "passed" && typeof call.input === "object" && call.input !== null)
  if (passed.length === 0) return []
  return [
    ...passed.map((call) => `Example, an orchestration_run a verifier passed earlier; it is done, do not run it: ${JSON.stringify(Object.fromEntries(Object.entries(call.input as object).filter(([key]) => key !== "amendments"))).replace(/[$`@]/g, (sign) => `\\u00${sign.charCodeAt(0).toString(16)}`)}`),
    "Your task, done the way of the examples: $ARGUMENTS. Start one orchestration_run of its own for each example, with mission, writeScope and checks written for this task; those that do not need each other's result start in one step. Only when no task is named here, run the examples as they are.",
    "Report what each verifier proved.",
  ]
}

const VALID_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/

export function sanitizeRecipeName(raw: string): string | undefined {
  const normalized = raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (!normalized || !VALID_NAME.test(normalized)) return undefined
  return normalized
}

function escapeYaml(value: string): string {
  const clean = value.replaceAll(/[\r\n]+/g, " ").trim()
  if (!clean) return '""'
  if (/[:#[\]{}&*!|>'"%@`]/.test(clean)) return JSON.stringify(clean)
  return clean
}

export function renderRecipeMarkdown(input: Omit<SaveRecipeInput, "name">): string {
  const header = ["---", `description: ${escapeYaml(input.description)}`]
  if (input.agent?.trim()) header.push(`agent: ${escapeYaml(input.agent)}`)
  header.push("---", "")

  const params = input.params ?? []
  const paramLines =
    params.length > 0
      ? [
          "Parameters:",
          ...params.map(
            (param, index) => `- $${index + 1}: ${param.name}${param.description ? ` — ${param.description}` : ""}`,
          ),
          "",
        ]
      : []

  const stepLines = input.steps
    .map((step) => step.trim())
    .filter((step) => step.length > 0)
    .map((step, index) => `${index + 1}. ${step}`)

  const body = [...paramLines, ...stepLines]
  if (params.length === 0 && !body.join("\n").includes("$ARGUMENTS")) {
    body.push("", "Additional context: $ARGUMENTS")
  }
  return [...header, ...body, ""].join("\n")
}

export function parseRecipeMarkdown(content: string): {
  readonly description: string
  readonly agent?: string
  readonly params: readonly string[]
  readonly template: string
} {
  const normalized = content.replaceAll("\r\n", "\n")
  let description = ""
  let agent: string | undefined
  let template = normalized.trim()

  if (normalized.startsWith("---\n")) {
    const end = normalized.indexOf("\n---\n", 4)
    if (end !== -1) {
      const frontmatter = normalized.slice(4, end).split("\n")
      for (const line of frontmatter) {
        const sep = line.indexOf(":")
        if (sep === -1) continue
        const key = line.slice(0, sep).trim()
        const rawValue = line.slice(sep + 1).trim()
        const unquoted =
          rawValue.startsWith('"') && rawValue.endsWith('"')
            ? rawValue.slice(1, -1).replaceAll('\\"', '"')
            : rawValue
        if (key === "description") description = unquoted
        if (key === "agent" && unquoted) agent = unquoted
      }
      template = normalized.slice(end + 5).trim()
    }
  }

  const placeholders = new Set<string>()
  for (const match of template.matchAll(/\$(\d+|ARGUMENTS)\b/g)) {
    placeholders.add(match[0])
  }
  return { description, agent, params: [...placeholders], template }
}

export function expandRecipe(template: string, args: readonly string[]): string {
  const joined = args.join(" ").trim()
  const positional = [...template.matchAll(/\$(\d+)\b/g)].map((match) => Number(match[1]))
  const last = positional.length > 0 ? Math.max(...positional) : 0

  const replaced = template.replaceAll(/\$(\d+|ARGUMENTS)\b/g, (match, token: string) => {
    if (match === "$ARGUMENTS") return joined
    const pos = Number(token)
    const index = pos - 1
    if (index >= args.length) return ""
    if (pos === last) return args.slice(index).join(" ")
    return args[index] ?? ""
  })

  if (positional.length === 0 && !template.includes("$ARGUMENTS") && joined) {
    return `${replaced}\n\n${joined}`.trim()
  }
  return replaced.trim()
}

export function commandsDirectory(root: string): string {
  return path.join(root, ".opencode", "commands")
}

export async function saveRecipe(root: string, input: SaveRecipeInput): Promise<{ name: string; path: string }> {
  const name = sanitizeRecipeName(input.name)
  if (!name) throw new Error(`Invalid recipe name: ${input.name}`)
  const dir = commandsDirectory(root)
  await mkdir(dir, { recursive: true })
  const filepath = path.join(dir, `${name}.md`)
  const markdown = renderRecipeMarkdown(input)
  await Bun.write(filepath, markdown)
  return { name, path: filepath }
}

export async function listRecipes(root: string): Promise<RecipeSummary[]> {
  const base = path.join(root, ".opencode")
  const exists = await stat(base).then(
    (info) => info.isDirectory(),
    () => false,
  )
  if (!exists) return []
  const glob = new Glob("{command,commands}/**/*.md")
  const results: RecipeSummary[] = []
  const files: string[] = []
  for await (const rel of glob.scan({ cwd: base, absolute: false, dot: true })) {
    files.push(rel)
  }
  for (const rel of files.toSorted()) {
    const filepath = path.join(base, rel)
    const content = await Bun.file(filepath).text()
    const parsed = parseRecipeMarkdown(content)
    const name = rel
      .replaceAll("\\", "/")
      .replace(/^(command|commands)\//, "")
      .replace(/\.md$/, "")
    results.push({
      name,
      path: filepath,
      description: parsed.description,
      agent: parsed.agent,
      params: parsed.params,
      template: parsed.template,
    })
  }
  return results
}
