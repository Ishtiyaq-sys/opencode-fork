export type CommandScope = "global" | "home" | "session" | "mini" | string

export type RegistryCommandEntry = {
  readonly id: string
  readonly source?: string
  readonly scope?: CommandScope
  readonly focusScope?: string
  readonly interface?: "home" | "session" | "mini" | "palette" | "plugin"
  readonly slash?: {
    readonly name: string
    readonly aliases?: readonly string[]
  }
  readonly keybinds?: readonly string[]
  /**
   * `§11`: how the command interacts with running work. Inspection views are `read_only`: they read snapshots and
   * live events and stay available while a session is executing. Unset means `mutation`.
   */
  readonly commandClass?: "read_only" | "background" | "mutation" | "approval" | "destructive" | "emergency" | "release"
  readonly run?: unknown
  readonly hasHandler?: boolean
}

export type CommandRegistryIssueKind =
  | "name-vs-name"
  | "name-vs-alias"
  | "alias-vs-alias"
  | "duplicate-id"
  | "invalid-handler"
  | "empty-slash"
  | "keyboard-collision"

export type CommandRegistryIssue = {
  readonly kind: CommandRegistryIssueKind
  readonly token: string
  readonly scope: string
  readonly firstID: string
  readonly secondID?: string
  readonly firstSource?: string
  readonly secondSource?: string
  readonly message: string
}

export function normalizeSlashToken(raw: string): string {
  return raw.trim().replace(/^\/+/, "").toLowerCase()
}

export function normalizeKeyStroke(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
}

function scopesOverlap(a: CommandScope, b: CommandScope): boolean {
  if (a === b) return true
  if (a === "global" && (b === "home" || b === "session")) return true
  if (b === "global" && (a === "home" || a === "session")) return true
  return false
}

type SlashClaim = {
  readonly id: string
  readonly source?: string
  readonly scope: CommandScope
  readonly interfaceName: string
  readonly raw: string
  readonly normalized: string
  readonly role: "name" | "alias"
}

type KeyClaim = {
  readonly id: string
  readonly source?: string
  readonly focusScope: string
  readonly raw: string
  readonly normalized: string
}

/**
 * Validates command registrations across scopes for slash collisions (name-vs-name,
 * name-vs-alias, alias-vs-alias, case/leading-slash normalization), duplicate IDs within
 * the same scope/interface, missing handlers, and same-focus-scope keyboard collisions.
 *
 * Exposing the same logical command ID across different interfaces (e.g. Home, mini,
 * command palette) and reusing keys across mutually exclusive focus scopes are permitted.
 */
export function validateCommandRegistry(entries: readonly RegistryCommandEntry[]): CommandRegistryIssue[] {
  const issues: CommandRegistryIssue[] = []
  const seenIDs = new Map<string, RegistryCommandEntry>()
  const slashClaims = new Map<string, SlashClaim[]>()
  const keyClaims = new Map<string, KeyClaim[]>()

  for (const entry of entries) {
    const scope = entry.scope ?? "global"
    const interfaceName = entry.interface ?? scope
    const idKey = `${scope}:${interfaceName}:${entry.id}`

    if (entry.hasHandler === false || (entry.hasHandler === undefined && typeof entry.run !== "function")) {
      issues.push({
        kind: "invalid-handler",
        token: entry.id,
        scope,
        firstID: entry.id,
        firstSource: entry.source,
        message: `Command "${entry.id}" has no executable handler`,
      })
    }

    const existingByID = seenIDs.get(idKey)
    if (existingByID) {
      issues.push({
        kind: "duplicate-id",
        token: entry.id,
        scope,
        firstID: existingByID.id,
        secondID: entry.id,
        firstSource: existingByID.source,
        secondSource: entry.source,
        message: `Duplicate command registration "${entry.id}" in scope "${scope}"`,
      })
    }
    if (!existingByID) seenIDs.set(idKey, entry)

    if (entry.slash) {
      const tokens: Array<{ raw: string; role: "name" | "alias" }> = [
        { raw: entry.slash.name, role: "name" },
        ...(entry.slash.aliases ?? []).map((alias) => ({ raw: alias, role: "alias" as const })),
      ]

      for (const token of tokens) {
        const normalized = normalizeSlashToken(token.raw)
        if (!normalized) {
          issues.push({
            kind: "empty-slash",
            token: token.raw,
            scope,
            firstID: entry.id,
            firstSource: entry.source,
            message: `Command "${entry.id}" registered an empty slash ${token.role}`,
          })
          continue
        }

        const prior = slashClaims.get(normalized) ?? []
        for (const claim of prior) {
          if (!scopesOverlap(claim.scope, scope)) continue
          // Same logical command exposed across different surfaces (e.g. normal TUI + mini) is allowed.
          if (claim.id === entry.id && claim.interfaceName !== interfaceName) continue
          const kind: CommandRegistryIssueKind =
            claim.role === "name" && token.role === "name"
              ? "name-vs-name"
              : claim.role === "alias" && token.role === "alias"
                ? "alias-vs-alias"
                : "name-vs-alias"
          issues.push({
            kind,
            token: `/${normalized}`,
            scope: claim.scope === scope ? scope : `${claim.scope}/${scope}`,
            firstID: claim.id,
            secondID: entry.id,
            firstSource: claim.source,
            secondSource: entry.source,
            message: `Slash collision (${kind}) on "/${normalized}" between "${claim.id}" (${claim.raw}) and "${entry.id}" (${token.raw})`,
          })
        }

        prior.push({
          id: entry.id,
          source: entry.source,
          scope,
          interfaceName,
          raw: token.raw,
          normalized,
          role: token.role,
        })
        slashClaims.set(normalized, prior)
      }
    }

    for (const rawKey of entry.keybinds ?? []) {
      const normalized = normalizeKeyStroke(rawKey)
      if (!normalized || normalized === "none") continue
      const focusScope = entry.focusScope ?? scope
      const priorKeys = keyClaims.get(normalized) ?? []
      for (const claim of priorKeys) {
        if (claim.focusScope !== focusScope) continue
        if (claim.id === entry.id) continue
        issues.push({
          kind: "keyboard-collision",
          token: normalized,
          scope: focusScope,
          firstID: claim.id,
          secondID: entry.id,
          firstSource: claim.source,
          secondSource: entry.source,
          message: `Keyboard collision on "${normalized}" in scope "${focusScope}" between "${claim.id}" and "${entry.id}"`,
        })
      }
      priorKeys.push({
        id: entry.id,
        source: entry.source,
        focusScope,
        raw: rawKey,
        normalized,
      })
      keyClaims.set(normalized, priorKeys)
    }
  }

  return issues
}

export function assertUniqueCommandRegistry(entries: readonly RegistryCommandEntry[]): void {
  const issues = validateCommandRegistry(entries)
  if (issues.length === 0) return
  const summary = issues.map((issue) => `- ${issue.message}`).join("\n")
  throw new Error(`Command registry validation failed (${issues.length} issue${issues.length === 1 ? "" : "s"}):\n${summary}`)
}
