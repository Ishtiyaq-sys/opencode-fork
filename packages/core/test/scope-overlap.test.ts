import { expect, test } from "bun:test"
import { ScopeOverlap } from "@opencode/core/orchestration/scope-overlap"

const live = (directory: string, scope: string[]) => ({ directory, mission: "m", scope })

test("scopes overlap when one directory prefix contains the other, and never across repositories or when read-only", () => {
  const runs = [live("/a", ["src/payments/*"]), live("/b", ["src/*"])]
  expect(ScopeOverlap.conflicts(runs, "/a", ["src/*"])).toHaveLength(1)
  expect(ScopeOverlap.conflicts(runs, "/a", ["src/payments/x.ts"])).toHaveLength(1)
  expect(ScopeOverlap.conflicts(runs, "/a", ["src/orders/*"])).toHaveLength(0)
  expect(ScopeOverlap.conflicts(runs, "/c", ["src/*"])).toHaveLength(0)
  expect(ScopeOverlap.conflicts(runs, "/a", [])).toHaveLength(0)
  expect(ScopeOverlap.notice([])).toBe("")
  expect(ScopeOverlap.notice(ScopeOverlap.conflicts(runs, "/a", ["src/*"]))).toContain("Conflict: 1")
})
