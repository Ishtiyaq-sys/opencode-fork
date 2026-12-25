import type { OrchestrationBlackboardItemView } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { ago, groups, sureness, titleOf, VIEWS, workOf, type View } from "./blackboard-view"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { useClipboard } from "../../context/clipboard"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { ButtonBar } from "../../ui/button"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.blackboard"

type TabKind = "all" | "fact" | "assumption" | "finding" | "decision"
type SortMode = "updated" | "revision" | "confidence"

const TABS: ReadonlyArray<{ readonly id: TabKind; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "fact", label: "Facts" },
  { id: "assumption", label: "Assumptions" },
  { id: "finding", label: "Findings" },
  { id: "decision", label: "Decisions" },
]

const SORT_MODES: ReadonlyArray<SortMode> = ["updated", "revision", "confidence"]

function kindColor(theme: ResolvedTheme, entry: OrchestrationBlackboardItemView) {
  if (entry.status === "disputed") return outcomeColor(theme, "error")
  switch (entry.kind) {
    case "fact":
      return outcomeColor(theme, "success")
    case "assumption":
      return outcomeColor(theme, "warning")
    case "finding":
      return outcomeColor(theme, "info")
    case "decision":
      return theme.text.identity.base
    case "artifact_ref":
      return outcomeColor(theme, "info")
  }
}

function kindLabel(entry: OrchestrationBlackboardItemView): string {
  if (entry.status === "disputed") return `${entry.kind.toUpperCase()} · CONTRADICTION`
  return entry.kind.toUpperCase()
}

/** Where a note comes from and how far to trust it, in plain words. */
function entrySubtitle(entry: OrchestrationBlackboardItemView, now: number): string {
  return [
    `by ${entry.authorNodeID}`,
    sureness(entry),
    ago(entry.timeUpdated, now),
    ...(entry.revision > 1 ? [`changed ${entry.revision - 1}x`] : []),
    ...(entry.handoffToNodeID ? [`handed to ${entry.handoffToNodeID}`] : []),
    ...(entry.artifactRef ? ["has a file"] : []),
  ].join(" · ")
}

