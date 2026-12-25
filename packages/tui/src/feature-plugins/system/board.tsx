import type { OrchestrationFailureRecord, OrchestrationTaskView } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { HintBar } from "../../ui/hint-bar"
import { TextAttributes } from "@opentui/core"
import path from "path"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { formatStateSentence, useAccessibleTextMode } from "../../ui/accessible-text"
import { useToast } from "../../ui/toast"
import { outcomeColor, type AgentRole } from "../../ui/visual-language"
import { OrchestrationTree, watchRuns, type Run } from "../sidebar/orchestration"
import type { NodeState } from "../sidebar/orchestration-motion"
import { amendContract, amendPlan, stopNode, working } from "./run-edit"

const MAX_RUNS = 20
const MAX_FEED = 12
const HERE = "this repository"

/** The counts across the header: what ran, what is still going, how it ended, and in how many repositories. */
export function boardSummary(runs: ReadonlyArray<Run>) {
  const ended = (outcome: Run["run"]["outcome"]) => runs.filter((run) => run.run.outcome === outcome).length
  return {
    runs: runs.length,
    // A node of a run that already ended is not running, whatever its own row says.
    running: runs
      .filter((run) => run.run.outcome === undefined)
      .reduce((count, run) => count + run.nodes.filter((node) => node.outcome === undefined).length, 0),
    passed: ended("passed"),
    failed: ended("failed"),
    escalated: ended("escalated"),
    finished: ended("finished"),
    stopped: ended("stopped"),
    repositories: new Set(runs.map((run) => run.run.directory ?? HERE)).size,
  }
}

/** Runs grouped by the repository they worked in, the caller's own first, each group newest first as read. */
export function byRepository(runs: ReadonlyArray<Run>) {
  const groups = Map.groupBy(runs, (run) => run.run.directory ?? HERE)
  return [...groups]
    .toSorted((a, b) => (a[0] === HERE ? -1 : b[0] === HERE ? 1 : a[0].localeCompare(b[0])))
    .map(([key, items]) => ({ label: key === HERE ? HERE : path.basename(key), directory: key, runs: items }))
}

export function boardNodeRole(node: Run["nodes"][number]): AgentRole {
  const name = node.template.toLowerCase()
  if (name.includes("verifier") || name.includes("judge")) return "judge"
  if (name.includes("scout") || name.includes("explore") || name.includes("research")) return "scout"
  if (node.hops === 0) return "lead"
  return "builder"
}

export function formatBoardRunSentences(run: Run, blocked: ReadonlySet<string>): string[] {
  return run.nodes.map((node) => {
    const state: NodeState = blocked.has(node.sessionID)
      ? "waiting"
      : (node.outcome ?? (run.run.outcome ? "passed" : "working"))
    return formatStateSentence({
      role: boardNodeRole(node),
      state,
      detail: `${node.nodeID} (${node.template})`,
    })
  })
}

type Node = Run["nodes"][number]

/** What a contract amendment set off, as the steering answer reports it. */
export const affectedText = (count: number) =>
  count === 0 ? "no finished task is affected" : `${count} task${count === 1 ? "" : "s"} to redo`

/**
 * `§12.7`: what the Agent Manager shows for one agent — identity, skill, model, objective, dependencies, execution and
 * verification state, recovery attempts, blockers and evidence — from the run's ledger row, its Kernel task and its
 * failure records. Nothing is shown that the records do not hold.
 */
