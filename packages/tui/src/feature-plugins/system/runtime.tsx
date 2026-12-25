import type { RuntimeOperation, RuntimeStatus } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.runtime"

const CLASS_LABEL: Record<string, string> = {
  interactive: "interactive sessions",
  foreground: "foreground tasks",
  verification: "verification",
  evolution: "evolution",
  candidate_build: "candidate builds",
  indexing: "knowledge indexing",
  learning: "learning",
  consolidation: "consolidation",
  backup: "backup checks",
}

const HOLD_LABEL: Record<string, string> = {
  interactive: "waiting for interactive work",
  load: "waiting: machine busy",
  capacity: "waiting for a free slot",
}

const ago = (now: number, then: number) => {
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  return `${Math.round(seconds / 3600)}h`
}

/**
 * `§11` runtime view: what the shared scheduler is running and holding, per priority class, and the durable background
 * operations with their progress. Read-only except for cancelling an operation and boosting evolution; it reads
 * snapshots and live events, so opening it never blocks a running session.
 */
export function RuntimePage(props: { context: Plugin.Context; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const [selected, setSelected] = createSignal(0)
  const [tick, setTick] = createSignal(0)
  const runtime = () => props.context.client.experimental.runtime

  const [status] = createResource(tick, async () => (await runtime().status().catch(() => undefined)) as RuntimeStatus | undefined)
  // One subscription for the page's life. Operation events are coalesced: a burst of progress is at most one refetch
  // per interval, and view-state changes from other terminals are not this page's business.
  let pendingRefetch: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    if (pendingRefetch) return
    pendingRefetch = setTimeout(() => {
      pendingRefetch = undefined
      setTick((v) => v + 1)
    }, 300)
  }
  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (type === "runtime.operation.changed" || type === "server.connected") schedule()
  })
  onCleanup(() => {
    unsubscribe()
    if (pendingRefetch) clearTimeout(pendingRefetch)
  })

  const operations = createMemo<ReadonlyArray<RuntimeOperation>>(() => status()?.operations ?? [])
  createEffect(() => {
    if (selected() >= operations().length) setSelected(Math.max(0, operations().length - 1))
  })
  const move = (delta: number) => setSelected((n) => Math.min(Math.max(0, operations().length - 1), Math.max(0, n + delta)))
  const evolutionBoosted = () => status()?.classes.find((item) => item.class === "evolution")?.boosted ?? false

  Keymap.createLayer(() => ({
    commands: [
      { bind: "escape", title: "Close runtime view", group: "Runtime", run: () => props.onClose() },
      { bind: "up", title: "Previous", group: "Runtime", run: () => move(-1) },
      { bind: "k", title: "Previous", group: "Runtime", run: () => move(-1) },
      { bind: "down", title: "Next", group: "Runtime", run: () => move(1) },
      { bind: "j", title: "Next", group: "Runtime", run: () => move(1) },
      { bind: "r", title: "Refresh", group: "Runtime", run: () => setTick((v) => v + 1) },
      {
        bind: "c",
        title: "Cancel the selected operation",
        group: "Runtime",
        run: async () => {
          const operation = operations()[selected()]
          if (!operation || (operation.status !== "queued" && operation.status !== "running")) return
          const result = await runtime().cancel({ operationID: operation.id }).catch(() => undefined)
          toast.show({
            message: result?.cancelled
              ? `Cancelling ${operation.label}; background scans and learning jobs pick up again from their checkpoint later`
              : "That operation already finished",
            variant: "info",
          })
          setTick((v) => v + 1)
        },
      },
      {
        bind: "p",
        title: "Prioritize evolution beside interactive work",
        group: "Runtime",
        run: async () => {
          const boosted = !evolutionBoosted()
          await runtime().prioritize({ class: "evolution", boosted }).catch(() => undefined)
          toast.show({ message: boosted ? "Evolution now runs beside interactive work" : "Evolution back to its normal priority", variant: "info" })
          setTick((v) => v + 1)
        },
      },
    ],
  }))

  const statusColor = (value: string) =>
    value === "done" ? outcomeColor(theme, "success") : value === "failed" || value === "interrupted" ? outcomeColor(theme, "warning") : theme.text.base

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.background.base} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
          RUNTIME
        </text>
        <text fg={theme.text.muted}>
          {status()?.interactive ? "interactive work running" : "no interactive work"} · capacity {status()?.capacity ?? 0}
          {evolutionBoosted() ? " · evolution prioritized" : ""}
        </text>
      </box>
      <scrollbox flexGrow={1}>
        <box flexDirection="column">
          <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
            PRIORITY CLASSES
          </text>
          <For each={status()?.classes ?? []}>
            {(item) => (
              <text fg={item.hold ? theme.text.muted : theme.text.base} wrapMode="none" truncate>
                {"  "}
                {CLASS_LABEL[item.class] ?? item.class}: {item.running} running · {item.queued} queued
                {item.boosted ? " · prioritized" : ""}
                {item.hold ? ` · ${HOLD_LABEL[item.hold] ?? item.hold}` : ""}
              </text>
            )}
          </For>
          <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD} paddingTop={1}>
            OPERATIONS
          </text>
          <Show when={operations().length > 0} fallback={<text fg={theme.text.muted}>No background operations yet.</text>}>
            <For each={operations()}>
              {(operation, idx) => (
                <box flexDirection="column" backgroundColor={idx() === selected() ? theme.background.raised.base : theme.background.base} onMouseUp={() => setSelected(idx())} paddingLeft={1}>
                  <text fg={statusColor(operation.status)} wrapMode="none" truncate>
                    {idx() === selected() ? "▸ " : "  "}
                    {operation.label} · {CLASS_LABEL[operation.class] ?? operation.class} · {operation.status} · {ago(Date.now(), operation.timeCreated)} ago
                    {operation.progress?.total ? ` · ${operation.progress.done ?? 0}/${operation.progress.total}` : ""}
                  </text>
                  <Show when={idx() === selected() && (operation.progress?.detail || operation.error)}>
                    <text fg={theme.text.muted} wrapMode="word">
                      {"  "}
                      {operation.error ? operation.error.split("\n")[0] : operation.progress?.detail}
                    </text>
                  </Show>
                </box>
              )}
            </For>
          </Show>
        </box>
      </scrollbox>
      <box flexDirection="row" flexShrink={0} backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
        <HintBar theme={theme} text="c Cancel operation · p Prioritize evolution · j/k Move · r Refresh · Esc Back" />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "runtime",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string }
        return (
          <RuntimePage
            context={context}
            onClose={() => {
              if (data.sessionID) {
                context.ui.router.navigate({ type: "session", sessionID: data.sessionID })
                return
              }
              context.ui.router.navigate({ type: "home" })
            }}
          />
        )
      },
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "runtime.view",
          title: "Runtime: background operations, priority classes and progress (/runtime)",
          group: "Orchestration",
          palette: true,
          slash: { name: "runtime" },
          run: () => {
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session" ? current.sessionID : current.type === "plugin" ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID : undefined
            context.ui.router.navigate({ type: "plugin", name: "runtime", id, data: sessionID ? { sessionID } : {} })
          },
        },
      ],
    }))
  },
})
