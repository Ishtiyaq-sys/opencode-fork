import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { openFile } from "../../util/open-file"
import path from "path"
import { ArtifactList, openPage } from "./artifacts-list"
import { ArtifactViewer } from "./artifact-viewer"
import { byFolder } from "./artifacts-view"
import type {
  OrchestrationArtifactItemView,
  OrchestrationArtifactLineageResponse,
  OrchestrationArtifactPreviewResponse,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { useClipboard } from "../../context/clipboard"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogSelect } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.artifacts"

type FilterTab = "all" | "generated" | "verified" | "outdated" | "invalid" | "canonical"

/** Why a page is empty and how a file gets there, so an empty page is an answer and not a riddle. */
const EMPTY: Readonly<Record<FilterTab, { readonly title: string; readonly text: string }>> = {
  all: { title: "No files yet", text: "Reports, tables, pages and other files the agents make are listed here with every version." },
  verified: { title: "Nothing checked yet", text: "A file comes here when an independent verifier proved the work that made it. That happens by itself after a request that changes files, after /goal, and in runs with several agents. Files made before this version were never checked." },
  generated: { title: "Nothing is waiting for a check", text: "Every file here was checked, changed or replaced." },
  outdated: { title: "Nothing is out of date", text: "When a file changes, everything made from it is listed here until it is made again." },
  invalid: { title: "Nothing is broken", text: "A file comes here when it was changed by hand, moved or deleted after it was listed. Open a file and press v to look now." },
  canonical: { title: "No current versions", text: "The newest version of each file is listed here." },
}

const TABS: ReadonlyArray<{ readonly id: FilterTab; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "verified", label: "Checked" },
  { id: "outdated", label: "Out of date" },
  { id: "invalid", label: "Changed or broken" },
  { id: "generated", label: "Not checked" },
  { id: "canonical", label: "Newest versions" },
]

type ArtifactStatusDetail = OrchestrationArtifactItemView["statusDetail"]

function statusColor(theme: ResolvedTheme, status: ArtifactStatusDetail) {
  switch (status) {
    case "verified":
      return outcomeColor(theme, "success")
    case "outdated":
      return outcomeColor(theme, "warning")
    case "invalid":
    case "unavailable":
      return outcomeColor(theme, "error")
    case "generated":
    case "tested":
      return outcomeColor(theme, "info")
  }
}

function statusIcon(status: ArtifactStatusDetail): string {
  switch (status) {
    case "verified":
      return "✓"
    case "outdated":
      return "!"
    case "invalid":
    case "unavailable":
      return "✗"
    default:
      return "·"
  }
}

