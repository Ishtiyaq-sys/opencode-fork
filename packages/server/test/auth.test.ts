import { expect, test } from "bun:test"
import { ServerAuth } from "@opencode/server/auth"
import { Option, Redacted } from "effect"

test("accepts only the fixed opencode username", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make("secret") }, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "custom", password: Redacted.make("secret") }, config)).toBe(false)
})

test("session tokens do not expire, resist tampering, and are revoked by changing the password", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const now = Date.now()
  const token = ServerAuth.issueSession(config, now)
  if (!token) throw new Error("Expected a session token")
  expect(ServerAuth.verifySession(token, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make(token) }, config)).toBe(true)
  const past = ServerAuth.issueSession(config, now - (ServerAuth.SESSION_COOKIE_SECONDS + 60) * 1000)
  if (!past) throw new Error("Expected a past session token")
  expect(Number(past.split(".")[0]) * 1000).toBeLessThan(now)
  expect(ServerAuth.verifySession(past, config)).toBe(true)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make(past) }, config)).toBe(true)
  expect(ServerAuth.verifySession(past, { ...config, password: Option.some("rotated") })).toBe(false)
  expect(ServerAuth.verifySession(`${token}x`, config)).toBe(false)
  const parts = token.split(".")
  expect(Number(parts[0])).toBe(Math.floor(now / 1000) + ServerAuth.SESSION_COOKIE_SECONDS)
  expect(ServerAuth.verifySession(`${Number(parts[0]) + 1}.${parts[1]}`, config)).toBe(false)
  expect(ServerAuth.verifySession(token, { ...config, password: Option.some("rotated") })).toBe(false)
  expect(ServerAuth.issueSession({ ...config, password: Option.none() })).toBeUndefined()
})

test("H11: scoped tokens carry their scope, expire, resist tampering, and are not sessions", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const now = Date.now()
  const read = ServerAuth.issueToken(config, "read-only", 60, now)
  if (!read) throw new Error("Expected a token")
  const as = (password: string) =>
    ServerAuth.scopeOf({ username: "opencode", password: Redacted.make(password) }, config, now)
  expect(as(read)).toBe("read-only")
  expect(as("secret")).toBe("full")
  expect(as(ServerAuth.issueToken(config, "full", 60, now)!)).toBe("full")
  expect(ServerAuth.verifyToken(read, config, now + 61_000)).toBeUndefined()
  // Changing the scope in the token, or presenting it as a session, does not widen it.
  expect(as(read.replace("read-only", "full"))).toBeUndefined()
  expect(ServerAuth.verifySession(read, config)).toBe(false)
  expect(as(`${read}x`)).toBeUndefined()
  expect(ServerAuth.verifyToken(read, { ...config, password: Option.some("rotated") }, now)).toBeUndefined()
  // A request never asks for more than the maximum life.
  expect(Number(ServerAuth.issueToken(config, "read-only", 10 ** 9, now)!.split(".")[1]) - Math.floor(now / 1000)).toBe(
    ServerAuth.TOKEN_TTL_MAX_SECONDS,
  )
  expect(ServerAuth.mayWrite("read-only", "POST")).toBe(false)
  expect(ServerAuth.mayWrite("read-only", "get")).toBe(true)
  expect(ServerAuth.mayWrite("full", "DELETE")).toBe(true)
})

test("I1: a trigger token may ring one kind of doorbell and nothing else", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const token = ServerAuth.issueToken(config, "trigger", 60)!
  expect(ServerAuth.verifyToken(token, config)).toBe("trigger")
  const bell = "/api/experimental/automation/:automationID/trigger"
  expect(ServerAuth.mayWrite("trigger", "POST", bell)).toBe(true)
  // Not a read, not another route, not another method, not a path that only ends alike.
  expect(ServerAuth.mayWrite("trigger", "GET", bell)).toBe(false)
  expect(ServerAuth.mayWrite("trigger", "POST", "/api/experimental/automation/:automationID/pause")).toBe(false)
  expect(ServerAuth.mayWrite("trigger", "POST", "/api/experimental/automation")).toBe(false)
  expect(ServerAuth.mayWrite("trigger", "POST")).toBe(false)
  // A token for one scope never passes as another.
  expect(ServerAuth.verifyToken(token.replace("trigger", "full"), config)).toBeUndefined()
})

