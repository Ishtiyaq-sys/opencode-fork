import type {
  ContextFilesInspector,
  LearningProcedure,
  OrchestrationArtifactItemView,
  OrchestrationCapabilityView,
  OrchestrationContextDiagnostics,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { outcomeColor } from "../../ui/visual-language"
import { perfTracker } from "../../util/perf-budget"

/** The sections of the session workspace inspector (`§12.3`), in display order. */
export const WORKSPACE_SECTIONS = ["mission", "context", "artifacts", "learning", "capabilities"] as const
export type WorkspaceSection = (typeof WORKSPACE_SECTIONS)[number]

export type WorkspaceLine = { readonly text: string; readonly tone?: "warning" | "error" | "success" | "muted" }
export type WorkspaceSummary = {
  readonly id: WorkspaceSection
  readonly title: string
  /** One line shown when the section is collapsed; empty sections are not shown at all. */
  readonly headline: string
  readonly lines: ReadonlyArray<WorkspaceLine>
  readonly attention: boolean
}

const MAX_LINES = 6
/** Schema numbers can arrive as the strings "Infinity" or "NaN"; anything not finite counts as no confidence. */
const finite = (value: number | string) => (typeof value === "number" && Number.isFinite(value) ? value : 0)
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

/**
 * Builds what the inspector shows from the real records of one session. Pure, so the decisions (what counts as needing
 * attention, what is listed first, what is left out) are tested without a terminal.
 */
export function workspaceSummary(input: {
  readonly sessionID: string
  readonly diagnostics?: OrchestrationContextDiagnostics | null
  readonly inspector?: ContextFilesInspector
  readonly artifacts?: ReadonlyArray<OrchestrationArtifactItemView>
  readonly procedures?: ReadonlyArray<LearningProcedure>
  readonly capabilities?: ReadonlyArray<OrchestrationCapabilityView>
}): ReadonlyArray<WorkspaceSummary> {
  const sections: WorkspaceSummary[] = []
  const diagnostics = input.diagnostics ?? undefined
  const capsule = diagnostics?.capsule
  if (diagnostics) {
    const budget = diagnostics.effectiveBudgetTokens
    const used = diagnostics.measuredTokens ?? diagnostics.estimatedTokens
    const percent = budget > 0 ? Math.round((used / budget) * 100) : 0
    const lines: WorkspaceLine[] = []
    if (capsule?.objective) lines.push({ text: capsule.objective })
    lines.push({ text: `mode ${diagnostics.mode}`, tone: "muted" })
    if (capsule && capsule.requirements.length > 0)
      lines.push({ text: plural(capsule.requirements.length, "requirement"), tone: "muted" })
    if (capsule && capsule.pendingOperationRefs.length > 0)
      lines.push({ text: `${plural(capsule.pendingOperationRefs.length, "pending operation")}`, tone: "warning" })
    lines.push({ text: `context ${percent}% of the window`, tone: diagnostics.exceededSoftTarget ? "warning" : "muted" })
    if (!diagnostics.integrityOk)
      lines.push({ text: `integrity: ${diagnostics.integrityErrors[0] ?? "failed"}`, tone: "error" })
    sections.push({
      id: "mission",
      title: "Mission",
      headline: capsule?.objective ? capsule.objective : `mode ${diagnostics.mode}`,
      lines: lines.slice(0, MAX_LINES),
      attention: !diagnostics.integrityOk || diagnostics.exceededSoftTarget || !diagnostics.withinModelLimit,
    })
  }

  const inspector = input.inspector
  if (inspector && inspector.files.length > 0) {
    const lines: WorkspaceLine[] = [
      { text: `${inspector.loaded.length} loaded, ${inspector.referenced.length} referenced`, tone: "muted" },
    ]
    if (inspector.pinned.length > 0) lines.push({ text: `${inspector.pinned.length} pinned`, tone: "muted" })
    if (inspector.outdated.length > 0) lines.push({ text: `${inspector.outdated.length} outdated`, tone: "warning" })
    if (inspector.unauthorized.length > 0)
      lines.push({ text: `${inspector.unauthorized.length} not authorized`, tone: "error" })
    sections.push({
      id: "context",
      title: "Context",
      headline: `${plural(inspector.files.length, "file")}, ${inspector.loaded.length} loaded`,
      lines,
      attention: inspector.outdated.length > 0 || inspector.unauthorized.length > 0,
    })
  }

  const artifacts = (input.artifacts ?? []).filter((item) => item.sessionID === input.sessionID)
  if (artifacts.length > 0) {
    const stale = artifacts.filter((item) => !item.valid || item.statusDetail === "outdated")
    const newest = (a: OrchestrationArtifactItemView, b: OrchestrationArtifactItemView) => b.timeUpdated - a.timeUpdated
    const ordered = [...stale.toSorted(newest), ...artifacts.filter((item) => !stale.includes(item)).toSorted(newest)]
    sections.push({
      id: "artifacts",
      title: "Artifacts",
      headline: stale.length > 0 ? `${artifacts.length} (${stale.length} outdated)` : String(artifacts.length),
      lines: ordered.slice(0, MAX_LINES).map((item) => ({
        text: `${item.path} v${item.version}`,
        tone: stale.includes(item) ? "warning" : item.canonical ? "success" : undefined,
      })),
      attention: stale.length > 0,
    })
  }

  const procedures = (input.procedures ?? []).filter(
    (item) => item.status === "verified" || item.status === "candidate",
  )
  if (procedures.length > 0) {
    const ordered = [...procedures].sort((a, b) => finite(b.confidence) - finite(a.confidence) || b.uses - a.uses)
    sections.push({
      id: "learning",
      title: "Learning",
      headline: plural(procedures.length, "procedure"),
      lines: ordered.slice(0, MAX_LINES).map((item) => ({
        text: `${item.polarity === "avoid" ? "avoid: " : ""}${item.name} (${Math.round(finite(item.confidence) * 100)}%)`,
        tone: item.status === "candidate" ? "muted" : undefined,
      })),
      attention: false,
    })
  }

  const capabilities = input.capabilities ?? []
  if (capabilities.length > 0) {
    // Switched off by the person is not a problem to warn about, and the MCP list above already says so.
    const blocked = capabilities.filter((item) => !item.usable && (item.reason ?? item.detail) !== "disabled in config")
    sections.push({
      id: "capabilities",
      title: "Capabilities",
      headline:
        blocked.length > 0
          ? `${capabilities.filter((item) => item.usable).length} usable, ${blocked.length} unavailable`
          : `${capabilities.filter((item) => item.usable).length} usable`,
      lines: [...blocked, ...capabilities.filter((item) => item.usable)].slice(0, MAX_LINES).map((item) => ({
        text: item.usable ? item.title : `${item.title}: ${item.reason ?? item.detail}`,
        tone: item.usable ? undefined : "warning",
      })),
      attention: blocked.length > 0,
    })
  }
  return sections
}

/** Which sections are open for a session; a section that needs attention opens on its own until the person closes it. */
export function isExpanded(saved: ReadonlyArray<string> | undefined, section: WorkspaceSummary) {
  if (saved === undefined) return section.attention
  return saved.includes(section.id)
}

export function toggleExpanded(
  saved: ReadonlyArray<string> | undefined,
  section: WorkspaceSummary,
  all: ReadonlyArray<WorkspaceSummary>,
) {
  const current = saved ?? all.filter((item) => item.attention).map((item) => item.id)
  if (current.includes(section.id)) return current.filter((item) => item !== section.id)
  return [...current, section.id]
}

const REFRESH = ["server.connected", "orchestration.", "session.mission", "learning.", "context."]

export function SidebarWorkspace(props: { context: Plugin.Context; sessionID: string }) {
  const [view, updateView] = props.context.storage.store<{ expanded: Record<string, string[]> }>("workspace", {
    initial: { expanded: {} },
  })
  const theme = props.context.theme
  const [tick, setTick] = createSignal(0)
  // Capabilities change with providers and connections, not with the session's work: they have their own refresh.
  const [connected, setConnected] = createSignal(0)
  let pending: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = props.context.data.listen((event) => {
    const details = event.details as { readonly type?: string; readonly data?: { readonly sessionID?: string } }
    const type = details.type ?? ""
    if (type === "server.connected") setConnected((value) => value + 1)
    if (!REFRESH.some((prefix) => type.startsWith(prefix))) return
    // Another session's work does not change this one's workspace.
    if (details.data?.sessionID && details.data.sessionID !== props.sessionID) return
    // A run writes many records in a burst: refresh once, after it has been quiet for a moment.
    if (pending) clearTimeout(pending)
    pending = setTimeout(() => {
      pending = undefined
      setTick((value) => value + 1)
    }, 1500)
  })
  onCleanup(() => {
    unsubscribe()
    if (pending) clearTimeout(pending)
  })
  const directory = () =>
    (props.context.data.session.get(props.sessionID)?.location ?? props.context.location)?.directory
  const [records] = createResource(
    () => ({ tick: tick(), directory: directory(), sessionID: props.sessionID }),
    async ({ directory, sessionID }) => {
      const loc = directory ? { location: { directory } } : {}
      const client = props.context.client.experimental
      const [diagnostics, inspector, artifacts, procedures] = await Promise.all([
        client.orchestration.context({ ...loc, sessionID }).catch(() => undefined),
        client.context.inspector({ ...loc, sessionID }).catch(() => undefined),
        client.orchestration.artifacts({ ...loc, sessionID, limit: 50 }).catch(() => undefined),
        client.learning.procedures({ ...loc }).catch(() => undefined),
      ])
      const diag = diagnostics?.data
      if (diag) {
        perfTracker.recordStartupContext({
          totalTokens: diag.measuredTokens ?? diag.estimatedTokens,
          softTargetTokens: diag.softTargetTokens,
          effectiveBudgetTokens: diag.effectiveBudgetTokens,
          maxAllowedInputTokens: Math.max(0, diag.modelContextWindow - diag.outputReserve),
          outputReserve: diag.outputReserve,
          mode: diag.mode,
          exceededSoftTarget: diag.exceededSoftTarget,
          withinModelLimit: diag.withinModelLimit,
        })
      }
      return {
        diagnostics: diag,
        inspector: inspector?.data,
        artifacts: artifacts?.data?.items,
        procedures: procedures?.data,
      }
    },
  )
  const [capabilities] = createResource(
    connected,
    async () => (await props.context.client.experimental.orchestration.capabilities().catch(() => undefined))?.data,
  )
  const sections = createMemo(() =>
    workspaceSummary({ sessionID: props.sessionID, ...(records.latest ?? {}), capabilities: capabilities.latest }),
  )
  const saved = () => view.expanded[props.sessionID]
  const toggle = (section: WorkspaceSummary) =>
    void updateView((draft) => {
      const next = toggleExpanded(saved(), section, sections())
      // Re-inserted so the key order is the order sessions were last changed in.
      delete draft.expanded[props.sessionID]
      draft.expanded[props.sessionID] = next
      // Keep the store small: only the most recently changed sessions remember their sections.
      const keys = Object.keys(draft.expanded)
      if (keys.length > 50) for (const key of keys.slice(0, keys.length - 50)) delete draft.expanded[key]
    }).catch((error) => console.error("Failed to persist workspace inspector state", error))
  const tone = (value: WorkspaceLine["tone"]) => {
    if (value === "warning") return outcomeColor(theme, "warning")
    if (value === "error") return outcomeColor(theme, "error")
    if (value === "success") return outcomeColor(theme, "success")
    if (value === "muted") return theme.text.muted
    return theme.text.base
  }

  return (
    <Show when={sections().length > 0}>
      <box>
        <For each={sections()}>
          {(section) => (
            <box>
              <box flexDirection="row" gap={1} onMouseDown={() => toggle(section)}>
                <text fg={theme.text.base}>{isExpanded(saved(), section) ? "▼" : "▶"}</text>
                <text fg={theme.text.base}>
                  <b>{section.title}</b>
                  <Show when={!isExpanded(saved(), section)}>
                    <span style={{ fg: section.attention ? outcomeColor(theme, "warning") : theme.text.muted }}>
                      {" "}
                      {section.headline}
                    </span>
                  </Show>
                </text>
              </box>
              <Show when={isExpanded(saved(), section)}>
                <For each={section.lines}>
                  {(line) => (
                    <text fg={tone(line.tone)} wrapMode="word">
                      {"  "}
                      {line.text}
                    </text>
                  )}
                </For>
              </Show>
            </box>
          )}
        </For>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.workspace",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarWorkspace context={context} sessionID={props.sessionID} />,
    })
  },
})