export function agentInspection(input: {
  readonly run: Run
  readonly node: Node
  readonly tasks: ReadonlyArray<OrchestrationTaskView>
  readonly failures: ReadonlyArray<OrchestrationFailureRecord>
  readonly blocked: ReadonlySet<string>
}) {
  const { run, node } = input
  // After a replan a node can have several tasks: the open one, newest first, is the one that matters now.
  const mine = input.tasks
    .filter(
      (item) =>
        item.runID === run.run.id &&
        item.nodeID === node.nodeID &&
        (item.sessionID === undefined || item.sessionID === node.sessionID),
    )
    .toSorted((a, b) => Number(b.timeUpdated) - Number(a.timeUpdated))
  const task = mine.find((item) => item.state !== "cancelled" && item.state !== "verified_completion") ?? mine[0]
  const goalOf = (taskID: string) => input.tasks.find((item) => item.taskID === taskID)?.goal ?? taskID
  const failures = input.failures.filter((item) => item.runID === run.run.id && item.nodeID === node.nodeID)
  const waiting = failures.find((item) => item.recovery?.status === "needs_you")
  // Blocks (a permission or safety question) are keyed by the session that asked.
  const state = input.blocked.has(node.sessionID)
    ? "waiting"
    : node.outcome
      ? node.outcome
      : task
        ? task.state.replaceAll("_", " ")
        : run.run.outcome
          ? "ended with the run"
          : "working"
  const verification = (() => {
    if (task?.state === "verified_completion") return `verified (${task.evidenceIDs.length} evidence)`
    if (task?.state === "verifying")
      return `being verified by ${node.verifierSessionIDs.length || "the harness's"} verifier${node.verifierSessionIDs.length === 1 ? "" : "s"}`
    if (node.verifierSessionIDs.length > 0)
      return `${node.verifierSessionIDs.length} verifier session${node.verifierSessionIDs.length === 1 ? "" : "s"}`
    if (run.run.route === "direct") return "a subagent: nobody verified it"
    return node.outcome === "passed" ? "passed its checks" : "not verified yet"
  })()
  return {
    identity: `${node.template} · ${node.nodeID}${node.hops === 0 ? " (lead)" : ""}`,
    session: node.sessionID,
    skill: node.skill ?? "none assigned",
    model: node.model ?? "the session's model",
    objective: task?.goal ?? (run.run.route === "direct" ? node.nodeID : node.summary) ?? run.run.mission,
    dependencies: (task?.dependencies ?? []).map(goalOf),
    state,
    verification,
    attempts: Math.max(node.attempts ?? 1, task?.attempt ?? 1),
    recovery: node.recovery
      ? `attempt ${node.recovery.attempt}: ${node.recovery.strategy} — ${node.recovery.reason}`
      : undefined,
    failed: failures.map(
      (item) =>
        `${item.kind.replaceAll("_", " ")}: ${item.symptoms[0] ?? ""}${item.attemptedStrategy ? ` → ${item.attemptedStrategy.replaceAll("_", " ")}` : ""}`,
    ),
    blockers: [
      ...(input.blocked.has(node.sessionID) ? ["waiting for your answer to a blocked action (see Needs-You)"] : []),
      ...(waiting?.recovery ? [`needs you: ${waiting.recovery.reason}`] : []),
      ...failures.flatMap((item) =>
        (item.recovery?.unknown ?? []).map((key) => `external operation ${key} has an unknown outcome`),
      ),
    ],
    evidence: task?.evidenceIDs ?? [],
    signoffs: (run.signoffs ?? []).flatMap((item) =>
      item.nodeID === node.nodeID ? [`${item.gate.replaceAll("_", " ")} ${item.decision} ${new Date(item.timeCreated).toLocaleString()}`] : [],
    ),
    workOrders: run.workOrders.flatMap((item) =>
      item.sessionID === node.sessionID ? [`${item.title}: ${[...item.safety, ...item.steps].join(" → ")}`] : [],
    ),
    taskID: task?.taskID,
    cancellable: working(run, node),
  }
}

/** Every agent of the board's runs in reading order: runs as listed, nodes as the ledger started them. */
export const boardAgents = (runs: ReadonlyArray<Run>) => runs.flatMap((run) => run.nodes.map((node) => ({ run, node })))

