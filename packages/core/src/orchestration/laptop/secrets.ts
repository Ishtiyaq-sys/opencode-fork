export * as LaptopSecrets from "./secrets.js"

import crypto from "crypto"
import os from "os"
import path from "path"
import { LaptopAudit } from "./audit.js"

/**
 * Secret hygiene (`G8`): refuses typing into password/secure UI fields (handing off to the user), blocks reading
 * credential files, provides a task-scoped in-memory credential broker whose secrets never hit logs/images/disk,
 * and scrubs brokered + environment secrets from every output.
 */

export const PASSWORD_ROLES: ReadonlySet<string> = new Set(["password text", "password", "password-text"])
const SECRET_FIELD_NAME = /\b(password|passcode|passphrase|pin code|otp|2fa|mfa|security code|cvv|cvc|secret key|api key|access token)\b/i
const TEXT_INPUT_ROLES: ReadonlySet<string> = new Set(["text", "entry", "textbox", "searchbox", "combobox", "password text", "password"])

export interface FieldDescriptor {
  readonly role?: string
  readonly name?: string
  readonly secret?: boolean
}

/** Whether a desktop AT-SPI or browser DOM control is a password/secure field that must be handed off to the user (`G8`). */
export const isSecretField = (field: FieldDescriptor | undefined): boolean => {
  if (!field) return false
  if (field.secret === true) return true
  const role = (field.role ?? "").toLowerCase().trim()
  if (PASSWORD_ROLES.has(role)) return true
  if (TEXT_INPUT_ROLES.has(role) && field.name && SECRET_FIELD_NAME.test(field.name)) return true
  return false
}

export const SECRET_HANDOFF_MESSAGE =
  "Refused to type into a password or secure field (G8): hand off credential entry to the user."

const CREDENTIAL_DIR_SEGMENTS: ReadonlyArray<string> = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  path.join(".config", "gh"),
  path.join(".config", "gcloud"),
  path.join(".config", "1Password"),
  path.join(".config", "Bitwarden"),
  path.join(".config", "keepassxc"),
  path.join(".local", "share", "keyrings"),
  path.join(".local", "share", "kwalletd"),
]

const CREDENTIAL_BASENAMES: ReadonlySet<string> = new Set([
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".env",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
  "credentials",
  "credentials.json",
  "key4.db",
  "logins.json",
  "login data",
  "cookies",
  "web data",
  "screen-memory.key",
])

const CREDENTIAL_EXTENSIONS = /\.(pem|key|p12|pfx|jks|kdbx|asc|gpg)$/i

const expandHome = (rawPath: string, homeDir = os.homedir()): string =>
  rawPath === "~"
    ? homeDir
    : rawPath.startsWith("~/")
      ? path.join(homeDir, rawPath.slice(2))
      : rawPath.replace(/^\$HOME(?=\/|$)/, homeDir)

/** Whether a filesystem path points to a credential directory, key file, dotenv, or browser secret store (`G8`). */
export const isCredentialPath = (rawPath: string, homeDir = os.homedir()): boolean => {
  if (!rawPath || !rawPath.trim()) return false
  const resolved = path.resolve(expandHome(rawPath.trim(), homeDir))
  const lower = resolved.toLowerCase()
  const base = path.basename(resolved).toLowerCase()

  if (CREDENTIAL_BASENAMES.has(base)) return true
  if (/^\.env(\.[a-z0-9_.-]+)?$/i.test(base) && !/\.example$|\.sample$|\.template$/i.test(base)) return true
  if (CREDENTIAL_EXTENSIONS.test(base)) return true
  if (lower.endsWith(`${path.sep}.docker${path.sep}config.json`)) return true

  for (const seg of CREDENTIAL_DIR_SEGMENTS) {
    const absSeg = path.resolve(homeDir, seg).toLowerCase()
    if (lower === absSeg || lower.startsWith(`${absSeg}${path.sep}`)) return true
    const marker = `${path.sep}${seg.toLowerCase()}`
    if (lower.endsWith(marker) || lower.includes(`${marker}${path.sep}`)) return true
  }
  return false
}

