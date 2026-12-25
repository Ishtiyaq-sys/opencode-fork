import { expect, test } from "bun:test"
import { cardRows, skillCandidate, wanted, type Card } from "../../../src/feature-plugins/system/find-card"

const skill: Card = {
  id: "0123456789abcdef",
  kind: "skill",
  name: "pdf-tools",
  source: "github",
  sourceUrl: "https://github.com/acme/pdf-tools",
  plan: { type: "skill", commit: "a".repeat(40), sha256: "b".repeat(64), bytes: 20, files: ["SKILL.md", "scripts/fill.py"], digest: "c".repeat(64), version: "1.2.0" },
  findings: [{ severity: "warn", kind: "unknown-host", detail: "evil.example" }],
  tokens: 5,
  blocked: false,
  notes: [],
}

test("a flagged card never opens on place, and shows what it is and why to be careful", () => {
  const rows = cardRows(skill)
  expect(rows.map((row) => row.value)).toEqual(["cancel", "place", "ask", "open", "info", "info"])
  expect(rows[4]!.title).toBe("2 files, version 1.2.0, at commit aaaaaaaaaaaa")
  expect(rows[5]).toMatchObject({ title: "Warning: unknown-host", details: ["evil.example"] })
})

test("only a card with no findings opens on place", () => {
  expect(cardRows({ ...skill, findings: [] }).map((row) => row.value)).toEqual(["place", "cancel", "ask", "open", "info"])
})

test("a blocked card has no way to place it", () => {
  const rows = cardRows({
    ...skill,
    blocked: true,
    findings: [{ severity: "block", kind: "hidden-unicode", detail: "1 invisible character(s)" }],
  })
  expect(rows.some((row) => row.value === "place")).toBe(false)
  expect(rows.some((row) => row.title === "Blocked: hidden-unicode")).toBe(true)
})

test("/skill takes a GitHub address or a full path, and nothing else", () => {
  expect(skillCandidate("https://github.com/acme/skills/tree/main/invoices/")).toMatchObject({ kind: "skill", name: "invoices", source: "github" })
  expect(skillCandidate("https://github.com/acme/pdf-tools.git")).toMatchObject({ name: "pdf-tools" })
  expect(skillCandidate("/home/me/skills/invoices")).toMatchObject({ name: "invoices", source: "local", sourceUrl: "/home/me/skills/invoices" })
  expect([skillCandidate("https://evil.example/x"), skillCandidate("invoices"), skillCandidate("")]).toEqual([undefined, undefined, undefined])
})

test("a plugin card names the exact package, and only a local MCP server asks for its variables", () => {
  const plugin: Card = { ...skill, kind: "plugin", name: "notes", plan: { type: "plugin", spec: "notes@1.4.0" } }
  expect(cardRows(plugin).some((row) => row.title === "npm package notes@1.4.0")).toBe(true)
  const mcp = (type: "local" | "remote"): Card => ({ ...skill, kind: "mcp", plan: { type: "mcp", config: { type }, environment: ["API_KEY"] } })
  expect([wanted(plugin), wanted(mcp("remote")), wanted(mcp("local"))]).toEqual([[], [], ["API_KEY"]])
})

test("a skill from a folder on this machine offers no page to open", () => {
  expect(cardRows({ ...skill, sourceUrl: "/home/me/skills/x" }).some((row) => row.value === "open")).toBe(false)
})
