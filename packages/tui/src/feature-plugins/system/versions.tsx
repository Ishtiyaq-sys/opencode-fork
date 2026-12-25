import type { VersionsEntry, VersionsPreview, VersionsRollback, VersionsStatus } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, For, Show, onMount } from "solid-js"
import { Keymap } from "../../context/keymap"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogScroll } from "../../ui/dialog-scroll"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.versions"

export function formatVersionRow(entry: VersionsEntry, protectedID = "hv_0000", plainText = false): string {
  const isProtected = entry.id === protectedID
  const scores =
    entry.scoreBefore !== null || entry.scoreAfter !== null
      ? `${entry.scoreBefore ?? "-"} -> ${entry.scoreAfter ?? "-"}`
      : "no score"
  const tag = isProtected ? " [protected]" : ""
  if (plainText) {
    return `${entry.id}${tag} (${entry.kind}, ${entry.status}, by ${entry.madeBy}): ${entry.what}, ${scores}.`
  }
  return `${entry.id}${tag} · ${entry.kind} · ${entry.status} · ${entry.madeBy} · ${scores} · ${entry.what}`
}

function statusOutcome(status: VersionsEntry["status"]): "info" | "success" | "warning" | "error" {
  if (status === "kept") return "success"
  if (status === "trial") return "info"
  if (status === "rolled_back") return "warning"
  return "error"
}

