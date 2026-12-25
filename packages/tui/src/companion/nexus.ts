import type { Activity } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import type { Agent, NodeInput, Snapshot as NexusSnapshot, State, Transfer } from "../../../../vendor/companion/ethereal-nexus/src/index.mjs"
import type {
  OrchestrationArtifactItemView,
  OrchestrationBlackboardItemView,
  OrchestrationContextDiagnostics,
  OrchestrationExecutiveWhyView,
} from "@opencode/client"
import type { Run } from "../feature-plugins/sidebar/orchestration"
import { nodeState, type NodeState } from "../feature-plugins/sidebar/orchestration-motion"

const KIND = { lead: "Planning", worker: "Implementation", verifier: "Verification" } as const
const ROLE = { lead: "Planner", worker: "Implementer", verifier: "Verifier" } as const
/** The package pose for what the harness says a node is doing; each one is an observed state, none is guessed. */
const POSE: Record<NodeState, Activity> = {
  handoff: "Spawning",
  waiting: "Approval",
  conducting: "Thinking",
  checking: "Scanning",
  working: "Working",
  passed: "Success",
  failed: "Error",
  escalated: "Approval",
  finished: "Idle",
  stopped: "Idle",
}
const SCOUT = /scout|explore|research/i
/** The Nexus motion study a node's real state plays (DESIGN-SPEC motions); a state with no gesture plays none. */
const MOTION: Partial<Record<NodeState, string>> = {
  handoff: "Child spawning",
  waiting: "Waiting",
  conducting: "Gathering",
  checking: "Operate station",
  working: "Operate station",
}

/**
 * The newest orchestration run as a workflow snapshot. One real node is one node: a delegated node depends on the node that
 * delegated to it, and each verifier session is a Verification node after the node it checked. Nothing is shown as
 * verified unless the orchestration verdict passed, and progress stays unknown because the ledger has none.
 */