export function BlackboardPage(props: { context: Plugin.Context; sessionID?: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const clipboard = useClipboard()

  const [tab, setTab] = createSignal<TabKind>("all")
  const [sortMode, setSortMode] = createSignal<SortMode>("updated")
  const [searching, setSearching] = createSignal(false)
  const [searchText, setSearchText] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  const [view, setView] = createSignal<View>("topic")
  const dimensions = useTerminalDimensions()
  const [inspecting, setInspecting] = createSignal<OrchestrationBlackboardItemView | undefined>()
  const [historyItems, setHistoryItems] = createSignal<ReadonlyArray<OrchestrationBlackboardItemView> | undefined>()
  const [sessionOnly, setSessionOnly] = createSignal(false)
  const [tick, setTick] = createSignal(0)

  const activeLocation = () =>
    (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location

  const [loaded, { refetch }] = createResource(
    () => ({ tab: tab(), query: searchText().trim(), tick: tick(), dir: activeLocation()?.directory }),
    async ({ tab: currentTab, query, dir }) => {
      const response = await props.context.client.experimental.orchestration
        .blackboard({
          ...(dir ? { location: { directory: dir } } : {}),
          ...(currentTab === "all" ? {} : { kind: currentTab }),
          ...(query ? { query } : {}),
          limit: 100,
        })
        .catch(() => undefined)
      return (
        response?.data ?? {
          items: [],
          total: 0,
          counts: { fact: 0, assumption: 0, finding: 0, decision: 0, artifact_ref: 0, contradictions: 0 },
        }
      )
    },
  )

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (type.startsWith("blackboard.")) {
      setTick((value) => value + 1)
    }
  })
  onCleanup(() => unsubscribe())

  const sorted = createMemo(() => {
    const raw = loaded()?.items ?? []
    const filtered =
      sessionOnly() && props.sessionID
        ? raw.filter((item) => item.authorSessionID === props.sessionID || item.runID.includes(props.sessionID!))
        : raw
    const mode = sortMode()
    return filtered.toSorted((a, b) => {
      if (mode === "revision") return b.revision - a.revision || b.timeUpdated - a.timeUpdated
      if (mode === "confidence") return b.confidence - a.confidence || b.timeUpdated - a.timeUpdated
      return b.timeUpdated - a.timeUpdated
    })
  })

  // Told from all notes, so the words stay the same when a filter shows only some of them.
  const work = createMemo<ReturnType<typeof workOf>>((before) => (before && (tab() !== "all" || searchText().trim() || !loaded()) ? before : workOf(sorted())))
  const sections = createMemo(() => groups(sorted(), view(), Date.now(), work()))
  /** In the order they are on screen, so the arrow keys follow the page. */
  const items = createMemo(() => sections().flatMap((group) => group.items))
  const rows = createMemo(() =>
    sections().flatMap((group) => [{ group, entry: undefined }, ...group.items.map((entry) => ({ group, entry }))]).map((row, at) => ({ ...row, at })),
  )
  const page = createMemo(() => {
    // Heading: two lines. Note: two lines, and the selected one is written out in full.
    const room = Math.max(6, dimensions().height - 13)
    const list = rows()
    const at = Math.max(0, list.findIndex((row) => row.entry !== undefined && row.entry === current()))
    const count = Math.max(2, Math.floor(room / 2) - 1)
    const start = Math.max(0, Math.min(at - Math.floor(count / 2), list.length - count))
    return list.slice(start, start + count)
  })
  const cycleView = () => {
    setView((now) => VIEWS[(VIEWS.findIndex((item) => item.id === now) + 1) % VIEWS.length]!.id)
    setSelected(0)
  }

  createEffect(() => {
    const max = Math.max(0, items().length - 1)
    if (selected() > max) setSelected(max)
  })

  const current = () => items()[Math.min(selected(), Math.max(0, items().length - 1))]

  const cycleTab = () => {
    const idx = TABS.findIndex((item) => item.id === tab())
    const next = TABS[(idx + 1) % TABS.length]!
    setTab(next.id)
    setSelected(0)
  }

  const cycleSort = () => {
    const idx = SORT_MODES.indexOf(sortMode())
    const next = SORT_MODES[(idx + 1) % SORT_MODES.length]!
    setSortMode(next)
    toast.show({ variant: "info", message: `Sorted by ${next}` })
  }

  const copyHandle = () => {
    const item = inspecting() ?? current()
    if (!item) return
    void clipboard
      .write(item.handle)
      .then(() => toast.show({ variant: "success", message: `Copied ${item.handle}` }))
      .catch(() => toast.show({ variant: "info", message: item.handle }))
  }

  const openHistory = async () => {
    const item = inspecting() ?? current()
    if (!item) return
    const dir = activeLocation()?.directory
    const res = await props.context.client.experimental.orchestration
      .blackboardHistory({
        ...(dir ? { location: { directory: dir } } : {}),
        runID: item.runID,
        scope: item.scope,
        key: item.key,
      })
      .catch(() => undefined)
    setHistoryItems(res?.data ?? [item])
  }

  const closeLayer = () => {
    if (historyItems()) {
      setHistoryItems(undefined)
      return
    }
    if (inspecting()) {
      setInspecting(undefined)
      return
    }
    if (searching()) {
      setSearching(false)
      setSearchText("")
      return
    }
    if (searchText().length > 0) {
      setSearchText("")
      setSelected(0)
      return
    }
    props.onClose()
  }

  const overlayOpen = () => Boolean(historyItems() || inspecting())

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back",
        group: "Blackboard",
        run: closeLayer,
      },
      ...(searching()
        ? [
            {
              bind: "return",
              title: "Apply search",
              group: "Blackboard",
              run: () => setSearching(false),
            },
          ]
        : overlayOpen()
          ? [
              {
                bind: "c",
                title: "Copy blackboard handle",
                group: "Blackboard",
                run: copyHandle,
              },
              {
                bind: "h",
                title: "Revision history",
                group: "Blackboard",
                run: () => void openHistory(),
              },
            ]
          : [
              {
                bind: "up",
                title: "Previous entry",
                group: "Blackboard",
                run: () => setSelected((i) => Math.max(0, i - 1)),
              },
              {
                bind: "down",
                title: "Next entry",
                group: "Blackboard",
                run: () => setSelected((i) => Math.min(Math.max(0, items().length - 1), i + 1)),
              },
              {
                bind: "k",
                title: "Previous entry",
                group: "Blackboard",
                run: () => setSelected((i) => Math.max(0, i - 1)),
              },
              {
                bind: "j",
                title: "Next entry",
                group: "Blackboard",
                run: () => setSelected((i) => Math.min(Math.max(0, items().length - 1), i + 1)),
              },
              {
                bind: "tab",
                title: "Filter category",
                group: "Blackboard",
                run: cycleTab,
              },
              {
                bind: "/",
                title: "Search blackboard",
                group: "Blackboard",
                run: () => setSearching(true),
              },
              {
                bind: "return",
                title: "Inspect entry",
                group: "Blackboard",
                run: () => {
                  const item = current()
                  if (item) setInspecting(item)
                },
              },
              {
                bind: "c",
              title: "Copy handle",
              group: "Blackboard",
              run: copyHandle,
            },
            {
              bind: "h",
              title: "Revision history",
              group: "Blackboard",
              run: () => void openHistory(),
            },
            { bind: "v", title: "Group by topic, stage or day", group: "Blackboard", run: cycleView },
            {
              bind: "s",
              title: "Cycle sort",
              group: "Blackboard",
              run: cycleSort,
            },
            {
              bind: "p",
              title: "Toggle session filter",
              group: "Blackboard",
              run: () => {
                if (!props.sessionID) return
                setSessionOnly((value) => !value)
              },
            },
            {
              bind: "r",
              title: "Refresh",
              group: "Blackboard",
              run: () => void refetch(),
            },
          ]),
    ],
  }))

  const counts = () =>
    loaded()?.counts ?? { fact: 0, assumption: 0, finding: 0, decision: 0, artifact_ref: 0, contradictions: 0 }

  return (
    <box
      width="100%"
      height="100%"
      backgroundColor={theme.background.base}
      flexDirection="column"
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" alignItems="center" flexShrink={0}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none">
          {`◆ BLACKBOARD  ${work().name}`}
        </text>
        <box flexDirection="row" gap={2}>
          <Show when={counts().contradictions > 0}>
            <text fg={outcomeColor(theme, "error")} wrapMode="none">
              {`! ${counts().contradictions} contradiction${counts().contradictions === 1 ? "" : "s"}`}
            </text>
          </Show>
          <text fg={outcomeColor(theme, "success")} wrapMode="none">
            {`● Live · ${items().length} note${items().length === 1 ? "" : "s"} ${sessionOnly() ? "from this session" : "in this project"}`}
          </text>
        </box>
      </box>

      <text fg={theme.text.muted} wrapMode="none" truncate flexShrink={0}>
        {`What the agents know, found and decided, so no one works it out twice. ${sections().length} ${view() === "topic" ? "topic" : view() === "day" ? "day" : "stage"}${sections().length === 1 ? "" : "s"} · ${items().filter((item) => item.kind === "assumption").length} still to check · ${items().filter((item) => item.verified).length} checked`}
      </text>
      <box flexDirection="row" justifyContent="space-between" alignItems="center" flexShrink={0}>
        <ButtonBar
          buttons={TABS.map((item) => {
            const c = counts()
            const allCount = c.fact + c.assumption + c.finding + c.decision + c.artifact_ref
            const count = item.id === "all" ? allCount : c[item.id]
            return {
              id: item.id,
              label: `${item.id === "all" ? "All" : work().labels[item.id]} (${count})`,
              variant: tab() === item.id ? ("primary" as const) : ("secondary" as const),
              onPress: () => {
                setTab(item.id)
                setSelected(0)
              },
            }
          })}
        />
        <ButtonBar
          buttons={[
            { id: "view", label: VIEWS.find((item) => item.id === view())!.label, shortcut: "v", variant: "secondary", onPress: cycleView },
            {
              id: "artifacts",
              label: "Artifacts",
              variant: "secondary",
              onPress: () =>
                props.context.ui.router.navigate({
                  type: "plugin",
                  name: "artifacts",
                  id: "opencode.artifacts",
                  data: props.sessionID ? { sessionID: props.sessionID } : {},
                }),
            },
            {
              id: "back",
              label: "Back",
              shortcut: "esc",
              onPress: closeLayer,
            },
          ]}
        />
      </box>

      <Show when={searching() || searchText().length > 0}>
        <box
          flexDirection="row"
          gap={1}
          border
          borderColor={theme.border.base}
          paddingLeft={1}
          paddingRight={1}
          flexShrink={0}
        >
          <text fg={theme.text.muted}>/</text>
          <Show
            when={searching()}
            fallback={<text fg={theme.text.base}>{`Filter: "${searchText()}" (press / to edit, Esc to clear)`}</text>}
          >
            <input
              focused
              value={searchText()}
              placeholder="Search facts, assumptions, scopes, authors..."
              onInput={(value: string) => setSearchText(value)}
              onSubmit={() => setSearching(false)}
            />
          </Show>
        </box>
      </Show>

      <Show
        when={!historyItems()}
        fallback={
          <box flexDirection="column" gap={1} flexGrow={1} border borderColor={theme.border.base} padding={1}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              Revision History (Esc to return)
            </text>
            <For each={historyItems() ?? []}>
              {(rev) => (
                <box flexDirection="column" paddingLeft={1}>
                  <text fg={kindColor(theme, rev)} attributes={TextAttributes.BOLD}>
                    {`rev ${rev.revision} · ${rev.kind.toUpperCase()} · ${rev.status} · ${rev.authorNodeID}`}
                  </text>
                  <text fg={theme.text.base} wrapMode="word">
                    {rev.summary}
                  </text>
                  <text fg={theme.text.muted} wrapMode="none">
                    {`${rev.handle}${rev.evidenceID ? ` · evidence=${rev.evidenceID}` : ""}`}
                  </text>
                </box>
              )}
            </For>
          </box>
        }
      >
        <Show
          when={!inspecting()}
          fallback={
            <Show when={inspecting()}>
              {(entry) => (
                <box flexDirection="column" gap={1} flexGrow={1} border borderColor={theme.border.base} padding={1}>
                  <box flexDirection="row" justifyContent="space-between">
                    <text fg={kindColor(theme, entry())} attributes={TextAttributes.BOLD}>
                      {`${kindLabel(entry())} · ${entry().scope}/${entry().key}`}
                    </text>
                    <text fg={theme.text.muted}>{`rev ${entry().revision} · ${entry().status}`}</text>
                  </box>
                  <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">
                    {entry().summary}
                  </text>
                  <text fg={theme.text.muted} wrapMode="word">
                    {`Handle: ${entry().handle} (${entry().scopedHandle})`}
                  </text>
                  <text fg={theme.text.muted} wrapMode="word">
                    {`Author: ${entry().authorNodeID} · Confidence: ${Math.round(entry().confidence * 100)}% · Verified: ${entry().verified ? "yes" : "no"}${entry().evidenceID ? ` · Evidence: ${entry().evidenceID}` : ""}${entry().handoffToNodeID ? ` · Handoff → ${entry().handoffToNodeID}` : ""}`}
                  </text>
                  <Show when={entry().artifactRef}>
                    {(ref) => (
                      <text fg={outcomeColor(theme, "info")} wrapMode="word">
                        {`Artifact Ref: ${ref()}`}
                      </text>
                    )}
                  </Show>
                  <Show when={entry().contradictsID}>
                    {(cid) => (
                      <text fg={outcomeColor(theme, "error")} wrapMode="word">
                        {`! Contradicts entry: ${cid()}`}
                      </text>
                    )}
                  </Show>
                  <box flexDirection="column" border borderColor={theme.border.base} padding={1} flexGrow={1}>
                    <text fg={theme.text.muted}>Details</text>
                    <text fg={theme.text.base} wrapMode="word">
                      {JSON.stringify(entry().value, null, 2)}
                    </text>
                  </box>
                  <ButtonBar
                    buttons={[
                      { id: "copy", label: "Copy Handle", shortcut: "c", variant: "primary", onPress: copyHandle },
                      { id: "history", label: "Revision History", shortcut: "h", onPress: () => void openHistory() },
                      { id: "close", label: "Back to List", shortcut: "esc", onPress: () => setInspecting(undefined) },
                    ]}
                  />
                </box>
              )}
            </Show>
          }
        >
          <Show
            when={items().length > 0}
            fallback={
              <box flexDirection="column" gap={1} padding={1} flexGrow={1}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Nothing on the board yet
                </text>
                <text fg={theme.text.muted} wrapMode="word">
                  When agents work together they pin here what they know, what they found, what they decided and what still has to be checked. It fills by itself; ask for a task that needs several agents to see it.
                </text>
              </box>
            }
          >
            <box flexDirection="column" flexGrow={1} onMouseScroll={(event) => setSelected((at) => Math.max(0, Math.min(items().length - 1, at + (event.scroll?.direction === "up" ? -1 : 1))))}>
              <For each={page()}>
                {(row) => (
                  <Show
                    when={row.entry}
                    fallback={
                      <box flexShrink={0} paddingTop={row.at === 0 ? 0 : 1}>
                        <text wrapMode="none" truncate>
                          <span style={{ fg: theme.text.base, bold: true }}>{row.group.title}</span>
                          <span style={{ fg: theme.text.muted }}>{`  ${counted(row.group.items.length, "note")}${row.group.open > 0 ? ` · ${row.group.open} open` : ""}`}</span>
                        </text>
                      </box>
                    }
                  >
                    {(entry) => {
                      const active = () => entry() === current()
                      return (
                        <box
                          flexDirection="row"
                          flexShrink={0}
                          paddingLeft={1}
                          paddingRight={1}
                          backgroundColor={active() ? theme.background.raised.base : theme.background.base}
                          onMouseDown={() => setSelected(items().indexOf(entry()))}
                          onMouseUp={() => {
                            setSelected(items().indexOf(entry()))
                            setInspecting(entry())
                          }}
                        >
                          <text fg={kindColor(theme, entry())} width={15} flexShrink={0} wrapMode="none">
                            {`${active() ? "▸" : "┃"} ${entry().status === "disputed" ? "Disputed" : work().labels[entry().kind]}`}
                          </text>
                          <box flexDirection="column" flexGrow={1} flexShrink={1}>
                            <text fg={theme.text.base} wrapMode={active() ? "word" : "none"} truncate={!active()}>
                              {titleOf(entry())}
                            </text>
                            <text fg={theme.text.muted} wrapMode="none" truncate>
                              {entrySubtitle(entry(), Date.now())}
                            </text>
                          </box>
                        </box>
                      )
                    }}
                  </Show>
                )}
              </For>
            </box>
          </Show>
        </Show>
      </Show>

      <box flexShrink={0}>
        <HintBar theme={theme} text="↑↓ Move · Enter Open · v Group · Tab Filter · / Search · h History · c Copy · s Sort · r Refresh · Esc Back" />
      </box>
    </box>
  )
}

