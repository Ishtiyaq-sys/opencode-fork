import type { OrchestrationMemorySearchResponse } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { useClipboard } from "../../context/clipboard"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.memory"

type CategoryFilter = "all" | "user" | "project" | "failure" | "shared" | "procedural" | "semantic"

const CATEGORIES: ReadonlyArray<{ readonly id: CategoryFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "user", label: "User" },
  { id: "project", label: "Project" },
  { id: "failure", label: "Lessons" },
  { id: "shared", label: "Shared" },
  { id: "procedural", label: "Workflows" },
  { id: "semantic", label: "Facts" },
]

function categoryColor(theme: ResolvedTheme, cat: string) {
  switch (cat) {
    case "user":
      return theme.text.identity.base
    case "project":
      return theme.text.formfield.selected
    case "failure":
      return theme.text.base
    case "shared":
      return theme.text.identity.base
    default:
      return theme.text.muted
  }
}

export function MemoryPage(props: { context: Plugin.Context; sessionID?: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const clipboard = useClipboard()

  const [category, setCategory] = createSignal<CategoryFilter>("all")
  const [searching, setSearching] = createSignal(false)
  const [searchText, setSearchText] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  const [tick, setTick] = createSignal(0)

  const activeLocation = () =>
    (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location

  const [loaded, { refetch }] = createResource(
    () => ({
      sessionID: props.sessionID,
      cat: category(),
      query: searchText().trim(),
      tick: tick(),
      dir: activeLocation()?.directory,
    }),
    async ({ sessionID, cat, query, dir }) => {
      const response = await props.context.client.experimental.orchestration
        .memory({
          ...(dir ? { location: { directory: dir } } : {}),
          ...(sessionID ? { sessionID } : {}),
          ...(cat === "all" ? {} : { category: cat }),
          ...(query ? { query } : {}),
          limit: 60,
        })
        .catch(() => undefined)
      return (response?.data ?? { items: [], conflicts: [], total: 0 }) satisfies OrchestrationMemorySearchResponse
    },
  )

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (type === "blackboard.written" || type === "context.assembled" || type === "context.conflict" || type === "server.connected") {
      setTick((v) => v + 1)
    }
  })
  onCleanup(() => unsubscribe())

  const items = createMemo(() => loaded()?.items ?? [])
  const conflicts = createMemo(() => loaded()?.conflicts ?? [])

  createEffect(() => {
    if (selected() >= items().length) {
      setSelected(Math.max(0, items().length - 1))
    }
  })

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Close memory studio",
        group: "Memory",
        run() {
          if (searching()) {
            setSearching(false)
            return
          }
          props.onClose()
        },
      },
      ...(searching()
        ? [
            {
              bind: "return",
              title: "Apply search",
              group: "Memory",
              run: () => setSearching(false),
            },
          ]
        : [
            { bind: "/", title: "Search knowledge", group: "Memory", run: () => setSearching(true) },
            {
              bind: "tab",
              title: "Next category",
              group: "Memory",
              run() {
                const idx = CATEGORIES.findIndex((c) => c.id === category())
                setCategory(CATEGORIES[(idx + 1) % CATEGORIES.length]!.id)
              },
            },
            { bind: "up", title: "Previous item", group: "Memory", run: () => setSelected((n) => Math.max(0, n - 1)) },
            { bind: "k", title: "Previous item", group: "Memory", run: () => setSelected((n) => Math.max(0, n - 1)) },
            {
              bind: "down",
              title: "Next item",
              group: "Memory",
              run: () => setSelected((n) => Math.min(Math.max(0, items().length - 1), n + 1)),
            },
            {
              bind: "j",
              title: "Next item",
              group: "Memory",
              run: () => setSelected((n) => Math.min(Math.max(0, items().length - 1), n + 1)),
            },
            {
              bind: "y",
              title: "Copy handle",
              group: "Memory",
              run() {
                const current = items()[selected()]
                if (!current) return
                void clipboard.write(current.handle)
                toast.show({ message: `Copied handle ${current.handle}`, variant: "info" })
              },
            },
            { bind: "r", title: "Refresh", group: "Memory", run: () => void refetch() },
            { bind: "w", title: "Open /why", group: "Memory", run: () => props.context.keymap.dispatch("orchestration.why") },
            { bind: "c", title: "Open /context", group: "Memory", run: () => props.context.keymap.dispatch("orchestration.context") },
          ]),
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
          MEMORY STUDIO
        </text>
        <text fg={theme.text.muted}>
          Project scope · {items().length} item(s){conflicts().length > 0 ? ` · ${conflicts().length} conflict(s)` : ""}
        </text>
      </box>

      <box flexDirection="row" flexShrink={0} gap={2} backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
        <For each={CATEGORIES}>
          {(cat) => (
            <text
              fg={category() === cat.id ? theme.text.formfield.selected : theme.text.muted}
              attributes={category() === cat.id ? TextAttributes.BOLD : undefined}
              onMouseUp={() => (setCategory(cat.id), setSelected(0))}
            >
              {cat.label}
            </text>
          )}
        </For>
      </box>

      <Show when={searching() || searchText().length > 0}>
        <box flexShrink={0} backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
          <input
            focused={searching()}
            placeholder="Search preferences, decisions, lessons, facts..."
            value={searchText()}
            onInput={(val: string) => setSearchText(val)}
            onSubmit={() => setSearching(false)}
          />
        </box>
      </Show>

      <Show when={conflicts().length > 0}>
        <box flexShrink={0} backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
          <text fg={outcomeColor(theme, "warning")} wrapMode="word">
            ⚠ {conflicts().length} memory conflict(s) detected: {conflicts().map((c) => c.topic).join(", ")}
          </text>
        </box>
      </Show>

      <scrollbox flexGrow={1} width="100%">
        <Show
          when={!loaded.loading}
          fallback={<text fg={theme.text.muted}>Searching scoped knowledge…</text>}
        >
          <Show
            when={items().length > 0}
            fallback={
              <text fg={theme.text.muted}>
                No stored memories or lessons match the current filter. Stored knowledge is retrieved selectively into model context.
              </text>
            }
          >
            <box flexDirection="column" gap={1}>
              <For each={items()}>
                {(item, idx) => (
                  <box
                    flexDirection="column"
                    backgroundColor={idx() === selected() ? theme.background.raised.base : theme.background.base} onMouseUp={() => setSelected(idx())}
                    paddingLeft={1}
                    paddingRight={1}
                  >
                    <text fg={categoryColor(theme, item.category)} attributes={TextAttributes.BOLD}>
                      {idx() === selected() ? "▸ " : "  "}
                      {item.category.toUpperCase()} · {item.title}
                      {item.verified ? " · verified" : ""}
                      {item.superseded ? " · superseded" : ""}
                    </text>
                    <text fg={theme.text.base} wrapMode="word">
                      {"  "}{item.summary}
                    </text>
                    <text fg={theme.text.muted} wrapMode="none" truncate>
                      {"  "}{item.provenance} · {item.handle} · {item.tokenCost}t
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </Show>
      </scrollbox>

      <box flexDirection="row" flexShrink={0} justifyContent="space-between" backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
        <HintBar theme={theme} text="/ Search · Tab Category · j/k Navigate · y Copy handle · w /why · c /context · r Refresh · Esc Back" />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "memory",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string }
        return (
          <MemoryPage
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
          id: "orchestration.memory",
          title: "Memory studio: search preferences, project decisions & lessons (/memory)",
          group: "Orchestration",
          palette: true,
          slash: { name: "memory" },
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
              name: "memory",
              id,
              data: sessionID ? { sessionID } : {},
            })
          },
        },
      ],
    }))
  },
})
