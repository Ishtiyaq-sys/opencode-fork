/* oxlint-disable anti-slop/no-unknown-parameters, anti-slop/no-runtime-typeof, anti-slop/no-unsafe-dictionary-type, anti-slop/require-safety-comment-for-type-assertion -- this file is the parse boundary: a server of another version may send events this client does not know */
import type { ExperimentalOrchestrationRunsOutput } from "@opencode/client/promise"

export type RunStatus = "running" | "completed" | "failed" | "interrupted"

export interface HarnessNodeView {
  readonly sessionID: string
  readonly nodeID: string
  readonly template: string
  readonly tier: string
  readonly outcome?: "passed" | "failed" | "escalated" | "finished" | "stopped"
}

export interface HarnessRunView {
  readonly runID: string
  readonly callerSessionID: string
  readonly mission: string
  readonly route: string
  readonly status: RunStatus
  readonly nodes: readonly HarnessNodeView[]
}

export interface HarnessDecisionView {
  readonly sessionID?: string
  readonly action: string
  readonly resource: string
  readonly decision: "allow" | "ask" | "deny"
  readonly reason: string
}

export type BudgetScope = "session" | "chain" | "person"

export interface HarnessBudgetView {
  readonly scope: BudgetScope
  readonly used: number
  readonly limit: number
  readonly percent: number
}

export interface HarnessPanelState {
  readonly runs: readonly HarnessRunView[]
  readonly decisions: readonly HarnessDecisionView[]
  readonly spend: Readonly<Partial<Record<BudgetScope, HarnessBudgetView>>>
}

export const MAX_DECISIONS = 50

export function createEmptyHarnessState(): HarnessPanelState {
  return { runs: [], decisions: [], spend: {} }
}

export function selectHarnessPanelView(state: HarnessPanelState, sessionID?: string) {
  const runs = sessionID ? state.runs.filter((run) => run.callerSessionID === sessionID) : state.runs
  const scopes: readonly BudgetScope[] = ["session", "chain", "person"]

  const budgets = scopes.flatMap((scope) => {
    const entry = state.spend[scope]

    return entry ? [{ ...entry, clampedPercent: Math.max(0, Math.min(100, Math.round(entry.percent))) }] : []
  })

  return {
    runs,
    decisions: state.decisions,
    budgets,
    empty: {
      runs: runs.length === 0,
      decisions: state.decisions.length === 0,
      spend: budgets.length === 0,
    },
  }
}

type DecodedRunStarted = {
  readonly kind: "run.started"
  readonly runID: string
  readonly callerSessionID: string
  readonly mission: string
  readonly route: string
}

type DecodedNodeStarted = {
  readonly kind: "node.started"
  readonly runID: string
  readonly sessionID: string
  readonly nodeID: string
  readonly template: string
  readonly tier: string
}

type DecodedNodeEnded = {
  readonly kind: "node.ended"
  readonly runID: string
  readonly sessionID: string
  readonly outcome: "passed" | "failed" | "escalated"
}

type DecodedRunEnded = {
  readonly kind: "run.ended"
  readonly runID: string
  readonly outcome: "passed" | "failed" | "escalated"
  readonly reason: "completed" | "budget" | "interrupted" | "failed"
}

type DecodedActionDecided = {
  readonly kind: "action.decided"
  readonly decision: HarnessDecisionView
}

type DecodedBudgetThreshold = {
  readonly kind: "budget.threshold"
  readonly budget: HarnessBudgetView
}

export type DecodedHarnessEvent =
  | DecodedRunStarted
  | DecodedNodeStarted
  | DecodedNodeEnded
  | DecodedRunEnded
  | DecodedActionDecided
  | DecodedBudgetThreshold

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined

  return value as Record<string, unknown>
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function asFinite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function decodeRunStarted(data: unknown): DecodedRunStarted | undefined {
  const obj = asRecord(data)

  if (!obj) return undefined
  const runID = asString(obj.runID)
  const callerSessionID = asString(obj.callerSessionID)
  const mission = typeof obj.mission === "string" ? obj.mission : undefined
  const route = asString(obj.route)

  if (!runID || !callerSessionID || mission === undefined || !route) return undefined

  return { kind: "run.started", runID, callerSessionID, mission, route }
}

export function decodeNodeStarted(data: unknown): DecodedNodeStarted | undefined {
  const obj = asRecord(data)

  if (!obj) return undefined
  const runID = asString(obj.runID)
  const sessionID = asString(obj.sessionID)
  const nodeID = asString(obj.nodeID)
  const template = asString(obj.template)
  const tier = asString(obj.tier)

  if (!runID || !sessionID || !nodeID || !template || !tier) return undefined

  return { kind: "node.started", runID, sessionID, nodeID, template, tier }
}

export function decodeNodeEnded(data: unknown): DecodedNodeEnded | undefined {
  const obj = asRecord(data)

  if (!obj) return undefined
  const runID = asString(obj.runID)
  const sessionID = asString(obj.sessionID)
  const outcome = obj.outcome

  if (!runID || !sessionID) return undefined

  if (outcome !== "passed" && outcome !== "failed" && outcome !== "escalated") return undefined

  return { kind: "node.ended", runID, sessionID, outcome }
}

