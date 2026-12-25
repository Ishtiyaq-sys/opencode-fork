import type { Plugin } from "@opencode/plugin/tui"
import type { Run } from "../sidebar/orchestration"

type Node = Run["nodes"][number]

const TRUSTED = { headers: { "x-opencode-client": "tui" } }

/** Whether this node is still at work, so that it can be stopped or handed to someone else. */
export const working = (run: Run, node: Node) => run.run.outcome === undefined && node.outcome === undefined

/** The running lead that planned a task, or undefined when the session that started the run did. */
export const plannerOf = (run: Run, node?: Node) =>
  run.nodes.find(
    (item) =>
      item.template === "lead" && working(run, item) && (node ? item.sessionID === node.parentSessionID : item.hops === 0),
  )

const located = (context: Plugin.Context, sessionID: string) => {
  const directory = context.data.session.get(sessionID)?.location?.directory
  return directory ? { location: { directory } } : {}
}

/** Amends the contract of the session that started the run. Rejects with the reason when it was not applied. */
export async function amendContract(context: Plugin.Context, run: Run, amendment: string) {
  const sessionID = run.run.callerSessionID
  const target = { ...located(context, sessionID), sessionID, runID: run.run.id }
  const api = context.client.experimental.orchestration
  const why = (await api.why(target).catch(() => undefined))?.data
  if (!why) throw new Error("This run has no contract to steer (it may have finished)")
  const result = (await api.steer({ ...target, expectedRevision: why.revision, amendment }, TRUSTED)).data
  if (!result.ok) throw new Error(result.conflictReason ?? "the contract changed; try again")
  return result
}

/** Tells whoever planned the task about a change to the plan; they act on it at their next step. */
export const amendPlan = (context: Plugin.Context, run: Run, amendment: string, node?: Node): Promise<unknown> => {
  // A session's own subagents have no contract: the one named hears it, else the session that started them.
  if (run.run.route === "direct")
    return context.client.session.prompt({ sessionID: node?.sessionID ?? run.run.callerSessionID, text: amendment })
  const lead = plannerOf(run, node)
  return lead
    ? context.client.session.prompt({ sessionID: lead.sessionID, text: amendment })
    : amendContract(context, run, amendment)
}

/**
 * Stops one node by interrupting its session: the runner records it (and its Kernel task) as cancelled and its siblings
 * carry on.
 */
export const stopNode = (context: Plugin.Context, node: Node) =>
  context.client.session.interrupt({ sessionID: node.sessionID })
