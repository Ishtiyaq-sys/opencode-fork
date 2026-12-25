export * as ServerAuth from "./auth"

import { Context, Layer, Option, Redacted } from "effect"
import { createHash, createHmac, timingSafeEqual } from "node:crypto"

export type DecodedCredentials = {
  readonly username: string
  readonly password: Redacted.Redacted
}

export type Info = {
  readonly password: Option.Option<string>
  readonly username: string
}

// RFC 6265bis caps browser cookie Max-Age at 400 days.
export const SESSION_COOKIE_SECONDS = 400 * 24 * 60 * 60
export const FILE_TICKET_TTL_SECONDS = 60 * 60

export class Config extends Context.Service<Config, Info>()("@opencode/ServerAuthConfig") {
  static configLayer(input: Pick<Info, "password">) {
    return Layer.succeed(this, this.of({ ...input, username: "opencode" }))
  }

  static get layer() {
    return this.configLayer({ password: Option.none() })
  }
}

function passwordOf(config: Info) {
  if (Option.isNone(config.password) || config.password.value === "") return undefined
  return config.password.value
}

function equalSecret(actual: string, expected: string) {
  return timingSafeEqual(createHash("sha256").update(actual).digest(), createHash("sha256").update(expected).digest())
}

export function required(config: Info) {
  return passwordOf(config) !== undefined
}

/**
 * `H11`: what a credential may do. `full` is the server password and pairing sessions, as before. `read-only` is a token
 * minted from a full credential: it may only make requests that read (`GET`, `HEAD`, `OPTIONS`), so it can watch sessions
 * and events but cannot prompt, run tools, install or change config. `trigger` (`I1`) may do one thing: `POST` the doorbell of an
 * automation, which runs what that automation's owner already wrote, at most once a minute. It can read nothing.
 */
export type Scope = "full" | "read-only" | "trigger"
export const SCOPES: ReadonlyArray<Scope> = ["full", "read-only", "trigger"]
const TRIGGER_ROUTE = "/api/experimental/automation/:automationID/trigger"
export const TOKEN_TTL_DEFAULT_SECONDS = 24 * 60 * 60
export const TOKEN_TTL_MAX_SECONDS = 30 * 24 * 60 * 60

// Session tokens issued by pairing links are accepted anywhere the password is.
export function scopeOf(credentials: DecodedCredentials, config: Info, now = Date.now()): Scope | undefined {
  const expected = passwordOf(config)
  if (expected === undefined || credentials.username !== config.username) return undefined
  const password = Redacted.value(credentials.password)
  if (equalSecret(password, expected) || verifySession(password, config)) return "full"
  return verifyToken(password, config, now)
}

// Signed like a session, over the scope too and with its own key label, so a token never verifies as a session or the reverse.
// Rotating the password revokes every token.
export function issueToken(config: Info, scope: Scope, ttlSeconds: number, now = Date.now()) {
  const password = passwordOf(config)
  if (password === undefined) return
  const payload = `${scope}.${Math.floor(now / 1000) + Math.min(Math.max(1, Math.floor(ttlSeconds)), TOKEN_TTL_MAX_SECONDS)}`
  return `${payload}.${sign(password, payload, "opencode-token-v1")}`
}

export function verifyToken(token: string, config: Info, now = Date.now()): Scope | undefined {
  const password = passwordOf(config)
  if (password === undefined) return undefined
  const parts = token.split(".")
  const scope = SCOPES.find((candidate) => candidate === parts[0])
  const expires = Number(parts[1])
  if (parts.length !== 3 || scope === undefined || !Number.isSafeInteger(expires) || expires * 1000 <= now)
    return undefined
  const expected = Buffer.from(sign(password, `${parts[0]}.${parts[1]}`, "opencode-token-v1"))
  const actual = Buffer.from(parts[2])
  return actual.length === expected.length && timingSafeEqual(actual, expected) ? scope : undefined
}

/** `route` is the pattern the router selected, never the request's own text, which the router reads more loosely. */
export const mayWrite = (scope: Scope, method: string, route = "") =>
  scope === "full" ||
  (scope === "trigger"
    ? method.toUpperCase() === "POST" && route === TRIGGER_ROUTE
    : ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()))

export function authorized(credentials: DecodedCredentials, config: Info) {
  return scopeOf(credentials, config) !== undefined
}

// Sessions are signed with a key derived from the server password, so rotating the password revokes every session.
// Keep the `<seconds>.<mac>` format with a future timestamp so already-paired tokens remain valid and newly minted
// tokens stay accepted if the server rolls back to an older version that still checks expiry.
export function issueSession(config: Info, now = Date.now()) {
  const password = passwordOf(config)
  if (password === undefined) return
  const stamp = String(Math.floor(now / 1000) + SESSION_COOKIE_SECONDS)
  return `${stamp}.${sign(password, stamp)}`
}

export function verifySession(token: string, config: Info) {
  const password = passwordOf(config)
  if (password === undefined) return false
  return verifySignature(token, (timestamp) => sign(password, timestamp)) !== undefined
}

// File tickets stand in for credentials on media URLs, which cannot carry a header. Each is signed with its own key
// over its expiry and the exact machine path, so it reads that one file, can't pass as a session or the reverse, and
// is revoked with the password like a session. `expires` is in milliseconds, as the API reports times.
export function issueFileTicket(config: Info, path: string, now = Date.now()) {
  const password = passwordOf(config)
  if (password === undefined) return
  const expires = String(Math.floor(now / 1000) + FILE_TICKET_TTL_SECONDS)
  return {
    ticket: `${expires}.${sign(password, `${expires}\n${path}`, FILE_TICKET_KEY)}`,
    expires: Number(expires) * 1000,
  }
}

export function verifyFileTicket(ticket: string, path: string, config: Info, now = Date.now()) {
  const password = passwordOf(config)
  if (password === undefined) return false
  const expires = verifySignature(ticket, (timestamp) => sign(password, `${timestamp}\n${path}`, FILE_TICKET_KEY))
  return expires !== undefined && expires * 1000 > now
}

function verifySignature(token: string, mac: (timestamp: string) => string) {
  const parts = token.split(".")
  if (parts.length !== 2 || !/^\d+$/.test(parts[0])) return undefined
  const timestamp = Number(parts[0])
  if (!Number.isSafeInteger(timestamp)) return undefined
  const expected = Buffer.from(mac(parts[0]))
  const actual = Buffer.from(parts[1])
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined
  return timestamp
}

// Browsers share cookies across ports on the same host, so the name carries the port to keep local servers apart.
export function sessionCookieName(host: string | undefined) {
  const port = URL.parse(`http://${host ?? ""}`)?.port
  return port ? `opencode_session_${port}` : "opencode_session"
}

const SESSION_KEY = "opencode-session-v1"
const FILE_TICKET_KEY = "opencode-machine-file-v1"

function sign(password: string, payload: string, label = SESSION_KEY) {
  const key = createHmac("sha256", password).update(label).digest()
  return createHmac("sha256", key).update(payload).digest("base64url")
}