export function VersionsDialog(props: {
  context: Plugin.Context
  entries?: readonly VersionsEntry[]
  status?: VersionsStatus
  protectedID?: string
  onPreview?: (versionID: string) => Promise<VersionsPreview> | VersionsPreview
  onRollback?: (versionID: string) => Promise<VersionsRollback> | VersionsRollback
}) {
  const dialog = useDialog()
  onMount(() => dialog.setSize("large"))
  const toast = useToast()
  const plain = useAccessibleTextMode()
  const protectedID = () => props.protectedID ?? "hv_0000"

  const [selected, setSelected] = createSignal(0)
  const [mode, setMode] = createSignal<"list" | "details" | "confirm-rollback" | "confirm-factory">("list")
  const [previewText, setPreviewText] = createSignal<string | undefined>()
  const [notice, setNotice] = createSignal<string | undefined>()

  const [loaded, { refetch }] = createResource(async () => {
    if (props.entries) return { entries: props.entries, status: props.status }
    const [entries, status] = await Promise.all([
      props.context.client.experimental["server.versions"].list({ limit: 50 }).catch(() => [] as VersionsEntry[]),
      props.context.client.experimental["server.versions"].status().catch(() => undefined),
    ])
    return { entries, status }
  })

  const list = () => props.entries ?? loaded()?.entries ?? []
  const verStatus = () => props.status ?? loaded()?.status
  const current = () => list()[Math.min(selected(), Math.max(0, list().length - 1))]

  const runPreview = async () => {
    const entry = current()
    if (!entry) return
    const res = props.onPreview
      ? await props.onPreview(entry.id)
      : await props.context.client.experimental["server.versions"].preview({ versionID: entry.id })
    setPreviewText(
      res.ok
        ? `${res.id}: verified (${res.files ?? 0} files, commit ${res.commit?.slice(0, 10) ?? "-"})`
        : `${res.id} blocked: ${res.problems.join("; ")}`,
    )
  }

  const runRollback = async (versionID: string) => {
    const res = props.onRollback
      ? await props.onRollback(versionID)
      : await props.context.client.experimental["server.versions"].rollback({ versionID })
    setMode("list")
    if (!res.ok) {
      const msg = `Rollback failed: ${res.problems.join("; ")}`
      setNotice(msg)
      toast.show({ variant: "error", message: msg })
      return
    }
    const msg = `Rolled back to ${res.id} (${res.restored ?? 0} files). Run: opencode service restart`
    setNotice(msg)
    toast.show({ variant: "success", message: msg })
    if (!props.entries) void refetch()
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "up",
        title: "Previous version",
        group: "Versions",
        run: () => setSelected((idx) => Math.max(0, idx - 1)),
      },
      {
        bind: "down",
        title: "Next version",
        group: "Versions",
        run: () => setSelected((idx) => Math.min(Math.max(0, list().length - 1), idx + 1)),
      },
      {
        bind: "return",
        title: "Version details",
        group: "Versions",
        run: () => {
          if (mode() === "list" && current()) setMode("details")
          else if (mode() === "confirm-rollback" && current()) void runRollback(current()!.id).catch(toast.error)
        },
      },
      { bind: "d", title: "Preview diff/check", group: "Versions", run: () => void runPreview().catch(toast.error) },
      {
        bind: "r",
        title: "Roll back to selected",
        group: "Versions",
        run: () => {
          if (current()) setMode("confirm-rollback")
        },
      },
      { bind: "f", title: "Back to factory", group: "Versions", run: () => setMode("confirm-factory") },
      {
        bind: "escape",
        title: "Back / Close",
        group: "Versions",
        run: () => {
          if (mode() !== "list") setMode("list")
          else dialog.clear()
        },
      },
    ],
  }))

  return (
    <Show
      when={mode() !== "confirm-factory"}
      fallback={
        <DialogPrompt
          title="Roll back to factory (hv_0000)"
          placeholder="Type 'factory' to confirm (sessions, memory, chain folders stay unchanged)"
          onConfirm={(text) => {
            if (text.trim().toLowerCase() !== "factory") {
              setNotice("Factory rollback cancelled: typed text did not match 'factory'.")
              setMode("list")
              return
            }
            void runRollback("factory").catch(toast.error)
          }}
          onCancel={() => setMode("list")}
        />
      }
    >
      <Show
        when={mode() !== "confirm-rollback"}
        fallback={
          <box flexDirection="column" gap={1} padding={1}>
            <text fg={outcomeColor(props.context.theme, "warning")}>
              <b>{`Confirm rollback to ${current()?.id ?? ""}`}</b>
            </text>
            <text fg={props.context.theme.text.base} wrapMode="word">
              Unchanged: sessions, memory, and chain folders stay as they are.
            </text>
            <text fg={props.context.theme.text.muted} wrapMode="word">
              After rollback, run `opencode service restart` for the server to load it.
            </text>
            <ButtonBar
              buttons={[
                {
                  id: "confirm",
                  label: "Confirm rollback",
                  shortcut: "↵",
                  variant: "destructive",
                  onPress: () => current() && void runRollback(current()!.id).catch(toast.error),
                },
                { id: "cancel", label: "Cancel", shortcut: "esc", onPress: () => setMode("list") },
              ]}
            />
          </box>
        }
      >
        <box flexDirection="column" gap={1} padding={1}>
          <text fg={props.context.theme.text.base}>
            <b>{`Harness Versions (${list().length})`}</b>
          </text>
          <Show when={verStatus()?.safeBoot}>
            {(sb) => (
              <text fg={outcomeColor(props.context.theme, "warning")} wrapMode="word">
                {`Safe boot active: restored ${verStatus()?.knownGood ?? "known-good"} after ${sb().version} crashed (${sb().crash}).`}
              </text>
            )}
          </Show>
          <Show
            when={mode() === "list"}
            fallback={
              <Show when={current()}>
                {(entry) => (
                  <box flexDirection="column" gap={1}>
                    <text fg={props.context.theme.text.base}>
                      <b>{`${entry().id} (${entry().kind} · ${entry().status})`}</b>
                    </text>
                    <text fg={props.context.theme.text.base} wrapMode="word">
                      {`Summary: ${entry().what}`}
                    </text>
                    <text fg={props.context.theme.text.muted} wrapMode="word">
                      {`Why: ${entry().why} · By: ${entry().madeBy} · Snapshot: ${entry().snapshot ?? "-"}`}
                    </text>
                    <ButtonBar
                      buttons={[{ id: "back", label: "Back", shortcut: "esc", onPress: () => setMode("list") }]}
                    />
                  </box>
                )}
              </Show>
            }
          >
            <Show
              when={list().length > 0}
              fallback={<text fg={props.context.theme.text.muted}>No harness versions recorded yet.</text>}
            >
              <DialogScroll selected={selected()} rows={list().length * 2}>
                <For each={list()}>
                  {(entry, index) => {
                    const active = () => index() === selected()
                    return (
                      <box flexDirection="row" gap={1}>
                        <text
                          fg={active() ? props.context.theme.text.action.primary.base : props.context.theme.text.muted}
                        >
                          {active() ? "▸" : " "}
                        </text>
                        <text fg={outcomeColor(props.context.theme, statusOutcome(entry.status))} wrapMode="word">
                          {formatVersionRow(entry, protectedID(), plain())}
                        </text>
                      </box>
                    )
                  }}
                </For>
              </DialogScroll>
            </Show>
            <Show when={previewText()}>
              {(text) => (
                <text fg={outcomeColor(props.context.theme, "info")} wrapMode="word">
                  {text()}
                </text>
              )}
            </Show>
            <Show when={notice()}>
              {(text) => (
                <text fg={outcomeColor(props.context.theme, "success")} wrapMode="word">
                  {text()}
                </text>
              )}
            </Show>
            <ButtonBar
              buttons={[
                {
                  id: "details",
                  label: "Details",
                  shortcut: "↵",
                  disabled: !current(),
                  onPress: () => setMode("details"),
                },
                {
                  id: "diff",
                  label: "Diff",
                  shortcut: "d",
                  disabled: !current(),
                  onPress: () => void runPreview().catch(toast.error),
                },
                {
                  id: "rollback",
                  label: "Roll back",
                  shortcut: "r",
                  variant: "destructive",
                  disabled: !current(),
                  onPress: () => setMode("confirm-rollback"),
                },
                {
                  id: "factory",
                  label: "Factory",
                  shortcut: "f",
                  variant: "destructive",
                  onPress: () => setMode("confirm-factory"),
                },
                { id: "close", label: "Close", shortcut: "esc", onPress: () => dialog.clear() },
              ]}
            />
          </Show>
        </box>
      </Show>
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "harness.versions",
        title: "Harness versions & rollback (/versions)",
        group: "System",
        slash: { name: "versions" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <VersionsDialog context={props.context} />)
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
