/* oxlint-disable anti-slop/no-runtime-typeof, anti-slop/no-unsafe-dictionary-type, anti-slop/require-safety-comment-for-type-assertion, anti-slop/no-known-value-widening -- this file checks every setting of a web config patch before it reaches the server */
import type { ConfigEntry, ExperimentalConfigUpdateInput } from "@opencode/client/promise"
import type { Config } from "./types"

const SWITCHABLE_FLAGS = new Set(["mcp_pin", "skill_pin", "admission", "mission_state"])

const UPDATE_VALUES = new Set(["disable", "notify", "auto"])

const SHARE_VALUES = new Set(["manual", "auto", "disabled"])

type MutablePatch = {
  shell?: string | null
  default_agent?: string | null
  update?: "disable" | "notify" | "auto" | null
  share?: "manual" | "auto" | "disabled" | null
  username?: string | null
  timezone?: string | null
  snapshots?: boolean | null
  experimental?: {
    mcp_pin?: boolean | null
    skill_pin?: boolean | null
    admission?: boolean | null
    mission_state?: boolean | null
  }
}

/**
 * Maps `client.config.get()` entries into the web `Config` view, reading from the highest-precedence global document
 * and ignoring fields the web `Config` type does not expose.
 */
export function mapConfigEntriesToWebConfig(entries: readonly ConfigEntry[]): Config {
  const boundary = entries.findIndex((entry) => entry.type === "directory")
  const global = boundary === -1 ? entries : entries.slice(0, boundary)
  const doc = global.findLast((entry) => entry.type === "document")

  if (!doc || doc.type !== "document") return {}
  const info = doc.info
  const result: Config = {}

  if (info.shell !== undefined) result.shell = info.shell

  if (info.default_agent !== undefined) result.default_agent = info.default_agent

  if (info.update !== undefined) result.update = info.update

  if (info.share !== undefined) result.share = info.share

  if (info.username !== undefined) result.username = info.username

  if (info.timezone !== undefined) result.timezone = info.timezone

  if (info.snapshots !== undefined) result.snapshots = info.snapshots

  if (info.instructions !== undefined) result.instructions = [...info.instructions]

  if (info.model !== undefined) {
    result.model =
      typeof info.model === "string" ? info.model : `${info.model.providerID}/${info.model.model}`
  }

  if (info.mcp !== undefined) result.mcp = { ...info.mcp }

  if (info.agents !== undefined) result.agent = { ...info.agents }

  if (info.commands !== undefined) result.command = { ...info.commands }

  if (info.experimental !== undefined) result.experimental = { ...info.experimental }

  return result
}

function isStringOrNull(value: unknown): value is string | null {
  return typeof value === "string" || value === null
}

function isBooleanOrNull(value: unknown): value is boolean | null {
  return typeof value === "boolean" || value === null
}

/**
 * Builds a V2 `experimental.config.update` payload from a web `Config` patch and lists every field that cannot be
 * sent through the patch API so callers never silently drop settings.
 */
export function buildConfigUpdatePatch(config: Config): {
  readonly patch: ExperimentalConfigUpdateInput
  readonly unsupported: readonly string[]
} {
  const patch: MutablePatch = {}
  const unsupported: string[] = []

  for (const [key, value] of Object.entries(config)) {
    if (value === undefined) continue

    if (key === "shell" && isStringOrNull(value)) {
      patch.shell = value
      continue
    }

    if (key === "default_agent" && isStringOrNull(value)) {
      patch.default_agent = value
      continue
    }

    if (key === "username" && isStringOrNull(value)) {
      patch.username = value
      continue
    }

    if (key === "timezone" && isStringOrNull(value)) {
      patch.timezone = value
      continue
    }

    if (key === "snapshots" && isBooleanOrNull(value)) {
      patch.snapshots = value
      continue
    }

    if (key === "update" && (value === null || (typeof value === "string" && UPDATE_VALUES.has(value)))) {
      patch.update = value as MutablePatch["update"]
      continue
    }

    if (key === "share" && (value === null || (typeof value === "string" && SHARE_VALUES.has(value)))) {
      patch.share = value as MutablePatch["share"]
      continue
    }

    if (key === "experimental" && value !== null && typeof value === "object" && !Array.isArray(value)) {
      const exp: NonNullable<MutablePatch["experimental"]> = {}
      let hasExp = false

      for (const [flagKey, flagValue] of Object.entries(value as Record<string, unknown>)) {
        if (flagValue === undefined) continue

        if (SWITCHABLE_FLAGS.has(flagKey) && isBooleanOrNull(flagValue)) {
          exp[flagKey as keyof typeof exp] = flagValue
          hasExp = true
          continue
        }

        unsupported.push(`experimental.${flagKey}`)
      }

      if (hasExp) patch.experimental = exp
      continue
    }

    unsupported.push(key)
  }

  return { patch, unsupported }
}