export function nexusSnapshot(
  run: Run | undefined,
  revision: number,
  live: { now?: number; blocked?: ReadonlySet<string> } = {},
): NexusSnapshot | undefined {
  if (!run) return undefined
  const ended = run.run.outcome !== undefined
  const state = (outcome: Run["nodes"][number]["outcome"]): State =>
    outcome === "passed" || outcome === "finished" ? "completed" : outcome === "failed" ? "failed" : outcome === "escalated" ? "blocked" : outcome === "stopped" || ended ? "cancelled" : "running"
  const known = new Set(run.nodes.map((node) => node.sessionID as string))
  const nodes: NodeInput[] = run.nodes.flatMap((node) => [
    {
      id: node.sessionID,
      name: `${node.nodeID} (${node.template})`,
      kind: SCOUT.test(node.template) ? ("Research" as const) : KIND[node.template],
      deps: known.has(node.parentSessionID) ? [node.parentSessionID] : [],
      state: state(node.outcome),
      progress: null,
      verified: node.outcome === "passed",
      // Failed attempts before this one, from the ledger; the model the node started on, when Keel recorded it.
      ...((node.attempts ?? 1) > 1 ? { retry: (node.attempts ?? 1) - 1 } : {}),
      ...(node.model ? { model: node.model } : {}),
    },
    // A targeted recovery is a branch off the node it recovers: retry, reframe or stop, with the ledger's reason.
    ...(node.recovery
      ? [
          {
            id: `${node.sessionID}:recovery`,
            name: `Recovery ${node.recovery.attempt} (${node.recovery.strategy})`,
            kind: "Recovery" as const,
            deps: [node.sessionID],
            state:
              node.outcome !== undefined
                ? state(node.outcome)
                : node.recovery.strategy === "stop"
                  ? ("blocked" as const)
                  : ended
                    ? ("cancelled" as const)
                    : ("running" as const),
            progress: null,
            verified: false,
            required: false,
          },
        ]
      : []),
    ...node.verifierSessionIDs.map((id) => ({
      id,
      name: `Check ${node.nodeID}`,
      kind: KIND.verifier,
      deps: [node.sessionID],
      state: node.outcome === undefined ? ("running" as const) : state(node.outcome),
      progress: null,
      verified: node.outcome === "passed",
    })),
  ])
  const now = live.now ?? Date.now()
  const agents: Agent[] = run.nodes.flatMap((node) => {
    const phase = nodeState(node, now, live.blocked)
    return [
      {
        id: node.sessionID,
        taskId: node.sessionID,
        role: ROLE[node.template],
        activity: node.outcome === undefined && ended ? ("Idle" as const) : POSE[phase],
        state: phase === "waiting" ? ("waiting" as const) : state(node.outcome),
        motion: node.outcome === undefined && ended ? null : motionOf(phase, node.sessionID),
        parent: node.hops === 0,
        verified: node.outcome === "passed",
      },
      // A verifier session is a node of its own, and it is scanning until the verdict is in.
      ...node.verifierSessionIDs.map((id) => ({
        id,
        taskId: id,
        role: ROLE.verifier,
        activity: node.outcome === undefined ? (ended ? ("Idle" as const) : ("Scanning" as const)) : POSE[node.outcome],
        state: node.outcome === undefined ? state(undefined) : state(node.outcome),
        parent: false,
        verified: node.outcome === "passed",
      })),
    ]
  })
  // A finished node hands its result to the node that delegated to it; only an accepted or a failed result is drawn.
  const transfers: Transfer[] = run.nodes.flatMap((node) =>
    known.has(node.parentSessionID) && (node.outcome === "passed" || node.outcome === "finished" || node.outcome === "failed")
      ? [{ id: `${node.sessionID}:result`, from: node.sessionID, to: node.parentSessionID, label: "result", state: node.outcome !== "failed" ? ("delivered" as const) : ("failed" as const), progress: null }]
      : [],
  )
  return {
    sessionId: run.run.callerSessionID,
    revision,
    nodes,
    agents,
    transfers,
    events: runEvents(run),
    status: !ended ? "running" : run.run.outcome === "passed" || run.run.outcome === "finished" ? "completed" : run.run.outcome === "failed" ? "failed" : run.run.outcome === "stopped" ? "cancelled" : "blocked",
    verified: run.run.outcome === "passed",
  }
}

/**
 * The run's story in the ledger's own facts: recoveries with their reasons, results kept while other nodes recover or
 * fail, the skill and model each specialist was given, and the evidence summary a node ended with. Nothing is added that
 * the run record does not hold.
 */
export function runEvents(run: Run): string[] {
  // Another node still recovering, or one that failed: a passed node's result is then what the run keeps.
  const troubled = (self: Run["nodes"][number]) =>
    run.nodes.some((node) => node !== self && ((node.recovery !== undefined && node.outcome === undefined) || node.outcome === "failed" || node.outcome === "escalated"))
  return run.nodes
    .toSorted((a, b) => a.timeCreated - b.timeCreated)
    .flatMap((node) => [
      `${node.nodeID} started as ${node.template}${node.skill ? ` with skill ${node.skill}` : ""}${node.model ? ` on ${node.model}` : ""}`,
      ...(node.recovery ? [`${node.nodeID} recovery ${node.recovery.attempt}: ${node.recovery.strategy} (${node.recovery.reason})`] : []),
      // A passed node's ledger row stands while other nodes recover: the run reuses it instead of redoing the work.
      ...(node.outcome !== undefined
        ? [`${node.nodeID} ${node.outcome}${node.outcome === "passed" && troubled(node) ? " (result kept while the run recovers)" : ""}${node.summary ? `: ${node.summary}` : ""}`]
        : []),
    ])
    .slice(-100)
}

const motionOf = (phase: NodeState, id: string) => {
  const name = MOTION[phase]
  return name ? { name, id: `${id}:${name}`, targetTaskId: id } : null
}

