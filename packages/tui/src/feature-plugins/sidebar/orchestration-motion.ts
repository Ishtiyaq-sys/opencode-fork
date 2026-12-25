import { createComputed, createEffect, createSignal, onCleanup } from "solid-js"
import { useConfig } from "../../config"
import type { Run } from "./orchestration"

type Node = Run["nodes"][number]

/** What a node is doing right now. Each running state has its own motion so a glance tells the roles apart. */
export type NodeState = "handoff" | "waiting" | "conducting" | "checking" | "working" | "passed" | "failed" | "escalated" | "finished" | "stopped"

/** A node this young is still being handed its work, so its arrow is shown travelling in. */
export const HANDOFF_MS = 1500

/** Redraw rate while anything runs: fast enough to read as motion, slow enough to cost nothing. */
export const TICK_MS = 150

const FRAMES: Record<NodeState, ReadonlyArray<string>> = {
  // One cell wide like every frame here, so a node row never shifts as it animates.
  handoff: ["▹", "▸", "▸", "▹"],
  waiting: ["◆", "◇"],
  conducting: ["▁", "▃", "▅", "▇", "▅", "▃"],
  checking: ["◐", "◓", "◑", "◒"],
  working: ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
  passed: ["✓"],
  failed: ["✗"],
  escalated: ["⚠"],
  finished: ["●"],
  stopped: ["■"],
}

/** `blocked` holds the sessions with a call waiting for a person; a finished node is never waiting. */
export function nodeState(node: Node, now: number, blocked: ReadonlySet<string> = new Set()): NodeState {
  if (node.outcome !== undefined) return node.outcome
  if (blocked.has(node.sessionID)) return "waiting"
  if (now - node.timeCreated < HANDOFF_MS) return "handoff"
  if (node.template === "lead") return "conducting"
  if (node.template === "verifier") return "checking"
  return "working"
}

export const glyph = (state: NodeState, tick: number) => FRAMES[state][tick % FRAMES[state].length]!

/**
 * Events that advance spinners and bot motion (`U3`) without polling timers.
 * Idle means still (`tick === 0`).
 */
export const MOTION_EVENTS = [
  "orchestration.run.started",
  "orchestration.node.started",
  "orchestration.node.promoted",
  "orchestration.node.tainted",
  "orchestration.node.ended",
  "orchestration.run.ended",
  "orchestration.work_order.issued",
  "harness.skill.loaded",
  "harness.action.decided",
  "harness.change.recorded",
  "harness.verdict.recorded",
  "harness.budget.threshold",
] as const

export function eventTicker(
  subscribe: (type: string, handler: () => void) => () => void,
  active: () => boolean,
  animations = true,
) {
  const [tick, setTick] = createSignal(0)
  createComputed(() => {
    if (!animations || !active()) {
      setTick(0)
      return
    }
    const cleanups = MOTION_EVENTS.map((type) =>
      subscribe(type, () => {
        if (active()) setTick((value) => value + 1)
      }),
    )
    onCleanup(() => {
      for (const stop of cleanups) stop()
    })
  })
  return tick
}

/** A frame counter that advances every `TICK_MS` only while `active()` holds and animations are enabled, so a quiet or static sidebar redraws nothing. */
export function ticker(active: () => boolean) {
  const config = useConfig().data
  const [tick, setTick] = createSignal(0)
  createEffect(() => {
    if ((config.animations ?? true) === false) {
      setTick(0)
      return
    }
    if (!active()) return
    const timer = setInterval(() => setTick((value) => value + 1), TICK_MS)
    onCleanup(() => clearInterval(timer))
  })
  return tick
}

/** The verb shown beside a running node. Finished nodes show their outcome elsewhere. */
export const WORDS: Record<NodeState, string> = {
  handoff: "receiving work",
  waiting: "needs you",
  conducting: "coordinating",
  checking: "verifying",
  working: "working",
  passed: "passed",
  failed: "failed",
  escalated: "escalated",
  finished: "finished, not verified",
  stopped: "stopped, can be continued",
}

/** Who a verifier is checking: its parent node's id, when the parent is in the same run. */
export const checking = (run: Run, node: Node) =>
  node.template === "verifier" ? run.nodes.find((item) => item.sessionID === node.parentSessionID)?.nodeID : undefined

/**
 * What changed between two reads of the ledger, as one line each, oldest first. The ledger only ever
 * grows or settles, so a diff names every start, hand-off, retry, taint and ending without any event stream.
 */
export function changes(before: ReadonlyArray<Run> | undefined, after: ReadonlyArray<Run>): string[] {
  // The first read of a session is a baseline, not news: what was already running is not announced.
  if (before === undefined) return []
  const known = new Map(before.flatMap((run) => run.nodes.map((node) => [node.sessionID, node] as const)))
  const ran = new Map(before.map((run) => [run.run.id, run.run] as const))
  return after.flatMap((run) => {
    const lines = ran.has(run.run.id) ? [] : [`run started · ${run.run.route}`]
    const nodes = run.nodes.flatMap((node) => {
      const prior = known.get(node.sessionID)
      const parent = run.nodes.find((item) => item.sessionID === node.parentSessionID)?.nodeID
      if (!prior) return [`${parent ?? "caller"} ▸ ${node.nodeID} (${node.template})`]
      return [
        ...(node.outcome !== undefined && prior.outcome === undefined ? [`${node.nodeID} ${node.outcome}`] : []),
        ...(node.tainted && !prior.tainted ? [`${node.nodeID} tainted`] : []),
        ...((node.attempts ?? 1) > (prior.attempts ?? 1) ? [`${node.nodeID} retry ×${node.attempts}`] : []),
        ...(node.verifierSessionIDs.length > prior.verifierSessionIDs.length ? [`${node.nodeID} sent to verify`] : []),
      ]
    })
    const ended =
      run.run.outcome !== undefined && ran.get(run.run.id)?.outcome === undefined && ran.has(run.run.id)
        ? [`run ${run.run.outcome}${run.run.reason && run.run.reason !== "completed" ? ` (${run.run.reason})` : ""}`]
        : []
    return [...lines, ...nodes, ...ended]
  })
}
