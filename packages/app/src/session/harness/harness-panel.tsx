import { createMemo, For, onMount, Show } from "solid-js"
import type { ServerSDK } from "@/runtime/server/client"
import type { ServerSync } from "@/runtime/server/sync"
import {
  mapOrchestrationManifests,
  selectHarnessPanelView,
  type HarnessDecisionView,
  type HarnessPanelState,
  type HarnessRunView,
} from "./events"

function statusBadgeClass(status: HarnessRunView["status"]): string {
  if (status === "completed") return "text-text-success-base bg-surface-success-base"

  if (status === "failed") return "text-text-critical-base bg-surface-critical-base"

  if (status === "interrupted") return "text-text-warning-base bg-surface-warning-base"

  return "text-text-interactive-base bg-surface-info-base"
}

function decisionBadgeClass(decision: HarnessDecisionView["decision"]): string {
  if (decision === "allow") return "text-text-success-base"

  if (decision === "deny") return "text-text-critical-base"

  return "text-text-warning-base"
}

export function HarnessPanel(props: {
  sessionID?: string
  state: HarnessPanelState
}) {
  const view = createMemo(() => selectHarnessPanelView(props.state, props.sessionID))
  const runs = () => view().runs
  const decisions = () => view().decisions
  const budgets = () => view().budgets

  return (
    <section
      aria-label="Harness"
      data-component="harness-panel"
      class="flex min-h-0 flex-col gap-4 p-3 overflow-y-auto text-12-regular text-text-base"
    >
      <div data-slot="harness-runs" class="flex flex-col gap-2">
        <h3 class="text-12-medium text-text-strong">Runs</h3>
        <Show
          when={runs().length > 0}
          fallback={
            <p class="text-text-weak">
              No orchestration runs yet. Start an orchestration run in this session to watch live worker progress here.
            </p>
          }
        >
          <div class="flex flex-col gap-2">
            <For each={runs()}>
              {(run) => (
                <article
                  data-slot="harness-run-card"
                  class="flex flex-col gap-1.5 rounded-md border border-border-weak-base p-2 bg-surface-raised-base"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-12-medium text-text-strong truncate">{run.mission || run.runID}</span>
                    <span class={`px-1.5 py-0.5 rounded text-11-medium ${statusBadgeClass(run.status)}`}>
                      {run.status}
                    </span>
                  </div>
                  <Show when={run.nodes.length > 0}>
                    <ul class="flex flex-col gap-1 pl-2 border-l border-border-weak-base">
                      <For each={run.nodes}>
                        {(node) => (
                          <li class="flex items-center justify-between gap-2 text-11-regular">
                            <span class="text-text-base truncate">{`${node.nodeID} (${node.template})`}</span>
                            <span class="text-text-weak shrink-0">{node.outcome ?? "running"}</span>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </article>
              )}
            </For>
          </div>
        </Show>
      </div>

      <div data-slot="harness-decisions" class="flex flex-col gap-2">
        <h3 class="text-12-medium text-text-strong">Decisions</h3>
        <Show
          when={decisions().length > 0}
          fallback={
            <p class="text-text-weak">
              No policy decisions recorded yet. Tool and device checks appear here as actions run.
            </p>
          }
        >
          <ul class="flex flex-col gap-1.5">
            <For each={decisions()}>
              {(item) => (
                <li
                  data-slot="harness-decision-row"
                  class="flex flex-col gap-0.5 rounded border border-border-weak-base p-2 bg-surface-base"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-11-medium text-text-strong truncate">
                      {item.resource ? `${item.action} · ${item.resource}` : item.action}
                    </span>
                    <span class={`text-11-medium shrink-0 ${decisionBadgeClass(item.decision)}`}>{item.decision}</span>
                  </div>
                  <span class="text-11-regular text-text-weak">{item.reason}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>

      <div data-slot="harness-spend" class="flex flex-col gap-2">
        <h3 class="text-12-medium text-text-strong">Spend</h3>
        <Show
          when={budgets().length > 0}
          fallback={
            <p class="text-text-weak">
              No spend thresholds reported yet. Session, chain, and person budget meters appear once limits report.
            </p>
          }
        >
          <div class="flex flex-col gap-2">
            <For each={budgets()}>
              {(budget) => {
                const pct = budget.clampedPercent

                return (
                  <div data-slot="harness-budget-row" class="flex flex-col gap-1">
                    <div class="flex items-center justify-between gap-2 text-11-regular">
                      <span class="text-text-strong capitalize">{budget.scope}</span>
                      <span class="text-text-weak">{`${budget.used.toFixed(2)} / ${budget.limit.toFixed(2)} (${pct}%)`}</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${budget.scope} spend`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      class="h-1.5 w-full rounded bg-surface-base overflow-hidden border border-border-weak-base"
                    >
                      <div
                        class={pct >= 90 ? "h-full bg-surface-critical-strong" : "h-full bg-surface-interactive-base"}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </section>
  )
}

/** Connects the Harness panel to live `ServerSync` events and loads initial run history once via REST. */
export function ConnectedHarnessPanel(props: {
  sessionID: string
  sync: ServerSync
  api: ServerSDK["api"]
}) {
  onMount(() => {
    void props.api.experimental.orchestration
      .runs({ sessionID: props.sessionID })
      .then((res) => props.sync.harness.seedRuns(mapOrchestrationManifests(res.data)))
      .catch(() => undefined)
  })

  return <HarnessPanel sessionID={props.sessionID} state={props.sync.harness.state()} />
}
