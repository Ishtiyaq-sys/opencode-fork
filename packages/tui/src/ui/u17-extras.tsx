import type { ResolvedTheme } from "@opencode/theme/tui"
import { For, Show } from "solid-js"
import type { NodeState } from "../feature-plugins/sidebar/orchestration-motion"
import { useAccessibleTextMode } from "./accessible-text"
import { ButtonBar } from "./button"
import { identityPair, type AgentRole } from "./visual-language"

/**
 * U17 developer & harness polish extras:
 * - Desktop notification payload with bot face (for `notify-send` / attention notifications)
 * - Hover peek card (`PeekOverlay`)
 * - Voice input overlay (`VoiceOverlay`) with one-cell level meter and live transcript
 * - Asciinema v2 `.cast` exporter (`exportRunAsciinema`)
 * - One-time harness & bots welcome splash (`FirstRunSplash`)
 */

export interface DesktopNotificationPayload {
  readonly title: string
  readonly body: string
  readonly commandArgs: readonly string[]
}

export function buildDesktopNotification(input: {
  role: AgentRole
  state: NodeState
  title: string
  body: string
}): DesktopNotificationPayload {
  const title = input.title.trim()
  return {
    title,
    body: input.body,
    commandArgs: ["notify-send", title, input.body],
  }
}

export function PeekOverlay(props: {
  theme: ResolvedTheme
  title: string
  lines: readonly string[]
  hint?: string
}) {
  return (
    <box
      flexDirection="column"
      border
      borderColor={props.theme.border.base}
      backgroundColor={props.theme.background.raised.high}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={props.theme.text.base}>
        <b>{props.title}</b>
      </text>
      <For each={props.lines.slice(0, 6)}>
        {(line) => (
          <text fg={props.theme.text.muted} wrapMode="word">
            {line}
          </text>
        )}
      </For>
      <Show when={props.hint}>{(hint) => <text fg={props.theme.text.muted}>{hint()}</text>}</Show>
    </box>
  )
}

export function renderLevelMeter(level: number, width = 10): string {
  const clamped = Math.max(0, Math.min(1, level))
  const filled = Math.round(clamped * width)
  return `${"▪".repeat(filled)}${"·".repeat(Math.max(0, width - filled))}`
}

export function VoiceOverlay(props: {
  theme: ResolvedTheme
  active: boolean
  level: number
  transcript: string
  pushToTalkKey?: string
}) {
  const identity = () => identityPair(props.theme)
  return (
    <box
      flexDirection="column"
      border
      borderColor={props.active ? props.theme.text.feedback.info.base : props.theme.border.base}
      paddingLeft={1}
      paddingRight={1}
    >
      <text fg={props.theme.text.base}>
        <span style={{ fg: identity().fg, bg: identity().bg }}>
          {props.active ? " MIC LIVE " : " MIC READY "}
        </span>
        {` [${renderLevelMeter(props.level)}]  Hold ${props.pushToTalkKey ?? "Space"} to talk`}
      </text>
      <text fg={props.theme.text.muted} wrapMode="word">
        {props.transcript || "Listening for voice command..."}
      </text>
    </box>
  )
}

export interface CastEvent {
  readonly offsetSeconds: number
  readonly text: string
}

/** Export a finished run's log/handoff events as a valid Asciinema v2 `.cast` JSONL string. */
export function exportRunAsciinema(input: {
  readonly title: string
  readonly width?: number
  readonly height?: number
  readonly timestamp?: number
  readonly events: readonly CastEvent[]
}): string {
  const header = JSON.stringify({
    version: 2,
    width: input.width ?? 100,
    height: input.height ?? 30,
    timestamp: Math.floor((input.timestamp ?? Date.now()) / 1000),
    title: input.title,
  })
  const rows = input.events.map((event) =>
    JSON.stringify([Number(Math.max(0, event.offsetSeconds).toFixed(3)), "o", `${event.text}\r\n`]),
  )
  return [header, ...rows].join("\n") + "\n"
}

export function FirstRunSplash(props: {
  theme: ResolvedTheme
  seen: boolean
  onDismiss: () => void
  onSetup?: () => void
}) {
  const plain = useAccessibleTextMode()
  const identity = () => identityPair(props.theme)
  return (
    <Show when={!props.seen}>
      <box
        flexDirection="column"
        gap={1}
        border
        borderColor={props.theme.border.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <text fg={props.theme.text.base}>
          <span style={{ fg: identity().fg, bg: identity().bg }}>
            {plain() ? " OpenCode Harness " : " [•_•] [o_o] [^_^] [✓_✓] OpenCode Harness "}
          </span>
        </text>
        <text fg={props.theme.text.muted} wrapMode="word">
          Developer workspace ready: /board for runs, /safety for hardening, /connect for apps, /how for help.
        </text>
        <ButtonBar
          buttons={[
            ...(props.onSetup
              ? [{ id: "setup", label: "Run /setup", shortcut: "s", variant: "primary" as const, onPress: props.onSetup }]
              : []),
            { id: "dismiss", label: "Start coding", shortcut: "d", onPress: props.onDismiss },
          ]}
        />
      </box>
    </Show>
  )
}
