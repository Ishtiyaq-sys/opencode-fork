import { Plugin } from "@opencode/plugin/tui"
import path from "path"
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js"
import { formatStateSentence, useAccessibleTextMode } from "../../ui/accessible-text"
import type { AgentRole } from "../../ui/visual-language"
import { changes, checking, glyph, MOTION_EVENTS, nodeState, WORDS, type NodeState } from "./orchestration-motion"

function roleOf(run: Run, node: Run["nodes"][number]): AgentRole {
  if (checking(run, node)) return "judge"
  const template = node.template.toLowerCase()
  if (template.includes("scout") || template.includes("explore") || template.includes("research")) return "scout"
  if (node.hops === 0) return "lead"
  return "builder"
}

type Runs = Awaited<ReturnType<Plugin.Context["client"]["experimental"]["orchestration"]["runs"]>>["data"]
export type Run = Runs[number]

/** `42s`, `3m05s`, `1h02m`: how long a node has been running. */
export const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, "0")}s`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`
}

/**
 * One run of the live tree: route and outcome, then its nodes indented by delegation hop. The occupation id never shrinks:
 * it is what names the specialist, so in a narrow sidebar the template and tier label gives way instead.
 */
export function OrchestrationTree(props: {
  theme: Plugin.Context["theme"]
  runs: ReadonlyArray<Run>
  /** Collapsed shows the header and a count of what is still running. Defaults to open. */
  open?: boolean
  onToggle?: () => void
  /** The current time, for running nodes' elapsed time; without it none is shown. */
  now?: number
  /** Animation frame counter. With it and `now`, each node's bullet moves by what it is doing; without, it is a plain dot. */
  tick?: number
  /** Sessions with a call waiting for a person: their nodes show as waiting. */
  blocked?: ReadonlySet<string>
  /** The latest changes in the ledger, newest last, shown under the runs. */
  feed?: ReadonlyArray<string>
  /** The header text. Defaults to "Orchestration". */
  title?: string
  /** Accessible plain-sentence mode (`U15`), follows Disable animations. */
  plainText?: boolean
}) {
  const theme = props.theme
  const open = () => props.open ?? true
  const running = () =>
    props.runs.reduce((count, run) => count + run.nodes.filter((node) => node.outcome === undefined).length, 0)
  // Outcomes are status feedback; tier and template are labels, so they stay muted.
  const color = (outcome: Run["run"]["outcome"]) => {
    if (outcome === "finished") return theme.text.base
    if (outcome === "passed") return theme.text.feedback.success.base
    if (outcome === "failed") return theme.text.feedback.error.base
    if (outcome === "escalated") return theme.text.feedback.warning.base
    return theme.text.muted
  }
  const state = (node: Run["nodes"][number]) =>
    props.now === undefined ? undefined : nodeState(node, props.now, props.blocked)
  const stateColor = (value: NodeState | undefined, outcome: Run["run"]["outcome"]) =>
    value === "waiting" ? theme.text.feedback.warning.base : value && !outcome ? theme.text.base : color(outcome)
  return (
    <Show when={props.runs.length > 0}>
      <box>
        <box flexDirection="row" gap={1} onMouseDown={() => props.onToggle?.()}>
          <Show when={props.onToggle}>
            <text fg={theme.text.base}>{open() ? "▼" : "▶"}</text>
          </Show>
          <text fg={theme.text.base}>
            <b>{props.title ?? "Orchestration"}</b>
            <Show when={!open()}>
              <span style={{ fg: theme.text.muted }}>
                {" "}
                (
                {running() > 0
                  ? `${running()} running`
                  : `${props.runs.length} run${props.runs.length === 1 ? "" : "s"}`}
                )
              </span>
            </Show>
          </text>
        </box>
        <Show when={open()}>
          <For each={props.runs}>
            {(run) => (
              <box>
                <text fg={color(run.run.outcome)} wrapMode="none" truncate>
                  {run.run.route === "direct" ? "subagents" : run.run.route} · {run.run.outcome ?? "running"}
                  {run.run.reason && run.run.reason !== "completed" ? ` (${run.run.reason})` : ""}
                  <Show when={run.run.directory}>
                    {(directory) => <span style={{ fg: theme.text.muted }}> · in {path.basename(directory())}</span>}
                  </Show>
                </text>
                <text fg={theme.text.muted} wrapMode="none" truncate>
                  {run.run.mission}
                </text>
                <For each={run.nodes}>
                  {(node) => (
                    <Show
                      when={props.plainText}
                      fallback={
                        <box flexDirection="row" gap={1} minWidth={0} paddingLeft={node.hops * 2}>
                          <text flexShrink={0} fg={stateColor(state(node), node.outcome)}>
                            {props.tick === undefined ? "•" : glyph(state(node) ?? "working", props.tick)}
                          </text>
                          <text fg={theme.text.base} wrapMode="none" flexShrink={0}>
                            {node.nodeID}
                          </text>
                          <text fg={theme.text.muted} wrapMode="none" truncate flexGrow={1} flexShrink={1} minWidth={0}>
                            {node.outcome === undefined && checking(run, node)
                              ? `verifies ${checking(run, node)}`
                              : `${run.run.route === "direct" ? (node.outcome === undefined ? "working" : (node.summary ?? WORDS[node.outcome])) : `${node.template} ${node.tier}`}${node.skill ? ` · ${node.skill}` : ""}`}
                            {node.outcome === undefined && node.recovery ? ` · recovering (${node.recovery.strategy})` : ""}
                            {node.outcome === undefined && props.now !== undefined
                              ? ` · ${elapsed(props.now - node.timeCreated)}`
                              : ""}
                            {state(node) === "waiting" || state(node) === "handoff" ? ` · ${WORDS[state(node)!]}` : ""}
                            {(node.attempts ?? 1) > 1 ? ` ×${node.attempts}` : ""}
                            {node.verifierSessionIDs.length > 0 ? ` · ${node.verifierSessionIDs.length} verified` : ""}
                          </text>
                          <Show when={node.tainted}>
                            <text fg={theme.text.feedback.warning.base} wrapMode="none" flexShrink={0}>
                              tainted
                            </text>
                          </Show>
                        </box>
                      }
                    >
                      <text fg={stateColor(state(node), node.outcome)} wrapMode="word" paddingLeft={node.hops * 2}>
                        {formatStateSentence({
                          role: roleOf(run, node),
                          state: state(node) ?? (node.outcome ?? "working"),
                          detail: node.nodeID,
                        })}
                      </text>
                    </Show>
                  )}
                </For>
              </box>
            )}
          </For>
          <For each={props.feed ?? []}>
            {(line) => (
              <text fg={theme.text.muted} wrapMode="none" truncate>
                · {line}
              </text>
            )}
          </For>
        </Show>
      </box>
    </Show>
  )
}