export function BoardPage(props: {
  context: Plugin.Context
  sessionID: string
  plainText?: boolean
  onClose: () => void
}) {
  const theme = props.context.theme
  const plain = () => props.plainText ?? false
  const live = watchRuns(props.context, () => props.sessionID, { runs: MAX_RUNS, feed: MAX_FEED })
  const summary = () => boardSummary(live.runs())
  // The plugin's own toasts, looked up only when an action reports: the board also renders without the app around it.
  const toast = {
    show: (input: Parameters<Plugin.Context["ui"]["toast"]["show"]>[0]) => props.context.ui.toast.show(input),
  }
  const agents = createMemo(() => boardAgents(live.runs()))
  const [selected, setSelected] = createSignal(0)
  const [inspecting, setInspecting] = createSignal(false)
  const [steering, setSteering] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [armed, setArmed] = createSignal<string>()
  createEffect(() => {
    if (selected() >= agents().length) setSelected(Math.max(0, agents().length - 1))
  })
  const current = () => agents()[selected()]
  const api = () => props.context.client.experimental.orchestration
  const directory = () => props.context.data.session.get(props.sessionID)?.location?.directory ?? ""
  // The board's own motion ticks often; the inspector reads the selected run's records again only once things settle.
  const [settled, setSettled] = createSignal(0)
  let settle: ReturnType<typeof setTimeout> | undefined
  createEffect(() => {
    void live.tick()
    if (settle) clearTimeout(settle)
    settle = setTimeout(() => setSettled((value) => value + 1), 1000)
  })
  onCleanup(() => {
    if (settle) clearTimeout(settle)
  })
  const [records] = createResource(
    () => (inspecting() && current() ? `${current()!.run.run.id}\u0000${directory()}\u0000${settled()}` : undefined),
    async (key) => {
      const [runID = "", dir = ""] = key.split("\u0000")
      const loc = dir ? { location: { directory: dir } } : {}
      const [tasks, failures] = await Promise.all([
        api()
          .tasks({ ...loc, runID })
          .then(
            (result) => result.data,
            () => [],
          ),
        api()
          .recovery({ ...loc, runID })
          .then(
            (result) => result.data,
            () => [],
          ),
      ])
      return {
        tasks: tasks as ReadonlyArray<OrchestrationTaskView>,
        failures: failures as ReadonlyArray<OrchestrationFailureRecord>,
      }
    },
  )
  const inspection = () => {
    const item = current()
    if (!item) return undefined
    return agentInspection({
      run: item.run,
      node: item.node,
      tasks: records.latest?.tasks ?? [],
      failures: records.latest?.failures ?? [],
      blocked: live.blocked(),
    })
  }
  const failed = (error: unknown) => String((error as { message?: string }).message ?? error)
  /** Authorized steering: an amendment to the run's contract, which re-plans the agent's task. */
  const steer = async (text: string) => {
    const item = current()
    if (!item) return
    if (item.run.run.route === "direct")
      return void (await amendPlan(props.context, item.run, text, item.node).then(
        () => toast.show({ message: `Sent to ${item.node.nodeID}; it follows at its next step`, variant: "success" }),
        (error) => toast.show({ message: `Not sent: ${failed(error)}`, variant: "error" }),
      ))
    await amendContract(props.context, item.run, `For ${item.node.nodeID} (${item.node.template}): ${text}`).then(
      (result) =>
        toast.show({
          message: `Sent as contract revision ${result.revision}; ${affectedText(result.impact.affectedTasks.length)}`,
          variant: "success",
        }),
      (error) => toast.show({ message: `Not applied: ${failed(error)}`, variant: "error" }),
    )
  }
  const cancel = async () => {
    const item = current()
    if (!item || !working(item.run, item.node))
      return toast.show({ message: "This agent is not working, so there is nothing to cancel", variant: "info" })
    const label = `${item.node.nodeID} (${item.node.template})`
    if (armed() !== item.node.sessionID) {
      setArmed(item.node.sessionID)
      return toast.show({
        message: `Press c again to cancel ${label}; verified work elsewhere is kept`,
        variant: "warning",
      })
    }
    setArmed(undefined)
    await stopNode(props.context, item.node).then(
      () => toast.show({ message: `Cancelled ${label}`, variant: "success" }),
      (error) => toast.show({ message: `Not cancelled: ${failed(error)}`, variant: "error" }),
    )
  }
  const move = (delta: number) => {
    setArmed(undefined)
    setSelected((value) => Math.min(Math.max(0, agents().length - 1), Math.max(0, value + delta)))
  }
  props.context.keymap.layer(() => ({
    commands: [
      {
        bind: "escape",
        title: "back",
        run: () => {
          if (steering()) return setSteering(false)
          if (inspecting()) return setInspecting(false)
          props.onClose()
        },
      },
      ...(steering() || agents().length === 0
        ? []
        : [
            { bind: "j", title: "next agent", run: () => move(1) },
            { bind: "down", title: "next agent", run: () => move(1) },
            { bind: "k", title: "previous agent", run: () => move(-1) },
            { bind: "up", title: "previous agent", run: () => move(-1) },
            { bind: "return", title: "inspect the agent", run: () => setInspecting((value) => !value) },
            {
              bind: "s",
              title: "steer the agent's task",
              run: () => {
                setInspecting(true)
                setDraft("")
                setSteering(true)
              },
            },
            {
              bind: "c",
              title: "cancel the agent's task (twice)",
              run: () => (inspecting() ? void cancel() : setInspecting(true)),
            },
          ]),
    ],
  }))
  // Counts that report outcomes use the feedback roles; the rest are plain labels.
  const tiles = () => [
    { value: summary().runs, label: summary().runs === 1 ? "run" : "runs", fg: theme.text.base },
    {
      value: summary().running,
      label: "running",
      fg: summary().running > 0 ? outcomeColor(theme, "info") : theme.text.muted,
    },
    { value: summary().passed, label: "passed", fg: outcomeColor(theme, "success") },
    // Subagents end without a verdict, so they are counted apart from what a verifier passed.
    ...(summary().finished > 0 ? [{ value: summary().finished, label: "finished", fg: theme.text.base }] : []),
    ...(summary().stopped > 0 ? [{ value: summary().stopped, label: "stopped", fg: theme.text.base }] : []),
    {
      value: summary().failed,
      label: "failed",
      fg: summary().failed > 0 ? outcomeColor(theme, "error") : theme.text.muted,
    },
    {
      value: summary().escalated,
      label: "escalated",
      fg: summary().escalated > 0 ? outcomeColor(theme, "warning") : theme.text.muted,
    },
    {
      value: summary().repositories,
      label: summary().repositories === 1 ? "repository" : "repositories",
      fg: theme.text.base,
    },
  ]
  return (
    <box
      width="100%"
      height="100%"
      backgroundColor={theme.background.base}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          Orchestration board
        </text>
        <text fg={theme.text.muted}>esc back</text>
      </box>
      <box flexDirection="row" gap={3} paddingTop={1} paddingBottom={1} flexShrink={0} flexWrap="wrap">
        <For each={tiles()}>
          {(tile) => (
            <text fg={theme.text.muted} wrapMode="none">
              <span style={{ fg: tile.fg }}>
                <b>{tile.value}</b>
              </span>{" "}
              {tile.label}
            </text>
          )}
        </For>
      </box>
      <scrollbox flexGrow={1}>
        <Show
          when={live.runs().length > 0}
          fallback={
            <text fg={theme.text.muted}>
              No agents have worked in this session yet. Subagents and orchestration runs show here as they start. Work that
              needs several specialists, or that you ask to be certain, starts a run; small changes are made directly.
              /exec-mode picks the mode yourself.
            </text>
          }
        >
          <For each={byRepository(live.runs())}>
            {(group) => (
              <box paddingBottom={1}>
                <Show
                  when={!plain()}
                  fallback={
                    <box flexDirection="column">
                      <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                        {group.label}
                      </text>
                      <For each={group.runs.flatMap((run) => formatBoardRunSentences(run, live.blocked()))}>
                        {(line) => (
                          <text fg={theme.text.base} wrapMode="word">
                            {line}
                          </text>
                        )}
                      </For>
                    </box>
                  }
                >
                  <OrchestrationTree
                    theme={theme}
                    title={group.label}
                    runs={group.runs}
                    now={live.now()}
                    tick={live.tick()}
                    blocked={live.blocked()}
                  />
                </Show>
                <Show when={group.directory !== HERE}>
                  <text fg={theme.text.muted} wrapMode="none" truncate>
                    {group.directory}
                  </text>
                </Show>
              </box>
            )}
          </For>
          <Show when={live.feed().length > 0}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              Activity
            </text>
            <For each={live.feed()}>
              {(line) => (
                <text fg={theme.text.muted} wrapMode="none" truncate>
                  · {line}
                </text>
              )}
            </For>
          </Show>
        </Show>
      </scrollbox>
      <Show when={agents().length > 0}>
        <box flexShrink={0} paddingTop={1}>
          <HintBar theme={theme} text={`${current() ? `▸ ${current()!.node.nodeID} (${current()!.node.template}) · ` : ""}j/k agent · enter inspect · s steer · c cancel · esc back`} />
        </box>
      </Show>
      <Show when={inspecting() && inspection()}>
        <box flexShrink={0} border borderColor={theme.border.base} paddingLeft={1} paddingRight={1} maxHeight="50%">
          <scrollbox flexGrow={1}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              {inspection()!.identity}
            </text>
            <text fg={theme.text.muted}>
              skill {inspection()!.skill} · model {inspection()!.model} · attempt {inspection()!.attempts}
            </text>
            <text fg={theme.text.base}>{inspection()!.objective}</text>
            <text fg={theme.text.muted}>
              state {inspection()!.state} · {inspection()!.verification} · {inspection()!.evidence.length} evidence
            </text>
            <Show when={inspection()!.dependencies.length > 0}>
              <text fg={theme.text.muted}>depends on: {inspection()!.dependencies.join("; ")}</text>
            </Show>
            <Show when={inspection()!.recovery}>
              <text fg={outcomeColor(theme, "warning")}>recovery {inspection()!.recovery}</text>
            </Show>
            <For each={inspection()!.signoffs}>{(line) => <text fg={theme.text.muted}>sign-off: {line}</text>}</For>
            <For each={inspection()!.workOrders}>{(line) => <text fg={theme.text.muted}>work order: {line}</text>}</For>
            <For each={inspection()!.failed}>
              {(line) => <text fg={outcomeColor(theme, "error")}>failed: {line}</text>}
            </For>
            <For each={inspection()!.blockers}>
              {(line) => <text fg={outcomeColor(theme, "warning")}>blocked: {line}</text>}
            </For>
          </scrollbox>
        </box>
      </Show>
      <Show when={steering()}>
        <box flexShrink={0} border borderColor={theme.border.base} paddingLeft={1} paddingRight={1}>
          <text fg={theme.text.muted}>
            Steer {current()?.node.nodeID}: what should change?{current()?.run.run.route === "direct" ? "" : " (sent as a contract amendment)"}
          </text>
          <input
            focused
            value={draft()}
            onInput={(value: string) => setDraft(value)}
            onSubmit={() => {
              const text = draft().trim()
              if (!text) return
              setSteering(false)
              setDraft("")
              void steer(text)
            }}
          />
        </box>
      </Show>
    </box>
  )
}

function Commands(props: { context: Plugin.Context; open: (sessionID: string) => void }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "orchestration.board",
        title: "Orchestration board",
        group: "System",
        slash: { name: "board" },
        palette: true,
        run() {
          const current = props.context.ui.router.current()
          if (current.type === "plugin" && current.name === "board") return
          if (current.type !== "session") return toast.error(new Error("Open a session to see its orchestration board"))
          props.open(current.sessionID)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id: "opencode.orchestration-board",
  setup(context) {
    const [session, setSession] = createSignal("")
    context.ui.router.register({
      name: "board",
      render: () => {
        const plain = useAccessibleTextMode()
        return (
          <BoardPage
            context={context}
            sessionID={session()}
            plainText={plain()}
            onClose={() => context.ui.router.navigate({ type: "session", sessionID: session() })}
          />
        )
      },
    })
    context.ui.slot({
      append: "app",
      render: () => (
        <Commands
          context={context}
          open={(sessionID) => {
            setSession(sessionID)
            context.ui.dialog.clear()
            context.ui.router.navigate({ type: "plugin", name: "board" })
          }}
        />
      ),
    })
  },
})
