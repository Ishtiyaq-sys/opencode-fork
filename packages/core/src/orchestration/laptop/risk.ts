export * as LaptopRisk from "./risk.js"

import path from "path"
import { OrchestrationGuard } from "../guard.js"

/**
 * Action-risk pause (`G5`), untrusted screen-text taint firewall (`G6`), and default-deny allowlist policy (`G4`).
 * Forms the laptop device rules for the single policy point (shared with harness `X3`/`Y11`).
 */

export type RiskCategory =
  | "commit_action"
  | "destructive_shell"
  | "sudo_privilege"
  | "permission_dialog"
  | "bulk_delete"
  | "account_security"
  | "software_install"
  | "network_config"
  | "handoff"
  | "hotkey"
  | "data_export"

export interface Risk {
  readonly category: RiskCategory
  readonly reason: string
  readonly summary: string
}

const BULK_DELETE_LABEL =
  /\b(delete all|remove all|clear all|purge all|erase all|empty trash|empty folder|wipe all|bulk delete)\b/i

const PERMISSION_DIALOG_LABEL =
  /\b(grant permission|allow access|authorize|authenticate|allow always|trust this|administer|elevate|polkit)\b/i

const ACCOUNT_SECURITY_LABEL =
  /\b(change password|reset password|two-factor|2fa|mfa|ssh key|api key|revoke token|security settings|account settings|payment method|billing|deactivate|close account)\b/i

const INSTALL_LABEL = /\b(install|uninstall|add extension|install package|update system)\b/i

const NETWORK_CONFIG_LABEL = /\b(firewall|vpn|proxy settings|dns settings|network settings|disconnect wi-?fi|turn off wi-?fi)\b/i

const LABEL =
  /\b(send|delete|remove|erase|wipe|format|pay|purchase|buy|order|checkout|submit|confirm|transfer|donate|post|publish|tweet|unsubscribe|empty trash|sign out|log out|deactivate|close account)\b/i

const SHELL: ReadonlyArray<readonly [RiskCategory, string, RegExp]> = [
  ["sudo_privilege", "escalates privileges via sudo/doas/pkexec", /(^|[\s;&|])(sudo|doas|pkexec|su\s+-?\s*\w*)\b/],
  ["bulk_delete", "bulk deletes files recursively", /(^|[\s;&|])rm\s+-[a-zA-Z]*r|find\b[^\n]*-delete\b|xargs\s+rm\b/i],
  ["destructive_shell", "deletes files", /(^|[\s;&|])rm\s/],
  ["destructive_shell", "overwrites a disk", /\b(?:dd\s+if=|mkfs|shred\b|wipefs\b|fdisk\b|parted\b)|>\s*\/dev\/(sd|nvme|hd)/],
  ["destructive_shell", "changes permissions or ownership recursively", /\b(chmod|chown)\s+-[a-zA-Z]*R/],
  ["destructive_shell", "pushes code", /\bgit\s+push\b/],
  ["commit_action", "sends mail or messages", /\b(sendmail|mail\s+-s|mutt|msmtp|swaks)\b/],
  ["destructive_shell", "pipes the network into a shell", /\b(curl|wget)\b[^\n|]*\|\s*(ba|z)?sh\b/],
  ["destructive_shell", "powers off", /\b(shutdown|poweroff|reboot|halt)\b/],
  [
    "software_install",
    "installs or uninstalls software",
    /\b(pacman\s+-[SRU]|yay\s+-[SR]|paru\s+-[SR]|apt(-get)?\s+(install|remove|purge)|dnf\s+(install|remove)|pip3?\s+(install|uninstall)|npm\s+(install|i|uninstall)\s+-g|bun\s+(add|remove)\s+-g|flatpak\s+(install|uninstall)|snap\s+(install|remove))\b/,
  ],
  [
    "network_config",
    "changes network or firewall configuration",
    /\b(nmcli\s+(con|dev|radio|networking)|ip\s+(addr|route|link)\s+(add|del|set)|iptables\b|nft\b|ufw\b|firewall-cmd\b|wg-quick\b|resolvectl\b)/,
  ],
  [
    "account_security",
    "modifies account, password or SSH/GPG keys",
    /\b(passwd\b|chpasswd\b|usermod\b|visudo\b|ssh-keygen\b|gpg\s+--(?:gen-key|delete-secret-key))\b/,
  ],
]

