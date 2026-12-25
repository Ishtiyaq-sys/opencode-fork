import type { Plugin } from "@opencode/plugin/tui"
import { createSignal, For } from "solid-js"
import { statLines } from "../companion"
import { SnapshotChips, type Snapshot } from "../snapshot"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const base: Snapshot = {
  sessionID: "ses_story",
  revision: 1,
  updated: 0,
  status: "idle",
  activity: { steps: 0 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
}

const child = (n: number, state: Snapshot["children"][number]["state"]) =>
  ({
    sessionID: `ses_child_${n}`,
    runID: "run_story",
    nodeID: `node_${n}`,
    role: "worker",
    state,
  }) as Snapshot["children"][number]

// One fixture per state the chips must tell apart (`G1`, `1.4`).
const FIXTURES: readonly { name: string; snapshot: Snapshot }[] = [
  { name: "idle", snapshot: base },
  {
    name: "busy, priced",
    snapshot: {
      ...base,
      revision: 9,
      status: "busy",
      activity: { steps: 4 },
      progress: {
        open: 1,
        satisfied: 2,
        waived: 0,
        parts: [
          { id: "p1", status: "satisfied", text: "Parser reads the new syntax" },
          { id: "p2", status: "satisfied", text: "Old files still load" },
          { id: "p3", status: "open", text: "Tests cover both" },
        ],
      },
      context: { input: 42_000, output: 3_100, reasoning: 800, cache: { read: 120_000, write: 4_000 } },
      cost: { usd: 0.42 },
    } as Snapshot,
  },
  {
    name: "unpriced model",
    snapshot: {
      ...base,
      revision: 5,
      status: "busy",
      activity: { steps: 2 },
      cost: { usd: 0, unpricedTokens: 18_000 },
    },
  },
  {
    name: "helpers",
    snapshot: {
      ...base,
      revision: 14,
      status: "busy",
      activity: { steps: 6 },
      children: [child(1, "running"), child(2, "running"), child(3, "passed")],
      cost: { usd: 1, children: { sessions: 3, usd: 2.75, unpricedTokens: 9_000 } },
    },
  },
  {
    name: "budget warning",
    snapshot: {
      ...base,
      revision: 20,
      status: "busy",
      activity: { steps: 11 },
      cost: { usd: 4.1, budget: { scope: "session", used: 4.1, limit: 5, percent: 82 } },
    },
  },
  {
    name: "token budget, needs you",
    snapshot: {
      ...base,
      revision: 23,
      status: "idle",
      activity: { steps: 12 },
      cost: {
        usd: 0,
        unpricedTokens: 400_000,
        budget: { scope: "session", unit: "tokens", used: 400_000, limit: 500_000, percent: 80 },
      },
      asks: [
        {
          id: "ask_1",
          sessionID: "ses_story",
          kind: "permission",
          question: "Run bun install?",
          choices: [],
          since: 0,
        },
      ],
    },
  },
  {
    name: "error",
    snapshot: {
      ...base,
      revision: 7,
      status: "error",
      activity: { steps: 3, lastError: "The provider refused the request" },
      cost: { usd: 0.08 },
    },
  },
]

function HarnessSnapshotStory(props: { context: Plugin.Context }) {
  const [index, setIndex] = createSignal(0)
  const fixture = () => FIXTURES[index()]!
  const move = (by: number) => setIndex((current) => (current + by + FIXTURES.length) % FIXTURES.length)

  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back to storybook",
        group: "Storybook",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
      { bind: "n,right", title: "Next snapshot", group: "Storybook", run: () => move(1) },
      { bind: "p,left", title: "Previous snapshot", group: "Storybook", run: () => move(-1) },
      { bind: "r", title: "Reset", group: "Storybook", run: () => setIndex(0) },
    ],
  }))

  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between">
      <box flexDirection="column" paddingLeft={2} paddingTop={1} gap={1}>
        <text fg={props.context.theme.text.muted}>{`${index() + 1}/${FIXTURES.length} · ${fixture().name}`}</text>
        <SnapshotChips theme={props.context.theme} snapshot={fixture().snapshot} />
        <box flexDirection="column">
          <For each={statLines(fixture().snapshot)}>
            {(line) => <text fg={props.context.theme.text.base}>{line}</text>}
          </For>
        </box>
      </box>
      <StoryFooter
        context={props.context}
        title="G1 Harness snapshot"
        controls={[
          { shortcut: "n", label: "next" },
          { shortcut: "p", label: "previous" },
          { shortcut: "r", label: "reset" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const harnessSnapshotStory: Story = {
  id: "harness-snapshot",
  title: "G1 Harness snapshot (status chips, companion stats)",
  render: (context) => <HarnessSnapshotStory context={context} />,
}