export interface ArtifactGraphHandoff {
  readonly entryID: string
  readonly fromNodeID: string
  readonly toNodeID: string
  readonly scope: string
  readonly key: string
  readonly summary: string
  readonly artifactRef?: string
}

export interface ArtifactDependencyGraph {
  readonly nodes: ReadonlyArray<OrchestrationArtifactItemView>
  readonly tiers: ReadonlyArray<ReadonlyArray<OrchestrationArtifactItemView>>
  readonly upstream: ReadonlyMap<string, ReadonlySet<string>>
  readonly downstream: ReadonlyMap<string, ReadonlySet<string>>
  readonly edges: ReadonlyArray<{ readonly fromID: string; readonly toID: string; readonly relation: string }>
  readonly handoffs: ReadonlyArray<ArtifactGraphHandoff>
  readonly synchronized: boolean
  readonly outdatedCount: number
}

/**
 * Projects authoritative `artifact_registry` rows and Blackboard handoffs into topological dependency tiers for Nexus V2.
 * Pure deterministic layout: zero simulated data.
 */
export function buildArtifactDependencyGraph(
  artifacts: ReadonlyArray<OrchestrationArtifactItemView>,
  blackboardEntries: ReadonlyArray<OrchestrationBlackboardItemView> = [],
): ArtifactDependencyGraph {
  const byID = new Map(artifacts.map((item) => [item.id, item]))
  const directUp = new Map<string, Set<string>>()
  const directDown = new Map<string, Set<string>>()
  const edges: Array<{ readonly fromID: string; readonly toID: string; readonly relation: string }> = []

  for (const item of artifacts) {
    if (!directUp.has(item.id)) directUp.set(item.id, new Set())
    if (!directDown.has(item.id)) directDown.set(item.id, new Set())
  }

  // Map any superseded upstream artifact ID to its current visible version via `supersedes` dependencies.
  const supersededBy = new Map<string, string>()
  for (const item of artifacts) {
    for (const dep of item.dependencies) {
      if (dep.relation === "supersedes") {
        supersededBy.set(dep.artifactID, item.id)
      }
    }
  }

  // First wire exact and explicit `supersedes` edges; track items that still have unresolved upstream deps.
  const unresolvedItems: Array<OrchestrationArtifactItemView> = []
  for (const item of artifacts) {
    let hadUnresolved = false
    for (const dep of item.dependencies) {
      if (dep.relation === "supersedes") continue
      const targetID = byID.has(dep.artifactID) ? dep.artifactID : supersededBy.get(dep.artifactID)
      if (!targetID || targetID === item.id) {
        hadUnresolved = true
        continue
      }
      directUp.get(item.id)?.add(targetID)
      directDown.get(targetID)?.add(item.id)
      edges.push({ fromID: targetID, toID: item.id, relation: dep.relation })
    }
    if (hadUnresolved) unresolvedItems.push(item)
  }

  // Only fall back to `invalidatedByArtifactID` when an item has NO resolved upstream edges at all
  // (avoids collapsing multi-hop chains when intermediate parents already resolved).
  for (const item of unresolvedItems) {
    if ((directUp.get(item.id)?.size ?? 0) > 0) continue
    const fallback = item.invalidatedByArtifactID
    if (!fallback || fallback === item.id || !byID.has(fallback)) continue
    directUp.get(item.id)?.add(fallback)
    directDown.get(fallback)?.add(item.id)
    edges.push({ fromID: fallback, toID: item.id, relation: "invalidated_by" })
  }

  const walk = (start: string, adjacency: ReadonlyMap<string, ReadonlySet<string>>): ReadonlySet<string> => {
    const visited = new Set<string>()
    const queue = [...(adjacency.get(start) ?? [])]
    while (queue.length > 0) {
      const current = queue.shift()!
      if (visited.has(current)) continue
      visited.add(current)
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next)) queue.push(next)
      }
    }
    return visited
  }

  const upstream = new Map<string, ReadonlySet<string>>()
  const downstream = new Map<string, ReadonlySet<string>>()
  const depth = new Map<string, number>()

  const computeDepth = (id: string, visiting = new Set<string>()): number => {
    const cached = depth.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 0
    visiting.add(id)
    const parents = [...(directUp.get(id) ?? [])]
    const value = parents.length === 0 ? 0 : Math.max(...parents.map((p) => computeDepth(p, visiting) + 1))
    visiting.delete(id)
    depth.set(id, value)
    return value
  }

  for (const item of artifacts) {
    upstream.set(item.id, walk(item.id, directUp))
    downstream.set(item.id, walk(item.id, directDown))
    computeDepth(item.id)
  }

  const maxDepth = artifacts.length === 0 ? -1 : Math.max(...artifacts.map((item) => depth.get(item.id) ?? 0))
  const tiers: Array<ReadonlyArray<OrchestrationArtifactItemView>> = []
  for (let level = 0; level <= maxDepth; level++) {
    const levelNodes = artifacts
      .filter((item) => (depth.get(item.id) ?? 0) === level)
      .toSorted((a, b) => Number(b.canonical) - Number(a.canonical) || a.path.localeCompare(b.path))
    if (levelNodes.length > 0) tiers.push(levelNodes)
  }

  const handoffs: ReadonlyArray<ArtifactGraphHandoff> = blackboardEntries
    .filter((entry) => entry.handoffToNodeID !== undefined)
    .map((entry) => ({
      entryID: entry.id,
      fromNodeID: entry.authorNodeID,
      toNodeID: entry.handoffToNodeID!,
      scope: entry.scope,
      key: entry.key,
      summary: entry.summary,
      ...(entry.artifactRef === undefined ? {} : { artifactRef: entry.artifactRef }),
    }))

  const outdatedCount = artifacts.filter(
    (item) => !item.valid || item.statusDetail === "outdated" || item.statusDetail === "invalid" || item.statusDetail === "unavailable",
  ).length

  return {
    nodes: tiers.flat(),
    tiers,
    upstream,
    downstream,
    edges,
    handoffs,
    synchronized: artifacts.length > 0 && outdatedCount === 0,
    outdatedCount,
  }
}