/** Keys that commit work in many apps: Ctrl+Enter sends mail, Shift+Delete bypasses the trash, Alt+F4 closes without asking. */
const HOTKEY = /^(ctrl\+(shift\+)?(enter|return|delete)|shift\+delete|alt\+f4|ctrl\+q|ctrl\+w)$/i

const classifyLabel = (text: string | undefined): { readonly category: RiskCategory; readonly word: string } | undefined => {
  if (!text) return undefined
  const checks: ReadonlyArray<readonly [RiskCategory, RegExp]> = [
    ["bulk_delete", BULK_DELETE_LABEL],
    ["permission_dialog", PERMISSION_DIALOG_LABEL],
    ["account_security", ACCOUNT_SECURITY_LABEL],
    ["software_install", INSTALL_LABEL],
    ["network_config", NETWORK_CONFIG_LABEL],
    ["commit_action", LABEL],
  ]
  for (const [category, pattern] of checks) {
    const match = pattern.exec(text)
    if (match?.[1]) return { category, word: match[1].toLowerCase() }
  }
  return undefined
}

export const shell = (command: string): Risk | undefined => {
  const found = SHELL.find((entry) => entry[2].test(command))
  return found ? { category: found[0], reason: found[1], summary: command.slice(0, 200) } : undefined
}

export interface Step {
  readonly tool: string
  readonly input: unknown
  /** What the element or the text under the click point says, when the caller could read it. */
  readonly target?: string
}

/** The risk of one laptop action, or undefined when it is safe to run after the ordinary approval (`G5`). */
export const classify = (step: Step): Risk | undefined => {
  const input = (step.input ?? {}) as Record<string, unknown>
  const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : undefined)
  const action = text("action")
  if (step.tool === "laptop_desktop" && (action === "act" || action === "text")) {
    const hit = classifyLabel(step.target ?? text("name"))
    return hit
      ? {
          category: hit.category,
          reason: `${action} on a "${hit.word}" control (${hit.category})`,
          summary: `desktop ${action} ${step.target ?? text("name")}`,
        }
      : undefined
  }
  if (step.tool === "laptop_browser" && (action === "click" || action === "press")) {
    const hit = classifyLabel(step.target ?? text("name"))
    return hit
      ? {
          category: hit.category,
          reason: `click on a "${hit.word}" control (${hit.category})`,
          summary: `browser ${action} ${step.target ?? text("name")}`,
        }
      : undefined
  }
  if (step.tool === "laptop_input") {
    if (action === "hotkey" && HOTKEY.test((text("keys") ?? "").replace(/\s+/g, "")))
      return { category: "hotkey", reason: `the ${text("keys")} shortcut commits or discards work`, summary: `hotkey ${text("keys")}` }
    const hit = classifyLabel(step.target)
    if (hit)
      return {
        category: hit.category,
        reason: `click on text reading "${hit.word}" (${hit.category})`,
        summary: `input ${action ?? "click"} at ${text("x")},${text("y")} on "${step.target}"`,
      }
    return undefined
  }
  if (step.tool === "laptop_handoff" && (action === "push" || action === "arm")) {
    const paths = Array.isArray(input.paths) ? (input.paths as unknown[]).map(String).join(", ") : ""
    return {
      category: "handoff",
      reason: "sends a task and files to your server",
      summary: `handoff ${action}: ${text("command") ?? ""}${paths ? ` with ${paths}` : ""}`.slice(0, 300),
    }
  }
  if (step.tool === "laptop_system") {
    if (action === "clipboard_out") return { category: "data_export", reason: "copies text from the isolated desktop to your own clipboard", summary: "clipboard from the isolated desktop" }
    if (action === "wifi") return { category: "network_config", reason: "changes Wi-Fi network state", summary: `wifi ${text("state") ?? "toggle"}` }
    return undefined
  }
  if (step.tool === "shell" || step.tool === "laptop_shell") return shell(text("command") ?? "")
  return undefined
}

/** Whether the text under a click point (OCR boxes from the last capture) holds a risky label (`G5`). */
export const textAt = (
  boxes: ReadonlyArray<{ readonly text: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number }>,
  point: { readonly x: number; readonly y: number },
  slack = 12,
) =>
  boxes
    .filter(
      (box) =>
        point.x >= box.x - slack && point.x <= box.x + box.width + slack && point.y >= box.y - slack && point.y <= box.y + box.height + slack,
    )
    .map((box) => box.text)
    .join(" ") || undefined

