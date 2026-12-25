import { describe, expect, test } from "bun:test"
import path from "node:path"
import { GatewayCatalog } from "../../src/gateway/catalog"
import { OmniRoute } from "../../src/gateway/omniroute"
import { GatewayProviders } from "../../src/gateway/providers"
import { tmpdir } from "../fixture/tmpdir"

const item = (id: string, owned_by: string, extra: Partial<GatewayCatalog.Item> = {}): GatewayCatalog.Item => ({ id, owned_by, ...extra })
const listed = (items: GatewayCatalog.Item[], accounts?: string[], named: string[] = []) =>
  GatewayCatalog.select(items, { ...(accounts ? { accounts: new Set(accounts) } : {}), named: new Set(named) }).map((entry) => entry.id)

describe("the gateway's model list", () => {
  const items = [
    item("auto", "combo"),
    item("auto/best-coding", "combo"),
    item("my-team", "combo"),
    item("cc/opus", "claude"),
    item("claude/opus", "claude", { parent: "cc/opus" }),
    item("cc/opus-high", "claude"),
    item("no-think/cc/opus", "claude"),
    item("cx/review", "codex", { visibility: "hide" }),
    item("gemini/flash-tts-preview", "gemini"),
    item("gemini/embed", "gemini", { type: "embedding" }),
    item("dva/opus", "devin"),
    item("antigravity/sonnet-low", "antigravity"),
  ]
  test("shows each usable model once, and only for providers with an account", () => {
    expect(listed(items, ["claude", "codex", "gemini", "antigravity"])).toEqual(["auto", "my-team", "cc/opus", "antigravity/sonnet-low"])
  })
  test("keeps what the config names, even an effort copy or one without an account", () => {
    expect(listed(items, ["claude"], ["cc/opus-high", "dva/opus"])).toEqual(["auto", "my-team", "cc/opus", "cc/opus-high", "dva/opus"])
  })
  test("lists nothing while no account is connected", () => {
    expect(listed(items, [])).toEqual([])
  })
  test("does not guess when the accounts of a remote gateway are unknown", () => {
    expect(listed(items)).toContain("dva/opus")
  })
})

test("a gateway address needs https unless it is this computer", () => {
  expect(OmniRoute.address("localhost:20128/v1")).toEqual({ url: "http://localhost:20128" })
  expect(OmniRoute.address("gateway.example.com/v1/")).toEqual({ url: "https://gateway.example.com" })
  for (const bad of ["http://gateway.example.com", "http://127.0.0.1.evil.com", "https://me:pw@x.com", "::"]) expect(OmniRoute.address(bad)).toHaveProperty("problem")
})

test("messages never carry a credential", () => {
  for (const secret of ["sk-abcdefghij123456", "AIzaSyA1234567890abc", "ya29.a0AfB_abcdefgh"]) expect(OmniRoute.redact(`failed with ${secret} today`)).not.toContain(secret)
  expect(OmniRoute.redact('{"refresh_token":"1//0gabcdefghij"}')).not.toContain("0gabcdefghij")
})

test("a pasted code is read from the page's text or the address bar", () => {
  expect(OmniRoute.parseCode(" abc#st ")).toEqual({ code: "abc", state: "st" })
  expect(OmniRoute.parseCode("http://localhost:8080/callback?code=abc&state=st")).toEqual({ code: "abc", state: "st" })
  expect(OmniRoute.parseCode("").code).toBeUndefined()
})

test("every provider in the gateway's own catalogue is offered by kind, the well-known ones first", async () => {
  await using dir = await tmpdir()
  await Bun.write(
    path.join(dir.path, "bin/cli/provider-catalog.mjs"),
    `export const loadAvailableProviders = () => [
      { id: "zeta", name: "Zeta", category: "api-key", hasFree: true, website: "https://z.test" },
      { id: "claude", name: "Claude Code", category: "oauth" },
      { id: "web", name: "Web", category: "web-cookie" },
      { id: "mine", name: "Mine", category: "local" },
      { id: "open", name: "Open", category: "noauth" },
      { id: "old", name: "Old", category: "oauth", deprecated: true },
      { id: "find", name: "Find", category: "search" },
    ]`,
  )
  const offered = await GatewayProviders.all(dir.path)
  expect(offered.map((item) => [item.id, item.method])).toEqual([["claude", "signin"], ["zeta", "key"], ["web", "session"], ["mine", "server"]])
  expect(offered[1]).toEqual({ id: "zeta", name: "Zeta", method: "key", free: true, website: "https://z.test" })
})

test("quotas are read in both shapes providers report", () => {
  const owner = { name: "me", provider: "claude" }
  expect(OmniRoute.quotaRows(owner, { quotas: { weekly: { used: 44, total: 100 }, open: { unlimited: true, remainingPercentage: 100 } } })).toEqual([
    { account: "me (claude)", window: "weekly", remainingPct: 56 },
  ])
  expect(OmniRoute.quotaRows(owner, { quotaGroups: [{ id: "g", displayName: "Gemini", windows: { weekly: { remainingPercentage: 0 } } }] })[0]).toMatchObject({ window: "Gemini weekly", remainingPct: 0 })
})