export interface NexusContextOverlay {
  readonly modeLabel: string
  readonly revision: number
  readonly topology: string
  readonly activeSkills: ReadonlyArray<string>
  readonly checkpointID?: string
  readonly restoredAt?: number
  readonly tokensUsed?: number
  readonly tokenBudget?: number
  readonly conflictsCount: number
  readonly lastTransferSummary?: string
}

/** Projects authoritative Executive & Context Diagnostics onto Nexus DAG views without modifying DAG physics. */
export function buildContextOverlay(
  why?: OrchestrationExecutiveWhyView | null,
  context?: OrchestrationContextDiagnostics | null,
): NexusContextOverlay | undefined {
  const diag = context ?? why?.context
  if (!why && !diag) return undefined
  const capsule = diag?.capsule
  const transfer = diag?.lastTransfer
  return {
    modeLabel: why?.modeLabel ?? (diag ? `Mode · ${diag.mode}` : "Direct"),
    revision: why?.revision ?? capsule?.contractRevision ?? 1,
    topology: why?.explanation.topology ?? capsule?.activeSkills[0]?.topology ?? "single",
    activeSkills: why?.explanation.skills ?? capsule?.activeSkills.map((s) => s.id) ?? [],
    ...(capsule ? { checkpointID: capsule.capsuleID } : {}),
    ...(capsule?.restoredAt ? { restoredAt: capsule.restoredAt } : {}),
    ...(diag ? { tokensUsed: diag.totalTokens, tokenBudget: diag.effectiveBudgetTokens } : {}),
    conflictsCount: diag?.conflicts.length ?? 0,
    ...(transfer
      ? { lastTransferSummary: `${transfer.kind}: ${transfer.fromActor} → ${transfer.toActor}` }
      : {}),
  }
}
