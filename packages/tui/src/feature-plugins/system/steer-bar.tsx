import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, For, Show } from "solid-js"
import { BotSprite } from "../../component/companion"
import { CREW, POSE } from "../../ui/bot-crew"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { ButtonBar } from "../../ui/button"
import { DialogHeader, DialogLayout, useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { useToast } from "../../ui/toast"
import type { AgentRole } from "../../ui/visual-language"
import type { NodeState } from "../sidebar/orchestration-motion"

const id = "opencode.steer"

export interface ParsedSteer {
  readonly target: string
  readonly message: string
}

export interface AgentPaneSummary {
  readonly sessionID: string
  readonly name: string
  readonly role: AgentRole
  readonly state: NodeState
  readonly lines: readonly string[]
}

export function parseSteerCommand(raw: string | undefined): ParsedSteer | undefined {
  const trimmed = (raw ?? "").trim()
  const match = /^@([^\s]+)\s+([\s\S]+)$/.exec(trimmed)
  if (!match) return undefined
  const target = match[1]?.trim()
  const message = match[2]?.trim()
  if (!target || !message) return undefined
  return { target, message }
}

export function resolveSteerTarget(
  target: string,
  panes: readonly Pick<AgentPaneSummary, "sessionID" | "name">[],
): Pick<AgentPaneSummary, "sessionID" | "name"> | undefined {
  const lower = target.toLowerCase()
  return (
    panes.find((pane) => pane.sessionID.toLowerCase() === lower || pane.name.toLowerCase() === lower) ??
    panes.find(
      (pane) => pane.name.toLowerCase().includes(lower) || pane.sessionID.toLowerCase().startsWith(lower),
    )
  )
}

function summarizeSessionPanes(context: Plugin.Context): AgentPaneSummary[] {
  const route = context.ui.router.current()
  if (route.type !== "session") return []
  const family = context.data.session.family(route.sessionID)
  return family.map((sid, index): AgentPaneSummary => {
    const info = context.data.session.get(sid)
    const status = context.data.session.status(sid)
    const messages = context.data.session.message.list(sid)
    const lines = messages
      .slice(-4)
      .flatMap((msg) => {
        if (msg.type === "user") return [msg.text.trim()]
        if (msg.type === "assistant") {
          return msg.content
            .filter((part) => part.type === "text")
            .map((part) => part.text.trim())
        }
        return []
      })
      .filter((line) => line.length > 0)
      .slice(-4)
    return {
      sessionID: sid,
      name: info?.title?.trim() || (index === 0 ? "lead" : `worker-${index}`),
      role: index === 0 ? "lead" : "builder",
      state: status === "running" ? "working" : "passed",
      lines,
    }
  })
}

export function SideBySideAgentPanes(props: {
  theme: Plugin.Context["theme"]
  panes: readonly AgentPaneSummary[]
  onSteer?: (pane: AgentPaneSummary) => void
  /** What appears here and when, shown while no agent does. */
  empty?: string
}) {
  const visible = createMemo(() => props.panes.slice(0, 2))
  // With animations off the bots hold still.
  const still = useAccessibleTextMode()
  return (
    <Show
      when={visible().length > 0}
      fallback={
        <text fg={props.theme.text.muted} wrapMode="word">
          {props.empty ?? "No active agent sessions to watch side by side."}
        </text>
      }
    >
      <box flexDirection="row" gap={1}>
        <For each={visible()}>
          {(pane) => (
            <box
              flexDirection="column"
              gap={1}
              border
              borderColor={props.theme.border.base}
              paddingLeft={1}
              paddingRight={1}
              flexGrow={1}
            >
              <box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
                <BotSprite
                  theme={props.theme}
                  skin={CREW[pane.role].skin}
                  role={CREW[pane.role].role}
                  activity={POSE[pane.state]}
                  moving={!still() && (pane.state === "working" || pane.state === "conducting" || pane.state === "checking")}
                  width={6}
                  height={3}
                />
                <text fg={props.theme.text.base} wrapMode="none">{`${pane.name} · ${pane.state}`}</text>
              </box>
              <Show
                when={pane.lines.length > 0}
                fallback={<text fg={props.theme.text.muted}>Waiting for output...</text>}
              >
                <For each={pane.lines}>
                  {(line) => (
                    <text fg={props.theme.text.base} wrapMode="word">
                      {line.slice(0, 120)}
                    </text>
                  )}
                </For>
              </Show>
              <Show when={props.onSteer}>
                <ButtonBar
                  buttons={[
                    {
                      id: "steer",
                      label: `Steer @${pane.name}`,
                      shortcut: "s",
                      variant: "primary",
                      onPress: () => props.onSteer?.(pane),
                    },
                  ]}
                />
              </Show>
            </box>
          )}
        </For>
      </box>
    </Show>
  )
}

export function SteerDialog(props: {
  context: Plugin.Context
  panes?: readonly AgentPaneSummary[]
  onDeliver?: (sessionID: string, text: string) => Promise<void> | void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const [target, setTarget] = createSignal<AgentPaneSummary | undefined>()
  const panes = createMemo(() => props.panes ?? summarizeSessionPanes(props.context))

  const deliver = async (pane: AgentPaneSummary, text: string) => {
    const clean = text.trim()
    if (!clean) return
    if (props.onDeliver) {
      await props.onDeliver(pane.sessionID, clean)
      setTarget(undefined)
      return
    }
    await props.context.client.session
      .prompt({ sessionID: pane.sessionID, text: clean })
      .then(() => {
        toast.show({ variant: "success", message: `Steered @${pane.name}` })
        setTarget(undefined)
      })
      .catch((error: unknown) => toast.error(error))
  }

  return (
    <Show
      when={target()}
      fallback={
        <DialogLayout header={<DialogHeader title="Side-by-side agents & steer bar" />}>
          <box flexDirection="column" gap={1}>
            <SideBySideAgentPanes
              theme={props.context.theme}
              panes={panes()}
              onSteer={(pane) => setTarget(pane)}
              empty={
                props.panes !== undefined || props.context.ui.router.current().type === "session"
                  ? "No agent is working in this session. When a run starts workers, two of them show here side by side; steer one with s, or type /steer @name <what to do>."
                  : "Open a session in which agents are working to watch two of them side by side and steer one (/steer @name <what to do>)."
              }
            />
            <ButtonBar buttons={[{ id: "close", label: "Close", shortcut: "x", onPress: () => dialog.clear() }]} />
          </box>
        </DialogLayout>
      }
    >
      {(pane) => (
        <DialogPrompt
          title={`Steer @${pane().name}`}
          placeholder="e.g. use zod for schema validation"
          onConfirm={(text) => void deliver(pane(), text)}
          onCancel={() => setTarget(undefined)}
        />
      )}
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "agent.steer",
        title: "Steer an agent or watch side-by-side panes (/steer)",
        group: "Orchestration",
        slash: { name: "steer", arguments: true },
        palette: true,
        async run(input) {
          const parsed = parseSteerCommand(input)
          if (!parsed) {
            props.context.ui.dialog.show(() => <SteerDialog context={props.context} />)
            return
          }
          const panes = summarizeSessionPanes(props.context)
          const match = resolveSteerTarget(parsed.target, panes)
          if (!match) {
            toast.show({ variant: "warning", message: `No active agent matched @${parsed.target}` })
            props.context.ui.dialog.show(() => <SteerDialog context={props.context} />)
            return
          }
          await props.context.client.session
            .prompt({ sessionID: match.sessionID, text: parsed.message })
            .then(() => toast.show({ variant: "success", message: `Steered @${match.name}` }))
            .catch((error: unknown) => toast.error(error))
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