export function decodeRunEnded(data: unknown): DecodedRunEnded | undefined {
  const obj = asRecord(data)

  if (!obj) return undefined
  const runID = asString(obj.runID)
  const outcome = obj.outcome
  const reason = obj.reason

  if (!runID) return undefined

  if (outcome !== "passed" && outcome !== "failed" && outcome !== "escalated") return undefined

  if (reason !== "completed" && reason !== "budget" && reason !== "interrupted" && reason !== "failed") return undefined

  return { kind: "run.ended", runID, outcome, reason }
}

export function decodeActionDecided(data: unknown): DecodedActionDecided | undefined {
  const obj = asRecord(data)

  if (!obj) return undefined
  const action = asString(obj.action)
  const resource = typeof obj.resource === "string" ? obj.resource : undefined
  const decision = obj.decision
  const reason = typeof obj.reason === "string" ? obj.reason : undefined

  if (!action || resource === undefined || reason === undefined) return undefined

  if (decision !== "allow" && decision !== "ask" && decision !== "deny") return undefined
  const identity = asRecord(obj.identity)
  const sessionID = identity ? asString(identity.sessionID) : undefined

  return {
    kind: "action.decided",
    decision: { sessionID, action, resource, decision, reason },
  }
}

export function decodeBudgetThreshold(data: unknown): DecodedBudgetThreshold | undefined {
  const obj = asRecord(data)

  if (!obj) return undefined
  const scope = obj.scope
  const used = asFinite(obj.used)
  const limit = asFinite(obj.limit)
  const percent = asFinite(obj.percent)

  if (scope !== "session" && scope !== "chain" && scope !== "person") return undefined

  if (used === undefined || limit === undefined || percent === undefined) return undefined

  return { kind: "budget.threshold", budget: { scope, used, limit, percent } }
}

export function decodeHarnessEvent(event: { readonly type: string; readonly data: unknown }): DecodedHarnessEvent | undefined {
  if (event.type === "orchestration.run.started") return decodeRunStarted(event.data)

  if (event.type === "orchestration.node.started") return decodeNodeStarted(event.data)

  if (event.type === "orchestration.node.ended") return decodeNodeEnded(event.data)

  if (event.type === "orchestration.run.ended") return decodeRunEnded(event.data)

  if (event.type === "harness.action.decided") return decodeActionDecided(event.data)

  if (event.type === "harness.budget.threshold") return decodeBudgetThreshold(event.data)

  return undefined
}

function statusFromOutcome(
  outcome: "passed" | "failed" | "escalated" | "finished" | "stopped" | undefined,
  reason: "completed" | "budget" | "interrupted" | "failed" | undefined,
): RunStatus {
  if (!outcome) return "running"

  if (reason === "interrupted" || outcome === "stopped") return "interrupted"

  if (outcome === "passed" || outcome === "finished") return "completed"

  return "failed"
}

export function mapOrchestrationManifests(
  manifests: ExperimentalOrchestrationRunsOutput["data"],
): HarnessRunView[] {
  return manifests.map((item) => ({
    runID: item.run.id,
    callerSessionID: item.run.callerSessionID,
    mission: item.run.mission,
    route: item.run.route,
    status: statusFromOutcome(item.run.outcome, item.run.reason),
    nodes: item.nodes.map((node) => ({
      sessionID: node.sessionID,
      nodeID: node.nodeID,
      template: node.template,
      tier: node.tier,
      outcome: node.outcome,
    })),
  }))
}

export function mergeHarnessRuns(state: HarnessPanelState, history: readonly HarnessRunView[]): HarnessPanelState {
  const byId = new Map<string, HarnessRunView>()

  for (const run of history) byId.set(run.runID, run)

  for (const run of state.runs) byId.set(run.runID, run)

  return { ...state, runs: [...byId.values()] }
}

export function applyHarnessEvent(state: HarnessPanelState, event: DecodedHarnessEvent): HarnessPanelState {
  if (event.kind === "run.started") {
    const next: HarnessRunView = {
      runID: event.runID,
      callerSessionID: event.callerSessionID,
      mission: event.mission,
      route: event.route,
      status: "running",
      nodes: [],
    }

    const rest = state.runs.filter((item) => item.runID !== event.runID)

    return { ...state, runs: [next, ...rest] }
  }

  if (event.kind === "node.started") {
    const runs = state.runs.map((run) => {
      if (run.runID !== event.runID) return run
      const rest = run.nodes.filter((node) => node.sessionID !== event.sessionID)

      return {
        ...run,
        nodes: [
          ...rest,
          { sessionID: event.sessionID, nodeID: event.nodeID, template: event.template, tier: event.tier },
        ],
      }
    })

    return { ...state, runs }
  }

  if (event.kind === "node.ended") {
    const runs = state.runs.map((run) => {
      if (run.runID !== event.runID) return run

      return {
        ...run,
        nodes: run.nodes.map((node) =>
          node.sessionID === event.sessionID ? { ...node, outcome: event.outcome } : node,
        ),
      }
    })

    return { ...state, runs }
  }

  if (event.kind === "run.ended") {
    const status = statusFromOutcome(event.outcome, event.reason)
    const runs = state.runs.map((run) => (run.runID === event.runID ? { ...run, status } : run))

    return { ...state, runs }
  }

  if (event.kind === "action.decided") {
    return { ...state, decisions: [event.decision, ...state.decisions].slice(0, MAX_DECISIONS) }
  }

  return {
    ...state,
    spend: { ...state.spend, [event.budget.scope]: event.budget },
  }
}
