import type { Activity } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import type { Snapshot } from "../feature-plugins/system/snapshot"

/** An operation the package gates its compaction, merge, switch and evolution poses on. Only real outcomes move it on. */
export type Operation = { id: string; phase: "running" | "committed" | "failed"; validated?: boolean }

/**
 * What the session is doing right now, as the event stream says, on top of the server snapshot. The snapshot knows the
 * status; only the stream knows whether the model is thinking, talking or which tool runs. Nothing here is guessed:
 * every field is set by an event and cleared by its end event or by a fixed visual duration.
 */
export type Live = {
  /** The model's current stream: reasoning, text, or the pose of the tool it is calling. */
  stream?: Activity
  /** Tool call id to tool name, while the call runs. */
  tools: Record<string, string>
  /** A short pose for a one-off fact (a model switch, a skill load, a session start, a helper joining or merging). */
  transient?: { activity: Activity; until: number; operation?: Operation; label?: string; verified?: boolean }
  /**
   * States that last as long as their source says so (a running evolution step, a paused mission, a verifier at work),
   * keyed by that source. Each is set by one event and ended by a later one from the same source, never by a timer.
   */
  standing?: Record<string, Standing>
  /** The last status seen from each source, so a repeated, stale or out-of-order event changes nothing. */
  marks?: Record<string, string | number>
  compaction?: Operation & { until?: number }
  /** When the last execution succeeded; the bot celebrates only if the session's own evidence verifies it. */
  succeeded?: number
  started: boolean
  /** Between an execution's start and its end, as the stream says; the snapshot may still be catching up. */
  running?: boolean
  /** Helper id to its last state, so a new helper spawns and a passed one merges. */
  children: Record<string, Snapshot["children"][number]["state"]>
}

/** A state held by its source until that source changes it. `at` orders states that were set by different sources. */
export type Standing = { activity: Activity; label: string; at: number; operation?: Operation; origin?: string }

export const fresh = (): Live => ({ tools: {}, started: false, children: {} })

/** The §12.8 activity states, as the person reads them. Each is set only by the real event named beside its use. */
export const STATE = {
  discovery: "Pattern discovery",
  research: "Research",
  retrieval: "Context retrieval",
  learning: "Learning",
  consolidation: "Consolidation",
  recovery: "Recovery",
  strategy: "Strategy switching",
  verification: "Verification",
  allocation: "Agent allocation",
  development: "Candidate development",
  testing: "Candidate testing",
  activation: "Release activation",
  approval: "Awaiting approval",
  paused: "Paused",
  blocked: "Blocked",
  completed: "Completed",
  failed: "Failed",
} as const

/** What each evolution step is, as a state: the step's name is the harness's own, so nothing is inferred from output. */
const STEP: Record<string, { activity: Activity; label: string }> = {
  inspect: { activity: "Scanning", label: STATE.discovery },
  discover_patterns: { activity: "Scanning", label: STATE.discovery },
  identify_contracts: { activity: "Scanning", label: STATE.discovery },
  select_specialists: { activity: "Spawning", label: STATE.allocation },
  strategy: { activity: "Switching", label: STATE.strategy },
  change_strategy: { activity: "Switching", label: STATE.strategy },
  diagnose: { activity: "Repairing", label: STATE.recovery },
  repair_findings: { activity: "Repairing", label: STATE.recovery },
  modify_source: { activity: "Evolving", label: STATE.development },
  build: { activity: "Evolving", label: STATE.development },
  baseline: { activity: "Scanning", label: STATE.discovery },
  failing_tests: { activity: "Scanning", label: STATE.testing },
  focused_tests: { activity: "Scanning", label: STATE.testing },
  integration_checks: { activity: "Scanning", label: STATE.testing },
  launch_candidate: { activity: "Scanning", label: STATE.testing },
  live_acceptance: { activity: "Scanning", label: STATE.testing },
  independent_review: { activity: "Scanning", label: STATE.verification },
  reverify: { activity: "Scanning", label: STATE.verification },
  release_evidence: { activity: "Scanning", label: STATE.verification },
  await_approval: { activity: "Approval", label: STATE.approval },
}

