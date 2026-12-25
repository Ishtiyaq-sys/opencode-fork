import { expect, test } from "bun:test"
import { ambientPose, fresh, pose, reconnected, STATE, step, type Live } from "../src/companion/activity"
import { nexusSnapshot, runEvents } from "../src/companion/nexus"
import { companionSnapshot } from "../src/companion/snapshot"
import type { Run } from "../src/feature-plugins/sidebar/orchestration"
import { AMBIENT, routeEvent } from "../src/feature-plugins/system/companion"
import type { Snapshot } from "../src/feature-plugins/system/snapshot"

const idle: Snapshot = {
  sessionID: "ses_caller",
  revision: 1,
  updated: 0,
  status: "idle",
  activity: { steps: 0 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
}

const fold = (events: Array<{ type: string; data: Record<string, unknown> }>, now = 1000, start: Live = fresh()) =>
  events.reduce((live, event, index) => step(live, event, now + index), start)

test("each §12.8 state comes from its own real event", () => {
  const cases: Array<[string, Record<string, unknown>, string, string]> = [
    ["learning.procedure.changed", { procedureID: "p1", status: "candidate" }, "Scanning", STATE.discovery],
    ["learning.job.changed", { jobID: "j1", kind: "run_outcome", status: "running" }, "Absorbing", STATE.learning],
    [
      "learning.job.changed",
      { jobID: "j2", kind: "consolidate", status: "running" },
      "Compacting",
      STATE.consolidation,
    ],
    [
      "evolution.step.changed",
      { missionID: "m1", name: "modify_source", status: "running" },
      "Evolving",
      STATE.development,
    ],
    [
      "evolution.step.changed",
      { missionID: "m1", name: "live_acceptance", status: "running" },
      "Scanning",
      STATE.testing,
    ],
    [
      "evolution.step.changed",
      { missionID: "m1", name: "independent_review", status: "running" },
      "Scanning",
      STATE.verification,
    ],
    [
      "evolution.step.changed",
      { missionID: "m1", name: "change_strategy", status: "running" },
      "Switching",
      STATE.strategy,
    ],
    ["evolution.step.changed", { missionID: "m1", name: "diagnose", status: "running" }, "Repairing", STATE.recovery],
    [
      "evolution.release.changed",
      { releaseID: "r1", missionID: "m1", status: "activating", operation: "activate" },
      "Merging",
      STATE.activation,
    ],
    ["evolution.mission.changed", { missionID: "m2", status: "paused", revision: 3 }, "Sleeping", STATE.paused],
    ["evolution.mission.changed", { missionID: "m3", status: "blocked", revision: 3 }, "Approval", STATE.blocked],
    ["evolution.mission.changed", { missionID: "m4", status: "promoted", revision: 9 }, "Success", STATE.completed],
    ["control.stop.finished", { reportID: "s1", scope: "global", halted: true, residual: 0 }, "Sleeping", STATE.paused],
  ]
  for (const [type, data, activity, label] of cases) {
    const posed = ambientPose(step(fresh(), { type, data }, 1000), 1001)
    expect([type, posed.activity, posed.label]).toEqual([type, activity, label])
  }
})

test("a context retrieval and a research tool carry their state's name; plain work carries none", () => {
  const retrieved = step(fresh(), { type: "context.assembled", data: { retrievedCount: 3 } }, 0)
  expect(pose(idle, retrieved, 1)).toMatchObject({ activity: "Absorbing", label: STATE.retrieval })
  const researching = fold(
    [
      { type: "session.execution.started", data: {} },
      { type: "session.tool.input.started", data: { id: "t1", name: "websearch" } },
    ],
    0,
  )
  expect(pose({ ...idle, status: "busy" }, researching, 10_000)).toMatchObject({
    activity: "Research",
    label: STATE.research,
  })
  const working = fold([{ type: "session.execution.started", data: {} }], 0)
  expect(pose({ ...idle, status: "busy" }, working, 10_000).label).toBeUndefined()
})

test("a standing state lasts until its source ends it, not until a timer runs out", () => {
  const running = step(
    fresh(),
    { type: "evolution.step.changed", data: { missionID: "m1", name: "build", status: "running" } },
    0,
  )
  // An hour later the step is still running, so the state still stands.
  expect(ambientPose(running, 3_600_000)).toMatchObject({ activity: "Evolving", label: STATE.development })
  const finished = step(
    running,
    { type: "evolution.step.changed", data: { missionID: "m1", name: "build", status: "passed" } },
    10,
  )
  expect(ambientPose(finished, 3_600_000).activity).toBe("Idle")
  const resumed = step(
    step(fresh(), { type: "control.stop.finished", data: { halted: true } }, 0),
    { type: "control.halt.changed", data: { halted: false } },
    1,
  )
  expect(ambientPose(resumed, 2).activity).toBe("Idle")
})

test("duplicated, stale and out-of-order events change nothing", () => {
  const paused = step(
    fresh(),
    { type: "evolution.mission.changed", data: { missionID: "m1", status: "paused", revision: 5 } },
    0,
  )
  // An older revision arriving late cannot undo the pause.
  const stale = step(
    paused,
    { type: "evolution.mission.changed", data: { missionID: "m1", status: "developing", revision: 4 } },
    1,
  )
  expect(ambientPose(stale, 2)).toMatchObject({ label: STATE.paused })
  // A step event while paused is stale too.
  const step1 = step(
    stale,
    { type: "evolution.step.changed", data: { missionID: "m1", name: "build", status: "running" } },
    2,
  )
  expect(ambientPose(step1, 3)).toMatchObject({ label: STATE.paused })
  // A newer revision resumes, and its steps take over again.
  const resumed = step(
    step1,
    { type: "evolution.mission.changed", data: { missionID: "m1", status: "developing", revision: 6 } },
    3,
  )
  expect(ambientPose(resumed, 4).activity).toBe("Idle")
  // A step after the mission ended cannot resurrect it.
  const done = step(
    resumed,
    { type: "evolution.mission.changed", data: { missionID: "m1", status: "cancelled", revision: 7 } },
    4,
  )
  const late = step(
    done,
    { type: "evolution.step.changed", data: { missionID: "m1", name: "build", status: "running" } },
    5,
  )
  expect(ambientPose(late, 6).activity).toBe("Idle")
  // A repeated recovery does not replay its pose after it ended.
  const recovered = {
    type: "orchestration.node.recovered",
    data: { runID: "r1", sessionID: "s1", attempt: 2, strategy: "retry", reason: "flaky" },
  }
  const once = step(fresh(), recovered, 0)
  expect(pose(idle, once, 1)).toMatchObject({ activity: "Repairing", label: STATE.recovery })
  expect(step(once, recovered, 100_000)).toBe(once)
  // A verifier that ended before its start was seen stays ended.
  const ended = step(
    fresh(),
    { type: "orchestration.verifier.ended", data: { runID: "r1", sessionID: "v1", nodeID: "n", pass: true } },
    0,
  )
  const startLate = step(
    ended,
    { type: "orchestration.verifier.started", data: { runID: "r1", sessionID: "v1", nodeID: "n" } },
    1,
  )
  expect(pose(idle, startLate, 2).activity).toBe("Idle")
})

test("a run's events reach the session that started it: verification, recovery, strategy switch, blocked, completed", () => {
  const callers = new Map<string, string>()
  const events = [
    { type: "orchestration.run.started", data: { runID: "r1", callerSessionID: "ses_caller" } },
    {
      type: "orchestration.verifier.started",
      data: { runID: "r1", sessionID: "ses_v", nodeID: "work", parentSessionID: "ses_w" },
    },
  ]
  for (const event of events) expect(routeEvent(event, callers)).toBe("ses_caller")
  let live = fold(events)
  expect(pose(idle, live, 2000)).toMatchObject({ activity: "Scanning", label: STATE.verification })
  live = step(
    live,
    { type: "orchestration.verifier.ended", data: { runID: "r1", sessionID: "ses_v", nodeID: "work", pass: false } },
    1500,
  )
  expect(pose(idle, live, 1501).activity).toBe("Idle")
  live = step(
    live,
    {
      type: "orchestration.node.recovered",
      data: { runID: "r1", sessionID: "ses_w", attempt: 1, strategy: "reframe", reason: "wrong plan" },
    },
    2000,
  )
  expect(pose(idle, live, 2001)).toMatchObject({ activity: "Switching", label: STATE.strategy })
  // One node escalating is its parent's to handle; the run is still at work, so nothing says blocked.
  live = step(
    live,
    { type: "orchestration.node.ended", data: { runID: "r1", sessionID: "ses_w", outcome: "escalated" } },
    9000,
  )
  expect(pose(idle, live, 9001).label).not.toBe(STATE.blocked)
  // A run that ends escalated needs the person.
  const escalated = step(
    live,
    { type: "orchestration.run.ended", data: { runID: "r1", outcome: "escalated", reason: "stuck" } },
    9000,
  )
  expect(pose(idle, escalated, 9001)).toMatchObject({ activity: "Approval", status: "waiting", label: STATE.blocked })
  live = escalated
  // The person sends the session on: the blocked state ends with the next execution.
  live = step(live, { type: "session.execution.started", data: {} }, 9002)
  expect(standingLabels(live)).not.toContain(STATE.blocked)
  const ended = { type: "orchestration.run.ended", data: { runID: "r2b", outcome: "passed", reason: "done" } }
  callers.set("r2b", "ses_caller")
  expect(routeEvent(ended, callers)).toBe("ses_caller")
  live = step(live, ended, 20_000)
  expect(pose(idle, live, 20_001)).toMatchObject({
    activity: "Success",
    status: "completed",
    verified: true,
    label: STATE.completed,
  })
  expect(Object.keys(live.standing ?? {})).toEqual([])
  expect(routeEvent({ type: "orchestration.run.ended", data: { runID: "r1" } }, callers)).toBe("ses_caller")
  // Forgotten after it ended, so a later stray event for it reaches no bot.
  expect(routeEvent({ type: "orchestration.node.recovered", data: { runID: "r1" } }, callers)).toBeUndefined()
  // Without the run's start, its first node names the caller.
  expect(
    routeEvent(
      { type: "orchestration.node.started", data: { runID: "r2", parentSessionID: "ses_other", hops: 0 } },
      callers,
    ),
  ).toBe("ses_other")
})

const standingLabels = (live: Live) => Object.values(live.standing ?? {}).map((item) => item.label)

test("events without a session go to the ambient record; others without a session go nowhere", () => {
  const callers = new Map<string, string>()
  expect(routeEvent({ type: "learning.job.changed", data: { jobID: "j" } }, callers)).toBe(AMBIENT)
  expect(routeEvent({ type: "evolution.mission.changed", data: { missionID: "m" } }, callers)).toBe(AMBIENT)
  expect(routeEvent({ type: "control.halt.changed", data: { halted: false } }, callers)).toBe(AMBIENT)
  expect(routeEvent({ type: "control.backup.changed", data: {} }, callers)).toBeUndefined()
  expect(routeEvent({ type: "session.text.started", data: { sessionID: "ses_x" } }, callers)).toBe("ses_x")
})

test("a session at rest shows the harness's ambient state; a busy session keeps its own", () => {
  const ambient = step(
    fresh(),
    { type: "evolution.mission.changed", data: { missionID: "m1", status: "awaiting_approval", revision: 2 } },
    0,
  )
  expect(pose(idle, fresh(), 10, ambient)).toMatchObject({ activity: "Approval", label: STATE.approval })
  expect(pose({ ...idle, status: "busy" }, fresh(), 10, ambient)).toMatchObject({ activity: "Working" })
  // The package gets no label; it is the host's words.
  expect("label" in companionSnapshot(idle, fresh(), 10, 1, ambient)).toBe(false)
  expect(companionSnapshot(idle, fresh(), 10, 1, ambient)).toMatchObject({ activity: "Approval" })
})

test("a blocked state outranks a newer one, and a burst of many sources stays bounded", () => {
  let live = step(
    fresh(),
    { type: "evolution.mission.changed", data: { missionID: "a", status: "blocked", revision: 1 } },
    0,
  )
  live = step(live, { type: "learning.job.changed", data: { jobID: "j", kind: "teach", status: "running" } }, 5)
  expect(ambientPose(live, 6)).toMatchObject({ label: STATE.blocked })
  for (let index = 0; index < 600; index++)
    live = step(
      live,
      { type: "learning.procedure.changed", data: { procedureID: `p${index}`, status: "retired" } },
      10 + index,
    )
  expect(Object.keys(live.marks ?? {}).length).toBeLessThanOrEqual(256)
})

const recovering = (outcome?: "passed" | "failed" | "escalated"): Run => ({
  run: { id: "orn_1", callerSessionID: "ses_caller", mission: "m", route: "hierarchy", timeCreated: 0 },
  nodes: [
    {
      sessionID: "ses_lead",
      runID: "orn_1",
      parentSessionID: "ses_caller",
      nodeID: "lead",
      template: "lead",
      tier: "frontier",
      hops: 0,
      tainted: false,
      verifierSessionIDs: [],
      timeCreated: 0,
      outcome: "passed",
      skill: "planning",
      model: "omniroute/gpt-mini",
    },
    {
      sessionID: "ses_work",
      runID: "orn_1",
      parentSessionID: "ses_lead",
      nodeID: "work",
      template: "worker",
      tier: "mid",
      hops: 1,
      tainted: false,
      verifierSessionIDs: [],
      timeCreated: 1,
      attempts: 3,
      recovery: { attempt: 2, strategy: "reframe", reason: "tests kept failing" },
      ...(outcome ? { outcome, summary: "fixed the parser" } : {}),
    },
  ],
  workOrders: [],
})

test("Nexus draws a recovery branch, the retries, the kept results and the ledger's evidence", () => {
  const live = nexusSnapshot(recovering(), 3)!
  const work = live.nodes.find((node) => node.id === "ses_work")!
  expect(work).toMatchObject({ retry: 2 })
  expect(live.nodes.find((node) => node.id === "ses_lead")).toMatchObject({ model: "omniroute/gpt-mini" })
  expect(live.nodes.find((node) => node.id === "ses_work:recovery")).toMatchObject({
    kind: "Recovery",
    deps: ["ses_work"],
    state: "running",
    name: "Recovery 2 (reframe)",
  })
  expect(live.events).toEqual([
    "lead started as lead with skill planning on omniroute/gpt-mini",
    "lead passed (result kept while the run recovers)",
    "work started as worker",
    "work recovery 2: reframe (tests kept failing)",
  ])
  const done = nexusSnapshot(recovering("passed"), 4)!
  expect(done.nodes.find((node) => node.id === "ses_work:recovery")!.state).toBe("completed")
  expect(runEvents(recovering("passed")).at(-1)).toBe("work passed: fixed the parser")
  // A run with no recovery draws no branch.
  const plain = { ...recovering(), nodes: recovering().nodes.map(({ recovery: _r, attempts: _a, ...node }) => node) }
  expect(nexusSnapshot(plain, 5)!.nodes.some((node) => node.id.endsWith(":recovery"))).toBe(false)
})

test("a mission's own state ends with its next status, and only the step that holds a state ends it", () => {
  let live = step(
    fresh(),
    { type: "evolution.mission.changed", data: { missionID: "m", status: "preparing", revision: 1 } },
    0,
  )
  expect(ambientPose(live, 1)).toMatchObject({ label: STATE.development })
  live = step(
    live,
    { type: "evolution.mission.changed", data: { missionID: "m", status: "candidate_ready", revision: 2 } },
    1,
  )
  expect(ambientPose(live, 2).activity).toBe("Idle")
  live = step(
    live,
    { type: "evolution.step.changed", data: { missionID: "m", name: "focused_tests", status: "running" } },
    2,
  )
  // A sibling testing step finishing says nothing about the one that runs.
  live = step(live, { type: "evolution.step.changed", data: { missionID: "m", name: "baseline", status: "passed" } }, 3)
  expect(ambientPose(live, 4)).toMatchObject({ label: STATE.testing })
  live = step(
    live,
    { type: "evolution.step.changed", data: { missionID: "m", name: "focused_tests", status: "passed" } },
    4,
  )
  expect(ambientPose(live, 5).activity).toBe("Idle")
  expect(
    ambientPose(
      step(
        fresh(),
        { type: "evolution.step.changed", data: { missionID: "x", name: "select_specialists", status: "running" } },
        0,
      ),
      1,
    ),
  ).toMatchObject({
    activity: "Spawning",
    label: STATE.allocation,
  })
})

test("a release ends once; a late event cannot restart it, a rollback is recovery, and only a restore reopens it", () => {
  const changed = (status: string, operation = "merge_and_activate") => ({
    type: "evolution.release.changed",
    data: { releaseID: "r", missionID: "m", status, operation },
  })
  let live = step(fresh(), changed("activating"), 0)
  expect(ambientPose(live, 1)).toMatchObject({ activity: "Merging", label: STATE.activation })
  live = step(live, changed("activated"), 10)
  expect(ambientPose(live, 11)).toMatchObject({ label: STATE.completed, verified: true })
  live = step(live, changed("activating"), 20)
  expect(ambientPose(live, 100_000).activity).toBe("Idle")
  live = step(live, changed("restoring", "rollback"), 60_000)
  expect(ambientPose(live, 60_001)).toMatchObject({ activity: "Repairing", label: STATE.recovery })
  live = step(live, changed("restored", "rollback"), 70_000)
  expect(ambientPose(live, 70_001)).toMatchObject({ activity: "Repairing", label: STATE.recovery })
  expect(ambientPose(live, 70_001).verified).toBeUndefined()
})

test("after a reconnect only what is heard again is shown, and the marks that refuse stale events survive a burst", () => {
  let live = step(fresh(), { type: "learning.job.changed", data: { jobID: "j", kind: "teach", status: "running" } }, 0)
  live = step(
    live,
    { type: "evolution.mission.changed", data: { missionID: "m", status: "cancelled", revision: 9 } },
    1,
  )
  const after = reconnected(live)
  expect(ambientPose(after, 2).activity).toBe("Idle")
  let burst = after
  for (let index = 0; index < 600; index++)
    burst = step(
      burst,
      { type: "learning.procedure.changed", data: { procedureID: `p${index}`, status: "retired" } },
      10 + index,
    )
  // The cancelled mission is still remembered as ended, so a late step cannot bring it back.
  burst = step(
    burst,
    { type: "evolution.step.changed", data: { missionID: "m", name: "build", status: "running" } },
    1000,
  )
  expect(ambientPose(burst, 1001).activity).toBe("Idle")
  burst = step(
    burst,
    { type: "evolution.mission.changed", data: { missionID: "m", status: "paused", revision: 3 } },
    1002,
  )
  expect(ambientPose(burst, 1003).activity).toBe("Idle")
})

test("a compaction or tool whose end was missed while disconnected does not stay on screen", () => {
  let live = step(fresh(), { type: "session.execution.started", data: {} }, 0)
  live = step(live, { type: "session.tool.input.started", data: { id: "t1", name: "websearch" } }, 5_000)
  live = step(live, { type: "session.compaction.started", data: {} }, 5_001)
  const after = reconnected(live)
  expect(pose(idle, after, 6_000).activity).toBe("Idle")
  expect(pose({ ...idle, status: "busy" }, after, 6_000).activity).toBe("Working")
})

test("work that ended without its own end events leaves nothing behind for the next run", () => {
  for (const type of ["session.execution.interrupted", "session.execution.failed"]) {
    let live = step(fresh(), { type: "session.execution.started", data: {} }, 0)
    live = step(live, { type: "session.compaction.started", data: {} }, 5_000)
    live = step(live, { type, data: {} }, 5_001)
    expect(pose(idle, live, 60_000).activity).toBe("Idle")
    // A late delta of the stopped run is stale.
    live = step(live, { type: "session.text.started", data: {} }, 60_001)
    live = step(live, { type: "session.execution.started", data: {} }, 60_002)
    expect(pose({ ...idle, status: "busy" }, live, 70_000).activity).toBe("Working")
  }
})

test("a permission ask awaits approval; a block is blocked", () => {
  expect(pose({ ...idle, asks: [{ kind: "permission", question: "Run rm?" }] as never }, fresh(), 0)).toMatchObject({
    label: STATE.approval,
  })
  expect(pose({ ...idle, asks: [{ kind: "block", question: "Stuck" }] as never }, fresh(), 0)).toMatchObject({
    label: STATE.blocked,
  })
})

test("a verifier start heard after its run ended, or a restore after the release was restored, is stale", () => {
  const runEnded = step(
    fresh(),
    { type: "orchestration.run.ended", data: { runID: "r9", outcome: "failed", reason: "x" } },
    0,
  )
  const late = step(
    runEnded,
    { type: "orchestration.verifier.started", data: { runID: "r9", sessionID: "v9", nodeID: "n" } },
    1,
  )
  expect(pose(idle, late, 100_000).activity).toBe("Idle")
  const changed = (status: string) => ({
    type: "evolution.release.changed",
    data: { releaseID: "r", missionID: "m", status, operation: "rollback" },
  })
  let live = step(step(fresh(), changed("restoring"), 0), changed("restored"), 1)
  live = step(live, changed("restoring"), 2)
  expect(ambientPose(live, 100_000).activity).toBe("Idle")
})
