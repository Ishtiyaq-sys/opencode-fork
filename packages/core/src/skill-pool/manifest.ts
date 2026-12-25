export * as SkillManifest from "./manifest.js"

import { isRecord } from "@opencode/util/record"
import { ConfigMarkdown } from "../config/markdown.js"

/** What a skill says about itself in the frontmatter of its SKILL.md, beyond its name and description. */
export interface Manifest {
  readonly name?: string
  readonly description?: string
  readonly version?: string
  readonly requires: {
    /** Skills whose finished result this one builds on; each runs first, in its own context. */
    readonly skills: ReadonlyArray<string>
    /** Capability ids of the registry, such as `ffmpeg` or `mcp:github`. */
    readonly capabilities: ReadonlyArray<string>
  }
  /** Why the manifest cannot be trusted as written; empty when it is valid. */
  readonly problems: ReadonlyArray<string>
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,127}$/
const VERSION = /^v?\d+(\.\d+){0,2}([-+][0-9A-Za-z.-]+)?$/

/** `version` and `requires` may stand at the top level or under `metadata`, as the Agent Skills format puts extensions there. */
export const parse = (text: string): Manifest => {
  const none = { skills: [], capabilities: [] }
  const markdown = ConfigMarkdown.parseOption(text)
  if (!markdown || !isRecord(markdown.data)) return { requires: none, problems: ["SKILL.md has no readable frontmatter"] }
  const data = markdown.data
  const metadata = isRecord(data.metadata) ? data.metadata : {}
  const version = data.version ?? metadata.version
  const requires = data.requires ?? metadata.requires
  const problems: string[] = []
  const ids = (key: "skills" | "capabilities") => {
    const value = isRecord(requires) ? requires[key] : undefined
    if (value === undefined) return []
    if (Array.isArray(value) && value.every((item): item is string => typeof item === "string" && ID.test(item))) return [...new Set(value)]
    problems.push(`requires.${key} must be a list of ids`)
    return []
  }
  if (requires !== undefined && !isRecord(requires)) problems.push("requires must be a map of skills and capabilities")
  // YAML reads `version: 1.0` as a number.
  const stated = version === undefined ? undefined : String(version)
  if (stated !== undefined && !VERSION.test(stated)) problems.push(`version "${stated.slice(0, 40)}" is not a version number`)
  const field = (key: string) => (typeof data[key] === "string" && data[key].trim() !== "" ? data[key].trim() : undefined)
  const name = field("name")
  const description = field("description")
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(stated !== undefined ? { version: stated } : {}),
    requires: { skills: ids("skills"), capabilities: ids("capabilities") },
    problems,
  }
}