const MAX_RUNS = 3
/** Recent changes kept under the tree; older ones scroll off. */
const MAX_FEED = 4

/** One read of a session's newest runs and of the sessions waiting for a person. */
export const readRuns = (context: Plugin.Context, sessionID: string, limit: number) => {
  const location = context.data.session.get(sessionID)?.location
  const client = context.client.experimental
  return Promise.all([
    client.orchestration.runs({ sessionID, ...(location ? { location } : {}) }),
    // A failed block read only loses the "waiting for you" state, never the tree.
    client.block.list({ open: "true" }).catch(() => []),
  ]).then(([response, blocks]) => ({
    runs: response.data.slice(0, limit),
    blocked: new Set(blocks.map((block) => block.sessionID)) as ReadonlySet<string>,
  }))
}

/**
 * A session's runs kept live: read again when the session or one of its nodes changes, or the server reconnects, with a
 * clock for elapsed time and motion that stops with the run. The ledger events are not public, but every node is a child
 * session, so its start, tool calls and end are what tell the tree to read again.
 */
export function watchRuns(context: Plugin.Context, sessionID: () => string, limits: { runs: number; feed: number }) {
  const [runs, setRuns] = createSignal<ReadonlyArray<Run>>([])
  const [now, setNow] = createSignal(Date.now())
  const [tick, setTick] = createSignal(0)
  const [blocked, setBlocked] = createSignal<ReadonlySet<string>>(new Set())
  const [feed, setFeed] = createSignal<ReadonlyArray<string>>([])
  // What the last read returned; undefined until the first read, which is only a baseline.
  let previous: ReadonlyArray<Run> | undefined
  // One read at a time; events that arrive during a read ask for one more afterwards, so a burst is a single extra read.
  let reading = false
  let again = false
  const load = () => {
    if (reading) {
      again = true
      return
    }
    reading = true
    void readRuns(context, sessionID(), limits.runs)
      .then((next) => {
        setFeed((lines) => [...lines, ...changes(previous, next.runs)].slice(-limits.feed))
        previous = next.runs
        setRuns(next.runs)
        setNow(Date.now())
        setBlocked(next.blocked)
      })
      .catch(() => setRuns([]))
      .finally(() => {
        reading = false
        if (!again) return
        again = false
        load()
      })
  }
  const ours = (event: { readonly data: { readonly sessionID?: string } }) => event.data.sessionID === sessionID()
  // This session and the sessions of the nodes (and verifiers) its runs have started so far.
  const family = () =>
    new Set([sessionID(), ...runs().flatMap((item) => item.nodes.flatMap((node) => [node.sessionID, ...node.verifierSessionIDs]))])
  const related = (id: string | undefined) => id !== undefined && family().has(id)
  onCleanup(context.data.on("session.execution.succeeded", (event) => related(event.data.sessionID) && load()))
  // A subagent's own run is what its start, cancel and end change: it writes no ledger event.
  onCleanup(context.data.on("session.execution.started", (event) => related(event.data.sessionID) && load()))
  onCleanup(context.data.on("session.execution.interrupted", (event) => related(event.data.sessionID) && load()))
  onCleanup(context.data.on("session.execution.failed", (event) => related(event.data.sessionID) && load()))
  // A node starting is a child session of the caller or of an earlier node.
  onCleanup(context.data.on("session.created", (event) => related(event.data.parentID) && load()))
  onCleanup(context.data.on("server.connected", () => load()))
  // The ledger's own events read again whether or not a run is known yet: automatic dispatch starts a run without an
  // orchestration_run call this session could have seen.
  const known = (runID: string) => runs().some((item) => item.run.id === runID)
  onCleanup(context.data.on("orchestration.run.started", (event) => event.data.callerSessionID === sessionID() && load()))
  onCleanup(context.data.on("orchestration.node.started", (event) => (related(event.data.parentSessionID) || known(event.data.runID)) && load()))
  onCleanup(context.data.on("orchestration.node.ended", (event) => (related(event.data.sessionID) || known(event.data.runID)) && load()))
  onCleanup(context.data.on("orchestration.run.ended", (event) => known(event.data.runID) && load()))
  // A recovery changes the node's attempts and strategy, which the tree and the Nexus recovery branch show.
  onCleanup(context.data.on("orchestration.node.recovered", (event) => known(event.data.runID) && load()))
  // orchestration_run calls of this session that have started and not finished. The run itself reaches the ledger only
  // after the call starts, and the session settles only when the run ends, so the open call is what starts live reads.
  const [calls, setCalls] = createSignal<ReadonlySet<string>>(new Set())
  const settle = (id: string) => {
    setCalls((current) => (current.has(id) ? new Set([...current].filter((item) => item !== id)) : current))
    load()
  }
  onCleanup(
    context.data.on("session.tool.input.started", (event) => {
      if (!ours(event) || event.data.name !== "orchestration_run") return
      setCalls((current) => new Set([...current, event.data.id]))
      load()
    }),
  )
  // A node's tool calls are where it reads untrusted content or is promoted, so they read again too.
  onCleanup(context.data.on("session.tool.success", (event) => (ours(event) ? settle(event.data.id) : related(event.data.sessionID) && load())))
  onCleanup(context.data.on("session.tool.failed", (event) => ours(event) && settle(event.data.id)))
  createEffect(
    on(sessionID, () => {
      setCalls(new Set<string>())
      load()
    }),
  )
  // Drive motion and elapsed updates from orchestration.* and harness.* events (U3), not timers. Idle means still.
  const isActive = () => calls().size > 0 || runs().some((run) => run.run.outcome === undefined)
  createEffect(() => {
    if (!isActive()) {
      setTick(0)
      return
    }
    const stops = MOTION_EVENTS.map((type) =>
      context.data.on(type as never, () => {
        setNow(Date.now())
        setTick((value) => value + 1)
      }),
    )
    onCleanup(() => {
      for (const stop of stops) stop()
    })
  })
  return { runs, now, tick, blocked, feed }
}

/** Loads the session's runs from the ledger and reloads them when the session's execution settles or reconnects. */
export function SidebarOrchestration(props: { context: Plugin.Context; sessionID: string }) {
  const [view, updateView] = props.context.storage.store("view", { initial: { open: true } })
  const plainText = useAccessibleTextMode()
  const live = watchRuns(props.context, () => props.sessionID, { runs: MAX_RUNS, feed: MAX_FEED })
  return (
    <OrchestrationTree
      theme={props.context.theme}
      runs={live.runs()}
      open={view.open}
      now={live.now()}
      tick={plainText() ? undefined : live.tick()}
      blocked={live.blocked()}
      feed={live.feed()}
      plainText={plainText()}
      onToggle={() =>
        void updateView((draft) => {
          draft.open = !draft.open
        }).catch((error) => console.error("Failed to persist orchestration sidebar state", error))
      }
    />
  )
}

export default Plugin.define({
  id: "opencode.sidebar.orchestration",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarOrchestration context={context} sessionID={props.sessionID} />,
    })
  },
})
