import type { OrchestrationContextDiagnostics } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.context"

type TabID = "allocation" | "retrieved" | "reductions" | "conflicts"

const TABS: ReadonlyArray<{ readonly id: TabID; readonly label: string }> = [
  { id: "allocation", label: "Allocation" },
  { id: "retrieved", label: "Retrieved" },
  { id: "reductions", label: "Reductions & Capsule" },
  { id: "conflicts", label: "Conflicts" },
]

function bar(tokens: number, max: number, width = 24): string {
  if (max <= 0) return "░".repeat(width)
  const filled = Math.min(width, Math.max(tokens > 0 ? 1 : 0, Math.round((tokens / max) * width)))
  return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled))
}

function layerColor(theme: ResolvedTheme, layer: OrchestrationContextDiagnostics["layers"][number]["layer"]) {
  switch (layer) {
    case "L0_protected":
      return theme.text.identity.base
    case "L1_mission":
      return theme.text.formfield.selected
    case "L2_skills":
      return theme.text.base
    case "L3_knowledge":
      return theme.text.base
    case "L4_working":
      return theme.text.muted
    case "L5_external":
      return theme.text.muted
  }
}

export function ContextPage(props: { context: Plugin.Context; sessionID?: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()

  const [tab, setTab] = createSignal<TabID>("allocation")
  const [tick, setTick] = createSignal(0)

  const activeLocation = () =>
    (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location

  const [loaded, { refetch }] = createResource(
    () => ({ sessionID: props.sessionID, tick: tick(), dir: activeLocation()?.directory }),
    async ({ sessionID, dir }) => {
      const response = await props.context.client.experimental.orchestration
        .context({
          ...(dir ? { location: { directory: dir } } : {}),
          ...(sessionID ? { sessionID } : {}),
        })
        .catch(() => undefined)
      return response?.data ?? null
    },
  )

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (
      type === "context.assembled" ||
      type === "context.compacted" ||
      type === "context.transferred" ||
      type === "context.conflict" ||
      type === "executive.decided" ||
      type === "server.connected"
    ) {
      setTick((v) => v + 1)
    }
  })
  onCleanup(() => unsubscribe())

  const diag = createMemo(() => loaded() ?? undefined)

  Keymap.createLayer(() => ({
    commands: [
      { bind: "escape", title: "Close context inspector", group: "Context", run: () => props.onClose() },
      {
        bind: "tab",
        title: "Next tab",
        group: "Context",
        run() {
          const idx = TABS.findIndex((t) => t.id === tab())
          setTab(TABS[(idx + 1) % TABS.length]!.id)
        },
      },
      { bind: "1", title: "Allocation tab", group: "Context", run: () => setTab("allocation") },
      { bind: "2", title: "Retrieved tab", group: "Context", run: () => setTab("retrieved") },
      { bind: "3", title: "Reductions tab", group: "Context", run: () => setTab("reductions") },
      { bind: "4", title: "Conflicts tab", group: "Context", run: () => setTab("conflicts") },
      { bind: "r", title: "Refresh", group: "Context", run: () => void refetch() },
      { bind: "w", title: "Open /why", group: "Context", run: () => props.context.keymap.dispatch("orchestration.why") },
      { bind: "m", title: "Open /memory", group: "Context", run: () => props.context.keymap.dispatch("orchestration.memory") },
      {
        bind: "x",
        title: "Compact session context",
        group: "Context",
        run() {
          if (!props.sessionID) {
            toast.show({ message: "Open a session before running /compact", variant: "warning" })
            return
          }
          void props.context.client.session
            .compact({ sessionID: props.sessionID })
            .then(() => {
              toast.show({ message: "Requested safe context compaction with Mission Capsule preservation", variant: "success" })
              setTick((v) => v + 1)
            })
            .catch((error: unknown) => {
              toast.show({
                message: error instanceof Error ? error.message : "Failed to compact session context",
                variant: "error",
              })
            })
        },
      },
    ],
  }))

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      backgroundColor={theme.background.base}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
          CONTEXT INTELLIGENCE
        </text>
        <Show when={diag()}>
          {(d) => (
            <text fg={d().integrityOk ? outcomeColor(theme, "success") : outcomeColor(theme, "error")}>
              {d().integrityOk ? "Integrity OK" : "Integrity Warning"}
            </text>
          )}
        </Show>
      </box>

      <box flexDirection="row" flexShrink={0} gap={2} backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
        <For each={TABS}>
          {(item, index) => (
            <text
              fg={tab() === item.id ? theme.text.formfield.selected : theme.text.muted}
              attributes={tab() === item.id ? TextAttributes.BOLD : undefined}
              onMouseUp={() => setTab(item.id)}
            >
              {index() + 1}:{item.label}
            </text>
          )}
        </For>
      </box>

      <scrollbox flexGrow={1} width="100%">
        <Show
          when={!loaded.loading}
          fallback={<text fg={theme.text.muted}>Loading context diagnostics…</text>}
        >
          <Show
            when={diag()}
            fallback={
              <box flexDirection="column" gap={1} paddingTop={1}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  No context assembly metrics recorded yet.
                </text>
                <text fg={theme.text.muted}>
                  Context diagnostics populate automatically on each model request (adaptive budget, L0–L5 layers, retrieved memories, observation masking, and Mission Capsule restoration).
                </text>
              </box>
            }
          >
            {(d) => (
              <box flexDirection="column" gap={1}>
                {/* Summary Meter */}
                <box flexDirection="column" backgroundColor={theme.background.raised.base} padding={1} gap={0}>
                  <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                    {d().totalTokens.toLocaleString()} / {d().modelContextWindow.toLocaleString()} tokens
                    {d().modelID ? ` · ${d().modelID}` : ""}
                  </text>
                  <text fg={theme.text.identity.base}>
                    {bar(d().totalTokens, d().modelContextWindow, 36)}
                  </text>
                  <text fg={theme.text.muted}>
                    Mode: {d().mode} · Room: {d().effectiveBudgetTokens.toLocaleString()} · Output reserve: {d().outputReserve.toLocaleString()} · Prefix cache: {d().prefixCacheStable ? "stable" : "volatile"}
                  </text>
                </box>

                {/* Tab 1: Allocation */}
                <Show when={tab() === "allocation"}>
                  <box flexDirection="column" gap={1}>
                    <For each={d().layers}>
                      {(bucket) => (
                        <box flexDirection="column">
                          <box flexDirection="row" justifyContent="space-between" width="100%">
                            <text fg={theme.text.base}>
                              {bucket.label} {bucket.protected ? "(protected)" : ""} · {bucket.itemsCount} item(s)
                            </text>
                            <text fg={layerColor(theme, bucket.layer)}>
                              {bucket.tokens.toLocaleString()}t
                            </text>
                          </box>
                          <text fg={layerColor(theme, bucket.layer)}>
                            {bar(bucket.tokens, Math.max(d().totalTokens, bucket.softBudget, 1), 32)}
                          </text>
                        </box>
                      )}
                    </For>
                  </box>
                </Show>

                {/* Tab 2: Retrieved */}
                <Show when={tab() === "retrieved"}>
                  <box flexDirection="column" gap={1}>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      INJECTED KNOWLEDGE ({d().retrieved.length})
                    </text>
                    <Show
                      when={d().retrieved.length > 0}
                      fallback={<text fg={theme.text.muted}>No external knowledge injected for this turn.</text>}
                    >
                      <For each={d().retrieved}>
                        {(item) => (
                          <box flexDirection="column" backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
                            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                              [{item.category.toUpperCase()}] {item.title} · {item.tokenCost}t · score {Number(item.score).toFixed(2)}
                            </text>
                            <text fg={theme.text.muted} wrapMode="word">
                              {item.summary}
                            </text>
                            <text fg={theme.text.muted}>
                              {item.handle} · {item.provenance} · {item.reason}
                            </text>
                          </box>
                        )}
                      </For>
                    </Show>

                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      EXCLUDED / ON-DEMAND HANDLES ({d().excluded.length})
                    </text>
                    <For each={d().excluded.slice(0, 12)}>
                      {(item) => (
                        <text fg={theme.text.muted} wrapMode="word">
                          • {item.handle} ({item.category}, {item.tokenCost}t): {item.reason}
                        </text>
                      )}
                    </For>
                  </box>
                </Show>

                {/* Tab 3: Reductions & Capsule */}
                <Show when={tab() === "reductions"}>
                  <box flexDirection="column" gap={1}>
                    <text fg={theme.text.base}>
                      Deduplicated blocks: {d().deduplicatedCount} · Masked observations: {d().maskedObservationsCount}
                    </text>
                    <Show
                      when={d().reductions.length > 0}
                      fallback={<text fg={theme.text.muted}>No context reductions needed yet.</text>}
                    >
                      <For each={d().reductions}>
                        {(ev) => (
                          <text fg={theme.text.base} wrapMode="word">
                            • [{ev.stage}] {ev.tokensBefore.toLocaleString()} → {ev.tokensAfter.toLocaleString()}t ({ev.itemsAffected} items): {ev.detail}
                          </text>
                        )}
                      </For>
                    </Show>
                    <Show when={d().capsule}>
                      {(cap) => (
                        <box flexDirection="column" borderStyle="single" borderColor={theme.border.base} padding={1}>
                          <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                            MISSION CAPSULE · {cap().capsuleID} (REV {cap().contractRevision})
                          </text>
                          <text fg={theme.text.base} wrapMode="word">Objective: {cap().objective}</text>
                          <text fg={theme.text.muted}>
                            Requirements: {cap().requirements.length} · Skills: {cap().activeSkills.length} · Blackboard: {cap().blackboardRefs.length} · Artifacts: {cap().artifactRefs.length}
                          </text>
                        </box>
                      )}
                    </Show>
                  </box>
                </Show>

                {/* Tab 4: Conflicts */}
                <Show when={tab() === "conflicts"}>
                  <Show
                    when={d().conflicts.length > 0}
                    fallback={<text fg={outcomeColor(theme, "success")}>No conflicting memories detected.</text>}
                  >
                    <For each={d().conflicts}>
                      {(conflict) => (
                        <box flexDirection="column" borderStyle="single" borderColor={outcomeColor(theme, "warning")} padding={1}>
                          <text fg={outcomeColor(theme, "warning")} attributes={TextAttributes.BOLD}>
                            CONFLICT: {conflict.topic}
                          </text>
                          <For each={conflict.entries}>
                            {(entry) => (
                              <text fg={theme.text.base} wrapMode="word">
                                • {entry.scope} ({entry.verified ? "verified" : "unverified"}): {entry.value}
                              </text>
                            )}
                          </For>
                          <text fg={theme.text.muted} wrapMode="word">{conflict.resolutionHint}</text>
                        </box>
                      )}
                    </For>
                  </Show>
                </Show>
              </box>
            )}
          </Show>
        </Show>
      </scrollbox>

      <box flexDirection="row" flexShrink={0} justifyContent="space-between" backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
        <HintBar theme={theme} text="Tab/1-4 Switch · x Compact · w /why · m /memory · r Refresh · Esc Back" />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "context",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string }
        return (
          <ContextPage
            context={context}
            sessionID={data.sessionID}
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
          id: "orchestration.context",
          title: "Context intelligence: adaptive meter, L0–L5 allocation & reductions (/context)",
          group: "Orchestration",
          palette: true,
          slash: { name: "context" },
          run() {
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session"
                ? current.sessionID
                : current.type === "plugin"
                  ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
                  : undefined
            context.ui.router.navigate({
              type: "plugin",
              name: "context",
              id,
              data: sessionID ? { sessionID } : {},
            })
          },
        },
      ],
    }))
  },
})
