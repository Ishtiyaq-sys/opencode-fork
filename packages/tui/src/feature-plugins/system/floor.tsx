import type { ChainMember, SessionMessageInfo } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { formatStateSentence, useAccessibleTextMode } from "../../ui/accessible-text"
import { BotSprite } from "../../component/companion"
import { CREW, POSE } from "../../ui/bot-crew"
import { ButtonBar, buildScreenButtons } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { useToast } from "../../ui/toast"
import { outcomeColor, type AgentRole } from "../../ui/visual-language"
import { elapsed, type Run } from "../sidebar/orchestration"
import { type NodeState } from "../sidebar/orchestration-motion"

const id = "opencode.floor"

export type FloorState = "working" | "waiting" | "passed" | "failed" | "finished" | "stopped"

export interface FloorRow {
  readonly sessionID: string
  readonly parentID?: string
  readonly part: number
  readonly name: string
  readonly role: AgentRole
  readonly state: FloorState
  readonly finished: boolean
  readonly activity: string
  readonly steps: number
  readonly elapsedText: string
  /** `2.0B` AgentManager facts from the orchestration ledger: skill, model, attempts, recovery and blocker. */
  readonly manager?: string
}

/** The ledger's record of one orchestration node, as the floor reads it. */
export interface FloorNode {
  readonly template: string
  readonly tier: string
  readonly outcome?: Run["nodes"][number]["outcome"]
  readonly attempts?: number
  readonly skill?: string
  readonly model?: string
  readonly summary?: string
  readonly recovery?: { readonly attempt: number; readonly strategy: string; readonly reason: string }
  readonly verifierSessionIDs: ReadonlyArray<string>
}

/** One line of what the AgentManager knows about a node, from the committed ledger record only. */
export function managerLine(node: FloorNode): string {
  return [
    `${node.template} ${node.tier}`,
    node.skill ? `skill ${node.skill}` : undefined,
    node.model ? `model ${node.model}` : undefined,
    (node.attempts ?? 1) > 1 ? `${node.attempts} attempts` : undefined,
    node.verifierSessionIDs.length > 0 ? `${node.verifierSessionIDs.length} verifier${node.verifierSessionIDs.length === 1 ? "" : "s"}` : undefined,
    node.outcome === undefined && node.recovery ? `recovering (${node.recovery.strategy}): ${node.recovery.reason}` : undefined,
    node.outcome === undefined || node.outcome === "passed" || node.outcome === "finished" ? undefined : node.outcome === "stopped" ? node.summary : node.recovery?.strategy === "stop" ? `stopped: ${node.recovery.reason}` : node.summary ? `blocked: ${node.summary}` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ")
}

export interface FloorRowsInput {
  readonly members: readonly ChainMember[]
  readonly statusOf: (sessionID: string) => "running" | "idle" | undefined
  readonly messagesOf: (sessionID: string) => readonly SessionMessageInfo[]
  readonly blocked: ReadonlySet<string>
  readonly outcomeOf?: (sessionID: string) => FloorNode["outcome"]
  readonly startedAtOf?: (sessionID: string) => number | undefined
  readonly nodeOf?: (sessionID: string) => FloorNode | undefined
  readonly now: number
}

function inferRole(member: ChainMember): AgentRole {
  const title = member.title.toLowerCase()
  if (title.includes("verifier") || title.includes("judge") || title.includes("review")) return "judge"
  if (title.includes("scout") || title.includes("explore") || title.includes("research")) return "scout"
  if (!member.parentID) return "lead"
  return "builder"
}

export function firstToolArgument(input: unknown): string {
  if (typeof input === "string") return input.trim().slice(0, 40)
  if (!input || typeof input !== "object" || Array.isArray(input)) return ""
  for (const value of Object.values(input)) {
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 40)
    if (typeof value === "number" || typeof value === "boolean") return String(value)
  }
  return ""
}

