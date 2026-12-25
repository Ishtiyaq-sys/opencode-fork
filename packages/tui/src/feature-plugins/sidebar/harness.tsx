import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { formatStateSentence, useAccessibleTextMode } from "../../ui/accessible-text"
import { glyph, ticker } from "./orchestration-motion"

const SWITCHES = ["mission_state", "mcp_pin", "skill_pin", "admission"] as const

type Harness = {
  /** `off`, or the dispatch mode when orchestration is configured; undefined when the config says nothing. */
  readonly mode?: string
  readonly switches: ReadonlyArray<string>
  readonly blocks: number
}

/** What the harness is doing beyond the plain agent: the configured mode, opt-in switches that are on, calls waiting for a person. Shows nothing when all are quiet. */
export function HarnessStatus(props: {
  theme: Plugin.Context["theme"]
  status: Harness
  /** Animation frame; with it the waiting line pulses like a waiting node in the orchestration tree. */
  tick?: number
  /** Accessible plain-sentence mode (`U15`), follows Disable animations. */
  plainText?: boolean
}) {
  const theme = props.theme
  return (
    <Show when={props.status.mode !== undefined || props.status.switches.length > 0 || props.status.blocks > 0}>
      <box>
        <text fg={theme.text.base}>
          <b>Harness</b>
          <Show when={props.status.mode}>
            <span style={{ fg: theme.text.muted }}> · {props.status.mode}</span>
          </Show>
        </text>
        <Show when={props.status.switches.length > 0}>
          <text fg={theme.text.muted} wrapMode="none" truncate>
            {props.status.switches.join(" · ")}
          </text>
        </Show>
        <Show when={props.status.blocks > 0}>
          <Show
            when={props.plainText}
            fallback={
              <text fg={theme.text.feedback.warning.base} wrapMode="none" truncate>
                {props.tick === undefined ? "" : `${glyph("waiting", props.tick)} `}
                {props.status.blocks} waiting for you · /blocks
              </text>
            }
          >
            <text fg={theme.text.feedback.warning.base} wrapMode="word">
              {formatStateSentence({
                role: "lead",
                state: "waiting",
                detail: `${props.status.blocks} blocked call${props.status.blocks === 1 ? "" : "s"}, open /blocks`,
              })}
            </text>
          </Show>
        </Show>
      </box>
    </Show>
  )
}

export function SidebarHarness(props: { context: Plugin.Context; sessionID: string }) {
  const [status, setStatus] = createSignal<Harness>({ switches: [], blocks: 0 })
  const plainText = useAccessibleTextMode()
  const load = () => {
    const client = props.context.client
    void Promise.all([client.config.get(), client.experimental.block.list({ open: "true" })])
      .then(([entries, blocks]) => {
        const experimental = entries.flatMap((entry) => (entry.type === "document" ? [entry.info.experimental] : []))
        const orchestration = experimental.findLast((item) => item?.orchestration !== undefined)?.orchestration
        setStatus({
          mode:
            orchestration === false
              ? "orchestration off"
              : typeof orchestration === "object"
                ? (orchestration.dispatch ?? "balanced")
                : undefined,
          switches: SWITCHES.filter((key) => experimental.findLast((item) => item?.[key] !== undefined)?.[key] === true),
          blocks: blocks.filter((block) => block.sessionID === props.sessionID).length,
        })
      })
      .catch(() => setStatus({ switches: [], blocks: 0 }))
  }
  onCleanup(props.context.data.on("session.capability.blocked", () => load()))
  onCleanup(props.context.data.on("session.capability.resolved", () => load()))
  onCleanup(props.context.data.on("server.connected", () => load()))
  createEffect(on(() => props.sessionID, load))
  const tick = ticker(() => status().blocks > 0)
  return <HarnessStatus theme={props.context.theme} status={status()} tick={tick()} plainText={plainText()} />
}

export default Plugin.define({
  id: "opencode.sidebar.harness",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarHarness context={context} sessionID={props.sessionID} />,
    })
  },
})
