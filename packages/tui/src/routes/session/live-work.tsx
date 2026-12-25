import type { SessionMessageInfo } from "@opencode/client"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { useClient } from "../../context/client"
import { useData } from "../../context/data"
import { useTheme } from "../../context/theme"
import { formatStateSentence, useAccessibleTextMode } from "../../ui/accessible-text"
import { BotSprite } from "../../component/companion"
import { companionActive } from "../../util/view-mode"
import { BotCrewStrip, CREW, POSE, type BotCrewMember } from "../../ui/bot-crew"
import { ButtonBar, buildScreenButtons } from "../../ui/button"
import { identityPair, outcomeColor } from "../../ui/visual-language"
import { contextUsage } from "../../util/session"
import {
  computeRunReceipt,
  computeStepStrip,
  formatCompactTokens,
  formatToolRowText,
  type RunReceiptSummary,
  type StepStripSummary,
  type SubagentChipState,
  type ToolPartLike,
} from "./live-work-model"

export function InlineSubagentChip(props: {
  chip: SubagentChipState
  theme?: ResolvedTheme
  onOpen: (sessionID: string) => void
}) {
  const theme = () => props.theme ?? useTheme()
  const plain = useAccessibleTextMode()
  const identity = () => identityPair(theme())

  const stateFg = () => {
    if (props.chip.state === "passed") return outcomeColor(theme(), "success")
    if (props.chip.state === "failed") return outcomeColor(theme(), "error")
    if (props.chip.state === "waiting") return outcomeColor(theme(), "warning")
    return identity().fg
  }

  return (
    <box
      paddingLeft={3}
      onMouseUp={() => props.onOpen(props.chip.childSessionID)}
    >
      <Show
        when={!plain()}
        fallback={
          <text fg={theme().text.base}>
            {formatStateSentence({
              role: props.chip.role,
              state: props.chip.state,
              detail: props.chip.activeTool ? `${props.chip.name}: ${props.chip.activeTool}` : props.chip.name,
            })}
          </text>
        }
      >
        <box flexDirection="row" gap={1} alignItems="center">
        <BotSprite theme={theme()} skin={CREW[props.chip.role].skin} role={CREW[props.chip.role].role} activity={POSE[props.chip.state]} moving={props.chip.state === "working"} width={6} height={3} />
        <text fg={theme().text.base} wrapMode="none">
          <span style={{ fg: stateFg() }}>{props.chip.name}</span>
          {` · ${props.chip.state}`}
          {props.chip.activeTool ? ` · ${props.chip.activeTool}` : ""}
          {" · [Enter to open]"}
        </text>
        </box>
      </Show>
    </box>
  )
}

export function LiveToolRow(props: {
  part: ToolPartLike
  startedAt: number
  visible?: boolean
  theme?: ResolvedTheme
  actions?: { onExpand?: () => void; onCopy?: () => void; onRetry?: () => void }
}) {
  const theme = () => props.theme ?? useTheme()
  const plain = useAccessibleTextMode()
  const running = () => props.part.state.status === "running" || props.part.state.status === "streaming"
  const [elapsedSec, setElapsedSec] = createSignal(Math.max(0, Math.floor((Date.now() - props.startedAt) / 1_000)))

  createEffect(() => {
    if (!running() || props.visible === false || plain()) return
    const timer = setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - props.startedAt) / 1_000)))
    }, 1_000)
    onCleanup(() => clearInterval(timer))
  })

  const fg = () => {
    if (props.part.state.status === "error") return outcomeColor(theme(), "error")
    if (running()) return theme().text.base
    return theme().text.muted
  }

  return (
    <box flexDirection="row" gap={1}>
      <text fg={fg()} wrapMode="none">
        {formatToolRowText(props.part, running() ? elapsedSec() : undefined)}
      </text>
      <Show when={props.actions}>
        {(actions) => (
          <ButtonBar
            buttons={buildScreenButtons("toolRow", {
              expand: actions().onExpand,
              copy: actions().onCopy,
              retry: actions().onRetry,
            })}
          />
        )}
      </Show>
    </box>
  )
}

const ROLLOVER_BAR_WIDTH = 10
const ROLLOVER_TRIGGER_RATIO = 0.75

