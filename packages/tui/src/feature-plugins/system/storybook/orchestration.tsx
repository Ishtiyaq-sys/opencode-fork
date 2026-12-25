import type { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "../../../util/terminal-dimensions"
import { createSignal } from "solid-js"
import { OrchestrationTree, type Run } from "../../sidebar/orchestration"
import type { Story } from "./index"
import { StoryFooter } from "./footer"

type Outcome = Run["run"]["outcome"]

const node = (
  nodeID: string,
  template: Run["nodes"][number]["template"],
  tier: Run["nodes"][number]["tier"],
  hops: number,
  outcome: Outcome,
  extra: { readonly attempts?: number; readonly verifiers?: number; readonly tainted?: boolean } = {},
): Run["nodes"][number] => ({
  sessionID: `ses_orc_${nodeID}`,
  runID: "orn_fixture",
  parentSessionID: "ses_fixture",
  nodeID,
  template,
  tier,
  hops,
  tainted: extra.tainted ?? false,
  ...(outcome ? { outcome } : {}),
  ...(extra.attempts ? { attempts: extra.attempts } : {}),
  verifierSessionIDs: Array.from({ length: extra.verifiers ?? 0 }, (_, index) => `ses_orc_verifier_${nodeID}_${index}`),
  timeCreated: 0,
})

const fixtures: ReadonlyArray<ReadonlyArray<Run>> = [
  [
    {
      run: {
        id: "orn_fast",
        callerSessionID: "ses_fixture",
        mission: "Fix the pipes",
        route: "fast",
        outcome: "passed",
        reason: "completed",
        timeCreated: 0,
      },
      nodes: [node("47-2152.00", "worker", "cheap", 1, "passed", { verifiers: 1 })],
      workOrders: [],
    },
  ],
  [
    {
      run: {
        id: "orn_tree",
        callerSessionID: "ses_fixture",
        mission: "Renovate the building",
        route: "hierarchy",
        timeCreated: 0,
      },
      nodes: [
        node("47-0000", "lead", "frontier", 1, undefined),
        node("47-2152.00", "worker", "cheap", 2, "passed", { verifiers: 2, attempts: 2 }),
        node("47-2111.00", "worker", "mid", 2, "escalated", { tainted: true }),
        node("13-2011.00", "worker", "cheap", 2, "failed", { attempts: 3 }),
      ],
      workOrders: [],
    },
  ],
]

const OUTCOMES = ["passed", "failed", "escalated"] as const

function OrchestrationStory(props: { context: Plugin.Context }) {
  const dimensions = useTerminalDimensions()
  const theme = props.context.theme
  const [fixture, setFixture] = createSignal(0)
  const [runs, setRuns] = createSignal<ReadonlyArray<Run>>(fixtures[0]!)
  const [open, setOpen] = createSignal(true)
  // A fixed clock, so the elapsed time of the running lead reads the same on every render.
  const now = 754_000
  const show = (index: number) => {
    setFixture(index)
    setRuns(fixtures[index]!)
  }
  const cycleOutcome = () =>
    setRuns((list) =>
      list.map((run) => {
        const first = run.nodes[0]
        if (!first) return run
        const at = OUTCOMES.findIndex((item) => item === first.outcome)
        const next = OUTCOMES[(at + 1) % OUTCOMES.length]
        return { ...run, nodes: [{ ...first, outcome: next }, ...run.nodes.slice(1)] }
      }),
    )

  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back to storybook",
        group: "Storybook",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
      { bind: "n", title: "Next fixture", group: "Storybook", run: () => show((fixture() + 1) % fixtures.length) },
      { bind: "o", title: "Cycle first node outcome", group: "Storybook", run: cycleOutcome },
      {
        bind: "t",
        title: "Toggle taint on the first node",
        group: "Storybook",
        run: () =>
          setRuns((list) =>
            list.map((run) => ({
              ...run,
              nodes: run.nodes.map((item, index) => (index === 0 ? { ...item, tainted: !item.tainted } : item)),
            })),
          ),
      },
      { bind: "space", title: "Collapse or expand", group: "Storybook", run: () => setOpen((value) => !value) },
      { bind: "c", title: "Clear runs", group: "Storybook", run: () => setRuns([]) },
      {
        bind: "r",
        title: "Reset",
        group: "Storybook",
        run: () => {
          setOpen(true)
          show(0)
        },
      },
    ],
  }))

  return (
    <box width={dimensions().width} height={dimensions().height} backgroundColor={theme.background.base}>
      <box flexDirection="row" flexGrow={1} paddingTop={1} paddingLeft={2} paddingRight={2} gap={4}>
        <box flexGrow={1} flexDirection="column">
          <text fg={theme.text.base}>Fixture ledger runs</text>
          <text fg={theme.text.muted}>
            {runs()
              .map((run) => `${run.run.route}: ${run.nodes.length} nodes`)
              .join(", ") || "none"}
          </text>
        </box>
        <box width={42} flexShrink={0} backgroundColor={theme.background.raised.base} padding={1}>
          <OrchestrationTree
            theme={theme}
            runs={runs()}
            open={open()}
            onToggle={() => setOpen((value) => !value)}
            now={now}
          />
        </box>
      </box>
      <StoryFooter
        context={props.context}
        title="storybook / orchestration tree"
        details={[`fixture ${fixture() + 1}/${fixtures.length}`]}
        message="Hidden when the session started no orchestration runs"
        controls={[
          { shortcut: "n", label: "next fixture" },
          { shortcut: "o", label: "cycle outcome" },
          { shortcut: "t", label: "taint" },
          { shortcut: "space", label: "collapse" },
          { shortcut: "c", label: "clear" },
          { shortcut: "r", label: "reset" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const orchestrationStory: Story = {
  id: "orchestration",
  title: "Orchestration tree",
  render: (context) => <OrchestrationStory context={context} />,
}
