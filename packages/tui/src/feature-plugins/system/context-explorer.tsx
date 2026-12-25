import type {
  ContextFilesCorrectResult,
  ContextFilesEntry,
  ContextFilesInspector,
  ContextFilesInspectorItem,
  ContextFilesReadResult,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { useTerminalDimensions } from "../../util/terminal-dimensions"

const id = "opencode.context-explorer"

/**
 * The server records revisions, corrections and pins as the person's own and refuses them from a script or an unmarked
 * caller; the person's interface marks its requests with this header.
 */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

type Status = "loaded" | "referenced" | "available" | "outdated" | "pinned" | "unauthorized"
const STATUSES: ReadonlyArray<Status> = ["loaded", "referenced", "available", "outdated", "pinned", "unauthorized"]
const STATUS_MARK: Record<Status, string> = {
  loaded: "●",
  referenced: "◐",
  available: "○",
  outdated: "↺",
  pinned: "⚲",
  unauthorized: "✗",
}

/** The file a `context://<session>/<file>@<version>` handle names; any other handle names none. */
export const fileOfHandle = (handle: string) => /^context:\/\/[^/]+\/([^@/]+)(?:@|$)/.exec(handle)?.[1]

/**
 * Which states each context file is in for the agent, from the inspector: a file is loaded when an item from it is in
 * the prompt, referenced when only its handle is, and so on. Items name their file in the handle
 * (`context://<session>/<file>@<version>`).
 */
export const fileStates = (inspector: ContextFilesInspector | undefined, file: string) =>
  STATUSES.filter((status) =>
    (inspector?.[status] ?? []).some(
      (item: ContextFilesInspectorItem) => fileOfHandle(item.handle) === file || item.title === file,
    ),
  )

/** Entries matching a search, by text, section or source. */
export const filterEntries = (entries: ReadonlyArray<ContextFilesEntry>, query: string) => {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...entries]
  return entries.filter((entry) =>
    `${entry.text} ${entry.section} ${entry.provenance} ${entry.handle}`.toLowerCase().includes(needle),
  )
}

/**
 * `§12.4`: the Context Explorer. The left list is the session's context files (each a projection of the authoritative
 * records); the right shows one file's entries with their source handle, provenance, validity and pin. Searching narrows
 * the entries, `p` pins or unpins the selected entry, and `c` corrects it: the correction goes to the record the entry
 * comes from (the mission or the blackboard), never into the generated file, which is rebuilt from the records.
 */