function currentActivity(messages: readonly SessionMessageInfo[]): {
  readonly activity: string
  readonly steps: number
  readonly failed: boolean
} {
  let steps = 0
  let failed = false
  let runningTool: string | undefined
  let lastLine: string | undefined

  for (const msg of messages) {
    if (msg.type === "assistant") {
      steps += 1
      if (msg.error) failed = true
      for (const part of msg.content) {
        if (part.type === "tool") {
          if (part.state.status === "running" || part.state.status === "streaming") {
            const arg = firstToolArgument(part.state.input)
            runningTool = arg ? `${part.name} ${arg}` : part.name
          }
          if (part.state.status === "error") failed = true
        }
        if (part.type === "text" && part.text.trim()) {
          const line = part.text
            .trim()
            .split("\n")
            .findLast((item) => item.trim().length > 0)
          if (line) lastLine = line.trim().slice(0, 60)
        }
      }
    }
    if (msg.type === "user" && !lastLine && msg.text.trim()) {
      lastLine = msg.text.trim().split("\n")[0]?.slice(0, 60)
    }
  }

  return { activity: runningTool ?? lastLine ?? "idle", steps, failed }
}

function stateLabel(state: FloorState): string {
  if (state === "waiting") return "waiting for you"
  return state
}

/**
 * Builds the flat Agent Floor rows (`U4`) across the entire chain — rollover parts and subagents alike —
 * marking completed or failed agents as `finished` so the UI dims them.
 */
export function floorRows(input: FloorRowsInput): FloorRow[] {
  return input.members.map((member) => {
    const status = input.statusOf(member.sessionID)
    const messages = input.messagesOf(member.sessionID)
    const detail = currentActivity(messages)
    const node = input.nodeOf?.(member.sessionID)
    const explicitOutcome = input.outcomeOf?.(member.sessionID) ?? node?.outcome

    const state: FloorState = input.blocked.has(member.sessionID)
      ? "waiting"
      : status === "running"
        ? "working"
        : explicitOutcome === "failed" || explicitOutcome === "escalated" || detail.failed
          ? "failed"
          : explicitOutcome === "stopped" || explicitOutcome === "passed"
            ? explicitOutcome
            : // Only a verifier's verdict is a pass; a conversation at rest has none.
              "finished"

    const startedAt = input.startedAtOf?.(member.sessionID)
    const elapsedText = startedAt !== undefined && input.now >= startedAt ? elapsed(input.now - startedAt) : ""

    return {
      sessionID: member.sessionID,
      ...(member.parentID ? { parentID: member.parentID } : {}),
      part: member.part,
      name: member.title.trim() || (member.parentID ? member.sessionID.slice(0, 10) : `part ${member.part}`),
      role: inferRole(member),
      state,
      finished: state !== "working" && state !== "waiting",
      activity: detail.activity,
      steps: detail.steps,
      elapsedText,
      ...(node ? { manager: managerLine(node) } : {}),
    }
  })
}