/** Mission statuses that end it: an event about its steps after one of these is stale and changes nothing. */
const MISSION_ENDED = new Set(["promoted", "cancelled", "quarantined", "failed"])

/** Release statuses that are part of activating a release (§10), and the poses for the others. */
const RELEASE_ACTIVE = new Set(["approved", "merging", "building", "reconciling", "waiting_safe_point", "activating", "pending_restart"])

/** At most this many sources are remembered for deduplication; the oldest are forgotten first. */
const MARKS = 256

/**
 * Records a source's last status. A key moves to the end when it changes, so the least recently changed are forgotten
 * first; a source that still holds a standing state, or whose mission or release has ended, is never forgotten, because
 * forgetting it would let a late event bring back a state nothing ends.
 */
function mark(live: Live, key: string, value: string | number): Live {
  const marks = { ...live.marks }
  delete marks[key]
  marks[key] = value
  const keys = Object.keys(marks)
  let excess = keys.length - MARKS
  for (const old of keys) {
    if (excess <= 0) break
    const source = old.split("#")[0]!
    if (live.standing?.[source] || marks[old] === "ended" || old.endsWith("#rev") || old.endsWith("#ended")) continue
    delete marks[old]
    excess -= 1
  }
  // A hard limit still holds: past it the oldest go too, protected or not, so a long-running app never grows without end.
  const left = Object.keys(marks)
  for (const old of left.slice(0, Math.max(0, left.length - MARKS * 4))) delete marks[old]
  return { ...live, marks }
}

/** Sets or clears one source's standing state. */
function hold(live: Live, source: string, state?: Omit<Standing, "at">, now = Date.now()): Live {
  const standing = { ...live.standing }
  if (state) standing[source] = { ...state, at: now }
  else delete standing[source]
  return { ...live, standing }
}

/** Clears every standing state whose source starts with `prefix`, for a run or mission that ended. */
function release(live: Live, prefix: string): Live {
  if (!live.standing) return live
  return { ...live, standing: Object.fromEntries(Object.entries(live.standing).filter(([key]) => !key.startsWith(prefix))) }
}

/** A short labelled pose for a fact that happened once. */
const flash = (live: Live, now: number, activity: Activity, label: string, extra: { operation?: Operation; verified?: boolean; hold?: number } = {}): Live => ({
  ...live,
  transient: {
    activity,
    label,
    until: now + (extra.hold ?? HOLD.Merging),
    ...(extra.operation ? { operation: extra.operation } : {}),
    ...(extra.verified ? { verified: true } : {}),
  },
})

/** Fixed visual durations, from the package's own animation cycles (INTEGRATION.md section 3). */
const HOLD = { Materialize: 4000, Spawning: 3000, Merging: 3000, Switching: 2000, Absorbing: 3000, Evolving: 4000, compacted: 2000, failed: 3000, success: 10000 }

const RESEARCH = /web|search|fetch|browse|grep|glob|codesearch|context7|docs|lookup|find/i
const ABSORB = /memory|recall|remember|knowledge|vector|rag|skill|learn|blackboard/i
const SHIELD = /safety|security|sandbox|guard|keel|secret|audit|permission/i
const CHECKS = /verify|test|lint|typecheck|check/i
const SHELL = /^(shell|bash|execute|exec|run)$/i
const CHECK_COMMAND = /\b(test|tests|vitest|jest|pytest|cargo test|go test|lint|typecheck|tsc|check|verify)\b/

