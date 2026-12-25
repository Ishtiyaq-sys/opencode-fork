export * as ArchiveBundle from "./archive-bundle.js"

import path from "path"
import { parse } from "jsonc-parser"
import { Option, Schema } from "effect"

/**
 * Portable setup export/import (`E7`): bundles sanitized config, skill manifests,
 * recipes, and memory notes into one archive. Credentials are never included, and
 * imported skills are always flagged `needsScan: true` for registry re-scanning.
 */

const SECRET_KEY = /(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i
const SECRET_VALUE = /(?:Bearer\s+\S+|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{16,}|bot\d+:[A-Za-z0-9_-]{16,})/i

const SkillExportSchema = Schema.Struct({
  name: Schema.String,
  sourceUrl: Schema.optional(Schema.String),
  sha256: Schema.String,
})

const RecipeExportSchema = Schema.Struct({
  name: Schema.String,
  markdown: Schema.String,
})

const MemoryNoteSchema = Schema.Struct({
  key: Schema.String,
  scope: Schema.String,
  content: Schema.String,
})

const BundleSchema = Schema.Struct({
  version: Schema.Literal(1),
  exportedAt: Schema.String,
  credentialsIncluded: Schema.Literal(false),
  config: Schema.Record(Schema.String, Schema.Unknown),
  skills: Schema.Array(SkillExportSchema),
  recipes: Schema.Array(RecipeExportSchema),
  memoryNotes: Schema.Array(MemoryNoteSchema),
})

export type PortableBundle = Schema.Schema.Type<typeof BundleSchema>

const decodeBundle = Schema.decodeUnknownOption(Schema.fromJsonString(BundleSchema))

export function stripSecrets(value: unknown): unknown {
  if (typeof value === "string") {
    return SECRET_VALUE.test(value) ? "[REDACTED]" : value
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripSecrets(item))
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) continue
      out[key] = stripSecrets(nested)
    }
    return out
  }
  return value
}

export function exportBundle(input: {
  readonly config: Readonly<Record<string, unknown>>
  readonly skills: readonly { readonly name: string; readonly sourceUrl?: string; readonly sha256: string }[]
  readonly recipes: readonly { readonly name: string; readonly markdown: string }[]
  readonly memoryNotes: readonly { readonly key: string; readonly scope: string; readonly content: string }[]
}): PortableBundle {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    credentialsIncluded: false,
    config: stripSecrets(input.config) as Record<string, unknown>,
    skills: input.skills.map((skill) => ({
      name: skill.name,
      ...(skill.sourceUrl ? { sourceUrl: skill.sourceUrl } : {}),
      sha256: skill.sha256,
    })),
    recipes: input.recipes.map((recipe) => ({
      name: recipe.name,
      markdown: String(stripSecrets(recipe.markdown)),
    })),
    memoryNotes: input.memoryNotes.map((note) => ({
      key: note.key,
      scope: note.scope,
      content: String(stripSecrets(note.content)),
    })),
  }
}

export interface ImportPlan {
  readonly config: Readonly<Record<string, unknown>>
  readonly skillsToScan: readonly {
    readonly name: string
    readonly sourceUrl?: string
    readonly sha256: string
    readonly needsScan: true
  }[]
  readonly recipes: readonly { readonly name: string; readonly markdown: string }[]
  readonly memoryNotes: readonly { readonly key: string; readonly scope: string; readonly content: string }[]
}

export function planImportBundle(rawJson: string): ImportPlan {
  const parsed = decodeBundle(rawJson)
  if (Option.isNone(parsed)) {
    throw new Error("Invalid OpenCode export archive format")
  }
  const bundle = parsed.value
  return {
    config: stripSecrets(bundle.config) as Record<string, unknown>,
    skillsToScan: bundle.skills.map((skill) => ({
      name: skill.name,
      ...(skill.sourceUrl ? { sourceUrl: skill.sourceUrl } : {}),
      sha256: skill.sha256,
      needsScan: true as const,
    })),
    recipes: bundle.recipes,
    memoryNotes: bundle.memoryNotes,
  }
}

/** The global config file as an object: `opencode.jsonc`, else `opencode.json`, else empty. */
export async function readConfig(directory: string): Promise<Record<string, unknown>> {
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    const text = await Bun.file(path.join(directory, name)).text().catch(() => undefined)
    if (text === undefined) continue
    const value: unknown = parse(text)
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>
  }
  return {}
}
