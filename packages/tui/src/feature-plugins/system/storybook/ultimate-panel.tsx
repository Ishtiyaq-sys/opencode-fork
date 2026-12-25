import type { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "../../../util/terminal-dimensions"
import { createSignal } from "solid-js"
import { UltimatePanel, type UltimateControlMode, type UltimatePanelState } from "../ultimate-panel"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const MODES: ReadonlyArray<UltimateControlMode> = ["agent", "paused", "human_takeover", "stopped"]

const initialState = (): UltimatePanelState => ({
  task: "File October vendor invoices and stage CSV summary in outbox",
  mode: "agent",
  profile: "workspace",
  watchMode: "windowed",
  workspaceId: "ws_live_oct",
  steps: [
    { id: "s1", goal: "Extract invoice PDFs via pdf adapter", expectedResult: "3 invoice files parsed", status: "completed", layer: "L1.5" },
    { id: "s2", goal: "Verify totals in LibreOffice Calc", expectedResult: "Sheet total matches $1,420.00", status: "in_progress", layer: "L2" },
    { id: "s3", goal: "Stage summary CSV in workspace outbox", expectedResult: "Approval card waiting", status: "pending", layer: "L1" },
  ],
  actionFeed: [
    { at: "12:01:02", tool: "shell", summary: "ls ~/Downloads/invoices -> 3 files", ok: true },
    { at: "12:01:09", tool: "laptop_desktop", summary: "snapshot Calc (delta 91% smaller)", ok: true },
    { at: "12:01:14", tool: "laptop_verify", summary: "text_present '$1,420.00' matched", ok: true },
  ],
  latestFrame: { path: "evidence/step-2-after.png", maskedRegions: 1, at: "12:01:14" },
  budget: { stepsUsed: 12, maxSteps: 40, costUsd: 0.42, maxCostUsd: 1.5, elapsedLabel: "3m14s", status: "ok" },
  queue: { pending: 2, running: 1, inQuietHours: false },
  sleepInhibitorActive: true,
  pendingApprovals: 1,
  lastHeartbeatAgeLabel: "180ms",
  heartbeatStale: false,
  telemetry: [
    { taskType: "data-entry-forms", successRate: 0.65, avgSteps: 14.2, avgCostUsd: 0.24 },
    { taskType: "file-organization", successRate: 0.98, avgSteps: 3.1, avgCostUsd: 0.04 },
  ],
  appNotes: [
    { app: "libreoffice", key: "export-pdf", value: "Use --headless --convert-to pdf (L1.5)" },
    { app: "dolphin", key: "focus-path", value: "Ctrl+L focuses location bar" },
  ],
})

function UltimatePanelStory(props: { context: Plugin.Context }) {
  const dimensions = useTerminalDimensions()
  const theme = props.context.theme
  const [state, setState] = createSignal<UltimatePanelState>(initialState())

  const cycleMode = () =>
    setState((cur) => {
      const next = MODES[(MODES.indexOf(cur.mode) + 1) % MODES.length]!
      return { ...cur, mode: next }
    })

  const advanceStep = () =>
    setState((cur) => {
      const activeIdx = cur.steps.findIndex((s) => s.status === "in_progress")
      if (activeIdx === -1) return cur
      const steps = cur.steps.map((step, idx) =>
        idx === activeIdx
          ? { ...step, status: "completed" as const }
          : idx === activeIdx + 1
            ? { ...step, status: "in_progress" as const }
            : step,
      )
      return {
        ...cur,
        steps,
        actionFeed: [
          ...cur.actionFeed,
          { at: "12:01:22", tool: "laptop_verify", summary: `completed ${cur.steps[activeIdx]!.id}`, ok: true },
        ],
        budget: { ...cur.budget, stepsUsed: cur.budget.stepsUsed + 1 },
      }
    })

  const cycleBudget = () =>
    setState((cur) => {
      if (cur.budget.status === "ok") {
        return { ...cur, budget: { ...cur.budget, stepsUsed: 32, costUsd: 1.25, status: "warn" } }
      }
      if (cur.budget.status === "warn") {
        return {
          ...cur,
          mode: "stopped",
          budget: { ...cur.budget, stepsUsed: 40, costUsd: 1.5, status: "stopped", exceededLimit: "steps" },
        }
      }
      return { ...cur, budget: initialState().budget }
    })

  const toggleWatch = () =>
    setState((cur) => ({ ...cur, watchMode: cur.watchMode === "hidden" ? "windowed" : "hidden" }))

  const toggleQueueAndInhibitor = () =>
    setState((cur) => ({
      ...cur,
      sleepInhibitorActive: !cur.sleepInhibitorActive,
      queue: { ...cur.queue, inQuietHours: !cur.queue.inQuietHours },
    }))

  const toggleApproval = () =>
    setState((cur) => ({ ...cur, pendingApprovals: cur.pendingApprovals > 0 ? 0 : 2 }))

  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back to storybook",
        group: "Storybook",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
      { bind: "m", title: "Cycle control mode", group: "Storybook", run: cycleMode },
      { bind: "s", title: "Advance plan step", group: "Storybook", run: advanceStep },
      { bind: "b", title: "Cycle budget ok/warn/stop", group: "Storybook", run: cycleBudget },
      { bind: "w", title: "Toggle watch mode", group: "Storybook", run: toggleWatch },
      { bind: "q", title: "Toggle quiet hours & inhibitor", group: "Storybook", run: toggleQueueAndInhibitor },
      { bind: "a", title: "Toggle pending approvals", group: "Storybook", run: toggleApproval },
      { bind: "r", title: "Reset", group: "Storybook", run: () => setState(initialState()) },
    ],
  }))

  return (
    <box
      width={dimensions().width}
      height={dimensions().height}
      flexDirection="column"
      backgroundColor={theme.background.base}
    >
      <box flexGrow={1} padding={1} flexDirection="column">
        <UltimatePanel theme={theme} state={state()} width={dimensions().width - 2} />
      </box>
      <StoryFooter
        context={props.context}
        title="ultimate-panel"
        details={[`mode=${state().mode}`, `watch=${state().watchMode}`, `budget=${state().budget.status}`]}
        controls={[
          { shortcut: "m", label: "mode" },
          { shortcut: "s", label: "step" },
          { shortcut: "b", label: "budget" },
          { shortcut: "w", label: "watch" },
          { shortcut: "q", label: "quiet/inhib" },
          { shortcut: "a", label: "approvals" },
          { shortcut: "r", label: "reset" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const ultimatePanelStory: Story = {
  id: "ultimate-panel",
  title: "Ultimate control panel (laptop mode)",
  render: (context) => <UltimatePanelStory context={context} />,
}
