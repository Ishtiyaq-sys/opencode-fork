import { Plugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { For, Show } from "solid-js"

/**
 * Ultimate / Laptop Mode live control panel (`H2`, `H4`):
 * Displays the control banner (agent vs paused vs human takeover vs stopped), structured plan steps (`D1`),
 * live action feed, latest evidence frame (`C10`), budget usage/warnings (`F4`), queue + sleep inhibitor (`F5`/`F6`),
 * and pending approvals (`H5`). Strictly uses semantic theme tokens only and adapts to narrow and wide terminals.
 */

export type UltimateControlMode = "agent" | "paused" | "human_takeover" | "stopped"
export type UltimateStepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped"

export interface UltimatePlanStep {
  readonly id: string
  readonly goal: string
  readonly expectedResult: string
  readonly status: UltimateStepStatus
  readonly layer?: "L1" | "L1.5" | "L2" | "L3"
}

export interface UltimateTelemetryItem {
  readonly taskType: string
  readonly successRate: number
  readonly avgSteps: number
  readonly avgCostUsd: number
}

export interface UltimateAppNote {
  readonly app: string
  readonly key: string
  readonly value: string
}

export interface UltimateActionItem {
  readonly at: string
  readonly tool: string
  readonly summary: string
  readonly ok: boolean
}

export interface UltimatePanelState {
  readonly task: string
  readonly mode: UltimateControlMode
  readonly profile: "workspace" | "home-ro" | "full"
  readonly watchMode: "hidden" | "windowed"
  readonly workspaceId?: string
  readonly steps: ReadonlyArray<UltimatePlanStep>
  readonly actionFeed: ReadonlyArray<UltimateActionItem>
  readonly latestFrame?: { readonly path: string; readonly maskedRegions: number; readonly at: string }
  readonly budget: {
    readonly stepsUsed: number
    readonly maxSteps: number
    readonly costUsd: number
    readonly maxCostUsd: number
    readonly elapsedLabel: string
    readonly status: "ok" | "warn" | "stopped"
    readonly exceededLimit?: string
  }
  readonly queue: {
    readonly pending: number
    readonly running: number
    readonly inQuietHours: boolean
  }
  readonly sleepInhibitorActive: boolean
  readonly pendingApprovals: number
  readonly lastHeartbeatAgeLabel: string
  readonly heartbeatStale: boolean
  /** Local telemetry trends derived from audit.jsonl (`I7`), weakest task types first. */
  readonly telemetry?: ReadonlyArray<UltimateTelemetryItem>
  /** Saved per-app shortcuts & quirks (`I4`). */
  readonly appNotes?: ReadonlyArray<UltimateAppNote>
}

const STEP_GLYPH: Readonly<Record<UltimateStepStatus, string>> = {
  completed: "✓",
  in_progress: "▸",
  pending: "○",
  failed: "✗",
  skipped: "–",
}

function bannerMeta(mode: UltimateControlMode) {
  if (mode === "agent") return { label: "AGENT IN CONTROL", feedback: "info" as const }
  if (mode === "paused") return { label: "PAUSED · WORKSPACE HELD", feedback: "warning" as const }
  if (mode === "human_takeover") return { label: "YOU ARE IN CONTROL · AGENT PARKED", feedback: "success" as const }
  return { label: "STOPPED · WORKSPACE RELEASED", feedback: "error" as const }
}

/** Real production control panel component (`H2`), rendered both in live sessions and in the TUI storybook. */
export function UltimatePanel(props: {
  readonly theme: Plugin.Context["theme"]
  readonly state: UltimatePanelState
  readonly width?: number
}) {
  const dimensions = useTerminalDimensions()
  const theme = props.theme
  const width = () => props.width ?? dimensions().width
  const isWide = () => width() >= 84
  const banner = () => bannerMeta(props.state.mode)

  const stepColor = (status: UltimateStepStatus) => {
    if (status === "completed") return theme.text.feedback.success.base
    if (status === "in_progress") return theme.text.feedback.info.base
    if (status === "failed") return theme.text.feedback.error.base
    return theme.text.muted
  }

  const budgetColor = () => {
    if (props.state.budget.status === "stopped") return theme.text.feedback.error.base
    if (props.state.budget.status === "warn") return theme.text.feedback.warning.base
    return theme.text.feedback.success.base
  }

  const completedCount = () => props.state.steps.filter((s) => s.status === "completed").length

  const PlanAndFeed = () => (
    <box flexDirection="column" gap={1} flexGrow={1} minWidth={0}>
      <box flexDirection="column">
        <text fg={theme.text.base} wrapMode="none" truncate>
          <b>Plan</b>{" "}
          <span style={{ fg: theme.text.muted }}>
            ({completedCount()}/{props.state.steps.length})
          </span>
        </text>
        <For each={props.state.steps}>
          {(step) => (
            <box flexDirection="row" gap={1} minWidth={0}>
              <text fg={stepColor(step.status)} flexShrink={0}>
                {STEP_GLYPH[step.status]}
              </text>
              <text fg={step.status === "in_progress" ? theme.text.base : theme.text.muted} wrapMode="none" truncate flexGrow={1} minWidth={0}>
                {step.goal}
                <Show when={step.layer}>
                  {(layer) => <span style={{ fg: theme.text.faint }}> [{layer()}]</span>}
                </Show>
              </text>
            </box>
          )}
        </For>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base} wrapMode="none" truncate>
          <b>Action feed</b>
        </text>
        <Show when={props.state.actionFeed.length > 0} fallback={<text fg={theme.text.muted}>No actions yet.</text>}>
          <For each={props.state.actionFeed.slice(-5)}>
            {(item) => (
              <text fg={item.ok ? theme.text.muted : theme.text.feedback.error.base} wrapMode="none" truncate>
                {item.at} · {item.tool} · {item.summary}
              </text>
            )}
          </For>
        </Show>
      </box>
    </box>
  )

  const MetricsColumn = () => (
    <box flexDirection="column" gap={1} minWidth={0} width={isWide() ? 36 : undefined}>
      <box flexDirection="column">
        <text fg={theme.text.base} wrapMode="none" truncate>
          <b>Budget</b>{" "}
          <span style={{ fg: budgetColor() }}>
            [{props.state.budget.status.toUpperCase()}
            {props.state.budget.exceededLimit ? `: ${props.state.budget.exceededLimit}` : ""}]
          </span>
        </text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          steps {props.state.budget.stepsUsed}/{props.state.budget.maxSteps} · ${props.state.budget.costUsd.toFixed(2)}/$
          {props.state.budget.maxCostUsd.toFixed(2)} · {props.state.budget.elapsedLabel}
        </text>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base} wrapMode="none" truncate>
          <b>Health & Queue</b>
        </text>
        <text fg={props.state.heartbeatStale ? theme.text.feedback.error.base : theme.text.muted} wrapMode="none" truncate>
          heartbeat: {props.state.lastHeartbeatAgeLabel}
          {props.state.heartbeatStale ? " (STALE)" : ""}
        </text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          queue: {props.state.queue.pending} pending · {props.state.queue.running} running
          {props.state.queue.inQuietHours ? " · quiet hours" : ""}
        </text>
        <Show when={props.state.sleepInhibitorActive}>
          <text fg={theme.text.feedback.warning.base} wrapMode="none" truncate>
            sleep inhibitor active (battery drain)
          </text>
        </Show>
        <Show when={props.state.pendingApprovals > 0}>
          <text fg={theme.text.feedback.warning.base} wrapMode="none" truncate>
            {props.state.pendingApprovals} approval{props.state.pendingApprovals === 1 ? "" : "s"} waiting · /blocks
          </text>
        </Show>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base} wrapMode="none" truncate>
          <b>Latest frame</b>
        </text>
        <Show
          when={props.state.latestFrame}
          fallback={<text fg={theme.text.muted}>No frame captured yet.</text>}
        >
          {(frame) => (
            <text fg={theme.text.muted} wrapMode="none" truncate>
              {frame().path} ({frame().maskedRegions} masked · {frame().at})
            </text>
          )}
        </Show>
      </box>

      <Show when={props.state.telemetry && props.state.telemetry.length > 0}>
        <box flexDirection="column">
          <text fg={theme.text.base} wrapMode="none" truncate>
            <b>Local Telemetry (weakest first)</b>
          </text>
          <For each={(props.state.telemetry ?? []).slice(0, 3)}>
            {(row) => (
              <text
                fg={row.successRate < 0.7 ? theme.text.feedback.warning.base : theme.text.muted}
                wrapMode="none"
                truncate
              >
                {row.taskType}: {Math.round(row.successRate * 100)}% · {row.avgSteps.toFixed(1)} steps · ${row.avgCostUsd.toFixed(2)}
              </text>
            )}
          </For>
        </box>
      </Show>

      <Show when={props.state.appNotes && props.state.appNotes.length > 0}>
        <box flexDirection="column">
          <text fg={theme.text.base} wrapMode="none" truncate>
            <b>App Notes</b>
          </text>
          <For each={(props.state.appNotes ?? []).slice(0, 3)}>
            {(note) => (
              <text fg={theme.text.muted} wrapMode="none" truncate>
                [{note.app}] {note.key}: {note.value}
              </text>
            )}
          </For>
        </box>
      </Show>
    </box>
  )

  return (
    <box
      flexDirection="column"
      gap={1}
      padding={1}
      backgroundColor={theme.background.base}
      borderStyle="single"
      borderColor={theme.border.base}
    >
      <box
        flexDirection={isWide() ? "row" : "column"}
        justifyContent="space-between"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.background.feedback[banner().feedback].base}
      >
        <text fg={theme.text.feedback[banner().feedback].base} wrapMode="none" truncate>
          <b>{banner().label}</b>
        </text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          profile={props.state.profile} · watch={props.state.watchMode}
          {props.state.workspaceId ? ` · ${props.state.workspaceId}` : ""}
        </text>
      </box>

      <text fg={theme.text.base} wrapMode="none" truncate>
        <b>Task:</b> {props.state.task}
      </text>

      <box flexDirection={isWide() ? "row" : "column"} gap={2} minWidth={0}>
        <PlanAndFeed />
        <MetricsColumn />
      </box>
    </box>
  )
}

export const INITIAL_IDLE_STATE: UltimatePanelState = {
  task: "No active laptop task — run /ultimate to start",
  mode: "stopped",
  profile: "workspace",
  watchMode: "hidden",
  steps: [],
  actionFeed: [],
  budget: { stepsUsed: 0, maxSteps: 100, costUsd: 0, maxCostUsd: 5, elapsedLabel: "0s", status: "ok" },
  queue: { pending: 0, running: 0, inQuietHours: false },
  sleepInhibitorActive: false,
  pendingApprovals: 0,
  lastHeartbeatAgeLabel: "none",
  heartbeatStale: false,
}

export const PANEL_NAME = "ultimate"
