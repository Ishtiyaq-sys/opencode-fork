import { spendRows } from "../src/component/usage"
import { describe, expect, test } from "bun:test"
import { parsePrice } from "../src/feature-plugins/system/add-model"
import { snapshotChips, spendText, type Snapshot } from "../src/feature-plugins/system/snapshot"

const base: Snapshot = {
  sessionID: "ses_chips",
  revision: 3,
  updated: 0,
  status: "idle",
  activity: { steps: 0 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
}

describe("G1: snapshot chips", () => {
  test("an idle session with nothing to report is just its status", () => {
    expect(snapshotChips(base)).toEqual(["idle"])
  })

  test("shows steps, finished parts, helpers, cost and waiting questions", () => {
    expect(
      snapshotChips({
        ...base,
        status: "busy",
        activity: { steps: 1 },
        cost: { usd: 0.25 },
        progress: { open: 1, satisfied: 1, waived: 1, parts: [] },
        children: [{ sessionID: "ses_c", runID: "orn_1", nodeID: "worker", role: "worker", state: "running" }],
        asks: [{ id: "a", kind: "form", sessionID: "ses_x", question: "x", choices: [], since: 0 }],
      }),
    ).toEqual(["busy", "1 step in all", "2/3 done", "1 helping", "$0.25", "1 needs you"])
  })

  test("a finished helper is not counted as helping", () => {
    expect(
      snapshotChips({
        ...base,
        children: [{ sessionID: "ses_c", runID: "orn_1", nodeID: "worker", role: "worker", state: "passed" }],
      }),
    ).toEqual(["idle"])
  })
})

describe("1.4: spend in words", () => {
  test("never shows an unpriced model as $0, and names what helpers spent", () => {
    expect(spendText({ usd: 0 })).toBeUndefined()
    expect(spendText({ usd: 0, unpricedTokens: 900 })).toBe("unpriced")
    expect(spendText({ usd: 1.5, unpricedTokens: 900 })).toBe("$1.50 + unpriced")
    expect(spendText({ usd: 1, children: { sessions: 3, usd: 2.75 } })).toBe("$1.00 + $2.75 by 3 helpers")
    expect(spendText({ usd: 0, children: { sessions: 1, usd: 0, unpricedTokens: 5 } })).toBe(
      "$0.00 + unpriced by 1 helper",
    )
    // Helpers that spent nothing priced or unpriced add nothing.
    expect(spendText({ usd: 1, children: { sessions: 2, usd: 0 } })).toBe("$1.00")
  })

  test("a price is two or three non-negative numbers per million tokens", () => {
    expect(parsePrice("0.30, 1.20")).toEqual({ input: 0.3, output: 1.2 })
    expect(parsePrice("0.3,1.2,0.03")).toEqual({ input: 0.3, output: 1.2, cache: { read: 0.03 } })
    expect(parsePrice("1")).toBeUndefined()
    expect(parsePrice("1, -2")).toBeUndefined()
    expect(parsePrice("1, , 2")).toBeUndefined()
    expect(parsePrice("a, b")).toBeUndefined()
  })
})

test("1.4: /usage spend rows name unpriced spend and list the month by model", () => {
  const month = {
    cost: 2,
    unpricedTokens: 300,
    models: [
      { model: { providerID: "omniroute", id: "fast" }, cost: 0, unpricedTokens: 300 },
      { model: { providerID: "anthropic", id: "sonnet" }, cost: 2 },
    ],
  }
  const rows = spendRows({
    session: { usd: 0.5, children: { sessions: 2, usd: 0, unpricedTokens: 40 } },
    today: { cost: 0, models: [] } as never,
    month: month as never,
  })
  expect(rows.map((row) => [row.title, row.footer])).toEqual([
    ["This session", "$0.50"],
    ["Its helpers (2)", "unpriced"],
    ["Today", "$0"],
    ["This month", "$2 + unpriced"],
    ["omniroute/fast", "unpriced"],
    ["anthropic/sonnet", "$2"],
  ])
})