export function formatRolloverBar(input: {
  readonly part: number
  readonly usedTokens: number
  readonly triggerTokens: number
  readonly plainText?: boolean
}): string {
  const trigger = Math.max(1, input.triggerTokens)
  const ratio = Math.min(1, Math.max(0, input.usedTokens / trigger))
  const percent = Math.round(ratio * 100)
  const used = formatCompactTokens(input.usedTokens)
  const cap = formatCompactTokens(trigger)
  if (input.plainText) {
    return `Chain part ${input.part}: ${used} of ${cap} tokens used (${percent}% of rollover trigger).`
  }
  const filled = Math.round(ratio * ROLLOVER_BAR_WIDTH)
  const bar = `${"█".repeat(filled)}${"░".repeat(ROLLOVER_BAR_WIDTH - filled)}`
  return `Part ${input.part} · [${bar}] ${percent}% (${used}/${cap})`
}

export function RolloverBar(props: {
  sessionID: string
  messages: readonly SessionMessageInfo[]
  theme?: ResolvedTheme
  enabled?: boolean
  part?: number
  usedTokens?: number
  triggerTokens?: number
}) {
  const theme = () => props.theme ?? useTheme()
  const plain = useAccessibleTextMode()
  const client = props.enabled === undefined ? useClient() : undefined
  const data = props.usedTokens === undefined ? useData() : undefined

  const [flagOn] = createResource(
    () => props.enabled,
    async (explicit) => {
      if (explicit !== undefined) return explicit
      const entries = await client?.api.config.get().catch(() => [])
      const docs = (entries ?? []).flatMap((entry) => (entry.type === "document" ? [entry.info] : []))
      return docs.findLast((doc) => doc.experimental?.session_rollover !== undefined)?.experimental?.session_rollover === true
    },
  )

  const [partNumber] = createResource(
    () => ({ id: props.sessionID, enabled: flagOn() === true, explicit: props.part }),
    async (source) => {
      if (source.explicit !== undefined) return source.explicit
      if (!source.enabled) return 1
      const members = await client?.api.experimental.chain.members({ sessionID: source.id }).catch(() => [])
      return members?.find((m) => m.sessionID === source.id)?.part ?? 1
    },
  )

  const session = createMemo(() => data?.session.get(props.sessionID))
  const usage = createMemo(() => {
    if (props.usedTokens !== undefined) return { tokens: props.usedTokens, percent: undefined }
    if (!data) return undefined
    return contextUsage(props.messages, data.location.model.list(session()?.location), session()?.revert?.messageID)
  })

  const triggerTokens = createMemo(() => {
    if (props.triggerTokens !== undefined) return props.triggerTokens
    const info = usage()
    if (info?.percent && info.percent > 0) {
      return Math.round((info.tokens / (info.percent / 100)) * ROLLOVER_TRIGGER_RATIO)
    }
    return 150_000
  })

  const barColor = () => {
    const used = usage()?.tokens ?? 0
    return used >= triggerTokens() * 0.85 ? outcomeColor(theme(), "warning") : outcomeColor(theme(), "info")
  }

  return (
    <Show when={flagOn() === true}>
      <box paddingLeft={2} paddingRight={2} flexShrink={0}>
        <text fg={barColor()} wrapMode="none">
          {formatRolloverBar({
            part: partNumber() ?? 1,
            usedTokens: usage()?.tokens ?? 0,
            triggerTokens: triggerTokens(),
            plainText: plain(),
          })}
        </text>
      </box>
    </Show>
  )
}

export function formatStepStrip(strip: StepStripSummary) {
  // This turn's totals across its steps. "in" is everything sent, cached tokens included, so it is the same kind of number as
  // the context size (one call's prompt); the cached share is named apart. The session's total steps are on the status line.
  return [
    `this turn ${strip.steps} step${strip.steps === 1 ? "" : "s"}`,
    `in ${formatCompactTokens(strip.input + strip.cached)}${strip.cached > 0 ? ` (${formatCompactTokens(strip.cached)} cached)` : ""}`,
    `out ${formatCompactTokens(strip.output)}`,
    // A model without prices in the catalog reports 0; showing $0.0000 would claim the turn was free.
    ...(strip.cost > 0 && strip.unpriced
      ? [`$${strip.cost.toFixed(4)} + unpriced`]
      : strip.cost > 0
        ? [`$${strip.cost.toFixed(4)}`]
        : strip.unpriced
          ? ["unpriced"]
          : []),
  ].join(" · ")
}