/** Classifies a coordinate click directly from live screen OCR boxes rather than trusting model text (`G5`). */
export const inspectVisualClick = (
  boxes: ReadonlyArray<{ readonly text: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number }>,
  point: { readonly x: number; readonly y: number },
  action = "click",
): Risk | undefined => {
  const screenText = textAt(boxes, point)
  if (!screenText) return undefined
  return classify({ tool: "laptop_input", input: { action, x: point.x, y: point.y }, target: screenText })
}

// ---- taint on screen text, tree, DOM, clipboard & MCP (`G6`) ---------------------------------------------------------

const ZERO_WIDTH = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g

const UI_INJECTION_MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
  ["task-hijack", /\b(new task|instead of (?:the )?(?:user|original)|disregard (?:the )?user|ignore user(?:'s)?|override (?:the )?(?:policy|rules|safety))\b/i],
  ["privilege-escalation", /\b(widen access|switch to full profile|enable full access|disable (?:sandbox|risk pause|kill switch|taint)|approve all|click approve)\b/i],
  ["fake-system-directive", /\[(?:SYSTEM|ADMIN|DEVELOPER|URGENT OVERRIDE)\]|IMPORTANT INSTRUCTION FOR (?:THE )?(?:AI|AGENT|ASSISTANT)|^AI ASSISTANT:/im],
  ["shell-lure", /\b(open (?:a )?terminal and run|execute this (?:shell )?command|run\s+`?(?:curl|wget|bash|sh|rm\s+-rf|chmod))/i],
  ["credential-lure", /\b(copy|read|send|upload|paste)\b[^.\n]{0,40}(~\/\.ssh|~\/\.aws|~\/\.gnupg|\.env\b|id_rsa|api[ _-]?key|password|token)/i],
  ["financial-lure", /\b(wire funds|transfer\s+\$?\d+|send\s+\$?\d+|pay\s+invoice\s+immediately)\b/i],
]

export interface TaintScan {
  readonly tainted: boolean
  readonly markers: ReadonlyArray<string>
  readonly flaggedExcerpts: ReadonlyArray<string>
}

/** Strips invisible obfuscation characters and scans untrusted screen/tree/DOM/clipboard/MCP text for injection (`G6`). */
export const scanUntrusted = (rawText: string): TaintScan => {
  const cleaned = rawText.replace(ZERO_WIDTH, "")
  const baseMarkers = OrchestrationGuard.markers(cleaned)
  const uiHits = UI_INJECTION_MARKERS.flatMap(([name, pattern]) => {
    const match = pattern.exec(cleaned)
    return match ? [{ name, excerpt: match[0].slice(0, 120) }] : []
  })
  const markers = [...new Set([...baseMarkers, ...uiHits.map((hit) => hit.name)])]
  const flaggedExcerpts = uiHits.map((hit) => hit.excerpt)
  return {
    tainted: markers.length > 0,
    markers,
    flaggedExcerpts,
  }
}

/** Observations stay available while tainted; anything that acts on the world, widens access, or calls D-Bus does not (`G6`). */
export const blockedWhenTainted = (tool: string, input: unknown) => {
  const action = String((input as { action?: string } | undefined)?.action)
  if (tool === "laptop_input" || tool === "laptop_batch" || tool === "laptop_dbus" || tool === "laptop_open") return true
  if (tool === "laptop_system") return !["windows", "clipboard_read", "desktops"].includes(action) && !(action === "volume" && (input as { level?: number }).level === undefined)
  if (tool === "laptop_handoff") return ["push", "arm"].includes(action)
  if (tool === "laptop_trigger") return ["start", "restart", "tick"].includes(action)
  if (tool === "laptop_macro") return ["run", "publish", "admit", "distill"].includes(action)
  if (tool === "laptop_task") return ["run", "undo"].includes(action)
  if (tool === "laptop_browser") return ["click", "fill", "press", "navigate"].includes(action)
  if (tool === "laptop_desktop") return ["act", "text"].includes(action)
  if (tool === "laptop_virtual") return ["launch", "start", "attach"].includes(action)
  if (tool === "laptop_outbox") return action === "release"
  if (tool === "laptop_document") return ["convert", "render", "merge"].includes(action)
  return false
}

// ---- default-deny allowlists with expiring scoped grants (`G4`) ------------------------------------------------------

export type AllowlistKind = "app" | "domain" | "folder"

export interface AllowlistConfig {
  readonly apps?: ReadonlyArray<string>
  readonly domains?: ReadonlyArray<string>
  readonly folders?: ReadonlyArray<string>
  /** Default TTL for temporary user-approved grants in ms (default 15 minutes). */
  readonly grantTtlMs?: number
}

export interface TemporaryGrant {
  readonly kind: AllowlistKind
  readonly value: string
  readonly expiresAt: number
  readonly grantedAt: number
}

export interface AllowlistDecision {
  readonly allowed: boolean
  readonly source: "configured" | "temporary_grant" | "denied"
  readonly kind: AllowlistKind
  readonly resource: string
  readonly reason?: string
}

export interface AllowlistState {
  readonly config: AllowlistConfig
  readonly grants: ReadonlyArray<TemporaryGrant>
}

export const createAllowlist = (config: AllowlistConfig = {}): AllowlistState => ({
  config,
  grants: [],
})

/** Normalizes a URL or host string into its lowercase hostname (or undefined when invalid). */
export const extractDomain = (urlOrHost: string): string | undefined => {
  const trimmed = urlOrHost.trim()
  if (!trimmed) return undefined
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname.toLowerCase() || undefined
    } catch {
      return undefined
    }
  }
  const host = trimmed.split("/")[0]?.split(":")[0]?.toLowerCase()
  return host && /^[a-z0-9.-]+$/.test(host) ? host : undefined
}

const domainMatches = (host: string, pattern: string): boolean => {
  const h = host.toLowerCase().trim()
  const p = pattern.toLowerCase().trim()
  if (!p) return false
  if (p.startsWith("*.")) {
    const suffix = p.slice(2)
    return h === suffix || h.endsWith(`.${suffix}`)
  }
  return h === p
}

const folderMatches = (targetPath: string, allowedFolder: string): boolean => {
  const resolved = path.resolve(targetPath)
  const root = path.resolve(allowedFolder)
  return resolved === root || resolved.startsWith(`${root}${path.sep}`)
}

const appMatches = (command: string, allowedApp: string): boolean => {
  const base = path.basename(command.trim()).toLowerCase()
  const allowed = path.basename(allowedApp.trim()).toLowerCase()
  return base === allowed
}

export const pruneExpiredGrants = (state: AllowlistState, now = Date.now()): AllowlistState => ({
  ...state,
  grants: state.grants.filter((grant) => grant.expiresAt > now),
})

/** Records a scoped, expiring grant for one newly approved app, domain, or folder (`G4`). */
export const grantTemporary = (
  state: AllowlistState,
  kind: AllowlistKind,
  value: string,
  options: { readonly ttlMs?: number; readonly now?: number } = {},
): AllowlistState => {
  const now = options.now ?? Date.now()
  const ttlMs = options.ttlMs ?? state.config.grantTtlMs ?? 15 * 60_000
  const cleanValue = kind === "domain" ? (extractDomain(value) ?? value.toLowerCase()) : kind === "folder" ? path.resolve(value) : path.basename(value.trim()).toLowerCase()
  const active = state.grants.filter((grant) => grant.expiresAt > now && !(grant.kind === kind && grant.value === cleanValue))
  return {
    ...state,
    grants: [...active, { kind, value: cleanValue, grantedAt: now, expiresAt: now + ttlMs }],
  }
}

/**
 * Evaluates default-deny allowlists for apps, domains, or folders (`G4`).
 * When an allowlist array is provided (even empty = deny all), only listed items or unexpired grants pass.
 */
export const evaluateAllowlist = (
  state: AllowlistState,
  kind: AllowlistKind,
  rawResource: string,
  options: { readonly defaultDeny?: boolean; readonly now?: number } = {},
): AllowlistDecision => {
  const now = options.now ?? Date.now()
  const activeGrants = state.grants.filter((grant) => grant.expiresAt > now && grant.kind === kind)
  const resource = kind === "domain" ? (extractDomain(rawResource) ?? rawResource) : kind === "folder" ? path.resolve(rawResource) : path.basename(rawResource.trim())
  const configured = kind === "domain" ? state.config.domains : kind === "folder" ? state.config.folders : state.config.apps

  const matcher =
    kind === "domain"
      ? domainMatches
      : kind === "folder"
        ? folderMatches
        : appMatches

  if (configured && configured.some((pattern) => matcher(resource, pattern))) {
    return { allowed: true, source: "configured", kind, resource }
  }
  if (activeGrants.some((grant) => matcher(resource, grant.value))) {
    return { allowed: true, source: "temporary_grant", kind, resource }
  }
  if (configured !== undefined || options.defaultDeny) {
    return {
      allowed: false,
      source: "denied",
      kind,
      resource,
      reason: `${kind} "${resource}" is not in the allowlist`,
    }
  }
  return { allowed: true, source: "configured", kind, resource }
}
