import type { SkillPoolEntry } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, For, Show, onMount } from "solid-js"
import { Keymap } from "../../context/keymap"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogScroll } from "../../ui/dialog-scroll"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { FindCardDialog, skillCandidate } from "./find-card"

const id = "opencode.skill-pool"

type Move = { kind: "pin" } | { kind: "state"; state: "active" | "library" | "disabled" }

/** A skill stored without a name of its own is listed under its folder's hash; the folder above holds the name. */
export function skillTitle(entry: Pick<SkillPoolEntry, "name" | "source">) {
  if (!/^[0-9a-f]{40,}$/.test(entry.name)) return entry.name
  return (
    entry.source
      .split(/[\\/]/)
      .filter((part) => part && part !== entry.name)
      .at(-1) ?? entry.name.slice(0, 8)
  )
}

/** `P6`: one line per skill version. */
export function formatSkillRow(entry: SkillPoolEntry, plainText = false): string {
  const name = skillTitle(entry)
  const rate = entry.judged > 0 ? `${Math.round((entry.passed / entry.judged) * 100)}% passed` : "no runs judged"
  const pin = entry.chosen ? "pinned" : ""
  const conflicts = entry.conflicts.length > 0 ? `conflicts: ${entry.conflicts.join(", ")}` : ""
  const overlap = entry.conflicts.length > 0 ? `overlaps with ${entry.conflicts.length}` : ""
  if (plainText)
    return `${name} version ${entry.hash.slice(0, 8)} is ${entry.state}${pin ? " and pinned" : ""}, loaded ${entry.loads} times, ${rate}${conflicts ? `, ${conflicts}` : ""}, from ${entry.source}.`
  return [
    `${entry.state === "active" ? "●" : "○"} ${name} ${entry.hash.slice(0, 8)}`,
    entry.state,
    pin,
    `${entry.loads} loads`,
    rate,
    overlap,
  ]
    .filter(Boolean)
    .join(" · ")
}

