import { DependencyView } from "./dependency-view"
import type { OrchestrationArtifactItemView } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, onCleanup, Show } from "solid-js"
import { themeNear } from "../../component/companion"
import { Nexus } from "../../component/nexus"
import { buildArtifactDependencyGraph, nexusSnapshot } from "../../companion/nexus"
import { Keymap } from "../../context/keymap"
import { ButtonBar } from "../../ui/button"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { detectTerminal } from "../../util/terminal-capability"
import { linear } from "../../util/view-mode"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { VIEWS, type Handle, type Hit, type View } from "../../../../../vendor/companion/ethereal-nexus/src/index.mjs"
import { readRuns, watchRuns, type Run } from "../sidebar/orchestration"
import { amendPlan, stopNode, working } from "./run-edit"

const id = "opencode.nexus"

type NexusView = View | "Artifacts"
const ALL_VIEWS: ReadonlyArray<NexusView> = [...VIEWS, "Artifacts"]

// A terminal that shows no colour gets text, as the companion does.
const colorless = detectTerminal(process.env, { columns: 80, rows: 24 }).color === "ascii"

interface PreviewRun {
  readonly sessionID: string
  readonly title: string | undefined
  readonly run: Run
  readonly blocked: ReadonlySet<string>
}

async function loadLatestWorkflow(context: Plugin.Context, isDisposed: () => boolean): Promise<PreviewRun | undefined> {
  const remote = await context.client.session
    .list({ limit: 10, order: "desc", parentID: null, archived: false })
    .then((response) => response.data)
    .catch(() => [])
  if (isDisposed()) return undefined
  const sessions =
    remote.length > 0
      ? remote
      : [...context.data.session.list()]
          .filter((session) => !session.parentID && !session.time.archived)
          .toSorted((a, b) => b.time.updated - a.time.updated)
          .slice(0, 10)
  for (const session of sessions) {
    if (isDisposed()) return undefined
    const result = await readRuns(context, session.id, 1).catch(() => undefined)
    if (isDisposed()) return undefined
    const run = result?.runs[0]
    if (run) return { sessionID: session.id, title: session.title, run, blocked: result.blocked }
  }
  return undefined
}

const NONE: ReadonlySet<string> = new Set()

