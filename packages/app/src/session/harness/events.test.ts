import { describe, expect, test } from "bun:test"
import {
  MAX_DECISIONS,
  applyHarnessEvent,
  createEmptyHarnessState,
  decodeActionDecided,
  decodeBudgetThreshold,
  decodeHarnessEvent,
  decodeNodeEnded,
  decodeNodeStarted,
  decodeRunEnded,
  decodeRunStarted,
  selectHarnessPanelView,
} from "./events"

describe("W1 harness event decoders and reducer", () => {
  test("decodes valid orchestration and harness schema payloads and rejects malformed data", () => {
    expect(
      decodeRunStarted({
        runID: "orn_01",
        callerSessionID: "ses_1",
        mission: "Add harness panel",
        route: "hierarchy",
      }),
    ).toEqual({
      kind: "run.started",
      runID: "orn_01",
      callerSessionID: "ses_1",
      mission: "Add harness panel",
      route: "hierarchy",
    })
    expect(decodeRunStarted({ runID: "" })).toBeUndefined()

    expect(
      decodeNodeStarted({
        runID: "orn_01",
        sessionID: "ses_orc_1",
        parentSessionID: "ses_1",
        nodeID: "builder-1",
        template: "worker",
        tier: "mid",
        hops: 1,
      }),
    ).toEqual({
      kind: "node.started",
      runID: "orn_01",
      sessionID: "ses_orc_1",
      nodeID: "builder-1",
      template: "worker",
      tier: "mid",
    })
    expect(decodeNodeStarted(null)).toBeUndefined()

    expect(
      decodeNodeEnded({
        runID: "orn_01",
        sessionID: "ses_orc_1",
        outcome: "passed",
        attempts: 1,
        contractVersion: 1,
        verifierSessionIDs: [],
      }),
    ).toEqual({
      kind: "node.ended",
      runID: "orn_01",
      sessionID: "ses_orc_1",
      outcome: "passed",
    })
    expect(decodeNodeEnded({ runID: "orn_01", sessionID: "ses_orc_1", outcome: "bogus" })).toBeUndefined()

    expect(decodeRunEnded({ runID: "orn_01", outcome: "failed", reason: "interrupted" })).toEqual({
      kind: "run.ended",
      runID: "orn_01",
      outcome: "failed",
      reason: "interrupted",
    })
    expect(decodeRunEnded({ runID: "orn_01", outcome: "passed", reason: "other" })).toBeUndefined()

    expect(
      decodeActionDecided({
        identity: { person: "local", chainID: "ch_1", sessionID: "ses_1" },
        action: "lock.unlock",
        resource: "front_door",
        decision: "ask",
        reason: "device rule: physical",
      }),
    ).toEqual({
      kind: "action.decided",
      decision: {
        sessionID: "ses_1",
        action: "lock.unlock",
        resource: "front_door",
        decision: "ask",
        reason: "device rule: physical",
      },
    })
    expect(decodeActionDecided({ action: "x", decision: "maybe" })).toBeUndefined()

    expect(
      decodeBudgetThreshold({
        identity: { person: "local" },
        scope: "session",
        used: 4.5,
        limit: 5,
        percent: 90,
      }),
    ).toEqual({
      kind: "budget.threshold",
      budget: { scope: "session", used: 4.5, limit: 5, percent: 90 },
    })
    expect(decodeBudgetThreshold({ scope: "workspace", used: 1, limit: 2, percent: 50 })).toBeUndefined()
  })

  test("applies run lifecycle, caps decisions at 50 newest entries, and keeps latest spend per scope", () => {
    let state = createEmptyHarnessState()

    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the decoder under test takes unparsed data
    const push = (type: string, data: unknown) => {
      const decoded = decodeHarnessEvent({ type, data })
      expect(decoded).toBeDefined()
      state = applyHarnessEvent(state, decoded!)
    }

    push("orchestration.run.started", {
      runID: "orn_1",
      callerSessionID: "ses_1",
      mission: "Verify W1",
      route: "fast",
    })
    push("orchestration.node.started", {
      runID: "orn_1",
      sessionID: "ses_orc_1",
      nodeID: "worker-1",
      template: "worker",
      tier: "mid",
    })
    push("orchestration.node.ended", {
      runID: "orn_1",
      sessionID: "ses_orc_1",
      outcome: "passed",
    })
    push("orchestration.run.ended", {
      runID: "orn_1",
      outcome: "passed",
      reason: "completed",
    })

    expect(state.runs[0]).toMatchObject({
      runID: "orn_1",
      status: "completed",
      nodes: [{ nodeID: "worker-1", outcome: "passed" }],
    })

    for (let i = 0; i < MAX_DECISIONS + 12; i++) {
      push("harness.action.decided", {
        action: `tool.${i}`,
        resource: `res_${i}`,
        decision: "allow",
        reason: `rule ${i}`,
      })
    }

    expect(state.decisions).toHaveLength(MAX_DECISIONS)
    expect(state.decisions[0]!.action).toBe(`tool.${MAX_DECISIONS + 11}`)

    push("harness.budget.threshold", { scope: "session", used: 2, limit: 10, percent: 20 })
    push("harness.budget.threshold", { scope: "session", used: 9, limit: 10, percent: 90 })
    push("harness.budget.threshold", { scope: "chain", used: 15, limit: 20, percent: 75 })
    expect(state.spend.session?.percent).toBe(90)
    expect(state.spend.chain?.percent).toBe(75)

    const emptyView = selectHarnessPanelView(createEmptyHarnessState(), "ses_1")
    expect(emptyView.empty).toEqual({ runs: true, decisions: true, spend: true })

    const populated = selectHarnessPanelView(state, "ses_1")
    expect(populated.runs).toHaveLength(1)
    expect(populated.budgets.map((b) => [b.scope, b.clampedPercent])).toEqual([
      ["session", 90],
      ["chain", 75],
    ])
  })
})
