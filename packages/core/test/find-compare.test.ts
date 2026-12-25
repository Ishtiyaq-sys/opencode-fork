import { expect, test } from "bun:test"
import type { FindAdapters } from "@opencode/core/find/adapters"
import { FindCompare } from "@opencode/core/find/compare"

const item = (kind: FindAdapters.Candidate["kind"], name: string) => ({ kind, name, description: "", source: "npm", sourceUrl: "", archived: false, installSpec: "" }) as FindAdapters.Candidate
const installed = { skills: ["humanizer", "Brand Guidelines"], mcp: ["sqlite", "git"] }

test("F3: a found skill or MCP server is marked installed by name; other kinds are not judged", () => {
  expect(FindCompare.standing(item("skill", "humanizer"), installed)).toBe("installed")
  expect(FindCompare.standing(item("skill", "brand-guidelines"), installed)).toBe("installed")
  expect(FindCompare.standing(item("skill", "pdf"), installed)).toBe("new")
  expect(FindCompare.standing(item("mcp", "io.github.acme/SQLite"), installed)).toBe("installed")
  expect(FindCompare.standing(item("mcp", "io.github.acme/postgres"), installed)).toBe("new")
  expect(FindCompare.standing(item("plugin", "anything"), installed)).toBe("unknown")
})