/** Finds the first credential file path referenced inside a shell command, or undefined when clean (`G8`). */
export const credentialPathInShell = (command: string, homeDir = os.homedir()): string | undefined => {
  const tokens = command
    .split(/[\s;&|<>()'"`]+/)
    .map((token) => token.trim())
    .filter(Boolean)
  return tokens.find((token) => {
    if (token.startsWith("-") && !token.includes("/")) return false
    if (!token.includes("/") && !token.startsWith("~") && !token.startsWith(".") && !CREDENTIAL_EXTENSIONS.test(token)) return false
    return isCredentialPath(token, homeDir)
  })
}

// ---- Task-scoped credential broker (`G8`) ----------------------------------------------------------------------------

export interface BrokerHandle {
  readonly id: string
  readonly name: string
  readonly taskID: string
  readonly allowedHosts?: ReadonlyArray<string>
  readonly expiresAt: number
  readonly maxUses: number
}

interface StoredSecret {
  readonly handle: BrokerHandle
  readonly value: string
  uses: number
  revoked: boolean
}

export interface CredentialBroker {
  /** Registers a scoped secret for one task; returns only metadata (never the raw value). */
  readonly issue: (input: {
    readonly name: string
    readonly value: string
    readonly taskID: string
    readonly allowedHosts?: ReadonlyArray<string>
    readonly ttlMs?: number
    readonly maxUses?: number
    readonly now?: number
  }) => BrokerHandle
  /** Consumes a secret only when taskID, optional host, TTL and use count all pass. */
  readonly consume: (
    handleId: string,
    context: { readonly taskID: string; readonly host?: string; readonly now?: number },
  ) => { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string }
  /** Revokes all secrets bound to `taskID` on completion, stop, or panic. */
  readonly revokeTask: (taskID: string) => number
  /** Scrubs environment secrets AND every value ever issued by this broker from `text`. */
  readonly redact: (text: string, env?: Readonly<Record<string, string | undefined>>) => string
  /** Lists non-secret metadata for active handles (safe for status/health displays). */
  readonly list: (taskID?: string) => ReadonlyArray<BrokerHandle>
}

const hostAllowed = (host: string | undefined, allowedHosts: ReadonlyArray<string> | undefined): boolean => {
  if (!allowedHosts || allowedHosts.length === 0) return true
  if (!host) return false
  const clean = host.toLowerCase().trim()
  return allowedHosts.some((pattern) => {
    const p = pattern.toLowerCase().trim()
    return p.startsWith("*.") ? clean === p.slice(2) || clean.endsWith(p.slice(1)) : clean === p
  })
}

/** Creates an in-memory, task-scoped credential broker (`G8`). Secrets are never serialized to disk or logs. */
export const createBroker = (): CredentialBroker => {
  const store = new Map<string, StoredSecret>()
  const knownValues = new Set<string>()

  return {
    issue: (input) => {
      const now = input.now ?? Date.now()
      const handle: BrokerHandle = {
        id: `cred_${crypto.randomBytes(8).toString("hex")}`,
        name: input.name,
        taskID: input.taskID,
        ...(input.allowedHosts ? { allowedHosts: [...input.allowedHosts] } : {}),
        expiresAt: now + (input.ttlMs ?? 15 * 60_000),
        maxUses: input.maxUses ?? 1,
      }
      store.set(handle.id, { handle, value: input.value, uses: 0, revoked: false })
      if (input.value.length >= 4) knownValues.add(input.value)
      return handle
    },
    consume: (handleId, context) => {
      const entry = store.get(handleId)
      if (!entry || entry.revoked) return { ok: false, reason: `Credential ${handleId} is unknown or revoked` }
      const now = context.now ?? Date.now()
      if (now > entry.handle.expiresAt) {
        entry.revoked = true
        return { ok: false, reason: `Credential ${entry.handle.name} has expired` }
      }
      if (entry.handle.taskID !== context.taskID) {
        return { ok: false, reason: `Credential ${entry.handle.name} is scoped to a different task` }
      }
      if (!hostAllowed(context.host, entry.handle.allowedHosts)) {
        return { ok: false, reason: `Credential ${entry.handle.name} is not allowed for host ${context.host ?? "(none)"}` }
      }
      if (entry.uses >= entry.handle.maxUses) {
        entry.revoked = true
        return { ok: false, reason: `Credential ${entry.handle.name} reached its max uses (${entry.handle.maxUses})` }
      }
      entry.uses += 1
      if (entry.uses >= entry.handle.maxUses) entry.revoked = true
      return { ok: true, value: entry.value }
    },
    revokeTask: (taskID) => {
      let count = 0
      for (const entry of store.values()) {
        if (entry.handle.taskID !== taskID || entry.revoked) continue
        entry.revoked = true
        count += 1
      }
      return count
    },
    redact: (text, env = process.env) => LaptopAudit.redactText(text, env, [...knownValues]),
    list: (taskID) =>
      [...store.values()]
        .filter((entry) => !entry.revoked && (taskID === undefined || entry.handle.taskID === taskID))
        .map((entry) => entry.handle),
  }
}