export function FloorDialog(props: {
  context: Plugin.Context
  sessionID: string
  rows?: readonly FloorRow[]
  onOpen?: (sessionID: string) => void
  onSteer?: (sessionID: string, text: string) => Promise<void> | void
  onInterrupt?: (sessionID: string) => Promise<void> | void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const plainText = useAccessibleTextMode()
  const [selected, setSelected] = createSignal(0)
  const [steering, setSteering] = createSignal<FloorRow | undefined>()
  const [confirmStop, setConfirmStop] = createSignal(false)
  const [now, setNow] = createSignal(Date.now())
  // Agents' tasks, skills and models do not fit the default width.
  onMount(() => dialog.setSize("xlarge"))

  const [loaded, { refetch }] = createResource(
    () => props.sessionID,
    async (sessionID) => {
      if (props.rows) return { members: [] as ChainMember[], blocked: new Set<string>(), nodes: new Map<string, FloorNode>() }
      const location = props.context.data.session.get(sessionID)?.location
      const [members, blocks, runs] = await Promise.all([
        props.context.client.experimental.chain.members({ sessionID }).catch(() => [] as ChainMember[]),
        props.context.client.experimental.block.list({ open: "true" }).catch(() => []),
        // A failed ledger read only loses the AgentManager line, never the floor.
        props.context.client.experimental.orchestration
          .runs({ sessionID, ...(location ? { location } : {}) })
          .then((response) => response.data)
          .catch(() => []),
      ])
      return {
        members,
        blocked: new Set(blocks.map((block) => block.sessionID)),
        nodes: new Map<string, FloorNode>(runs.flatMap((run) => run.nodes.map((node) => [node.sessionID as string, node] as const))),
      }
    },
  )

  if (!props.rows) {
    onCleanup(props.context.data.on("session.created", () => void refetch()))
    onCleanup(props.context.data.on("session.execution.started", () => void refetch()))
    onCleanup(props.context.data.on("session.execution.succeeded", () => void refetch()))
    onCleanup(props.context.data.on("session.execution.interrupted", () => void refetch()))
    onCleanup(props.context.data.on("session.execution.failed", () => void refetch()))
    onCleanup(props.context.data.on("session.capability.blocked", () => void refetch()))
    onCleanup(props.context.data.on("session.capability.resolved", () => void refetch()))
  }

  const rows = createMemo<readonly FloorRow[]>(() => {
    if (props.rows) return props.rows
    const data = loaded()
    if (!data) return []
    return floorRows({
      members: data.members,
      statusOf: (sid) => props.context.data.session.status(sid),
      messagesOf: (sid) => props.context.data.session.message.list(sid),
      blocked: data.blocked,
      startedAtOf: (sid) => props.context.data.session.get(sid)?.time.created,
      nodeOf: (sid) => data.nodes.get(sid),
      now: now(),
    })
  })


  const currentRow = () => rows()[Math.min(selected(), Math.max(0, rows().length - 1))]

  const openRow = (row: FloorRow | undefined) => {
    if (!row) return
    if (props.onOpen) {
      props.onOpen(row.sessionID)
      dialog.clear()
      return
    }
    props.context.ui.router.navigate({ type: "session", sessionID: row.sessionID })
    dialog.clear()
  }

  const submitSteer = async (row: FloorRow, text: string) => {
    const clean = text.trim()
    if (!clean) return
    if (props.onSteer) {
      await props.onSteer(row.sessionID, clean)
      setSteering(undefined)
      return
    }
    await props.context.client.session
      .prompt({ sessionID: row.sessionID, text: clean })
      .then(() => {
        toast.show({ variant: "success", message: `Steered ${row.name}` })
        setSteering(undefined)
      })
      .catch((error: unknown) => toast.error(error))
  }

  // Cancels one agent's current execution, leaving its siblings running (the user's own chain, so already authorized).
  const cancelRow = async (row: FloorRow | undefined) => {
    if (!row || row.finished) return
    await props.context.client.session
      .interrupt({ sessionID: row.sessionID })
      .then(() => {
        toast.show({ variant: "info", message: `Stopped ${row.name}. Steer it to go on.` })
        void refetch()
      })
      .catch((error: unknown) => toast.error(error))
  }

  const stopWholeChain = async () => {
    setConfirmStop(false)
    if (props.onInterrupt) {
      await props.onInterrupt(props.sessionID)
      return
    }
    await props.context.client.experimental.chain
      .interrupt({ sessionID: props.sessionID })
      .then(() => {
        toast.show({ variant: "info", message: "Interrupted all running agents in this chain" })
        setNow(Date.now())
        void refetch()
      })
      .catch((error: unknown) => toast.error(error))
  }


  const rowColor = (row: FloorRow) => {
    if (row.finished) return props.context.theme.text.muted
    if (row.state === "waiting") return outcomeColor(props.context.theme, "warning")
    return props.context.theme.text.base
  }

  return (
    <Show
      when={!steering()}
      fallback={
        <DialogPrompt
          title={`Steer ${steering()!.name}`}
          placeholder="Instruction for next safe step boundary"
          onConfirm={(text) => void submitSteer(steering()!, text)}
          onCancel={() => setSteering(undefined)}
        />
      }
    >
      <Show
        when={!confirmStop()}
        fallback={
          <ConfirmStopChain
            theme={props.context.theme}
            count={rows().length}
            onConfirm={() => void stopWholeChain()}
            onCancel={() => setConfirmStop(false)}
          />
        }
      >
        <FloorListView
          theme={props.context.theme}
          rows={rows()}
          selected={selected()}
          plainText={plainText()}
          rowColor={rowColor}
          onMove={(delta) => setSelected((idx) => Math.max(0, Math.min(rows().length - 1, idx + delta)))}
          onOpen={() => openRow(currentRow())}
          onSteer={() => {
            const row = currentRow()
            if (row) setSteering(row)
          }}
          onStop={() => setConfirmStop(true)}
          onCancel={() => void cancelRow(currentRow())}
          onClose={() => dialog.clear()}
        />
      </Show>
    </Show>
  )
}

function FloorListView(props: {
  theme: Plugin.Context["theme"]
  rows: readonly FloorRow[]
  selected: number
  plainText: boolean
  rowColor: (row: FloorRow) => Plugin.Context["theme"]["text"]["base"]
  onMove: (delta: number) => void
  onOpen: () => void
  onSteer: () => void
  onStop: () => void
  onCancel: () => void
  onClose: () => void
}) {
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "up", title: "Previous agent", group: "Floor", run: () => props.onMove(-1) },
      { bind: "down", title: "Next agent", group: "Floor", run: () => props.onMove(1) },
      { bind: "return", title: "Open agent session", group: "Floor", run: props.onOpen },
      { bind: "s", title: "Steer selected agent", group: "Floor", run: props.onSteer },
      { bind: "x", title: "Stop whole chain", group: "Floor", run: props.onStop },
      { bind: "c", title: "Cancel selected agent", group: "Floor", run: props.onCancel },
      { bind: "escape", title: "Close floor", group: "Floor", run: props.onClose },
    ],
  }))

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.theme.text.base}>
        <b>{`Agent Floor (${props.rows.length} in chain)`}</b>
      </text>
      <Show
        when={props.rows.length > 0}
        fallback={<text fg={props.theme.text.muted}>No agents in this session chain yet.</text>}
      >
        <For each={props.rows}>
          {(row, index) => {
            const active = () => index() === props.selected
            const nodeState: NodeState = row.state
            return (
              <Show
                when={!props.plainText}
                fallback={
                  <text fg={props.rowColor(row)} wrapMode="word">
                    {`${active() ? "> " : "  "}${formatStateSentence({ role: row.role, state: nodeState, detail: `${row.name}, part ${row.part}, ${row.steps} steps, ${row.activity}${row.manager ? `, ${row.manager}` : ""}` })}`}
                  </text>
                }
              >
                <box flexDirection="row" gap={1} alignItems="center">
                  <text fg={active() ? props.theme.text.action.primary.base : props.theme.text.muted}>
                    {active() ? "▸" : " "}
                  </text>
                  <BotSprite theme={props.theme} skin={CREW[row.role].skin} role={CREW[row.role].role} activity={POSE[nodeState]} moving={!row.finished} width={6} height={3} />
                  <box flexDirection="column">
                    <text fg={props.rowColor(row)} wrapMode="none">
                      {`${row.name} [p${row.part}] · ${stateLabel(row.state)} · ${row.activity} · ${row.steps}st${row.elapsedText ? ` · ${row.elapsedText}` : ""}`}
                    </text>
                    <Show when={row.manager}>
                      {(line) => (
                        <text fg={props.theme.text.muted} wrapMode="none" truncate>
                          {line()}
                        </text>
                      )}
                    </Show>
                  </box>
                </box>
              </Show>
            )
          }}
        </For>
      </Show>
      <ButtonBar
        buttons={[
          ...buildScreenButtons("agentFloor", {
            open: props.rows.length > 0 ? props.onOpen : undefined,
            steer: props.rows.length > 0 ? props.onSteer : undefined,
            cancel: props.rows.length > 0 ? props.onCancel : undefined,
            stop: props.rows.length > 0 ? props.onStop : undefined,
          }),
          { id: "close", label: "Close", shortcut: "q", onPress: props.onClose },
        ]}
      />
    </box>
  )
}

