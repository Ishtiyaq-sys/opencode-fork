import { expect, test } from "bun:test"
import { healthCsv, loadHealthState, storageKey } from "./data"

test("loads saved preferences and creates a report", () => {
  const state = loadHealthState(JSON.stringify({ checks: { build: false }, compact: true }))
  expect(state).toEqual({ checks: { build: false, tests: true, review: false, docs: false }, compact: true })
  expect(healthCsv(state)).toBe("check,status\nbuild,needs-attention\ntests,complete\nreview,needs-attention\ndocs,needs-attention")
  expect(storageKey).toBe("opencode.project-health.v1")
})

test("uses example defaults for invalid data", () => expect(loadHealthState(null)).toEqual(loadHealthState("not json")))
