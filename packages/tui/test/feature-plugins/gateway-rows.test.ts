import type { GatewayStatus } from "@opencode/client"
import { expect, test } from "bun:test"
import { modelRows } from "../../src/feature-plugins/system/center-model"
import { gatewayRows } from "../../src/feature-plugins/system/gateway-rows"
import { capabilityCheck, hiddenCheck } from "../../src/util/doctor"
import { hiddenAfterConnect, hiddenByConfig } from "../../src/util/hidden-providers"

const status = (patch: Partial<GatewayStatus> = {}): GatewayStatus => ({
  state: "running",
  url: "http://127.0.0.1:20128",
  version: "3.8.55",
  tested: "3.8.55",
  managed: true,
  kept: true,
  exposed: false,
  keySaved: true,
  manageable: true,
  accounts: [],
  connectable: [
    { id: "claude", name: "Claude Code", method: "signin", free: false, importable: false },
    { id: "codex", name: "Codex", method: "signin", free: false, importable: true },
    { id: "gemini", name: "Gemini API", method: "key", free: true, website: "https://x.test", importable: false },
    { id: "mine", name: "Mine", method: "server", free: false, importable: false },
  ],
  models: 12,
  ...patch,
})
const main = (patch: Partial<GatewayStatus>) => gatewayRows(status(patch))[0]!

test("Enter on the first row is always the next step", () => {
  expect(main({ state: "missing" }).actions[0]?.action).toEqual({ kind: "gateway.setup" })
  expect(main({ state: "stopped" }).actions[0]).toMatchObject({ label: "Start it", action: { kind: "gateway.setup" } })
  expect(main({ keySaved: false }).actions[0]).toMatchObject({ label: "Connect it", action: { kind: "gateway.setup" } })
  expect(main({}).actions[0]?.action).toEqual({ kind: "command", id: "model.list" })
  expect(main({ state: "missing", task: { running: true, step: "Installing" } })).toMatchObject({ title: "Installing…", actions: [] })
  expect(main({ state: "missing", task: { running: false, step: "Installing", error: "no space" } }).detail[0]).toEqual(["Last attempt", "no space"])
  expect(main({ exposed: true }).tone).toBe("warn")
})

test("every provider is one key press from being added, without a gate, and a gateway elsewhere shows no accounts", () => {
  const first = (id: string) => gatewayRows(status()).find((row) => row.id === `connect-${id}`)?.actions[0]?.action
  expect(first("claude")).toEqual({ kind: "gateway.signin", provider: "claude" })
  expect(first("gemini")).toMatchObject({ kind: "gateway.key", method: "key" })
  expect(first("mine")).toMatchObject({ kind: "gateway.key", method: "server" })
  expect(gatewayRows(status()).filter((row) => row.id.startsWith("connect-")).every((row) => row.tone === undefined)).toBe(true)
  expect(gatewayRows(status({ state: "remote", manageable: false }))).toHaveLength(1)
  const removal = gatewayRows(status({ accounts: [{ id: "1", provider: "claude", name: "me", method: "sign-in", active: true, status: "active" }] }))
    .find((row) => row.id === "account-1")!.actions.find((action) => action.key === "x")
  expect(removal?.confirm).toContain("me")
})

type Entries = Parameters<typeof hiddenByConfig>[0]
const deny = (resource: string, effect: "allow" | "deny") => ({ action: "provider.use", resource, effect })
const own = { type: "document", path: "/me/opencode.json", info: { policies: [deny("*", "deny"), deny("mine", "allow")], providers: { mine: {} } } }
const account = { type: "document", info: { providers: { opencode: {} } } }

test("an account left out by the person's own list is found, shown first, and offered a fix", () => {
  const entries = [account, own] as unknown as Entries
  expect([hiddenByConfig(entries, "opencode"), hiddenByConfig(entries, "mine")]).toEqual([true, false])
  const some = [{ ...own, info: { policies: [deny("open*", "deny"), deny("a.b", "deny")] } }] as unknown as Entries
  expect(["opencode", "reopen", "a.b", "axb"].map((id) => hiddenByConfig(some, id))).toEqual([true, false, true, false])
  expect(hiddenAfterConnect(entries, "opencode")).toEqual(["opencode"])
  expect(hiddenCheck(entries)[0]).toMatchObject({ status: "warn", fixCommand: "/models" })
  const rows = modelRows({ machine: { servers: [] }, proposals: [] } as unknown as Parameters<typeof modelRows>[0], [
    { id: "opencode", name: "me / OpenCode", models: ["a"], listed: 0, account: true, hidden: true },
  ])
  expect(rows.find((row) => row.id === "hidden-opencode")?.actions[0]?.action).toEqual({ kind: "provider.show", id: "opencode" })
})

test("a rule of the organization is not offered as something to undo", () => {
  const organization = { type: "document", info: { policies: [deny("*", "deny")], providers: { opencode: {} } } }
  expect(hiddenByConfig([organization] as unknown as Entries, "opencode")).toBe(false)
  expect(hiddenCheck([account] as unknown as Entries)).toEqual([])
})

test("computer use that was never turned on is off, not broken", () => {
  const laptop = { id: "computer:laptop", kind: "computer_use", mode: "auto", status: "missing", usable: false }
  expect(capabilityCheck([laptop])).toMatchObject({ status: "ok", detail: "0 usable · 1 off · 0 unusable" })
})
