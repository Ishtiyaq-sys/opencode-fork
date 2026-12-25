import type { ResolvedTheme } from "@opencode/theme/tui"
import { For, Show } from "solid-js"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { outcomeColor } from "../../ui/visual-language"

export interface HarnessTimelineEvent {
  readonly id: string
  readonly at: string
  readonly type: string
  readonly summary: string
  readonly outcome: "info" | "success" | "warning" | "error"
}

export interface HarnessBudgetSnapshot {
  readonly spendUsd: number
  readonly limitUsd: number
  readonly cacheHitRate: number // 0..1
  readonly cachedTokens: number
  readonly totalTokens: number
}

const METER_WIDTH = 16

export function formatBudgetMeter(input: HarnessBudgetSnapshot, plainText = false): string {
  const limit = Math.max(0.0001, input.limitUsd)
  const ratio = Math.min(1, Math.max(0, input.spendUsd / limit))
  const percent = Math.round(ratio * 100)
  if (plainText) {
    return `Budget: $${input.spendUsd.toFixed(2)} of $${input.limitUsd.toFixed(2)} spent (${percent}%).`
  }
  const filled = Math.round(ratio * METER_WIDTH)
  const bar = `${"█".repeat(filled)}${"░".repeat(METER_WIDTH - filled)}`
  return `Budget [${bar}] ${percent}% ($${input.spendUsd.toFixed(2)} / $${input.limitUsd.toFixed(2)})`
}

export function formatCacheGauge(input: HarnessBudgetSnapshot, plainText = false): string {
  const ratio = Math.min(1, Math.max(0, input.cacheHitRate))
  const percent = Math.round(ratio * 100)
  if (plainText) {
    return `Cache hit rate: ${percent}% (${input.cachedTokens.toLocaleString()} of ${input.totalTokens.toLocaleString()} tokens).`
  }
  const filled = Math.round(ratio * METER_WIDTH)
  const bar = `${"▓".repeat(filled)}${"░".repeat(METER_WIDTH - filled)}`
  return `Cache  [${bar}] ${percent}% (${input.cachedTokens.toLocaleString()}/${input.totalTokens.toLocaleString()} tok)`
}

export function HarnessVisualsView(props: {
  theme: ResolvedTheme
  events: readonly HarnessTimelineEvent[]
  budget: HarnessBudgetSnapshot
  plainText?: boolean
}) {
  const plain = () => props.plainText ?? useAccessibleTextMode()()
  const budgetRatio = () => props.budget.spendUsd / Math.max(0.0001, props.budget.limitUsd)
  const budgetColor = () =>
    budgetRatio() >= 0.9
      ? outcomeColor(props.theme, "error")
      : budgetRatio() >= 0.75
        ? outcomeColor(props.theme, "warning")
        : outcomeColor(props.theme, "success")
  const cacheColor = () =>
    props.budget.cacheHitRate >= 0.5
      ? outcomeColor(props.theme, "success")
      : outcomeColor(props.theme, "info")

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.theme.text.base}>
        <b>Harness Visuals</b>
      </text>
      <box flexDirection="column" border borderColor={props.theme.border.base} paddingLeft={1} paddingRight={1}>
        <text fg={budgetColor()} wrapMode="none">
          {formatBudgetMeter(props.budget, plain())}
        </text>
        <text fg={cacheColor()} wrapMode="none">
          {formatCacheGauge(props.budget, plain())}
        </text>
      </box>
      <box flexDirection="column" border borderColor={props.theme.border.base} paddingLeft={1} paddingRight={1}>
        <text fg={props.theme.text.base}>
          <b>Run timeline</b>
        </text>
        <Show
          when={props.events.length > 0}
          fallback={<text fg={props.theme.text.muted}>No harness events recorded yet.</text>}
        >
          <For each={props.events.slice(-8)}>
            {(event) => (
              <text fg={outcomeColor(props.theme, event.outcome)} wrapMode="word">
                {plain()
                  ? `${event.at}: ${event.type} — ${event.summary}.`
                  : `${event.at} · ${event.type} · ${event.summary}`}
              </text>
            )}
          </For>
        </Show>
      </box>
    </box>
  )
}