test("file tickets are scoped to one path, expire, resist tampering, and never pass as sessions", () => {
  const config = { password: Option.some("secret"), username: "opencode" }
  const now = Date.now()
  const path = "gpu:~/clip.mp4"
  const issued = ServerAuth.issueFileTicket(config, path, now)
  if (!issued) throw new Error("Expected a file ticket")
  const { ticket } = issued
  expect(issued.expires).toBe((Math.floor(now / 1000) + ServerAuth.FILE_TICKET_TTL_SECONDS) * 1000)
  expect(ServerAuth.verifyFileTicket(ticket, path, config, now)).toBe(true)
  expect(ServerAuth.verifyFileTicket(ticket, "gpu:~/other.mp4", config, now)).toBe(false)
  expect(ServerAuth.verifyFileTicket(ticket, path, config, issued.expires)).toBe(false)
  expect(ServerAuth.verifyFileTicket(`${ticket}x`, path, config, now)).toBe(false)
  const parts = ticket.split(".")
  expect(ServerAuth.verifyFileTicket(`${Number(parts[0]) + 1}.${parts[1]}`, path, config, now)).toBe(false)
  expect(ServerAuth.verifyFileTicket(ticket, path, { ...config, password: Option.some("rotated") }, now)).toBe(false)
  expect(ServerAuth.verifySession(ticket, config)).toBe(false)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make(ticket) }, config)).toBe(false)
  const session = ServerAuth.issueSession(config, now)
  if (!session) throw new Error("Expected a session token")
  expect(ServerAuth.verifyFileTicket(session, path, config, now)).toBe(false)
  expect(ServerAuth.issueFileTicket({ ...config, password: Option.none() }, path)).toBeUndefined()
})

test("empty passwords disable auth consistently and non-canonical expiry strings are rejected", () => {
  const empty = { password: Option.some(""), username: "opencode" }
  expect(ServerAuth.required(empty)).toBe(false)
  expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make("") }, empty)).toBe(false)
  expect(ServerAuth.issueSession(empty)).toBeUndefined()
  expect(ServerAuth.verifySession("1.abc", empty)).toBe(false)
  expect(ServerAuth.issueFileTicket(empty, "gpu:~/a.png")).toBeUndefined()
  expect(ServerAuth.verifyFileTicket("1.abc", "gpu:~/a.png", empty)).toBe(false)

  const config = { password: Option.some("secret"), username: "opencode" }
  const now = Date.now()
  const session = ServerAuth.issueSession(config, now)
  const file = ServerAuth.issueFileTicket(config, "gpu:~/a.png", now)
  if (!session || !file) throw new Error("Expected tokens")
  const [sessionExp, sessionMac] = session.split(".")
  const [fileExp, fileMac] = file.ticket.split(".")
  expect(ServerAuth.verifySession(` ${sessionExp}.${sessionMac}`, config)).toBe(false)
  expect(ServerAuth.verifySession(`+${sessionExp}.${sessionMac}`, config)).toBe(false)
  expect(ServerAuth.verifySession(`0x${Number(sessionExp).toString(16)}.${sessionMac}`, config)).toBe(false)
  expect(ServerAuth.verifyFileTicket(` ${fileExp}.${fileMac}`, "gpu:~/a.png", config, now)).toBe(false)
  expect(ServerAuth.verifyFileTicket(`+${fileExp}.${fileMac}`, "gpu:~/a.png", config, now)).toBe(false)
})
