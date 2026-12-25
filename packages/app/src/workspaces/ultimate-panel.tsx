import { For, Show } from "solid-js"

/**
 * Desktop App Ultimate / Laptop Mode Control Panel (`H10`):
 * Feature-parity desktop webview surface matching the TUI `UltimatePanel` (`H2`, `H4`, `I4`, `I7`).
 * Pure presentation over the shared serializable panel state — zero duplicated core logic.
 */

export type DesktopControlMode = "agent" | "paused" | "human_takeover" | "stopped"

export type DesktopStepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped"

export interface DesktopUltimateStep {
  readonly id: string
  readonly goal: string
  readonly expectedResult: string
  readonly status: DesktopStepStatus
  readonly layer?: "L1" | "L1.5" | "L2" | "L3"
}

export interface DesktopUltimateAction {
  readonly at: string
  readonly tool: string
  readonly summary: string
  readonly ok: boolean
}

export interface DesktopTelemetryRow {
  readonly taskType: string
  readonly successRate: number
  readonly avgSteps: number
  readonly avgCostUsd: number
}

export interface DesktopAppNote {
  readonly app: string
  readonly key: string
  readonly value: string
}

export interface DesktopUltimatePanelState {
  readonly task: string
  readonly mode: DesktopControlMode
  readonly profile: "workspace" | "home-ro" | "full"
  readonly watchMode: "hidden" | "windowed"
  readonly workspaceId?: string
  readonly steps: ReadonlyArray<DesktopUltimateStep>
  readonly actionFeed: ReadonlyArray<DesktopUltimateAction>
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
  readonly queue: { readonly pending: number; readonly running: number; readonly inQuietHours: boolean }
  readonly sleepInhibitorActive: boolean
  readonly pendingApprovals: number
  readonly lastHeartbeatAgeLabel: string
  readonly heartbeatStale: boolean
  readonly telemetry?: ReadonlyArray<DesktopTelemetryRow>
  readonly appNotes?: ReadonlyArray<DesktopAppNote>
}

export interface DesktopUltimatePanelProps {
  readonly state: DesktopUltimatePanelState
  readonly onPause?: () => void
  readonly onTakeover?: () => void
  readonly onResume?: () => void
  readonly onStop?: () => void
  readonly onToggleWatch?: () => void
}

const BANNER_LABEL: Readonly<Record<DesktopControlMode, string>> = {
  agent: "AGENT IN CONTROL",
  paused: "PAUSED · WORKSPACE HELD",
  human_takeover: "YOU ARE IN CONTROL · AGENT PARKED",
  stopped: "STOPPED · WORKSPACE RELEASED",
}

const STEP_GLYPH: Readonly<Record<DesktopStepStatus, string>> = {
  completed: "✓",
  in_progress: "▸",
  pending: "○",
  failed: "✗",
  skipped: "–",
}

/** Pure presentation projection shared by DesktopUltimatePanel and its tests (feature parity with TUI UltimatePanel). */
export function deriveDesktopPanelView(state: DesktopUltimatePanelState) {
  const completedSteps = state.steps.filter((s) => s.status === "completed").length

  return {
    bannerLabel: BANNER_LABEL[state.mode],
    completedSteps,
    totalSteps: state.steps.length,
    showPause: state.mode === "agent",
    showTakeover: state.mode !== "human_takeover" && state.mode !== "stopped",
    showResume: state.mode === "paused" || state.mode === "human_takeover",
    showStop: state.mode !== "stopped",
    budgetLine: `steps ${state.budget.stepsUsed}/${state.budget.maxSteps} · $${state.budget.costUsd.toFixed(2)}/$${state.budget.maxCostUsd.toFixed(2)} · ${state.budget.elapsedLabel}`,
    telemetryLines: (state.telemetry ?? []).slice(0, 3).map(
      (row) => `${row.taskType}: ${Math.round(row.successRate * 100)}% · ${row.avgSteps.toFixed(1)} steps · $${row.avgCostUsd.toFixed(2)}`,
    ),
    appNoteLines: (state.appNotes ?? []).slice(0, 3).map((n) => `[${n.app}] ${n.key}: ${n.value}`),
    stepLines: state.steps.map((s) => `${STEP_GLYPH[s.status]} ${s.goal}${s.layer ? ` [${s.layer}]` : ""}`),
  }
}