export function ContextExplorer(props: { context: Plugin.Context; sessionID: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const [tick, setTick] = createSignal(0)
  const [fileIndex, setFileIndex] = createSignal(0)
  const [entryIndex, setEntryIndex] = createSignal(0)
  const [pane, setPane] = createSignal<"files" | "entries">("files")
  const [mode, setMode] = createSignal<"browse" | "search" | "correct">("browse")
  const [query, setQuery] = createSignal("")
  const [draft, setDraft] = createSignal("")
  /** The entry a correction is for, fixed when `c` is pressed so a refresh while typing cannot retarget it. */
  const [target, setTarget] = createSignal<string>()
  /** Entries from later pages of a long file (`nextCursor`), appended to the first read. */
  const [more, setMore] = createSignal<{
    readonly name: string
    readonly entries: ReadonlyArray<ContextFilesEntry>
    readonly cursor?: string
  }>()
  const location = () => {
    const dir = (props.context.data.session.get(props.sessionID)?.location ?? props.context.location)?.directory
    return dir ? { location: { directory: dir } } : {}
  }
  const api = () => props.context.client.experimental.context
  // Changes refresh at most once a second and not while the person types a search or a correction, so what they are
  // looking at does not move under them; a change seen meanwhile is applied when they finish.
  let waiting: ReturnType<typeof setTimeout> | undefined
  const [stale, setStale] = createSignal(false)
  const refresh = () => {
    if (mode() !== "browse") return setStale(true)
    if (waiting) return
    waiting = setTimeout(() => {
      waiting = undefined
      setTick((value) => value + 1)
    }, 1000)
  }
  createEffect(() => {
    if (mode() === "browse" && stale()) {
      setStale(false)
      refresh()
    }
  })
  const unsubscribe = props.context.data.listen((event) => {
    const details = event.details as { readonly type?: string; readonly data?: { readonly sessionID?: string } }
    const type = details.type ?? ""
    if (details.data?.sessionID && details.data.sessionID !== props.sessionID) return
    if (type === "server.connected" || type.startsWith("orchestration.") || type.startsWith("session.mission"))
      refresh()
  })
  onCleanup(() => {
    unsubscribe()
    if (waiting) clearTimeout(waiting)
  })
  const [inspector] = createResource(
    () => ({ tick: tick(), loc: location(), sessionID: props.sessionID }),
    async ({ loc, sessionID }) =>
      (
        await api()
          .inspector({ ...loc, sessionID })
          .catch(() => undefined)
      )?.data as ContextFilesInspector | undefined,
  )
  const files = createMemo(() => inspector()?.files ?? [])
  createEffect(() => {
    if (fileIndex() >= files().length) setFileIndex(Math.max(0, files().length - 1))
  })
  const file = () => files()[fileIndex()]
  const [read] = createResource(
    () => ({ tick: tick(), loc: location(), sessionID: props.sessionID, name: file()?.name }),
    async ({ loc, sessionID, name }) =>
      name
        ? ((
            await api()
              .read({ ...loc, sessionID, file: name })
              .catch(() => undefined)
          )?.data as ContextFilesReadResult | undefined)
        : undefined,
  )
  const loaded = createMemo(() => {
    const first = read()?.entries ?? []
    const extra = more()
    return extra && extra.name === file()?.name ? [...first, ...extra.entries] : first
  })
  const cursor = () => {
    const extra = more()
    if (extra && extra.name === file()?.name) return extra.cursor
    return read()?.truncated ? read()?.nextCursor : undefined
  }
  createEffect(() => {
    // A new read of the file (another file, or a refresh) starts again from its first page.
    void read()
    setMore(undefined)
  })
  const loadMore = async () => {
    const name = file()?.name
    const next = cursor()
    if (!name || !next) return
    const page = (
      await api()
        .read({ ...location(), sessionID: props.sessionID, file: name, cursor: next })
        .catch(() => undefined)
    )?.data as ContextFilesReadResult | undefined
    if (!page) return toast.show({ message: "Could not read the rest of the file", variant: "error" })
    setMore((current) => ({
      name,
      entries: [...(current?.name === name ? current.entries : []), ...page.entries],
      ...(page.truncated && page.nextCursor ? { cursor: page.nextCursor } : {}),
    }))
  }
  const entries = createMemo(() => filterEntries(loaded(), query()))
  createEffect(() => {
    if (entryIndex() >= entries().length) setEntryIndex(Math.max(0, entries().length - 1))
  })
  const entry = () => entries()[entryIndex()]
  const narrow = () => dimensions().width < 90

  const pin = async () => {
    const current = entry()
    if (!current) return
    const result = await api()
      .pin({ ...location(), sessionID: props.sessionID, handle: current.handle, pinned: !current.pinned }, TRUSTED)
      .catch((error: unknown) => {
        toast.show({
          message: `Could not change the pin: ${String((error as { message?: string }).message ?? error)}`,
          variant: "error",
        })
        return undefined
      })
    if (!result) return
    toast.show({
      message: current.pinned
        ? "Unpinned: it may leave the prompt when space runs short"
        : "Pinned: it stays in the prompt",
      variant: "info",
    })
    setTick((value) => value + 1)
  }

  const correct = async () => {
    const handle = target()
    const text = draft().trim()
    if (!handle || !text) return
    const result = await api()
      .correct(
        {
          ...location(),
          sessionID: props.sessionID,
          handle,
          text,
          reason: "corrected in the Context Explorer",
        },
        TRUSTED,
      )
      .catch((error: unknown) => ({ error }))
    if ("error" in result) {
      toast.show({
        message: `Not corrected: ${String((result.error as { message?: string }).message ?? result.error)}`,
        variant: "error",
      })
      return
    }
    const outcome = result.data as ContextFilesCorrectResult | undefined
    if (!outcome?.ok) {
      toast.show({ message: `Not corrected: ${outcome?.conflict ?? "the record was not changed"}`, variant: "error" })
      return
    }
    toast.show({
      message: `Corrected the record behind ${handle}; the file is rebuilt from it`,
      variant: "info",
    })
    setMode("browse")
    setDraft("")
    setTarget(undefined)
    setTick((value) => value + 1)
  }

  const move = (delta: number) =>
    pane() === "files"
      ? setFileIndex((value) => Math.min(Math.max(0, files().length - 1), Math.max(0, value + delta)))
      : setEntryIndex((value) => Math.min(Math.max(0, entries().length - 1), Math.max(0, value + delta)))

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back",
        group: "Context",
        run() {
          if (mode() !== "browse") {
            setMode("browse")
            setDraft("")
            setTarget(undefined)
            return
          }
          if (pane() === "entries") return setPane("files")
          props.onClose()
        },
      },
      ...(mode() !== "browse"
        ? []
        : [
            { bind: "up", title: "Previous", group: "Context", run: () => move(-1) },
            { bind: "k", title: "Previous", group: "Context", run: () => move(-1) },
            { bind: "down", title: "Next", group: "Context", run: () => move(1) },
            { bind: "j", title: "Next", group: "Context", run: () => move(1) },
            {
              bind: "return",
              title: "Inspect the selected file",
              group: "Context",
              run: () => file() && setPane("entries"),
            },
            {
              bind: "tab",
              title: "Switch between files and entries",
              group: "Context",
              run: () => setPane((value) => (value === "files" ? "entries" : "files")),
            },
            {
              bind: "/",
              title: "Search the entries",
              group: "Context",
              run: () => (setPane("entries"), setMode("search")),
            },
            {
              bind: "p",
              title: "Pin or unpin the selected entry",
              group: "Context",
              run: () => pane() === "entries" && void pin(),
            },
            {
              bind: "c",
              title: "Correct the selected entry (updates its authoritative record)",
              group: "Context",
              run: () => {
                if (pane() !== "entries" || !entry()) return
                setDraft(entry()?.text ?? "")
                setTarget(entry()?.handle)
                setMode("correct")
              },
            },
            { bind: "r", title: "Refresh", group: "Context", run: () => setTick((value) => value + 1) },
            { bind: "m", title: "Load more of a long file", group: "Context", run: () => void loadMore() },
          ]),
    ],
  }))

  const statusLine = () => {
    const current = inspector()
    if (!current) return ""
    return STATUSES.map((status) => `${STATUS_MARK[status]} ${status} ${current[status]?.length ?? 0}`).join("  ")
  }

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={theme.background.base}>
      <box flexDirection="row" flexShrink={0} paddingLeft={1} paddingRight={1} gap={2}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          Context / {props.context.data.session.get(props.sessionID)?.title ?? props.sessionID}
        </text>
        <Show when={inspector()}>
          <text fg={theme.text.muted}>revision {inspector()?.revision}</text>
        </Show>
      </box>
      <box flexShrink={0} paddingLeft={1}>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          {inspector.loading
            ? "loading context…"
            : inspector()
              ? statusLine()
              : "this session has no context files yet (they appear once it has a mission or tasks)"}
        </text>
      </box>
      <box flexGrow={1} flexDirection="row" minHeight={0}>
        <Show when={!narrow() || pane() === "files"}>
          <box
            width={narrow() ? "100%" : 28}
            flexShrink={0}
            border
            borderColor={pane() === "files" ? theme.text.action.primary.selected : theme.border.base}
            paddingLeft={1}
          >
            <scrollbox flexGrow={1}>
              <For each={files()}>
                {(item, index) => (
                  <box
                    flexDirection="row"
                    gap={1}
                    backgroundColor={index() === fileIndex() ? theme.background.raised.base : undefined}
                    onMouseUp={() => (setFileIndex(index()), setPane("entries"))}
                  >
                    <text fg={theme.text.base} wrapMode="none">
                      {item.name}
                    </text>
                    <text fg={theme.text.muted} wrapMode="none">
                      {fileStates(inspector(), item.name)
                        .map((status) => STATUS_MARK[status])
                        .join("")}
                    </text>
                  </box>
                )}
              </For>
            </scrollbox>
          </box>
        </Show>
        <Show when={!narrow() || pane() === "entries"}>
          <box
            flexGrow={1}
            border
            borderColor={pane() === "entries" ? theme.text.action.primary.selected : theme.border.base}
            paddingLeft={1}
            paddingRight={1}
          >
            <Show when={file()} fallback={<text fg={theme.text.muted}>Select a file</text>}>
              <box flexDirection="row" gap={2} flexShrink={0}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  {file()?.name}
                </text>
                <text fg={theme.text.muted} wrapMode="none" truncate>
                  {file()?.entries} entries · {file()?.tokens} tokens · from {file()?.sources.join(", ")}
                </text>
              </box>
              <Show when={read()?.outdated}>
                <text fg={outcomeColor(theme, "warning")}>
                  outdated: the version asked for is no longer current; this is the current one
                </text>
              </Show>
              <Show when={query()}>
                <text fg={theme.text.muted}>
                  matching "{query()}": {entries().length}
                </text>
              </Show>
              <scrollbox flexGrow={1}>
                <For each={entries()}>
                  {(item, index) => (
                    <box
                      paddingBottom={1}
                      backgroundColor={
                        pane() === "entries" && index() === entryIndex() ? theme.background.raised.base : undefined
                      }
                      onMouseUp={() => (setEntryIndex(index()), setPane("entries"))}
                    >
                      <text fg={theme.text.muted} wrapMode="none" truncate>
                        {item.pinned ? "⚲ " : ""}
                        {item.section} · {item.provenance} · {item.validity}
                      </text>
                      <text fg={theme.text.base}>{item.text}</text>
                      <Show when={pane() === "entries" && index() === entryIndex()}>
                        <text fg={theme.text.muted} wrapMode="none" truncate>
                          source {item.handle}
                        </text>
                      </Show>
                    </box>
                  )}
                </For>
                <Show when={cursor()}>
                  <text fg={theme.text.muted}>more of this file remains: press m to load the next part</text>
                </Show>
              </scrollbox>
            </Show>
          </box>
        </Show>
      </box>
      <Show when={mode() !== "browse"}>
        <box flexShrink={0} paddingLeft={1} paddingRight={1} border borderColor={theme.border.base}>
          <text fg={theme.text.muted}>
            {mode() === "search" ? "Search entries" : `Correct ${target() ?? ""} (saved to its record)`}
          </text>
          <input
            focused
            value={mode() === "search" ? query() : draft()}
            onInput={(value: string) => (mode() === "search" ? setQuery(value) : setDraft(value))}
            onSubmit={() => (mode() === "search" ? setMode("browse") : void correct())}
          />
        </box>
      </Show>
      <box
        flexDirection="row"
        flexShrink={0}
        backgroundColor={theme.background.raised.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <HintBar theme={theme} text={mode() === "browse"
            ? "Enter Inspect · / Search · p Pin · c Correct · Tab Switch · r Refresh · Esc Back"
            : "Enter Submit · Esc Cancel"} />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "context-explorer",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string }
        const sessionID = data.sessionID
        if (!sessionID) return <text>Open a session first, then the Context Explorer.</text>
        return (
          <ContextExplorer
            context={context}
            sessionID={sessionID}
            onClose={() => context.ui.router.navigate({ type: "session", sessionID })}
          />
        )
      },
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "context.explorer",
          title: "Context Explorer: the session's context files, what is loaded, and their sources (/explore)",
          group: "Session",
          palette: true,
          slash: { name: "explore" },
          run: () => {
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session"
                ? current.sessionID
                : current.type === "plugin"
                  ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
                  : undefined
            if (!sessionID)
              return context.ui.toast.show({
                message: "Open a session first: context files belong to a session",
                variant: "info",
              })
            context.ui.router.navigate({ type: "plugin", name: "context-explorer", id, data: { sessionID } })
          },
        },
      ],
    }))
  },
})
