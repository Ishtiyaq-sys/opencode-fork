import type { ChangeEntry, ChangeUndone } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, For, Show, onMount } from "solid-js"
import { Keymap } from "../../context/keymap"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogScroll } from "../../ui/dialog-scroll"
import { useToast } from "../../ui/toast"
import { REVERSIBILITY_BADGE, outcomeColor } from "../../ui/visual-language"

const id = "opencode.change-drawer"

export function formatChangeRow(entry: ChangeEntry, plainText = false): string {
  const files = entry.paths.length === 1 ? entry.paths[0]! : `${entry.paths.length} files`
  if (plainText) {
    return `${entry.tool} changed ${files} (${entry.id}).`
  }
  return `${REVERSIBILITY_BADGE.undoable.glyph} ${entry.tool} · ${files}`
}

export function ChangeDrawerDialog(props: {
  context: Plugin.Context
  sessionID: string
  entries?: readonly ChangeEntry[]
  onUndo?: (entry: ChangeEntry) => Promise<ChangeUndone> | ChangeUndone
}) {
  const dialog = useDialog()
  onMount(() => dialog.setSize("large"))
  const toast = useToast()
  const plain = useAccessibleTextMode()
  const [selected, setSelected] = createSignal(0)
  const [result, setResult] = createSignal<string | undefined>()

  const [loaded, { refetch }] = createResource(
    () => props.sessionID,
    async (sessionID) => {
      if (props.entries) return props.entries
      return props.context.client.experimental["server.change"].list({ sessionID }).catch(() => [] as ChangeEntry[])
    },
  )

  const list = () => props.entries ?? loaded() ?? []
  const current = () => list()[Math.min(selected(), Math.max(0, list().length - 1))]

  const runUndo = async () => {
    const entry = current()
    if (!entry) return
    const res = props.onUndo
      ? await props.onUndo(entry)
      : await props.context.client.experimental["server.change"].undo({
          sessionID: props.sessionID,
          changeID: entry.id,
        })
    const summary = `Restored ${res.restored.length}, skipped ${res.skipped.length}`
    setResult(summary)
    toast.show({ variant: res.skipped.length > 0 ? "warning" : "success", message: summary })
    if (!props.entries) void refetch()
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "up",
        title: "Previous change",
        group: "Changes",
        run: () => setSelected((idx) => Math.max(0, idx - 1)),
      },
      {
        bind: "down",
        title: "Next change",
        group: "Changes",
        run: () => setSelected((idx) => Math.min(Math.max(0, list().length - 1), idx + 1)),
      },
      { bind: "u", title: "Undo change", group: "Changes", run: () => void runUndo().catch(toast.error) },
      { bind: "escape", title: "Close", group: "Changes", run: () => dialog.clear() },
    ],
  }))

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.context.theme.text.base}>
        <b>{`Change Drawer (${list().length})`}</b>
      </text>
      <Show
        when={list().length > 0}
        fallback={<text fg={props.context.theme.text.muted}>No recorded file changes in this session.</text>}
      >
        <DialogScroll selected={selected()} rows={list().length * 2}>
          <For each={list()}>
            {(entry, index) => {
              const active = () => index() === selected()
              return (
                <box flexDirection="row" gap={1}>
                  <text fg={active() ? props.context.theme.text.action.primary.base : props.context.theme.text.muted}>
                    {active() ? "▸" : " "}
                  </text>
                  <text fg={props.context.theme.text.base} wrapMode="word">
                    {formatChangeRow(entry, plain())}
                  </text>
                </box>
              )
            }}
          </For>
        </DialogScroll>
      </Show>
      <Show when={result()}>{(msg) => <text fg={outcomeColor(props.context.theme, "info")}>{msg()}</text>}</Show>
      <ButtonBar
        buttons={[
          {
            id: "undo",
            label: "Undo",
            shortcut: "u",
            variant: "destructive",
            disabled: !current(),
            onPress: () => void runUndo().catch(toast.error),
          },
          { id: "close", label: "Close", shortcut: "esc", onPress: () => dialog.clear() },
        ]}
      />
    </box>
  )
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "session.changes",
        title: "Change drawer & undo (/changes)",
        group: "System",
        slash: { name: "changes" },
        palette: true,
        run() {
          const current = props.context.ui.router.current()
          if (current.type !== "session") return toast.error(new Error("Open a session to inspect its changes"))
          props.context.ui.dialog.show(() => (
            <ChangeDrawerDialog context={props.context} sessionID={current.sessionID} />
          ))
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