export function DesktopUltimatePanel(props: DesktopUltimatePanelProps) {
  const completedCount = () => props.state.steps.filter((s) => s.status === "completed").length

  return (
    <section
      data-component="desktop-ultimate-panel"
      data-mode={props.state.mode}
      class="flex flex-col gap-3 rounded-lg border border-border-weak-base bg-surface-base p-4 text-text-base"
    >
      <header class="flex flex-wrap items-center justify-between gap-2 rounded bg-surface-raised-base px-3 py-2">
        <div class="flex flex-col">
          <strong data-slot="control-banner">{BANNER_LABEL[props.state.mode]}</strong>
          <span class="text-xs text-text-weak">
            profile={props.state.profile} · watch={props.state.watchMode}
            {props.state.workspaceId ? ` · ${props.state.workspaceId}` : ""}
          </span>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <Show when={props.onPause && props.state.mode === "agent"}>
            <button type="button" data-action="pause" onClick={() => props.onPause?.()}>
              Pause
            </button>
          </Show>
          <Show when={props.onTakeover && props.state.mode !== "human_takeover" && props.state.mode !== "stopped"}>
            <button type="button" data-action="takeover" onClick={() => props.onTakeover?.()}>
              Take Over
            </button>
          </Show>
          <Show when={props.onResume && (props.state.mode === "paused" || props.state.mode === "human_takeover")}>
            <button type="button" data-action="resume" onClick={() => props.onResume?.()}>
              Resume
            </button>
          </Show>
          <Show when={props.onToggleWatch}>
            <button type="button" data-action="toggle-watch" onClick={() => props.onToggleWatch?.()}>
              Watch: {props.state.watchMode}
            </button>
          </Show>
          <Show when={props.onStop && props.state.mode !== "stopped"}>
            <button type="button" data-action="stop" onClick={() => props.onStop?.()}>
              Stop
            </button>
          </Show>
        </div>
      </header>

      <div data-slot="task-title" class="text-sm font-medium">
        Task: {props.state.task}
      </div>

      <div class="grid gap-4 md:grid-cols-2">
        <div class="flex flex-col gap-3">
          <div data-slot="plan-section">
            <h3 class="text-xs font-semibold uppercase text-text-weak">
              Plan ({completedCount()}/{props.state.steps.length})
            </h3>
            <ul class="mt-1 flex flex-col gap-1 text-sm">
              <For each={props.state.steps}>
                {(step) => (
                  <li data-step-id={step.id}>
                    <span>{STEP_GLYPH[step.status]}</span> {step.goal}
                    <Show when={step.layer}>{(layer) => <span> [{layer()}]</span>}</Show>
                  </li>
                )}
              </For>
            </ul>
          </div>

          <div data-slot="action-feed">
            <h3 class="text-xs font-semibold uppercase text-text-weak">Action Feed</h3>
            <ul class="mt-1 flex flex-col gap-1 text-xs">
              <For each={props.state.actionFeed.slice(-8)}>
                {(item) => (
                  <li>
                    {item.at} {item.ok ? "✓" : "✗"} {item.tool}: {item.summary}
                  </li>
                )}
              </For>
            </ul>
          </div>
        </div>

        <div class="flex flex-col gap-3">
          <div data-slot="budget-section" class="text-xs">
            <h3 class="font-semibold uppercase text-text-weak">
              Budget [{props.state.budget.status.toUpperCase()}
              {props.state.budget.exceededLimit ? `: ${props.state.budget.exceededLimit}` : ""}]
            </h3>
            <p>
              steps {props.state.budget.stepsUsed}/{props.state.budget.maxSteps} · $
              {props.state.budget.costUsd.toFixed(2)}/${props.state.budget.maxCostUsd.toFixed(2)} ·{" "}
              {props.state.budget.elapsedLabel}
            </p>
          </div>

          <div data-slot="health-section" class="text-xs">
            <h3 class="font-semibold uppercase text-text-weak">Health &amp; Queue</h3>
            <p>
              heartbeat: {props.state.lastHeartbeatAgeLabel}
              {props.state.heartbeatStale ? " (STALE)" : ""}
            </p>
            <p>
              queue: {props.state.queue.pending} pending · {props.state.queue.running} running
              {props.state.queue.inQuietHours ? " · quiet hours" : ""}
            </p>
            <Show when={props.state.sleepInhibitorActive}>
              <p data-slot="sleep-inhibitor">sleep inhibitor active (battery drain)</p>
            </Show>
            <Show when={props.state.pendingApprovals > 0}>
              <p data-slot="pending-approvals">
                {props.state.pendingApprovals} approval{props.state.pendingApprovals === 1 ? "" : "s"} waiting · /blocks
              </p>
            </Show>
          </div>

          <div data-slot="latest-frame" class="text-xs">
            <h3 class="font-semibold uppercase text-text-weak">Latest Frame</h3>
            <Show when={props.state.latestFrame} fallback={<p>No frame captured yet.</p>}>
              {(frame) => (
                <p>
                  {frame().path} ({frame().maskedRegions} masked · {frame().at})
                </p>
              )}
            </Show>
          </div>

          <Show when={props.state.telemetry && props.state.telemetry.length > 0}>
            <div data-slot="telemetry-section" class="text-xs">
              <h3 class="font-semibold uppercase text-text-weak">Local Telemetry</h3>
              <ul>
                <For each={(props.state.telemetry ?? []).slice(0, 3)}>
                  {(row) => (
                    <li>
                      {row.taskType}: {Math.round(row.successRate * 100)}% · {row.avgSteps.toFixed(1)} steps · $
                      {row.avgCostUsd.toFixed(2)}
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>

          <Show when={props.state.appNotes && props.state.appNotes.length > 0}>
            <div data-slot="app-notes-section" class="text-xs">
              <h3 class="font-semibold uppercase text-text-weak">App Notes</h3>
              <ul>
                <For each={(props.state.appNotes ?? []).slice(0, 3)}>
                  {(note) => (
                    <li>
                      [{note.app}] {note.key}: {note.value}
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </Show>
        </div>
      </div>
    </section>
  )
}
