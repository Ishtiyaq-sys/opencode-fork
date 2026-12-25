import type {
  OrchestrationFailureRecord,
  OrchestrationManifest,
  OrchestrationRecoveryHistory,
  OrchestrationRecoveryInsight,
  OrchestrationTaskView,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { affectedText } from "./board"
import { stopNode, working } from "./run-edit"

const id = "opencode.recovery"

/** Steering and cancelling act for the person; the server accepts them only from the person's interface. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

const words = (value: string) => value.replaceAll("_", " ")

/**
 * `§5.6`: what the Recovery view says about one failure, from its typed record, the task it belongs to and the node's
 * latest recovery step — so the person sees the state, the error, the cause and what is being done, without the log.
 */
export const recoveryFacts = (input: {
  readonly failure: OrchestrationFailureRecord
  readonly task?: OrchestrationTaskView
  readonly node?: OrchestrationManifest["nodes"][number]
}) => {
  const { failure, task, node } = input
  const recovery = failure.recovery
  const action = (() => {
    if (recovery?.status === "needs_you") return `waiting for you: ${recovery.reason}`
    if (recovery?.status === "reallocated") return `reallocated to another specialist: ${recovery.reason}`
    if (recovery?.status === "irrecoverable")
      return `stopped${recovery.breaker ? " (circuit breaker)" : ""}: ${recovery.reason}`
    if (recovery?.status === "recovered") return `recovered: ${recovery.reason}`
    if (node?.recovery)
      return `attempt ${node.recovery.attempt + 1} with a ${node.recovery.strategy} strategy: ${node.recovery.reason}`
    if (failure.attemptedStrategy) return `trying ${words(failure.attemptedStrategy)}`
    return "being diagnosed"
  })()
  const strategies = [
    ...failure.retryHistory.flatMap((attempt) =>
      attempt.strategy ? [`attempt ${attempt.attempt}: ${words(attempt.strategy)} after ${words(attempt.kind)}`] : [],
    ),
    ...(failure.attemptedStrategy ? [`now: ${words(failure.attemptedStrategy)}`] : []),
  ]
  const authorization = [
    ...(recovery?.status === "needs_you" ? [recovery.reason] : []),
    ...(recovery?.unknown ?? []).map(
      (key) => `external operation ${key} has an unknown outcome: it is not repeated until you resolve it`,
    ),
  ]
  return {
    title: task?.goal ?? node?.summary ?? failure.nodeID ?? failure.runID,
    state: task ? words(task.state) : node?.outcome ? node.outcome : "unknown",
    error: failure.symptoms,
    kind: `${words(failure.kind)} (${words(failure.failureClass)})`,
    cause: failure.cause
      ? `${failure.cause.status === "confirmed" ? "confirmed" : "suspected"} (${Math.round(failure.cause.confidence * 100)}%): ${failure.cause.summary}`
      : "not diagnosed yet",
    evidence: [...failure.evidenceIDs, ...failure.evidenceRefs],
    attempts: failure.retryHistory.length + 1,
    strategies,
    preserved: recovery?.preserved ?? [],
    invalidated: recovery?.invalidated ?? [],
    action,
    authorization,
    settled:
      recovery?.status === "recovered" ||
      recovery?.status === "irrecoverable" ||
      task?.state === "cancelled" ||
      task?.state === "verified_completion",
    who: [
      failure.agent,
      failure.skill ? `skill ${failure.skill}` : undefined,
      failure.model ? `model ${failure.model}` : undefined,
    ]
      .filter((item) => item !== undefined)
      .join(" · "),
  }
}

export function RecoveryPage(props: {
  context: Plugin.Context
  sessionID?: string
  history?: boolean
  onClose: () => void
}) {
  const theme = props.context.theme
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const [history, setHistory] = createSignal(props.history ?? !props.sessionID)
  const [selected, setSelected] = createSignal(0)
  const [expanded, setExpanded] = createSignal(false)
  const [mode, setMode] = createSignal<"browse" | "replan">("browse")
  const [draft, setDraft] = createSignal("")
  const [armed, setArmed] = createSignal<string>()
  const [tick, setTick] = createSignal(0)
  const location = () => {
    const dir =
      (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined)?.directory ??
      props.context.location?.directory
    return dir ? { location: { directory: dir } } : {}
  }
  const api = () => props.context.client.experimental.orchestration
  let pending: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (!(type.startsWith("orchestration.") || type === "server.connected") || mode() !== "browse") return
    if (pending) clearTimeout(pending)
    pending = setTimeout(() => {
      pending = undefined
      setTick((value) => value + 1)
    }, 1000)
  })
  onCleanup(() => {
    unsubscribe()
    if (pending) clearTimeout(pending)
  })

  const directory = () =>
    (location() as { readonly location?: { readonly directory: string } }).location?.directory ?? ""
  /** One read per refresh: the session's runs, then each run's failure records and Kernel tasks. */
  const [session] = createResource(
    () => (props.sessionID ? `${props.sessionID}\u0000${directory()}\u0000${tick()}` : undefined),
    async (key) => {
      const [sessionID = "", dir = ""] = key.split("\u0000")
      const loc = dir ? { location: { directory: dir } } : {}
      const manifests = ((
        await api()
          .runs({ ...loc, sessionID })
          .catch(() => undefined)
      )?.data ?? []) as ReadonlyArray<OrchestrationManifest>
      const perRun = await Promise.all(
        manifests.map((item) =>
          Promise.all([
            api()
              .recovery({ ...loc, runID: item.run.id })
              .then(
                (result) => result.data,
                () => [],
              ),
            api()
              .tasks({ ...loc, runID: item.run.id })
              .then(
                (result) => result.data,
                () => [],
              ),
          ]),
        ),
      )
      return {
        runs: manifests,
        failures: perRun.flatMap((item) => item[0]) as ReadonlyArray<OrchestrationFailureRecord>,
        tasks: perRun.flatMap((item) => item[1]) as ReadonlyArray<OrchestrationTaskView>,
      }
    },
  )
  const runs = () => session.latest?.runs
  const failures = () => session.latest?.failures
  const tasks = () => session.latest?.tasks
  const [recent] = createResource(
    () => (history() ? { tick: tick(), loc: location() } : undefined),
    async ({ loc }) =>
      (
        await api()
          .recoveryHistory({ ...loc, limit: 50 })
          .catch(() => undefined)
      )?.data as OrchestrationRecoveryHistory | undefined,
  )

  const items = createMemo(() =>
    (history() ? (recent()?.failures ?? []) : (failures() ?? [])).toSorted((a, b) => b.timestamp - a.timestamp),
  )
  createEffect(() => {
    if (selected() >= items().length) setSelected(Math.max(0, items().length - 1))
  })
  const failure = () => items()[selected()]
  const task = () => tasks()?.find((item) => item.taskID === failure()?.taskID)
  const node = () =>
    (runs() ?? [])
      .flatMap((item) => item.nodes)
      .find(
        (item) =>
          item.runID === failure()?.runID &&
          item.nodeID === failure()?.nodeID &&
          item.sessionID === (failure()?.sessionID ?? item.sessionID),
      )
  const facts = () => (failure() ? recoveryFacts({ failure: failure()!, task: task(), node: node() }) : undefined)
  const [insight] = createResource(
    () => (failure() && !history() ? { runID: failure()!.runID, loc: location(), tick: tick() } : undefined),
    async ({ runID, loc }) =>
      (
        await api()
          .recoveryInsight({ ...loc, runID })
          .catch(() => undefined)
      )?.data as OrchestrationRecoveryInsight | undefined,
  )
  createEffect(() => {
    void selected()
    void history()
    setArmed(undefined)
    setExpanded(false)
  })

  const report = (message: string, ok: boolean) => toast.show({ message, variant: ok ? "success" : "error" })
  const failed = (error: unknown) => String((error as { message?: string }).message ?? error)
  /** Retry and replan go through contract steering: the run re-plans the affected task from the amended contract. */
  const steer = async (amendment: string) => {
    const current = failure()
    if (!current || !props.sessionID) return report("Open the recovery view from the session the run belongs to", false)
    const why = (
      await props.context.client.experimental.orchestration
        .why({ ...location(), sessionID: props.sessionID, runID: current.runID })
        .catch(() => undefined)
    )?.data
    if (!why) return report("This run has no contract to steer (it may have finished)", false)
    const result = await api()
      .steer(
        { ...location(), sessionID: props.sessionID, runID: current.runID, expectedRevision: why.revision, amendment },
        TRUSTED,
      )
      .catch((error) => ({ error }))
    if ("error" in result) return report(`Not sent: ${failed(result.error)}`, false)
    if (!result.data.ok)
      return report(`Not applied: ${result.data.conflictReason ?? "the contract changed; try again"}`, false)
    report(
      `Sent as contract revision ${result.data.revision}; ${affectedText(result.data.impact.affectedTasks.length)}. You can go back to the chat.`,
      true,
    )
    setTick((value) => value + 1)
  }
  const retry = () => {
    const current = facts()
    if (current)
      void steer(
        `Retry "${current.title}" with a different approach; the last attempt failed with: ${current.error[0] ?? current.kind}`,
      )
  }
  /**
   * Safe resume: continue from the last checkpoint, keeping verified outputs and never repeating an external operation
   * whose outcome is unknown. Sent as a contract amendment like retry; the Kernel's reconciliation enforces the rest.
   */
  const resume = () => {
    const current = facts()
    if (current)
      void steer(
        `Resume "${current.title}" from its last checkpoint: keep the verified outputs, and do not repeat any external operation whose outcome is unknown until it is reconciled`,
      )
  }
  const cancel = async () => {
    const current = node()
    const run = runs()?.find((item) => item.run.id === current?.runID)
    if (!current || !run || !working(run, current))
      return report("The agent of this failure is not working, so there is nothing to cancel", false)
    const label = `${current.nodeID} (${current.template})`
    if (armed() !== current.sessionID) {
      setArmed(current.sessionID)
      return toast.show({
        message: `Press c again to cancel ${label}; the run's verified work is kept`,
        variant: "warning",
      })
    }
    setArmed(undefined)
    await stopNode(props.context, current).then(
      () => {
        report(`Cancelled ${label}`, true)
        setTick((value) => value + 1)
      },
      (error) => report(`Not cancelled: ${failed(error)}`, false),
    )
  }

  const move = (delta: number) =>
    setSelected((value) => Math.min(Math.max(0, items().length - 1), Math.max(0, value + delta)))
  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back to the chat (recovery continues)",
        group: "Recovery",
        run() {
          if (mode() !== "browse") {
            setMode("browse")
            setDraft("")
            return
          }
          props.onClose()
        },
      },
      ...(mode() !== "browse"
        ? []
        : [
            { bind: "j", title: "Next", group: "Recovery", run: () => move(1) },
            { bind: "down", title: "Next", group: "Recovery", run: () => move(1) },
            { bind: "k", title: "Previous", group: "Recovery", run: () => move(-1) },
            { bind: "up", title: "Previous", group: "Recovery", run: () => move(-1) },
            { bind: "e", title: "Inspect the evidence", group: "Recovery", run: () => setExpanded((value) => !value) },
            {
              bind: "h",
              title: "This session / recent history",
              group: "Recovery",
              run: () => (props.sessionID ? (setHistory((value) => !value), setSelected(0)) : undefined),
            },
            {
              bind: "r",
              title: "Retry with a different approach",
              group: "Recovery",
              run: () => (history() ? undefined : retry()),
            },
            {
              bind: "s",
              title: "Safe resume from the last checkpoint",
              group: "Recovery",
              run: () => (history() ? undefined : resume()),
            },
            {
              bind: "p",
              title: "Replan: tell the run what to change",
              group: "Recovery",
              run: () => {
                if (history() || !failure()) return
                setDraft("")
                setMode("replan")
              },
            },
            {
              bind: "c",
              title: "Cancel the task (twice)",
              group: "Recovery",
              run: () => (history() ? undefined : void cancel()),
            },
          ]),
    ],
  }))

  const wide = () => dimensions().width >= 100
  const label = (item: OrchestrationFailureRecord) => {
    const linked = tasks()?.find((value) => value.taskID === item.taskID)
    return `${words(item.kind)} · ${linked?.goal ?? item.nodeID ?? item.runID}`
  }
  const tone = (item: OrchestrationFailureRecord) =>
    item.recovery?.status === "recovered"
      ? outcomeColor(theme, "success")
      : item.recovery?.status === "needs_you"
        ? outcomeColor(theme, "warning")
        : item.recovery?.status === "irrecoverable"
          ? outcomeColor(theme, "error")
          : theme.text.base
  const section = (title: string) => (
    <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
      {title}
    </text>
  )

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={theme.background.base}>
      <box flexDirection="row" flexShrink={0} paddingLeft={1} paddingRight={1} gap={2}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          {history() ? "Recovery history" : "Recovery"}
        </text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          {history()
            ? "the last 30 days, every run"
            : `${items().length} failure${items().length === 1 ? "" : "s"} in this session's runs`}
        </text>
      </box>
      <box flexGrow={1} flexDirection="row" minHeight={0}>
        <box
          width={wide() ? "40%" : undefined}
          flexGrow={wide() ? 0 : 1}
          border
          borderColor={theme.border.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <scrollbox flexGrow={1}>
            <Show
              when={items().length > 0}
              fallback={
                <text fg={theme.text.muted}>
                  {history()
                    ? "No failures recorded in the last 30 days."
                    : "Nothing has failed in this session's runs."}
                </text>
              }
            >
              <For each={items()}>
                {(item, index) => (
                  <text
                    fg={tone(item)}
                    bg={index() === selected() ? theme.background.raised.base : undefined}
                    wrapMode="none"
                    truncate
                    onMouseUp={() => setSelected(index())}
                  >
                    {label(item)}
                  </text>
                )}
              </For>
            </Show>
            <Show when={history() && (recent()?.issues ?? []).length > 0}>
              {section("Filed issues and proposals")}
              <For each={recent()!.issues}>
                {(issue) => (
                  <text fg={theme.text.muted}>
                    {issue.kind === "harness_defect" ? "defect" : "skill"} ×{issue.occurrences}: {issue.summary}
                  </text>
                )}
              </For>
            </Show>
          </scrollbox>
        </box>
        <Show when={wide() && facts()}>
          <box flexGrow={1} border borderColor={theme.border.base} paddingLeft={1} paddingRight={1}>
            <scrollbox flexGrow={1}>
              <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                {facts()!.title}
              </text>
              <text fg={theme.text.muted}>
                state {facts()!.state} · attempt {facts()!.attempts} · {facts()!.kind}
                {facts()!.who ? ` · ${facts()!.who}` : ""}
              </text>
              {section("Error")}
              <For each={facts()!.error}>{(line) => <text fg={outcomeColor(theme, "error")}>{line}</text>}</For>
              {section("Cause")}
              <text fg={theme.text.base}>{facts()!.cause}</text>
              {section("Now")}
              <text fg={facts()!.authorization.length > 0 ? outcomeColor(theme, "warning") : theme.text.base}>
                {facts()!.action}
              </text>
              <Show when={facts()!.authorization.length > 0}>
                {section("Needs your decision")}
                <For each={facts()!.authorization}>
                  {(line) => <text fg={outcomeColor(theme, "warning")}>· {line}</text>}
                </For>
              </Show>
              <Show when={facts()!.strategies.length > 0}>
                {section("Strategies tried")}
                <For each={facts()!.strategies}>{(line) => <text fg={theme.text.base}>· {line}</text>}</For>
              </Show>
              <Show when={facts()!.preserved.length > 0}>
                {section("Kept (verified outputs)")}
                <For each={facts()!.preserved}>
                  {(line) => <text fg={outcomeColor(theme, "success")}>· {line}</text>}
                </For>
              </Show>
              <Show when={facts()!.invalidated.length > 0}>
                {section("Must run again")}
                <For each={facts()!.invalidated}>
                  {(line) => <text fg={outcomeColor(theme, "warning")}>· {line}</text>}
                </For>
              </Show>
              {section(`Evidence (${facts()!.evidence.length})`)}
              <Show when={expanded()} fallback={<text fg={theme.text.muted}>press e to list it</text>}>
                <For each={facts()!.evidence}>{(line) => <text fg={theme.text.muted}>· {line}</text>}</For>
              </Show>
              <Show when={(insight()?.steps ?? []).length > 0}>
                {section("How each attempt went")}
                <For each={insight()!.steps.filter((step) => step.nodeID === failure()?.nodeID)}>
                  {(step) => (
                    <text fg={theme.text.muted}>
                      attempt {step.attempt}: {words(step.kind)} →{" "}
                      {step.strategy ? words(step.strategy) : "no strategy"} → {step.result}
                    </text>
                  )}
                </For>
              </Show>
            </scrollbox>
          </box>
        </Show>
      </box>
      <Show when={mode() === "replan"}>
        <box flexShrink={0} paddingLeft={1} paddingRight={1} border borderColor={theme.border.base}>
          <text fg={theme.text.muted}>Replan: what should the run do differently for "{facts()?.title}"?</text>
          <input
            focused
            value={draft()}
            onInput={(value: string) => setDraft(value)}
            onSubmit={() => {
              const text = draft().trim()
              if (!text) return
              setMode("browse")
              setDraft("")
              void steer(`Replan "${facts()?.title ?? "the failed task"}": ${text}`)
            }}
          />
        </box>
      </Show>
      <box flexShrink={0} paddingLeft={1}>
        <HintBar theme={theme} text={mode() === "replan"
            ? "Enter Send as a contract amendment · Esc Cancel"
            : history()
              ? `j/k Move${props.sessionID ? " · h This session" : ""} · Esc Back`
              : "j/k Move · r Retry · s Safe resume · p Replan · c Cancel task (twice) · e Evidence · h History · Esc Back to chat"} />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "recovery",
      render: (route) => {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly history?: boolean }
        const back = () =>
          data.sessionID
            ? context.ui.router.navigate({ type: "session", sessionID: data.sessionID })
            : context.ui.router.navigate({ type: "home" })
        return <RecoveryPage context={context} sessionID={data.sessionID} history={data.history} onClose={back} />
      },
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "recovery.view",
          title: "Recovery: failed tasks, their causes and what is being done (/recovery, /recovery history)",
          group: "Session",
          palette: true,
          slash: { name: "recovery", arguments: true },
          run: (input?: string) => {
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session"
                ? current.sessionID
                : current.type === "plugin"
                  ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
                  : undefined
            const history = (input ?? "").trim().toLowerCase() === "history"
            context.ui.router.navigate({
              type: "plugin",
              name: "recovery",
              id,
              data: { ...(sessionID ? { sessionID } : {}), history },
            })
          },
        },
      ],
    }))
  },
})
