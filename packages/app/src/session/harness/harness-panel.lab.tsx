import { createEmptyHarnessState, type HarnessPanelState } from "./events"
import { HarnessPanel } from "./harness-panel"

const runningState: HarnessPanelState = {
  runs: [
    {
      runID: "orn_01",
      callerSessionID: "ses_1",
      mission: "Refactor config loader and add validation tests",
      route: "hierarchy",
      status: "running",
      nodes: [
        { sessionID: "ses_orc_1", nodeID: "builder-1", template: "worker", tier: "mid", outcome: "passed" },
        { sessionID: "ses_orc_2", nodeID: "verifier-1", template: "verifier", tier: "cheap" },
      ],
    },
  ],
  decisions: [
    {
      sessionID: "ses_1",
      action: "lock.unlock",
      resource: "front_door",
      decision: "ask",
      reason: "device rule: physical, unlocks something real",
    },
  ],
  spend: {},
}

const budgetWarningState: HarnessPanelState = {
  runs: [],
  decisions: [],
  spend: {
    session: { scope: "session", used: 4.5, limit: 5, percent: 90 },
    chain: { scope: "chain", used: 18, limit: 20, percent: 90 },
  },
}

export default {
  title: "Session/HarnessPanel",
  id: "session-harness-panel",
  component: HarnessPanel,
}

export const Empty = {
  render: () => <HarnessPanel sessionID="ses_1" state={createEmptyHarnessState()} />,
}

export const RunningWithTwoNodes = {
  render: () => <HarnessPanel sessionID="ses_1" state={runningState} />,
}

export const BudgetAtNinetyPercent = {
  render: () => <HarnessPanel sessionID="ses_1" state={budgetWarningState} />,
}
