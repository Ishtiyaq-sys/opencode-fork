import { expect, test } from "bun:test"
import { LearningExperience } from "@opencode/core/learning/experience"
import { LearningShare } from "@opencode/core/learning/share"
import type { MemoryStore } from "@opencode/core/memory/store"

const entry = (scope: string, over: Partial<LearningExperience.Provenance> = {}, kind: LearningExperience.Kind = "recovery_strategy"): MemoryStore.Entry => ({
  scope,
  key: LearningExperience.keyOf(kind, "port in use"),
  value: 'A port_in_use failure in "Add a CSV export to reports" at /home/me/shop/server.ts was recovered by picking a free port.',
  source: "learning:verified",
  meta: { kind, trust: "verified", origin: "execution", context: "", applicability: {}, evidence: ["ev"], refs: [], observedAt: 1, uses: 0, successes: 0, failures: 0, ...over },
  time_created: 1,
  time_updated: 1,
})
const propose = (...entries: MemoryStore.Entry[]) => LearningShare.propose(entries, 5)

test("a lesson is shared once two projects verified it, without the names of either", () => {
  expect(propose(entry("project:a")).put).toEqual([])
  const [shared] = propose(entry("project:a"), entry("project:b")).put
  expect(shared).toMatchObject({ value: "A port_in_use failure at <path> was recovered by picking a free port.", source: "learning:verified", meta: { trust: "verified", context: "verified in 2 projects" } })
})

test("one project's lesson is shared as a candidate after it helped twice, never after a failure", () => {
  expect(propose(entry("project:a", { uses: 2, successes: 2 })).put[0]?.meta.trust).toBe("observed")
  expect(propose(entry("project:a", { uses: 3, successes: 2, failures: 1 })).put).toEqual([])
})

test("decisions, items tied to paths and unproven notes stay in their project", () => {
  expect(propose(entry("project:a", {}, "decision"), entry("project:b", {}, "decision")).put).toEqual([])
  expect(propose(entry("project:a", { applicability: { paths: ["src"] } }), entry("project:b")).put).toEqual([])
  expect(propose(entry("project:a", { trust: "observed" }), entry("project:b", { trust: "observed" })).put).toEqual([])
})

test("a shared item goes when no project backs it, and what the person said stays", () => {
  const shared = entry("global", { refs: ["project:a", "project:b"] })
  expect(propose(shared).remove).toEqual([shared.key])
  expect(propose(shared, entry("project:a")).remove).toEqual([])
  expect(propose(entry("global", { trust: "confirmed" })).remove).toEqual([])
})