/** The pose for a tool by its name: research, memory, safety, checks, or plain work. */
export function toolPose(name: string, input?: Record<string, unknown>): Activity {
  // Code Mode runs most tools inside one `execute` script: the pose follows the first tool the script calls.
  const inner = name === "execute" && typeof input?.code === "string" ? /\btools\.(\w+)\(/.exec(input.code)?.[1] : undefined
  if (inner && inner !== "execute") return toolPose(inner, { command: input?.code })
  if (SHELL.test(name)) return typeof input?.command === "string" && CHECK_COMMAND.test(input.command) ? "Scanning" : "Working"
  if (SHIELD.test(name)) return "Shielding"
  if (ABSORB.test(name)) return "Absorbing"
  if (RESEARCH.test(name)) return "Research"
  if (CHECKS.test(name)) return "Scanning"
  return "Working"
}

type Event = { type: string; data: Record<string, any> }

/** One event folded into the live state. Unknown events leave it unchanged. */
export function step(live: Live, event: Event, now: number): Live {
  const data = event.data
  switch (event.type) {
    case "session.execution.started":
      return {
        // What the last run left without an end event, or said after it ended, is not about this one.
        ...live,
        stream: undefined,
        tools: {},
        compaction: undefined,
        // A run's "blocked" ends when the person sends the session on; a run still at work keeps its own states.
        ...(live.standing ? { standing: Object.fromEntries(Object.entries(live.standing).filter(([key]) => !key.endsWith(":blocked"))) } : {}),
        started: true,
        running: true,
        succeeded: undefined,
        transient: live.started ? live.transient : { activity: "Materialize", until: now + HOLD.Materialize },
      }
    case "session.execution.succeeded":
      return { ...live, stream: undefined, tools: {}, running: false, succeeded: now }
    case "session.execution.failed":
    case "session.execution.interrupted":
      return {
        ...live,
        stream: undefined,
        tools: {},
        running: false,
        succeeded: undefined,
        // A compaction still running was stopped with its execution; one that ended keeps its closing pose.
        ...(live.compaction?.until === undefined ? { compaction: undefined } : {}),
      }
    case "session.reasoning.started":
      return { ...live, stream: "Thinking" }
    case "session.text.started":
      return { ...live, stream: "Talking" }
    case "session.reasoning.ended":
    case "session.text.ended":
      return { ...live, stream: Object.keys(live.tools).length > 0 ? live.stream : undefined }
    case "session.tool.input.started":
      return { ...live, tools: { ...live.tools, [data.id]: data.name }, stream: toolPose(data.name) }
    case "session.tool.called": {
      const name = live.tools[data.id]
      return name ? { ...live, stream: toolPose(name, data.input) } : live
    }
    case "session.tool.success":
    case "session.tool.failed": {
      const tools = Object.fromEntries(Object.entries(live.tools).filter(([id]) => id !== data.id))
      const last = Object.values(tools).at(-1)
      return { ...live, tools, stream: last ? toolPose(last) : undefined }
    }
    case "session.skill.activated":
      return { ...live, transient: { activity: "Absorbing", until: now + HOLD.Absorbing } }
    case "session.model.selected":
      // Picking the first model is not a switch.
      if (!data.previous) return live
      return {
        ...live,
        transient: { activity: "Switching", until: now + HOLD.Switching, operation: { id: `model-${now}`, phase: "committed", validated: true } },
      }
    case "session.compaction.started":
      return { ...live, compaction: { id: `compaction-${now}`, phase: "running" } }
    case "session.compaction.ended":
      // The compacted summary was written: the package may now play the rebuild.
      return live.compaction ? { ...live, compaction: { ...live.compaction, phase: "committed", validated: true, until: now + HOLD.compacted } } : live
    case "session.compaction.failed":
      return live.compaction ? { ...live, compaction: { ...live.compaction, phase: "failed", until: now + HOLD.failed } } : live
    case "blackboard.written":
    case "blackboard.promoted":
      return { ...live, transient: { activity: "Absorbing", until: now + HOLD.Absorbing } }
    case "blackboard.contradiction":
    case "artifact.invalidated":
    case "artifact.regeneration_requested":
      return {
        ...live,
        transient: {
          activity: "Repairing",
          until: now + HOLD.Merging,
          operation: { id: `${event.type}-${now}`, phase: "running" },
        },
      }
    case "artifact.registered":
      return {
        ...live,
        transient: {
          activity: "Merging",
          until: now + HOLD.Merging,
          operation: { id: `artifact-${now}`, phase: "committed", validated: true },
        },
      }
    case "artifact.verified":
      return {
        ...live,
        transient: {
          activity: "Scanning",
          until: now + HOLD.Merging,
          operation: { id: `artifact-verified-${now}`, phase: "committed", validated: true },
        },
      }
    case "executive.decided":
      return {
        ...live,
        transient: {
          activity: data.previousMode && data.previousMode !== data.mode ? "Switching" : "Thinking",
          until: now + HOLD.Switching,
          operation: { id: `executive-${now}`, phase: "committed", validated: true },
        },
      }
    case "executive.contract.revised":
      return {
        ...live,
        transient: {
          activity: "Switching",
          until: now + HOLD.Switching,
          operation: { id: `contract-rev-${data.revision ?? now}`, phase: "committed", validated: true },
        },
      }
    case "context.assembled":
      if (Number(data.retrievedCount ?? 0) === 0 && Number(data.maskedCount ?? 0) === 0) return live
      return {
        ...live,
        transient: {
          activity: "Absorbing",
          label: STATE.retrieval,
          until: now + HOLD.Absorbing,
        },
      }
    case "context.compacted":
      return {
        ...live,
        compaction: {
          id: String(data.capsuleID ?? `capsule-${now}`),
          phase: "committed",
          validated: true,
          until: now + HOLD.compacted,
        },
      }
    case "context.transferred":
      return {
        ...live,
        transient: {
          activity: Array.isArray(data.unloadedSkills) && data.unloadedSkills.length > 0 ? "Switching" : "Merging",
          until: now + HOLD.Merging,
          operation: { id: `transfer-${now}`, phase: "committed", validated: true },
        },
      }
    case "context.conflict":
      return {
        ...live,
        transient: {
          activity: "Repairing",
          until: now + HOLD.Merging,
          operation: { id: `context-conflict-${now}`, phase: "running" },
        },
      }
    // §12.8 states from the learning, evolution, control and orchestration streams. Each source is deduplicated by its
    // last status (or revision), so a repeated or reordered event cannot replay a pose or resurrect an ended state.
    case "learning.procedure.changed": {
      const key = `procedure:${data.procedureID}`
      if (live.marks?.[key] === data.status) return live
      const next = mark(live, key, data.status)
      if (data.status === "candidate") return flash(next, now, "Scanning", STATE.discovery)
      if (data.status === "verified") return flash(next, now, "Absorbing", STATE.learning, { hold: HOLD.Absorbing })
      if (data.status === "quarantined") return flash(next, now, "Shielding", STATE.verification)
      return next
    }
    case "learning.job.changed": {
      const key = `job:${data.jobID}`
      if (live.marks?.[key] === data.status || live.marks?.[key] === "ended") return live
      const ended = data.status === "done" || data.status === "failed" || data.status === "cancelled"
      const next = mark(live, key, ended ? "ended" : data.status)
      if (data.status === "running")
        return data.kind === "consolidate"
          ? hold(next, key, { activity: "Compacting", label: STATE.consolidation, operation: { id: key, phase: "running" } }, now)
          : hold(next, key, { activity: "Absorbing", label: STATE.learning }, now)
      if (data.status === "paused") return hold(next, key, { activity: "Sleeping", label: STATE.paused }, now)
      if (data.kind === "consolidate" && data.status === "done")
        return flash(hold(next, key), now, "Compacting", STATE.consolidation, { operation: { id: key, phase: "committed", validated: true }, hold: HOLD.compacted })
      return hold(next, key)
    }
    case "evolution.mission.changed": {
      const key = `mission:${data.missionID}`
      const revision = Number(data.revision ?? 0)
      const seen = live.marks?.[`${key}#rev`]
      if (typeof seen === "number" && seen >= revision) return live
      const next = mark(mark(live, `${key}#rev`, revision), key, MISSION_ENDED.has(data.status) ? "ended" : data.status)
      switch (data.status) {
        case "paused":
          return hold(next, key, { activity: "Sleeping", label: STATE.paused, origin: "mission" }, now)
        case "blocked":
          return hold(next, key, { activity: "Approval", label: STATE.blocked, origin: "mission" }, now)
        case "awaiting_approval":
          return hold(next, key, { activity: "Approval", label: STATE.approval, origin: "mission" }, now)
        case "promoting":
          return hold(next, key, { activity: "Merging", label: STATE.activation, operation: { id: key, phase: "running" }, origin: "mission" }, now)
        case "snapshotting":
        case "preparing":
          return hold(next, key, { activity: "Evolving", label: STATE.development, operation: { id: key, phase: "running" }, origin: "mission" }, now)
        case "promoted":
          return flash(hold(next, key), now, "Success", STATE.completed, { verified: true, hold: HOLD.success })
        case "failed":
        case "quarantined":
          return flash(hold(next, key), now, "Error", STATE.failed, { hold: HOLD.failed })
        case "cancelled":
          return hold(next, key)
      }
      // Any other status (draft, authorized, candidate_ready, developing) ends a state the mission's status set; a running
      // step keeps its own, and the next step event says what the mission does next.
      return next.standing?.[key]?.origin === "mission" ? hold(next, key) : next
    }
    case "evolution.step.changed": {
      const key = `mission:${data.missionID}`
      const status = live.marks?.[key]
      // A step event after the mission ended, or while it is paused or blocked, is stale: the mission's state stands.
      if (status === "ended" || status === "paused" || status === "blocked" || status === "awaiting_approval") return live
      const signature = `${data.name}:${data.status}`
      if (live.marks?.[`${key}#step`] === signature) return live
      const next = mark(live, `${key}#step`, signature)
      const state = STEP[data.name]
      if (data.status === "running" && state)
        return hold(next, key, { ...state, origin: `step:${data.name}`, ...(state.activity === "Evolving" ? { operation: { id: `${key}:${data.name}`, phase: "running" as const } } : {}) }, now)
      // Only the step that holds the state ends it: a sibling with the same label finishing says nothing about this one.
      if (next.standing?.[key]?.origin === `step:${data.name}`) return hold(next, key)
      return next
    }
    case "evolution.release.changed": {
      const key = `release:${data.releaseID}`
      if (live.marks?.[key] === data.status) return live
      // After a release ends, only a restore (a rollback of it) starts it again; any other late event is stale.
      if (live.marks?.[`${key}#ended`] === "ended" && (data.status !== "restoring" || live.marks?.[key] === "restored")) return live
      const ending = ["activated", "healthy", "restored", "failed", "invalidated"].includes(data.status)
      const next = mark(mark(live, key, data.status), `${key}#ended`, ending ? "ended" : "open")
      // A rollback is recovery, whatever stage it is at; a merge-and-activate is release activation.
      const rollback = data.operation === "rollback" || data.status === "restoring" || data.status === "restored"
      const operation = { id: `${key}:${data.operation}`, phase: "running" as const }
      if (data.status === "blocked") return hold(next, key, { activity: "Approval", label: STATE.blocked }, now)
      if (data.status === "failed" || data.status === "invalidated") return flash(hold(next, key), now, "Error", STATE.failed, { hold: HOLD.failed })
      if (ending)
        return rollback
          ? flash(hold(next, key), now, "Repairing", STATE.recovery, { operation: { ...operation, phase: "committed", validated: true } })
          : flash(hold(next, key), now, "Merging", STATE.completed, { operation: { ...operation, phase: "committed", validated: true }, verified: true })
      if (rollback) return hold(next, key, { activity: "Repairing", label: STATE.recovery, operation }, now)
      if (data.status === "verifying") return hold(next, key, { activity: "Scanning", label: STATE.verification }, now)
      if (RELEASE_ACTIVE.has(data.status)) return hold(next, key, { activity: "Merging", label: STATE.activation, operation }, now)
      return hold(next, key)
    }
    case "control.stop.finished":
      return data.halted ? hold(live, "harness", { activity: "Sleeping", label: STATE.paused }, now) : hold(live, "harness")
    case "control.halt.changed":
      return data.halted ? hold(live, "harness", { activity: "Sleeping", label: STATE.paused }, now) : hold(live, "harness")
    case "orchestration.verifier.started": {
      const key = `run:${data.runID}:verifier:${data.sessionID}`
      // A verifier whose end, or whose run's end, was already seen stays ended.
      if (live.marks?.[key] !== undefined || live.marks?.[`run:${data.runID}`] === "ended") return live
      return hold(mark(live, key, "started"), key, { activity: "Scanning", label: STATE.verification }, now)
    }
    case "orchestration.verifier.ended": {
      const key = `run:${data.runID}:verifier:${data.sessionID}`
      if (live.marks?.[key] === "ended") return live
      return hold(mark(live, key, "ended"), key)
    }
    case "orchestration.node.recovered": {
      const key = `run:${data.runID}:recovered:${data.sessionID}:${data.attempt}`
      if (live.marks?.[key] !== undefined) return live
      const next = mark(live, key, data.strategy)
      if (data.strategy === "retry") return flash(next, now, "Repairing", STATE.recovery, { operation: { id: key, phase: "running" } })
      if (data.strategy === "reframe") return flash(next, now, "Switching", STATE.strategy, { operation: { id: key, phase: "committed", validated: true }, hold: HOLD.Switching })
      return next
    }
    case "orchestration.run.ended": {
      const key = `run:${data.runID}`
      if (live.marks?.[key] === "ended") return live
      const next = release(mark(live, key, "ended"), `${key}:`)
      if (data.outcome === "passed") return flash(next, now, "Success", STATE.completed, { verified: true, hold: HOLD.success })
      if (data.outcome === "escalated") return hold(next, `${key}:blocked`, { activity: "Approval", label: STATE.blocked }, now)
      return next
    }
  }
  return live
}

/**
 * After a reconnect the stream may have missed the events that end a standing state, a one-off pose, a compaction or a tool
 * call, so all are dropped and only what is read or heard again is shown. Deduplication marks stay: they only ever refuse events.
 */
export const reconnected = (live: Live): Live => ({
  ...live,
  running: false,
  stream: undefined,
  tools: {},
  compaction: undefined,
  standing: undefined,
  transient: undefined,
})

/** A helper that joined spawns; a helper that passed its check merges back. Other changes only update the record. */
export function observeChildren(live: Live, children: Snapshot["children"], now: number): Live {
  const known = live.children
  const joined = children.find((child) => !(child.sessionID in known))
  const merged = children.find((child) => child.state === "passed" && known[child.sessionID] !== "passed")
  const record = Object.fromEntries(children.map((child) => [child.sessionID, child.state]))
  // The first sight of a session's helpers is history, not news.
  if (Object.keys(known).length === 0 && !live.started) return { ...live, children: record }
  if (merged)
    return {
      ...live,
      children: record,
      transient: { activity: "Merging", until: now + HOLD.Merging, operation: { id: merged.sessionID, phase: "committed", validated: true } },
    }
  if (joined) return { ...live, children: record, transient: { activity: "Spawning", until: now + HOLD.Spawning } }
  return { ...live, children: record }
}

/** A stage the person picked: the bot evolves into it. */
export const evolve = (live: Live, now: number): Live => ({
  ...live,
  transient: { activity: "Evolving", until: now + HOLD.Evolving, operation: { id: `evolve-${now}`, phase: "committed", validated: true } },
})

/** The next time the pose changes by itself, so the host knows when to look again. */
export function expires(live: Live, now: number) {
  const times = [live.transient?.until, live.compaction?.until, live.succeeded === undefined ? undefined : live.succeeded + HOLD.success]
  return times.filter((time): time is number => time !== undefined && time > now).toSorted((a, b) => a - b)[0]
}

/** The standing state to show: a blocked or waiting state first (it needs the person), then the most recent. */
export function standingOf(live: Live): Standing | undefined {
  const all = Object.values(live.standing ?? {})
  if (all.length === 0) return undefined
  const needsYou = all.filter((item) => item.activity === "Approval").toSorted((a, b) => b.at - a.at)[0]
  return needsYou ?? all.toSorted((a, b) => b.at - a.at)[0]
}

export type Pose = {
  activity: Activity
  status?: "running" | "waiting" | "completed" | "failed"
  operation?: Operation
  verified?: boolean
  /** The §12.8 state in words, when an event named one; absent when the pose is plain work or rest. */
  label?: string
}

/** The pose of the events that belong to no session (learning, evolution, Stop-All): a one-off fact, then what stands. */
export function ambientPose(live: Live, now: number): Pose {
  const transient = live.transient
  if (transient && transient.until > now)
    return {
      activity: transient.activity,
      status: transient.activity === "Success" ? "completed" : transient.activity === "Error" ? "failed" : "running",
      operation: transient.operation,
      ...(transient.label ? { label: transient.label } : {}),
      ...(transient.verified ? { verified: true } : {}),
    }
  const standing = standingOf(live)
  if (standing)
    return {
      activity: standing.activity,
      status: standing.activity === "Approval" ? "waiting" : standing.activity === "Sleeping" ? undefined : "running",
      operation: standing.operation,
      label: standing.label,
    }
  return { activity: "Idle" }
}

/**
 * The pose for the bot, in the package's suggested priority: permission and error, then recovery, then compaction and
 * switching, then the one-off poses, then what stands for this session, then what the stream says, then idle. Success
 * needs the session's own evidence. A session at rest shows what the harness is doing outside any session (`ambient`).
 */
export function pose(snapshot: Snapshot, live: Live, now: number, ambient?: Live): Pose {
  const asked = (kind: Snapshot["asks"][number]["kind"]) => snapshot.asks.some((ask) => ask.kind === kind)
  if (snapshot.status === "error") return { activity: "Error", status: "failed", label: STATE.failed }
  if (asked("permission")) return { activity: "Approval", status: "waiting", label: STATE.approval }
  if (asked("block")) return { activity: "Approval", status: "waiting", label: STATE.blocked }
  if (asked("form")) return { activity: "Listening", status: "waiting" }
  if (snapshot.status === "retry") return { activity: "Repairing", status: "running", operation: { id: `retry-${snapshot.revision}`, phase: "running" }, label: STATE.recovery }
  const compaction = live.compaction
  if (compaction && (compaction.until === undefined || compaction.until > now))
    return { activity: "Compacting", status: "running", operation: { id: compaction.id, phase: compaction.phase, validated: compaction.validated } }
  const transient = live.transient
  if (transient && transient.until > now)
    return {
      activity: transient.activity,
      status: transient.activity === "Success" ? "completed" : "running",
      operation: transient.operation,
      ...(transient.label ? { label: transient.label } : {}),
      ...(transient.verified ? { verified: true } : {}),
    }
  const standing = standingOf(live)
  if (standing)
    return { activity: standing.activity, status: standing.activity === "Approval" ? "waiting" : "running", operation: standing.operation, label: standing.label }
  if (snapshot.status === "busy" || live.running) {
    const activity = live.stream ?? "Working"
    return { activity, status: "running", ...(activity === "Research" ? { label: STATE.research } : {}) }
  }
  const parts = snapshot.progress.open + snapshot.progress.satisfied + snapshot.progress.waived
  if (live.succeeded !== undefined && now - live.succeeded < HOLD.success) {
    // Every acceptance part closed with evidence is the harness's own verification; without parts there is nothing to verify.
    const verified = parts > 0 && snapshot.progress.open === 0
    return { activity: "Success", status: "completed", verified, ...(verified ? { label: STATE.completed } : {}) }
  }
  return ambient ? ambientPose(ambient, now) : { activity: "Idle" }
}
