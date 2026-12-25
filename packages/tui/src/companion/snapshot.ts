import type { AgentSnapshot, Snapshot as CompanionSnapshot } from "../../../../vendor/companion/ethereal-v5/src/live.mjs"
import type { Snapshot } from "../feature-plugins/system/snapshot"
import { fresh, pose, type Live } from "./activity"

const ROLE = { worker: "Implementer", lead: "Planner", verifier: "Verifier" } as const

const child = (item: Snapshot["children"][number]): AgentSnapshot => ({
  id: item.sessionID,
  role: ROLE[item.role],
  ...(item.state === "running"
    ? { activity: "Working", status: "running" }
    : item.state === "passed"
      ? // A passed node was checked by the orchestration verifier, so it is the host's own evidence.
        { activity: "Success", status: "completed", verified: true }
      : item.state === "finished" || item.state === "stopped"
        ? // Ended, but nobody checked it.
          { activity: "Idle", status: "completed" }
        : item.state === "failed"
        ? { activity: "Error", status: "failed" }
        : { activity: "Approval", status: "blocked" }),
})

/**
 * The harness snapshot (`G1`) and the live event stream as the companion's snapshot. Only facts the harness has are
 * passed on: the model, the context fraction and any progress it cannot measure stay absent, and success is shown only
 * when the session's acceptance parts are all closed. `revision` is the caller's: the package ignores a revision it has
 * seen, and the live pose changes between server revisions.
 */
export function companionSnapshot(snapshot: Snapshot, live: Live = fresh(), now = Date.now(), revision = snapshot.revision, ambient?: Live): CompanionSnapshot {
  const { label: _label, ...posed } = pose(snapshot, live, now, ambient)
  const parts = snapshot.progress.open + snapshot.progress.satisfied + snapshot.progress.waived
  return {
    sessionId: snapshot.sessionID,
    revision,
    permission: snapshot.asks.some((ask) => ask.kind !== "form"),
    ...posed,
    // A finished helper leaves the scene (its pass already played Fusion on the parent). An escalated one has ended too: the
    // snapshot never learns its run closed, so keeping it would leave it beside the bot for good; the run's question is an ask.
    children: snapshot.children.filter((item) => item.state === "running").map(child),
    ...(parts > 0 ? { progress: (snapshot.progress.satisfied + snapshot.progress.waived) / parts } : {}),
    ...(snapshot.cost.usd > 0 ? { cost: snapshot.cost.usd } : {}),
    ...(snapshot.checkpoint ? { checkpoint: String(snapshot.checkpoint.at) } : {}),
  }
}

/** The month a bot was picked in, as `YYYY-MM`. A bot keeps its form until the month ends and is picked again after. */
export const monthOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
