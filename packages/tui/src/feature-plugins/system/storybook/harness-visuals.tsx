import type { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { HarnessVisualsView, type HarnessBudgetSnapshot, type HarnessTimelineEvent } from "../harness-visuals"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const EVENTS: readonly HarnessTimelineEvent[] = [
  { id: "e1", at: "10:01:02", type: "harness.skill.loaded", summary: "graphify@09e73d862eb0 loaded", outcome: "info" },
  { id: "e2", at: "10:01:18", type: "harness.action.decided", summary: "shell pytest allowed", outcome: "success" },
  { id: "e3", at: "10:01:45", type: "harness.budget.threshold", summary: "75% of run budget used", outcome: "warning" },
]

function HarnessVisualsStory(props: { context: Plugin.Context }) {
  const [plain, setPlain] = createSignal(false)
  const [budget, setBudget] = createSignal<HarnessBudgetSnapshot>({
    spendUsd: 0.78,
    limitUsd: 1.0,
    cacheHitRate: 0.68,
    cachedTokens: 68_000,
    totalTokens: 100_000,
  })

  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "t",
        title: "Toggle text mode",
        group: "Story",
        run: () => setPlain((v) => !v),
      },
      {
        bind: "b",
        title: "Bump spend",
        group: "Story",
        run: () => setBudget((cur) => ({ ...cur, spendUsd: Math.min(cur.limitUsd, cur.spendUsd + 0.15) })),
      },
      {
        bind: "r",
        title: "Reset",
        group: "Story",
        run: () =>
          setBudget({
            spendUsd: 0.78,
            limitUsd: 1.0,
            cacheHitRate: 0.68,
            cachedTokens: 68_000,
            totalTokens: 100_000,
          }),
      },
      {
        bind: "escape",
        title: "Back",
        group: "Story",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
    ],
  }))

  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between">
      <HarnessVisualsView theme={props.context.theme} events={EVENTS} budget={budget()} plainText={plain()} />
      <StoryFooter
        context={props.context}
        title="U7 Harness Visuals"
        controls={[
          { shortcut: "t", label: "text mode" },
          { shortcut: "b", label: "bump spend" },
          { shortcut: "r", label: "reset" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const harnessVisualsStory: Story = {
  id: "harness-visuals",
  title: "U7 Harness Visuals (timeline, budget, cache)",
  render: (context) => <HarnessVisualsStory context={context} />,
}