const counted = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "blackboard",
      render: (input) => {
        const sessionID =
          typeof input.data?.sessionID === "string" && input.data.sessionID ? input.data.sessionID : undefined
        return (
          <BlackboardPage
            context={context}
            sessionID={sessionID}
            onClose={() =>
              sessionID
                ? context.ui.router.navigate({ type: "session", sessionID })
                : context.ui.router.navigate({ type: "home" })
            }
          />
        )
      },
    })

    // Compact live indicator in the main conversation when blackboard entries or artifacts exist for this project.
    context.ui.slot({
      append: "session.composer.top",
      render: (input) => {
        const [tick, setTick] = createSignal(0)
        const unsub = context.data.listen((event) => {
          const type = (event.details as { readonly type?: string }).type ?? ""
          if (type.startsWith("blackboard.") || type.startsWith("artifact.")) {
            setTick((v) => v + 1)
          }
        })
        onCleanup(() => unsub())

        const [summary] = createResource(
          () => ({
            sessionID: input.sessionID,
            tick: tick(),
            dir: (context.data.session.get(input.sessionID)?.location ?? context.location)?.directory,
          }),
          async ({ dir }) => {
            const loc = dir ? { location: { directory: dir } } : {}
            const [bb, art] = await Promise.all([
              context.client.experimental.orchestration.blackboard({ ...loc, limit: 1 }).catch(() => undefined),
              context.client.experimental.orchestration.artifacts({ ...loc, limit: 1 }).catch(() => undefined),
            ])
            return {
              bbTotal: bb?.data?.total ?? 0,
              facts: bb?.data?.counts?.fact ?? 0,
              findings: bb?.data?.counts?.finding ?? 0,
              assumptions: bb?.data?.counts?.assumption ?? 0,
              contradictions: bb?.data?.counts?.contradictions ?? 0,
              artifacts: art?.data?.total ?? 0,
              outdated: (art?.data?.counts?.outdated ?? 0) + (art?.data?.counts?.invalid ?? 0),
            }
          },
        )

        const visible = () => (summary()?.bbTotal ?? 0) > 0 || (summary()?.artifacts ?? 0) > 0
        return (
          <Show when={visible()}>
            <box flexDirection="row" justifyContent="space-between" gap={2} flexShrink={0}>
              <box
                flexDirection="row"
                gap={2}
                onMouseDown={() =>
                  context.ui.router.navigate({
                    type: "plugin",
                    name: "blackboard",
                    id,
                    data: { sessionID: input.sessionID },
                  })
                }
              >
                <text fg={outcomeColor(context.theme, "info")} wrapMode="none">
                  {`◆ Blackboard: ${counted(summary()!.facts, "fact")} · ${counted(summary()!.findings, "finding")} · ${counted(summary()!.assumptions, "assumption")}${summary()!.contradictions > 0 ? ` · ${summary()!.contradictions} disputed` : ""}`}
                </text>
              </box>
              <box
                flexDirection="row"
                gap={1}
                onMouseDown={() =>
                  context.ui.router.navigate({
                    type: "plugin",
                    name: "artifacts",
                    id: "opencode.artifacts",
                    data: { sessionID: input.sessionID },
                  })
                }
              >
                <text
                  fg={summary()!.outdated > 0 ? outcomeColor(context.theme, "warning") : outcomeColor(context.theme, "success")}
                  wrapMode="none"
                >
                  {`◇ Artifacts: ${counted(summary()!.artifacts, "file")}${summary()!.outdated > 0 ? ` · ${summary()!.outdated} outdated` : ""}`}
                </text>
              </box>
            </box>
          </Show>
        )
      },
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "blackboard.open",
          title: "Open Shared Blackboard (/blackboard)",
          group: "Orchestration",
          palette: true,
          slash: { name: "blackboard" },
          run() {
            const route = context.ui.router.current()
            context.ui.router.navigate({
              type: "plugin",
              name: "blackboard",
              id,
              data: route.type === "session" ? { sessionID: route.sessionID } : {},
            })
          },
        },
      ],
    }))
  },
})