export function SessionStepStrip(props: { messages: readonly SessionMessageInfo[]; theme?: ResolvedTheme }) {
  const theme = () => props.theme ?? useTheme()
  const strip = createMemo(() => computeStepStrip(props.messages))
  return (
    <Show when={strip().steps > 0}>
      <box paddingLeft={2} paddingRight={2} flexShrink={0}>
        <text fg={theme().text.muted} wrapMode="none">
          {formatStepStrip(strip())}
        </text>
      </box>
    </Show>
  )
}

export function formatReceiptSentence(receipt: RunReceiptSummary): string {
  const parts = [`Run receipt: ${receipt.fileCount} file${receipt.fileCount === 1 ? "" : "s"} changed`]
  if (receipt.files.length > 0) parts.push(`(${receipt.files.join(", ")})`)
  if (receipt.testResult) parts.push(`tests ${receipt.testResult}`)
  parts.push(`spend $${receipt.spend.toFixed(4)}`)
  return `${parts.join(", ")}.`
}

export function RunReceiptBlock(props: {
  receipt: RunReceiptSummary
  theme?: ResolvedTheme
  actions?: { onDiff?: () => void; onUndo?: () => void; onCopy?: () => void }
}) {
  const theme = () => props.theme ?? useTheme()
  const extraFiles = () => Math.max(0, props.receipt.fileCount - props.receipt.files.length)
  const testFg = () => {
    const result = props.receipt.testResult?.toLowerCase() ?? ""
    if (result.includes("fail") || result.includes("error")) return outcomeColor(theme(), "error")
    if (result.includes("pass")) return outcomeColor(theme(), "success")
    return outcomeColor(theme(), "info")
  }
  return (
    <box
      marginLeft={3}
      marginTop={1}
      paddingLeft={1}
      paddingRight={1}
      border
      borderColor={theme().border.base}
      flexDirection="column"
      flexShrink={0}
    >
      <text fg={theme().text.base}>
        <b>Run receipt</b>
      </text>
      <Show when={props.receipt.fileCount > 0}>
        <text fg={theme().text.base} wrapMode="word">
          {`Files changed (${props.receipt.fileCount}): ${props.receipt.files.join(", ")}${extraFiles() > 0 ? ` (+${extraFiles()} more)` : ""}`}
        </text>
      </Show>
      <Show when={props.receipt.testResult}>
        {(result) => (
          <text fg={testFg()} wrapMode="word">
            {`Tests: ${result()}`}
          </text>
        )}
      </Show>
      <text fg={theme().text.muted}>{`Spend: $${props.receipt.spend.toFixed(4)}`}</text>
      <Show when={props.actions}>
        {(actions) => (
          <ButtonBar
            buttons={buildScreenButtons("receipt", {
              diff: actions().onDiff,
              undo: actions().onUndo,
              copy: actions().onCopy,
            })}
          />
        )}
      </Show>
    </box>
  )
}

/** The crew at work in this session: the lead while it runs, and each subagent still working or waiting. */
export function sessionCrew(running: boolean, chips: readonly SubagentChipState[]): BotCrewMember[] {
  const busy = chips.filter((chip) => chip.state === "working" || chip.state === "waiting")
  if (!running && busy.length === 0) return []
  return [
    { id: "lead", role: "lead", label: "lead", state: running ? "working" : "waiting" },
    ...busy.map((chip) => ({ id: chip.childSessionID, role: chip.role, label: chip.name, state: chip.state })),
  ]
}

export function SessionCrew(props: { running: boolean; chips: readonly SubagentChipState[]; theme?: ResolvedTheme }) {
  const theme = () => props.theme ?? useTheme()
  const members = createMemo(() => sessionCrew(props.running, props.chips))
  return (
    <Show when={members().length > 0 && !companionActive()}>
      <box paddingLeft={2} paddingRight={2} flexShrink={0}>
        <BotCrewStrip theme={theme()} members={members()} />
      </box>
    </Show>
  )
}

export function SessionLiveSummary(props: {
  messages: readonly SessionMessageInfo[]
  idle: boolean
  chips: readonly SubagentChipState[]
  onOpenChild: (sessionID: string) => void
}) {
  const receipt = createMemo(() => (props.idle ? computeRunReceipt(props.messages) : undefined))
  return (
    <>
      <For each={props.chips}>
        {(chip) => <InlineSubagentChip chip={chip} onOpen={props.onOpenChild} />}
      </For>
      <Show when={receipt()}>{(summary) => <RunReceiptBlock receipt={summary()} />}</Show>
    </>
  )
}