export function ArtifactsPage(props: { context: Plugin.Context; sessionID?: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const dialog = useDialog()
  const clipboard = useClipboard()

  const [tab, setTab] = createSignal<FilterTab>("all")
  const [searching, setSearching] = createSignal(false)
  const [searchText, setSearchText] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  const [preview, setPreview] = createSignal<OrchestrationArtifactPreviewResponse | undefined>()
  const [lineage, setLineage] = createSignal<OrchestrationArtifactLineageResponse | undefined>()
  const [tick, setTick] = createSignal(0)

  const activeLocation = () =>
    (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location

  const [loaded, { refetch }] = createResource(
    () => ({ tab: tab(), query: searchText().trim(), tick: tick(), dir: activeLocation()?.directory }),
    async ({ tab: currentTab, query, dir }) => {
      const response = await props.context.client.experimental.orchestration
        .artifacts({
          ...(dir ? { location: { directory: dir } } : {}),
          ...(currentTab === "verified" || currentTab === "generated" || currentTab === "outdated" || currentTab === "invalid"
            ? { status: currentTab }
            : {}),
          ...(currentTab === "canonical" ? { canonicalOnly: "true" } : {}),
          ...(query ? { query } : {}),
          limit: 100,
        })
        .catch(() => undefined)
      return (
        response?.data ?? {
          items: [],
          total: 0,
          counts: { verified: 0, outdated: 0, invalid: 0, unavailable: 0, generated: 0, canonical: 0 },
        }
      )
    },
  )

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (type.startsWith("artifact.")) {
      setTick((value) => value + 1)
    }
  })
  onCleanup(() => unsubscribe())

  const dimensions = useTerminalDimensions()
  const [link, setLink] = createSignal<string>()
  /** In the order they are on screen, so the arrow keys follow the page. */
  const items = createMemo(() => byFolder(loaded()?.items ?? []).flatMap((group) => group.files))

  createEffect(() => {
    const max = Math.max(0, items().length - 1)
    if (selected() > max) setSelected(max)
  })

  const current = () => items()[Math.min(selected(), Math.max(0, items().length - 1))]

  const counts = () =>
    loaded()?.counts ?? { verified: 0, outdated: 0, invalid: 0, unavailable: 0, generated: 0, canonical: 0 }

  const outdatedTotal = () => counts().outdated + counts().invalid + counts().unavailable

  const cycleTab = () => {
    const idx = TABS.findIndex((item) => item.id === tab())
    setTab(TABS[(idx + 1) % TABS.length]!.id)
    setSelected(0)
  }

  const copyHandle = () => {
    const item = preview()?.artifact ?? lineage()?.artifact ?? current()
    if (!item) return
    void clipboard
      .write(item.uri)
      .then(() => toast.show({ variant: "success", message: `Copied ${item.uri}` }))
      .catch(() => toast.show({ variant: "info", message: item.uri }))
  }

  const inspectSelected = async () => {
    const item = current()
    if (!item) return
    const dir = activeLocation()?.directory
    const res = await props.context.client.experimental.orchestration
      .artifactPreview({ ...(dir ? { location: { directory: dir } } : {}), artifactID: item.id, maxBytes: 1_000_000 })
      .catch(() => undefined)
    if (res?.data) {
      setPreview(res.data)
      return
    }
    toast.show({ variant: "error", message: `Could not load preview for ${item.path}` })
  }

  const openHistory = async () => {
    const item = preview()?.artifact ?? current()
    if (!item) return
    const dir = activeLocation()?.directory
    const res = await props.context.client.experimental.orchestration
      .artifactLineage({ ...(dir ? { location: { directory: dir } } : {}), artifactID: item.id })
      .catch(() => undefined)
    if (res?.data) {
      setLineage(res.data)
      return
    }
    toast.show({ variant: "error", message: `Could not load lineage for ${item.path}` })
  }

  const verifySelected = async () => {
    const item = preview()?.artifact ?? current()
    if (!item) return
    const dir = activeLocation()?.directory
    const res = await props.context.client.experimental.orchestration
      .artifactVerify({ ...(dir ? { location: { directory: dir } } : {}), artifactID: item.id })
      .catch(() => undefined)
    const data = res?.data
    if (!data) {
      toast.show({ variant: "error", message: `Verification failed for ${item.path}` })
      return
    }
    toast.show({
      variant: data.ok ? "success" : "error",
      message: data.ok
        ? `SHA-256 verified clean: ${item.path} (${data.expectedSha256.slice(0, 12)})`
        : `${item.path}: ${data.status} (${data.invalidatedDownstream.length} downstream invalidated)`,
    })
    void refetch()
  }

  const requestRegen = async () => {
    const item = preview()?.artifact ?? current()
    if (!item) return
    const dir = activeLocation()?.directory
    const res = await props.context.client.experimental.orchestration
      .artifactRegenerate({
        ...(dir ? { location: { directory: dir } } : {}),
        artifactID: item.id,
        reason: `Refresh requested from /artifacts for ${item.path}`,
      })
      .catch(() => undefined)
    if (res?.data?.requested) {
      toast.show({
        variant: "info",
        message: `Regeneration signaled for ${item.path} (${res.data.affectedArtifactIDs.length} artifact(s))`,
      })
      void refetch()
      return
    }
    toast.show({ variant: "error", message: `Could not signal regeneration for ${item.path}` })
  }

  /** Two different things, each named: forgetting the record, and deleting the file. */
  const removeSelected = () => {
    const item = preview()?.artifact ?? current()
    if (!item) return
    const dir = activeLocation()?.directory
    const file = path.resolve(dir ?? process.cwd(), item.path)
    const run = async (deleteFile: boolean, evenIfChanged = false) => {
      dialog.clear()
      const answer = await props.context.client.experimental.orchestration
        .artifactRemove({ ...(dir ? { location: { directory: dir } } : {}), artifactID: item.id, deleteFile, ...(evenIfChanged ? { evenIfChanged } : {}) }, { headers: { "x-opencode-client": "tui" } })
        .then((result) => result.data, () => undefined)
      if (!answer) return toast.show({ variant: "error", message: `${item.path} could not be removed` })
      if (answer.refused === "changed" || answer.refused === "tracked") return ask(answer.reason)
      if (answer.refused) return toast.show({ variant: "error", message: answer.reason ?? `${item.path} could not be removed` })
      setPreview(undefined)
      setLineage(undefined)
      toast.show({ variant: "success", message: answer.fileDeleted ? `Deleted ${item.path}` : deleteFile ? `${item.path} was already gone; it is off the list now` : `${item.path} is off the list; the file stays` })
      void refetch()
    }
    const ask = (caution?: string) => {
      dialog.replace(() => (
        <DialogSelect<"keep" | "list" | "file">
          title={caution ?? `Remove ${item.path}?`}
          renderFilter={false}
          options={[
            { title: "Cancel", value: "keep" },
            ...(caution ? [] : [{ title: "Take it off this list", value: "list" as const, description: "The file stays where it is" }]),
            { title: caution ? "Delete it anyway" : "Delete the file", value: "file", description: `${file} · cannot be undone` },
          ]}
          onSelect={(option) => {
            if (option.value === "keep") return dialog.clear()
            void run(option.value === "file", caution !== undefined)
          }}
          onCancel={() => dialog.clear()}
        />
      ))
      dialog.setSize("large")
    }
    ask()
  }

  const openDependencyGraph = () => {
    const item = preview()?.artifact ?? current()
    props.context.ui.router.navigate({
      type: "plugin",
      name: "nexus",
      id: "opencode.nexus",
      data: {
        ...(props.sessionID ? { sessionID: props.sessionID } : { preview: true }),
        view: "Artifacts",
        ...(item ? { focusArtifactID: item.id } : {}),
      },
    })
  }

  const closeLayer = () => {
    if (lineage()) {
      setLineage(undefined)
      return
    }
    if (preview()) {
      setPreview(undefined)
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

  const overlayOpen = () => Boolean(lineage() || preview())

  Keymap.createLayer(() => ({
    commands: [
      { bind: "escape", title: "Back", group: "Artifacts", run: closeLayer },
      ...(searching()
        ? [{ bind: "return", title: "Apply search", group: "Artifacts", run: () => setSearching(false) }]
        : overlayOpen()
          ? [
              { bind: "d", title: "Open dependency graph", group: "Artifacts", run: openDependencyGraph },
              { bind: "v", title: "Verify SHA-256", group: "Artifacts", run: () => void verifySelected() },
              { bind: "h", title: "Version history & lineage", group: "Artifacts", run: () => void openHistory() },
              { bind: "c", title: "Copy handle", group: "Artifacts", run: copyHandle },
              { bind: "r", title: "Request regeneration", group: "Artifacts", run: () => void requestRegen() },
              { bind: "x,delete", title: "Remove from the list or delete the file", group: "Artifacts", run: removeSelected },
            ]
          : [
              { bind: "up", title: "Previous artifact", group: "Artifacts", run: () => setSelected((i) => Math.max(0, i - 1)) },
              {
                bind: "down",
                title: "Next artifact",
                group: "Artifacts",
                run: () => setSelected((i) => Math.min(Math.max(0, items().length - 1), i + 1)),
              },
              { bind: "k", title: "Previous artifact", group: "Artifacts", run: () => setSelected((i) => Math.max(0, i - 1)) },
              {
                bind: "j",
                title: "Next artifact",
                group: "Artifacts",
                run: () => setSelected((i) => Math.min(Math.max(0, items().length - 1), i + 1)),
              },
              { bind: "tab", title: "Cycle filter", group: "Artifacts", run: cycleTab },
              { bind: "/", title: "Search artifacts", group: "Artifacts", run: () => setSearching(true) },
              { bind: "return", title: "Inspect & preview", group: "Artifacts", run: () => void inspectSelected() },
              {
                bind: "o",
                title: "Open the file in its program",
                group: "Artifacts",
                run: () => current() && void openFile(path.resolve(activeLocation()?.directory ?? process.cwd(), current()!.path)).catch((error: unknown) => toast.error(error)),
              },
              { bind: "d", title: "Open dependency graph", group: "Artifacts", run: openDependencyGraph },
              { bind: "v", title: "Verify SHA-256", group: "Artifacts", run: () => void verifySelected() },
              { bind: "h", title: "Version history & lineage", group: "Artifacts", run: () => void openHistory() },
              {
                bind: "b",
                title: "Open the list in the browser",
                group: "Artifacts",
                run: () => void openPage(props.context, activeLocation()?.directory ?? process.cwd()).then(setLink, toast.error),
              },
              { bind: "c", title: "Copy handle", group: "Artifacts", run: copyHandle },
              { bind: "r", title: "Request regeneration", group: "Artifacts", run: () => void requestRegen() },
              { bind: "x,delete", title: "Remove from the list or delete the file", group: "Artifacts", run: removeSelected },
          ]),
    ],
  }))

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
          ◇ ARTIFACT EXPLORER
        </text>
        <text
          fg={outdatedTotal() > 0 ? outcomeColor(theme, "warning") : theme.text.muted}
          wrapMode="none"
        >
          {`${loaded()?.total ?? 0} files · ${outdatedTotal()} out of date`}
        </text>
      </box>

      <box visible={!preview() || dimensions().height >= 32} flexDirection="row" justifyContent="space-between" alignItems="center" flexShrink={0}>
        <ButtonBar
          buttons={TABS.map((item) => ({
            id: item.id,
            label: item.label,
            variant: tab() === item.id ? ("primary" as const) : ("secondary" as const),
            onPress: () => {
              setTab(item.id)
              setSelected(0)
            },
          }))}
        />
        <ButtonBar
          buttons={[
            { id: "graph", label: "Dep Graph", shortcut: "d", variant: "secondary", onPress: openDependencyGraph },
            {
              id: "blackboard",
              label: "Blackboard",
              variant: "secondary",
              onPress: () =>
                props.context.ui.router.navigate({
                  type: "plugin",
                  name: "blackboard",
                  id: "opencode.blackboard",
                  data: props.sessionID ? { sessionID: props.sessionID } : {},
                }),
            },
            { id: "back", label: "Back", shortcut: "esc", onPress: closeLayer },
          ]}
        />
      </box>

      <Show when={searching() || searchText().length > 0}>
        <box flexDirection="row" gap={1} border borderColor={theme.border.base} paddingLeft={1} paddingRight={1} flexShrink={0}>
          <text fg={theme.text.muted}>/</text>
          <Show
            when={searching()}
            fallback={<text fg={theme.text.base}>{`Filter: "${searchText()}" (press / to edit, Esc to clear)`}</text>}
          >
            <input
              focused
              value={searchText()}
              placeholder="Filter by file path, kind, owner, SHA-256, or status..."
              onInput={(value: string) => setSearchText(value)}
              onSubmit={() => setSearching(false)}
            />
          </Show>
        </box>
      </Show>

      <Show
        when={!lineage()}
        fallback={
          <Show when={lineage()}>
            {(lin) => (
              <box flexDirection="column" gap={1} flexGrow={1} border borderColor={theme.border.base} padding={1}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  {`Version History & Lineage · ${lin().artifact.path} (${lin().artifact.logicalKey})`}
                </text>
                <text fg={theme.text.muted}>
                  {`Upstream (${lin().upstream.length}): ${lin().upstream.map((item) => `${item.path} v${item.version}`).join(", ") || "none"}`}
                </text>
                <text fg={theme.text.muted}>
                  {`Downstream (${lin().transitiveDownstream.length}): ${lin().transitiveDownstream.map((item) => `${item.path} v${item.version} [${item.statusDetail}]`).join(", ") || "none"}`}
                </text>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Immutable Versions
                </text>
                <For each={lin().versions}>
                  {(ver) => (
                    <text fg={statusColor(theme, ver.statusDetail)} wrapMode="none">
                      {`v${ver.version} · ${ver.statusDetail} · sha256=${ver.sha256.slice(0, 12)} · ${ver.sizeBytes}B · ${ver.uri}`}
                    </text>
                  )}
                </For>
                <ButtonBar
                  buttons={[
                    { id: "graph", label: "Open in Nexus Graph", shortcut: "d", variant: "primary", onPress: openDependencyGraph },
                    { id: "close", label: "Back", shortcut: "esc", onPress: () => setLineage(undefined) },
                  ]}
                />
              </box>
            )}
          </Show>
        }
      >
        <Show
          when={!preview()}
          fallback={
            <Show when={preview()}>
              {(prev) => (
                <box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0} gap={1}>
                  <ArtifactViewer
                    context={props.context}
                    preview={prev()}
                    directory={activeLocation()?.directory ?? process.cwd()}
                    onRelative={(file) => {
                      const at = items().findIndex((item) => item.path === file)
                      if (at < 0) return false
                      setSelected(at)
                      void inspectSelected()
                      return true
                    }}
                  />
                  <box flexShrink={0}>
                  <ButtonBar
                    buttons={[
                      { id: "close", label: "Back to the list", shortcut: "esc", variant: "primary", onPress: () => setPreview(undefined) },
                      { id: "verify", label: "Check it is unchanged", shortcut: "v", onPress: () => void verifySelected() },
                      { id: "history", label: "Versions", shortcut: "h", onPress: () => void openHistory() },
                      { id: "regen", label: "Ask for a new one", shortcut: "r", onPress: () => void requestRegen() },
                      { id: "remove", label: "Remove", shortcut: "x", onPress: removeSelected },
                      { id: "copy", label: "Copy its address", shortcut: "c", onPress: copyHandle },
                    ]}
                  />
                  </box>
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
                  {EMPTY[tab()].title}
                </text>
                <text fg={theme.text.muted} wrapMode="word">
                  {EMPTY[tab()].text}
                </text>
                <Show when={tab() !== "all"}>
                  <text fg={theme.text.action.primary.base} onMouseUp={() => setTab("all")}>Show all files</text>
                </Show>
                <text fg={theme.text.muted}>
                </text>
              </box>
            }
          >
            <box flexDirection="column" flexGrow={1} gap={1}>
              <ArtifactList
                context={props.context}
                items={items()}
                current={current()}
                link={link()}
                icon={(item) => statusIcon(item.statusDetail)}
                color={(item) => statusColor(theme, item.statusDetail)}
                onSelect={(item) => setSelected(items().indexOf(item))}
                onOpen={() => void inspectSelected()}
                onMove={(by) => setSelected((at) => Math.max(0, Math.min(items().length - 1, at + by)))}
              />

              <Show when={current() && (!current()!.valid || current()!.regenerationRequested)}>
                <box
                  flexDirection="column"
                  border
                  borderColor={outcomeColor(theme, "warning")}
                  paddingLeft={1}
                  paddingRight={1}
                  flexShrink={0}
                >
                  <text fg={outcomeColor(theme, "warning")} attributes={TextAttributes.BOLD} wrapMode="word">
                    {current()!.valid ? `${current()!.path}: a new version was asked for` : `! ${current()!.path} requires regeneration`}
                  </text>
                  <text fg={theme.text.muted} wrapMode="word">
                    {current()!.valid
                      ? "The file itself is fine. Agents see the request when they next work on it; to have it now, ask for it in the chat."
                      : current()!.invalidationReason
                      ? `Upstream dependency: ${current()!.invalidationReason}`
                      : `SHA-256: ${current()!.sha256.slice(0, 12)} · press r to ask for a new one`}
                  </text>
                </box>
              </Show>
            </box>
          </Show>
        </Show>
      </Show>

      <box flexShrink={0}>
        <HintBar theme={theme} text={preview() ? "↑↓ Scroll · Space Page · g Start · o Its program · v Check · h History · x Remove · Esc Back" : "Enter Open · o Its program · b Browser · d What it depends on · v Check · h History · c Copy · r Refresh · x Remove · / Search · Tab Filter · Esc Back"} />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "artifacts",
      render: (input) => {
        const sessionID =
          typeof input.data?.sessionID === "string" && input.data.sessionID ? input.data.sessionID : undefined
        return (
          <ArtifactsPage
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

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "artifacts.open",
          title: "Open Artifact Explorer (/artifacts)",
          group: "Orchestration",
          palette: true,
          slash: { name: "artifacts" },
          run() {
            const route = context.ui.router.current()
            context.ui.router.navigate({
              type: "plugin",
              name: "artifacts",
              id,
              data: route.type === "session" ? { sessionID: route.sessionID } : {},
            })
          },
        },
      ],
    }))
  },
})