export function SkillPoolDialog(props: {
  context: Plugin.Context
  entries?: readonly SkillPoolEntry[]
  onMove?: (entry: SkillPoolEntry, move: Move) => Promise<unknown> | unknown
}) {
  const dialog = useDialog()
  onMount(() => dialog.setSize("xlarge"))
  const toast = useToast()
  const plain = useAccessibleTextMode()
  const [selected, setSelected] = createSignal(0)
  const [notice, setNotice] = createSignal<string | undefined>()
  const [loaded, { refetch }] = createResource(async () => {
    if (props.entries) return props.entries
    return props.context.client.experimental["server.skillpool"].list().catch(() => [] as SkillPoolEntry[])
  })
  const list = () => props.entries ?? loaded() ?? []
  const current = () => list()[Math.min(selected(), Math.max(0, list().length - 1))]

  const move = async (next: Move) => {
    const entry = current()
    if (!entry) return
    const done = await Promise.resolve(
      props.onMove ? props.onMove(entry, next) : send(props.context, entry, next),
    ).then(
      () => true,
      () => false,
    )
    const what = next.kind === "pin" ? "pinned" : `set to ${next.state}`
    const message = done ? `${entry.name} ${entry.hash.slice(0, 8)} ${what}` : `Could not change ${entry.name}`
    setNotice(message)
    toast.show({ variant: done ? "success" : "error", message })
    if (!props.entries) void refetch()
  }

  const rollback = async () => {
    const entry = current()
    if (!entry) return
    const message = await props.context.client.experimental.find.rollback({ name: entry.name }).then(
      (done) =>
        done.restored
          ? `${entry.name} is back to its earlier version`
          : `${entry.name} had no earlier version, so it was removed; a copy is at ${done.archive}`,
      (error: unknown) => (error instanceof Error ? error.message : `Could not roll ${entry.name} back`),
    )
    setNotice(message)
    if (!props.entries) void refetch()
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "up",
        title: "Previous skill",
        group: "Skills",
        run: () => setSelected((index) => Math.max(0, index - 1)),
      },
      {
        bind: "down",
        title: "Next skill",
        group: "Skills",
        run: () => setSelected((index) => Math.min(Math.max(0, list().length - 1), index + 1)),
      },
      {
        bind: "pageup",
        title: "Up ten skills",
        group: "Skills",
        run: () => setSelected((index) => Math.max(0, index - 10)),
      },
      {
        bind: "pagedown",
        title: "Down ten skills",
        group: "Skills",
        run: () => setSelected((index) => Math.min(Math.max(0, list().length - 1), index + 10)),
      },
      { bind: "p", title: "Pin this version", group: "Skills", run: () => void move({ kind: "pin" }) },
      { bind: "a", title: "Make active", group: "Skills", run: () => void move({ kind: "state", state: "active" }) },
      {
        bind: "l",
        title: "Keep in library",
        group: "Skills",
        run: () => void move({ kind: "state", state: "library" }),
      },
      { bind: "x", title: "Disable", group: "Skills", run: () => void move({ kind: "state", state: "disabled" }) },
      { bind: "b", title: "Roll the last install back", group: "Skills", run: () => void rollback() },
      { bind: "escape", title: "Close", group: "Skills", run: () => dialog.clear() },
    ],
  }))

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.context.theme.text.base}>
        <b>{`Skill pool (${list().length} versions)`}</b>
      </text>
      <Show when={list().length > 0} fallback={<text fg={props.context.theme.text.muted}>The pool is empty.</text>}>
        <DialogScroll selected={selected()} rows={list().length + 1 + Math.min(3, current()?.conflicts.length ?? 0)}>
          <For each={list()}>
            {(entry, index) => {
              const active = () => index() === selected()
              return (
                <box flexDirection="column" onMouseUp={() => setSelected(index())}>
                  <box flexDirection="row" gap={1}>
                    <text fg={active() ? props.context.theme.text.action.primary.base : props.context.theme.text.muted}>
                      {active() ? "▸" : " "}
                    </text>
                    <text
                      fg={
                        active()
                          ? props.context.theme.text.base
                          : entry.state === "active"
                            ? outcomeColor(props.context.theme, "success")
                            : props.context.theme.text.muted
                      }
                      wrapMode="none"
                      truncate
                    >
                      {formatSkillRow(entry, plain())}
                    </text>
                  </box>
                  <Show when={!plain() && active()}>
                    <text fg={props.context.theme.text.muted} wrapMode="word">{`  from ${entry.source}`}</text>
                    <Show when={entry.conflicts.length > 0}>
                      <text
                        fg={props.context.theme.text.muted}
                        wrapMode="word"
                      >{`  overlaps with ${entry.conflicts.join(", ")}`}</text>
                    </Show>
                  </Show>
                </box>
              )
            }}
          </For>
        </DialogScroll>
      </Show>
      <text fg={props.context.theme.text.muted}>
        Updates arrive through /find --updates and wait for /admit; drafts are lifted there too.
      </text>
      <Show when={notice()}>
        {(message) => <text fg={outcomeColor(props.context.theme, "info")}>{message()}</text>}
      </Show>
      <ButtonBar
        buttons={[
          {
            id: "pin",
            label: "Pin",
            shortcut: "p",
            variant: "primary",
            disabled: !current(),
            onPress: () => void move({ kind: "pin" }),
          },
          {
            id: "active",
            label: "Active",
            shortcut: "a",
            disabled: !current(),
            onPress: () => void move({ kind: "state", state: "active" }),
          },
          {
            id: "library",
            label: "Library",
            shortcut: "l",
            disabled: !current(),
            onPress: () => void move({ kind: "state", state: "library" }),
          },
          {
            id: "disable",
            label: "Disable",
            shortcut: "x",
            variant: "destructive",
            disabled: !current(),
            onPress: () => void move({ kind: "state", state: "disabled" }),
          },
          { id: "rollback", label: "Roll back", shortcut: "b", disabled: !current(), onPress: () => void rollback() },
          { id: "close", label: "Close", shortcut: "esc", onPress: () => dialog.clear() },
        ]}
      />
    </box>
  )
}

function send(context: Plugin.Context, entry: SkillPoolEntry, next: Move) {
  const pool = context.client.experimental["server.skillpool"]
  if (next.kind === "pin") return pool.pin({ name: entry.name, hash: entry.hash })
  return pool.state({ name: entry.name, hash: entry.hash, state: next.state })
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "skills.install",
        title: "Install a skill (/skill <GitHub address or folder>)",
        group: "System",
        slash: { name: "skill", arguments: true },
        run(input) {
          const address = input?.trim() ?? ""
          const candidate = skillCandidate(address)
          if (candidate)
            return props.context.ui.dialog.show(() => <FindCardDialog context={props.context} candidate={candidate} />)
          if (address)
            return toast.show({
              variant: "error",
              message: "Give a https://github.com/... address or a folder's full path",
            })
          props.context.ui.dialog.show(() => <SkillPoolDialog context={props.context} />)
        },
      },
      {
        id: "skills.pool",
        title: "Skill pool (/pool)",
        group: "System",
        // `/skills` already opens the load list in the prompt; the pool view manages versions.
        slash: { name: "pool" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <SkillPoolDialog context={props.context} />)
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