export function NexusPage(props: {
  context: Plugin.Context
  sessionID?: string
  initialView?: NexusView
  focusArtifactID?: string
  onClose: () => void
}) {
  const theme = props.context.theme
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const previewMode = () => !props.sessionID
  const live = props.sessionID ? watchRuns(props.context, () => props.sessionID!, { runs: 1, feed: 0 }) : undefined
  const [latest] = createResource(
    () => (previewMode() ? true : undefined),
    () => loadLatestWorkflow(props.context, () => disposed),
  )
  const [view, setView] = createSignal<NexusView>(props.initialView ?? "Colony")
  // null lets the canvas fit everything on screen.
  const [zoom, setZoom] = createSignal<number | null>(null)
  // The ledger has no revision of its own, so a change in what it says is the next revision.
  let revision = 0
  let last = ""
  const activeRun = () => (live ? live.runs()[0] : latest()?.run)
  const activeBlocked = () => (live ? live.blocked() : (latest()?.blocked ?? new Set<string>()))
  const activeSessionID = () => props.sessionID ?? latest()?.sessionID ?? "home-preview"
  const snapshot = createMemo(() => {
    const next = nexusSnapshot(activeRun(), revision + 1, {
      now: live ? live.now() : Date.now(),
      blocked: activeBlocked(),
    })
    const signature = JSON.stringify(next && { ...next, revision: 0 })
    if (signature !== last) {
      last = signature
      revision += 1
    }
    return next && { ...next, revision }
  })
  const size = () => ({ width: Math.max(10, dimensions().width - 4), height: Math.max(6, dimensions().height - 6) })
  // Replay walks the revisions the canvas has seen this visit; the last one is live.
  const [handle, setHandle] = createSignal<Handle>()
  const [replay, setReplay] = createSignal<number | null>(null)
  const replayBy = (by: number) => {
    const current = handle()
    if (!current) return
    const count = current.history().length
    if (count === 0) return
    const next = Math.max(0, (replay() ?? count - 1) + by)
    const index = next >= count - 1 ? null : next
    current.setReplay(index)
    setReplay(index)
  }
  const modeLabel = () => {
    if (view() === "Artifacts") return "live"
    const index = replay()
    const history = handle()?.history() ?? []
    if (index !== null) return `replay ${index + 1} of ${history.length} · revision ${history[index]?.revision}`
    if (!previewMode()) return "live"
    const record = latest()
    if (!record) return "preview"
    // Opened from Home it is a picture of the newest run, taken when the page opened; the run itself may still be going.
    const kind = snapshot()?.status === "running" ? "running now, as of opening" : "historical preview"
    return record.title ? `${kind} · ${record.title}` : kind
  }
  // What a click picked, in words, and the agent the camera follows.
  const [picked, setPicked] = createSignal<string>()
  const [follow, setFollow] = createSignal<string | null>(null)
  const [selected, setSelected] = createSignal<string>()
  const inspect = (hit: Pick<Hit, "kind" | "id">) => {
    setSelected(hit.id)
    const shown = handle()?.getSnapshot()
    if (hit.kind === "agent") {
      const agent = shown?.agents.find((item) => item.id === hit.id)
      setFollow((current) => (current === hit.id ? null : hit.id))
      return setPicked(agent ? `${agent.role} · ${agent.activity} · ${agent.state}${agent.verified ? " · verified" : ""}` : hit.id)
    }
    const node = shown?.nodes.find((item) => item.id === hit.id)
    setPicked(node ? `${node.name} · ${node.kind} · ${node.state}${node.verified ? " · verified" : ""}${node.deps.length ? ` · after ${node.deps.length}` : ""}` : hit.id)
  }

  // Editing the plan of a run that is going: the planner is told, and a removed or reassigned task is stopped.
  const editable = () => (live && activeRun()?.run.outcome === undefined ? activeRun() : undefined)
  const stepTask = (delta: number) => {
    const nodes = activeRun()?.nodes ?? []
    if (nodes.length === 0) return
    const index = nodes.findIndex((node) => node.sessionID === selected())
    const next = index === -1 ? (delta > 0 ? 0 : nodes.length - 1) : (index + delta + nodes.length) % nodes.length
    inspect({ kind: "node", id: nodes[next]!.sessionID })
  }
  const report = (error: unknown) => toast.error(error instanceof Error ? error : new Error(String(error)))
  const task = () => {
    const run = editable()
    const node = run?.nodes.find((item) => item.sessionID === selected())
    if (run && node && working(run, node)) return { run, node }
    toast.show({
      variant: "info",
      message: run ? "Pick a task that is still running (arrows or a click)" : "Only a run that is going can be changed",
    })
    return undefined
  }
  const labelOf = (node: Run["nodes"][number]) => {
    const title = props.context.data.session.get(node.sessionID)?.title
    return `${node.nodeID} (${node.template})${title ? `: ${title}` : ""}`
  }
  const addTask = async () => {
    if (!editable()) return void task()
    const text = (
      await props.context.ui.dialog.prompt({ title: "Add a task", placeholder: "What should be done?" })
    )?.trim()
    if (!text) return
    const run = editable()
    if (!run) return void task()
    await amendPlan(props.context, run, `The person added a task to the plan: ${text}`).then(
      () => toast.show({ variant: "success", message: "Task sent; the planner takes it up at its next step" }),
      report,
    )
  }
  /** The planner hears first, so that it does not take the stopped task for a failure and run it again. */
  const change = async (amendment: string, done: string) => {
    const target = task()
    if (!target) return
    await amendPlan(props.context, target.run, amendment, target.node)
      .then(() => stopNode(props.context, target.node))
      .then(() => toast.show({ variant: "success", message: done }), report)
  }
  const removeTask = async () => {
    const target = task()
    if (!target) return
    const label = labelOf(target.node)
    const sure = await props.context.ui.dialog.confirm({
      title: "Remove this task?",
      message: `${label} stops now. Work that other tasks finished is kept.`,
      label: { confirm: "Remove" },
    })
    if (!sure) return
    await change(
      `The person removed this task from the plan: ${label}. It is being stopped. Do not run it again.`,
      `Removed ${target.node.nodeID}`,
    )
  }
  const reassignTask = async () => {
    const target = task()
    if (!target) return
    const label = labelOf(target.node)
    const to = (
      await props.context.ui.dialog.prompt({
        title: `Reassign ${target.node.nodeID}`,
        description: "The current agent stops, and the planner gives the task to the one you name.",
        placeholder: "Specialist, skill or model",
      })
    )?.trim()
    if (!to) return
    await change(
      `The person reassigned this task: ${label}. Its current agent is being stopped. Give the same task to: ${to}.`,
      `Reassigning ${target.node.nodeID} to ${to}`,
    )
  }

  // Real Artifact Dependency Graph & Blackboard handoffs for Nexus V2 (`Artifacts` view).
  const [graphTick, setGraphTick] = createSignal(0)
  const [invalidOnly, setInvalidOnly] = createSignal(false)
  const [selectedArtifactID, setSelectedArtifactID] = createSignal<string | undefined>(props.focusArtifactID)

  const unsubGraph = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (
      type.startsWith("artifact.") ||
      type.startsWith("blackboard.") ||
      type.startsWith("executive.") ||
      type.startsWith("context.")
    ) {
      setGraphTick((v) => v + 1)
    }
  })
  onCleanup(() => unsubGraph())

  const activeLocation = () =>
    (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location

  const [graphData, { refetch: refetchGraph }] = createResource(
    () => (view() === "Artifacts" ? { tick: graphTick(), dir: activeLocation()?.directory } : undefined),
    async ({ dir }) => {
      const loc = dir ? { location: { directory: dir } } : {}
      const [artRes, bbRes] = await Promise.all([
        props.context.client.experimental.orchestration.artifacts({ ...loc, limit: 100 }).catch(() => undefined),
        props.context.client.experimental.orchestration.blackboard({ ...loc, limit: 100 }).catch(() => undefined),
      ])
      return buildArtifactDependencyGraph(artRes?.data?.items ?? [], bbRes?.data?.items ?? [])
    },
  )

  const visibleNodes = createMemo(() => {
    const graph = graphData()
    if (!graph) return [] as ReadonlyArray<OrchestrationArtifactItemView>
    return invalidOnly() ? graph.nodes.filter((item) => !item.valid || item.statusDetail === "outdated") : graph.nodes
  })

  createEffect(() => {
    const nodes = visibleNodes()
    if (nodes.length === 0) return
    const currentID = selectedArtifactID()
    if (!currentID || !nodes.some((n) => n.id === currentID)) {
      setSelectedArtifactID(nodes[0]!.id)
    }
  })

  const selectedArtifact = createMemo(() => {
    const id = selectedArtifactID()
    return graphData()?.nodes.find((n) => n.id === id)
  })

  const stepArtifact = (delta: number) => {
    const nodes = visibleNodes()
    if (nodes.length === 0) return
    const idx = Math.max(0, nodes.findIndex((n) => n.id === selectedArtifactID()))
    const next = nodes[(idx + delta + nodes.length) % nodes.length]!
    setSelectedArtifactID(next.id)
  }

  const requestArtifactRegen = async () => {
    const target = selectedArtifact()
    if (!target) return
    const dir = activeLocation()?.directory
    const res = await props.context.client.experimental.orchestration
      .artifactRegenerate({
        ...(dir ? { location: { directory: dir } } : {}),
        artifactID: target.id,
        reason: `Regeneration requested from Nexus dependency graph for ${target.path}`,
      })
      .catch(() => undefined)
    if (res?.data?.requested) {
      toast.show({
        variant: "info",
        message: `Regeneration requested for ${target.path} (${res.data.affectedArtifactIDs.length} artifact(s))`,
      })
      void refetchGraph()
      return
    }
    toast.show({ variant: "error", message: `Could not signal regeneration for ${target.path}` })
  }

  const botTheme = () => {
    const [r, g, b] = theme.background.action.primary.base.toInts()
    return themeNear([r, g, b])
  }
  props.context.keymap.layer(() => ({
    commands: [
      { id: "nexus.close", title: "Close the Nexus page", run: props.onClose },
      {
        id: "nexus.why",
        title: "Open /why executive inspector",
        bind: "w",
        run: () => props.context.keymap.dispatch("orchestration.why"),
      },
      {
        id: "nexus.view",
        title: "Next Nexus view",
        run: () => setView((current) => ALL_VIEWS[(ALL_VIEWS.indexOf(current) + 1) % ALL_VIEWS.length]!),
      },
      {
        id: "nexus.fit",
        title: "Fit the Nexus canvas to the screen",
        run: () => {
          setZoom(null)
          setFollow(null)
        },
      },
      { id: "nexus.replay.back", title: "Replay one revision back", run: () => replayBy(-1) },
      { id: "nexus.replay.forward", title: "Replay one revision forward", run: () => replayBy(1) },
      { id: "nexus.zoom.in", title: "Zoom the Nexus canvas in", run: () => setZoom((current) => Math.min(4, (current ?? 1) * 1.25)) },
      { id: "nexus.zoom.out", title: "Zoom the Nexus canvas out", run: () => setZoom((current) => Math.max(0.1, (current ?? 1) * 0.8)) },
    ],
  }))

  Keymap.createLayer(() => ({
    commands:
      view() === "Artifacts"
        ? [
            { bind: "escape", title: "Close Nexus", group: "Nexus", run: props.onClose },
            { bind: "v", title: "Switch Nexus view", group: "Nexus", run: () => setView(ALL_VIEWS[0]!) },
            { bind: "up", title: "Previous artifact", group: "Nexus", run: () => stepArtifact(-1) },
            { bind: "down", title: "Next artifact", group: "Nexus", run: () => stepArtifact(1) },
            { bind: "left", title: "Previous artifact", group: "Nexus", run: () => stepArtifact(-1) },
            { bind: "right", title: "Next artifact", group: "Nexus", run: () => stepArtifact(1) },
            { bind: "i", title: "Toggle invalid-only filter", group: "Nexus", run: () => setInvalidOnly((v) => !v) },
            { bind: "r", title: "Request regeneration", group: "Nexus", run: () => void requestArtifactRegen() },
          ]
        : [
            { bind: "up", title: "Previous task", group: "Nexus", run: () => stepTask(-1) },
            { bind: "down", title: "Next task", group: "Nexus", run: () => stepTask(1) },
            ...(editable()
              ? [
                  { bind: "a", title: "Add a task", group: "Nexus", run: () => void addTask() },
                  { bind: "x", title: "Remove the picked task", group: "Nexus", run: () => void removeTask() },
                  { bind: "r", title: "Reassign the picked task", group: "Nexus", run: () => void reassignTask() },
                ]
              : []),
          ],
  }))

  return (
    <box width="100%" height="100%" backgroundColor={theme.background.base} flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between" gap={2} flexShrink={0}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" flexShrink={0}>{`Nexus · ${view()} · ${modeLabel()}${follow() ? " · following" : ""}`}</text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          {view() === "Artifacts"
            ? "which file was made from which · arrows select · i out of date only · r refresh · v view · esc back"
            : `${editable() ? "↑↓ task · a add · x remove · r reassign · " : ""}[ ] replay · v view · +/- zoom · f fit · click inspect · esc back`}
        </text>
      </box>
      <Show
        when={view() !== "Artifacts"}
        fallback={
          <box flexDirection="column" gap={1} flexGrow={1}>
            <box flexDirection="row" justifyContent="space-between" alignItems="center" flexShrink={0}>
              <ButtonBar
                buttons={[
                  {
                    id: "artifacts-all",
                    label: invalidOnly() ? "Outdated" : "All",
                    variant: invalidOnly() ? "primary" : "secondary",
                    shortcut: "i",
                    onPress: () => setInvalidOnly((v) => !v),
                  },
                  {
                    id: "regen",
                    label: "Refresh",
                    shortcut: "r",
                    variant: "secondary",
                    onPress: () => void requestArtifactRegen(),
                  },
                  {
                    id: "explorer",
                    label: "Explorer",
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
                    id: "colony",
                    label: "Workflow",
                    shortcut: "v",
                    variant: "secondary",
                    onPress: () => setView("Colony"),
                  },
                ]}
              />
              <text
                fg={
                  graphData()?.synchronized
                    ? outcomeColor(theme, "success")
                    : (graphData()?.outdatedCount ?? 0) > 0
                      ? outcomeColor(theme, "warning")
                      : theme.text.muted
                }
                wrapMode="none"
              >
                {graphData()?.synchronized
                  ? "Everything is up to date"
                  : (graphData()?.outdatedCount ?? 0) > 0
                    ? `${graphData()!.outdatedCount} out of date`
                    : "No files yet"}
              </text>
            </box>

            <Show
              when={(graphData()?.tiers.length ?? 0) > 0}
              fallback={
                <box flexDirection="column" gap={1} padding={1} flexGrow={1}>
                  <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                    Nothing to connect yet
                  </text>
                  <text fg={theme.text.muted} wrapMode="word">
                    When an agent makes a file from another, such as a report from a table, the two are connected here, and the report is marked when the table changes.
                  </text>
                </box>
              }
            >
              <DependencyView
                context={props.context}
                tiers={graphData()!.tiers.map((tier) => (invalidOnly() ? tier.filter((item) => !item.valid || item.statusDetail === "outdated") : tier))}
                selected={selectedArtifact()}
                upstream={graphData()?.upstream.get(selectedArtifactID() ?? "") ?? NONE}
                downstream={graphData()?.downstream.get(selectedArtifactID() ?? "") ?? NONE}
                onSelect={setSelectedArtifactID}
              />
            </Show>
          </box>
        }
      >
        <Show
          when={snapshot()}
          fallback={
            <Show
              when={previewMode() && latest.loading}
              fallback={
                <box flexDirection="column" gap={1} paddingTop={1}>
                  <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                    {previewMode() ? "No workflow run yet" : "No orchestration run in this session yet"}
                  </text>
                  <text fg={theme.text.muted} wrapMode="word">
                    {previewMode()
                      ? "Colony, Neural, and Graph views show real orchestrated workflows once a session runs one. Start a session from Home to launch your first workflow, or press v to inspect the Artifact Dependency Graph."
                      : "A request that changes files starts an orchestrated run; its nodes appear here as they are assigned."}
                  </text>
                  <Show when={previewMode()}>
                    <ButtonBar
                      buttons={[
                        { id: "start", label: "Start a session", variant: "primary", onPress: props.onClose },
                        { id: "artifacts", label: "Artifact Graph", onPress: () => setView("Artifacts") },
                        { id: "back", label: "Back", shortcut: "esc", onPress: props.onClose },
                      ]}
                    />
                  </Show>
                </box>
              }
            >
              <text fg={theme.text.muted}>Loading latest workflow…</text>
            </Show>
          }
        >
          {(shown) => (
            <Nexus
              snapshot={shown()}
              sessionID={activeSessionID()}
              settings={{ view: view() as View, zoom: zoom(), x: null, y: null, follow: follow(), theme: botTheme(), reducedMotion: linear(), ascii: colorless || linear() }}
              width={size().width}
              height={size().height}
              onInspect={inspect}
              handle={setHandle}
              onError={(error) => toast.error(error instanceof Error ? error : new Error(String(error)))}
            />
          )}
        </Show>
        <Show when={picked()}>{(text) => <text fg={theme.text.base}>{text()}</text>}</Show>
      </Show>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "nexus",
      render: (input) => {
        const sessionID = typeof input.data?.sessionID === "string" && input.data.sessionID ? input.data.sessionID : undefined
        const initialView =
          typeof input.data?.view === "string" && ALL_VIEWS.includes(input.data.view as NexusView)
            ? (input.data.view as NexusView)
            : undefined
        const focusArtifactID =
          typeof input.data?.focusArtifactID === "string" && input.data.focusArtifactID
            ? input.data.focusArtifactID
            : undefined
        return (
          <NexusPage
            context={context}
            sessionID={sessionID}
            initialView={initialView}
            focusArtifactID={focusArtifactID}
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
          id: "nexus.open",
          title: "Open the Nexus workflow view",
          group: "Companion",
          palette: true,
          slash: { name: "nexus" },
          run() {
            const route = context.ui.router.current()
            if (route.type === "session") {
              context.ui.router.navigate({ type: "plugin", name: "nexus", data: { sessionID: route.sessionID } })
              return
            }
            context.ui.router.navigate({ type: "plugin", name: "nexus", data: { preview: true } })
          },
        },
      ],
    }))
  },
})