function ConfirmStopChain(props: {
  theme: Plugin.Context["theme"]
  count: number
  onConfirm: () => void
  onCancel: () => void
}) {
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Confirm stop chain", group: "Floor", run: props.onConfirm },
      { bind: "y", title: "Confirm stop chain", group: "Floor", run: props.onConfirm },
      { bind: "n", title: "Cancel stop chain", group: "Floor", run: props.onCancel },
      { bind: "escape", title: "Cancel stop chain", group: "Floor", run: props.onCancel },
    ],
  }))
  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.theme.text.feedback.warning.base}>
        <b>{`Stop all running agents in this chain (${props.count} member${props.count === 1 ? "" : "s"})?`}</b>
      </text>
      <ButtonBar
        buttons={[
          { id: "yes", label: "Stop chain", shortcut: "y", variant: "destructive", onPress: props.onConfirm },
          { id: "no", label: "Cancel", shortcut: "n", onPress: props.onCancel },
        ]}
      />
    </box>
  )
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "orchestration.floor",
        title: "Agent floor over whole chain (/floor)",
        group: "Orchestration",
        slash: { name: "floor" },
        palette: true,
        run() {
          const route = props.context.ui.router.current()
          if (route.type !== "session") {
            toast.show({ variant: "warning", message: "Open a session first" })
            return
          }
          props.context.ui.dialog.show(() => <FloorDialog context={props.context} sessionID={route.sessionID} />)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
