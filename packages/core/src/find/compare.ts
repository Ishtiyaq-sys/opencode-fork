export * as FindCompare from "./compare.js"

import type { FindAdapters } from "./adapters.js"
import { McpPlan } from "./mcp-plan.js"

/**
 * `F3`: how a found item stands against what is already installed, by name. It never decides anything: a name match is a
 * hint that the person may have it, so the list can say "installed" instead of offering it again.
 *
 * - `installed`: an item of that kind with that name exists.
 * - `new`: nothing of that name is installed.
 * - `unknown`: the kind is one this comparison cannot see (plugins, themes, agents, commands).
 */
export type Standing = "installed" | "new" | "unknown"

export interface Installed {
  readonly skills: ReadonlyArray<string>
  readonly mcp: ReadonlyArray<string>
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")

export const standing = (candidate: FindAdapters.Candidate, installed: Installed): Standing => {
  if (candidate.kind === "skill") return installed.skills.some((name) => slug(name) === slug(candidate.name) || slug(candidate.name).endsWith(`-${slug(name)}`)) ? "installed" : "new"
  if (candidate.kind === "mcp") {
    const short = McpPlan.configName(candidate.name)
    return installed.mcp.some((name) => slug(name) === short || slug(name) === slug(candidate.name)) ? "installed" : "new"
  }
  return "unknown"
}
