import type { PacksApplied, PacksEntry } from "@opencode/client"
import { openCenter } from "./center-model"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, For, Show, onMount } from "solid-js"
import { Keymap } from "../../context/keymap"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogScroll } from "../../ui/dialog-scroll"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.pack-picker"

export function formatPackRow(pack: PacksEntry, plainText = false): string {
  const activeCount = pack.skills.filter((s) => s.standing === "active").length
  const status = pack.ready ? "ready" : `${activeCount}/${pack.skills.length} active`
  if (plainText) {
    return `${pack.name}: ${pack.description} (${status}, ${pack.mcp.length} MCP).`
  }
  return `${pack.ready ? "✓" : "○"} ${pack.name} · ${status} · ${pack.mcp.length} MCP`
}

export function PackPickerDialog(props: {
  context: Plugin.Context
  packs?: readonly PacksEntry[]
  onApply?: (packName: string) => Promise<PacksApplied> | PacksApplied
}) {
  const dialog = useDialog()
  onMount(() => dialog.setSize("large"))
  const toast = useToast()
  const plain = useAccessibleTextMode()
  const [selected, setSelected] = createSignal(0)
  const [applied, setApplied] = createSignal<string | undefined>()

  const [loaded, { refetch }] = createResource(async () => {
    if (props.packs) return props.packs
    return props.context.client.experimental["server.packs"].list().catch(() => [] as PacksEntry[])
  })

  const list = () => props.packs ?? loaded() ?? []
  const current = () => list()[Math.min(selected(), Math.max(0, list().length - 1))]

  const applySelected = async () => {
    const pack = current()
    if (!pack) return
    const res = props.onApply
      ? await props.onApply(pack.name)
      : await props.context.client.experimental["server.packs"].apply({ packName: pack.name })
    const summary = `Applied ${res.name}: +${res.activated.length} active, ${res.held.length} held, ${res.missing.length} missing`
    setApplied(summary)
    toast.show({ variant: res.missing.length > 0 ? "warning" : "success", message: summary })
    if (!props.packs) void refetch()
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "up",
        title: "Previous pack",
        group: "Packs",
        run: () => setSelected((idx) => Math.max(0, idx - 1)),
      },
      {
        bind: "down",
        title: "Next pack",
        group: "Packs",
        run: () => setSelected((idx) => Math.min(Math.max(0, list().length - 1), idx + 1)),
      },
      { bind: "return", title: "Apply pack", group: "Packs", run: () => void applySelected().catch(toast.error) },
      { bind: "escape", title: "Close", group: "Packs", run: () => dialog.clear() },
    ],
  }))

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.context.theme.text.base}>
        <b>{`Workload Packs (${list().length})`}</b>
      </text>
      <Show
        when={list().length > 0}
        fallback={<text fg={props.context.theme.text.muted}>No workload packs available.</text>}
      >
        <DialogScroll selected={selected()} rows={list().length + 2}>
          <For each={list()}>
            {(pack, index) => {
              const active = () => index() === selected()
              return (
                <box flexDirection="column">
                  <box flexDirection="row" gap={1}>
                    <text fg={active() ? props.context.theme.text.action.primary.base : props.context.theme.text.muted}>
                      {active() ? "▸" : " "}
                    </text>
                    <text
                      fg={pack.ready ? outcomeColor(props.context.theme, "success") : props.context.theme.text.base}
                      wrapMode="word"
                    >
                      {formatPackRow(pack, plain())}
                    </text>
                  </box>
                  <Show when={!plain() && active()}>
                    <text fg={props.context.theme.text.muted} wrapMode="word">
                      {`  ${pack.description}`}
                    </text>
                  </Show>
                </box>
              )
            }}
          </For>
        </DialogScroll>
      </Show>
      <Show when={applied()}>{(msg) => <text fg={outcomeColor(props.context.theme, "info")}>{msg()}</text>}</Show>
      <ButtonBar
        buttons={[
          {
            id: "apply",
            label: "Apply pack",
            shortcut: "↵",
            variant: "primary",
            disabled: !current(),
            onPress: () => void applySelected().catch(toast.error),
          },
          { id: "close", label: "Close", shortcut: "esc", onPress: () => dialog.clear() },
        ]}
      />
    </box>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "packs.pick",
        title: "Workload packs (/packs)",
        group: "System",
        slash: { name: "packs" },
        palette: true,
        run() {
          openCenter(props.context, "packs")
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
