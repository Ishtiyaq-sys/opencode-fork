import { expect, test } from "bun:test"
import type {
  LearningEntry,
  LearningJob,
  LearningProcedure,
  LearningProcedureDetail,
  OrchestrationFailureRecord,
  OrchestrationTaskView,
} from "@opencode/client"
import {
  graphitiState,
  highlight,
  patternFacts,
  queryTerms,
  timelineOf,
} from "../../src/feature-plugins/system/intelligence"
import { recoveryFacts } from "../../src/feature-plugins/system/recovery"
import { affectedText, agentInspection, boardAgents } from "../../src/feature-plugins/system/board"
import { recoveryCheck } from "../../src/util/doctor"

test("search highlighting marks the query's words and leaves operators out", () => {
  expect(queryTerms("OSPREY AND rollout NEAR x")).toEqual(["osprey", "rollout"])
  expect(highlight("The OSPREY rollout starts", ["osprey", "rollout"])).toEqual([
    { text: "The ", match: false },
    { text: "OSPREY", match: true },
    { text: " ", match: false },
    { text: "rollout", match: true },
    { text: " starts", match: false },
  ])
  expect(highlight("a (b) c", ["(b)"]).some((piece) => piece.match)).toBe(true)
  expect(highlight("plain", [])).toEqual([{ text: "plain", match: false }])
})

const procedure = (extra: Partial<LearningProcedure> = {}) =>
  ({
    id: "proc_1",
    version: 2,
    name: "Run migrations before tests",
    purpose: "Tests need the schema",
    polarity: "do",
    applicability: { skill: "backend", paths: ["db/**"], excludedWorkloads: ["docs"] },
    sources: ["memory://a", "memory://b"],
    origin: "execution",
    confidence: 0.82,
    status: "verified",
    uses: 7,
    successes: 6,
    failures: 1,
    steps: ["bun run migrate", "bun test"],
    limitations: ["Not for SQLite in-memory tests"],
    evidence: ["evd_1"],
    timeUpdated: 5,
    ...extra,
  }) as unknown as LearningProcedure

test("a pattern exposes applicability, source, version, verification, evidence, limitations, last validation and reuse", () => {
  const detail = {
    current: procedure(),
    versions: [procedure({ version: 1 }), procedure()],
    evaluations: [
      { version: 1, at: 100, passed: true, detail: "old" },
      { version: 2, at: 300, passed: false, detail: "failed on Windows" },
      { version: 2, at: 200, passed: true, detail: "passed" },
    ],
  } as unknown as LearningProcedureDetail
  const facts = patternFacts(procedure(), detail)
  expect(facts.applicability).toEqual(["skill backend", "files db/**", "not for docs (harmed there)"])
  expect(facts.source).toBe("execution, from 2 learned items")
  expect(facts.version).toBe(2)
  expect(facts.verification).toBe("verified")
  expect(facts.confidence).toBe(82)
  expect(facts.lastValidation).toEqual({ at: 300, passed: false, detail: "failed on Windows" })
  expect(facts.reuse).toEqual({ uses: 7, successes: 6, failures: 1 })
  expect(patternFacts(procedure({ polarity: "avoid", confidence: "NaN" as unknown as number })).name).toBe(
    "Avoid: Run migrations before tests",
  )
  expect(patternFacts(procedure({ confidence: "NaN" as unknown as number })).confidence).toBe(0)
})

test("the timeline merges learned items, learning jobs and procedure changes, newest first", () => {
  const items = timelineOf({
    entries: [{ timeCreated: 10, kind: "tool_usage", trust: "verified", text: "use rg" }] as unknown as LearningEntry[],
    jobs: [{ timeUpdated: 30, kind: "run_outcome", status: "done", captured: 2 }] as unknown as LearningJob[],
    procedures: [procedure({ timeUpdated: 20 })],
  })
  expect(items.map((item) => item.kind)).toEqual(["job", "procedure", "learned"])
  expect(items[0]?.text).toBe("run outcome done, 2 captured")
  expect(items[2]?.text).toBe("tool usage (verified): use rg")
})

test("Graphiti is reported only as what is configured", () => {
  expect(graphitiState([])).toContain("not added")
  expect(graphitiState([{ name: "graphiti-local", status: { status: "needs_auth" } }])).toBe(
    "graphiti-local: needs auth",
  )
})

const failure = (extra: Partial<OrchestrationFailureRecord> = {}) =>
  ({
    id: "flr_1",
    runID: "orn_1",
    nodeID: "15-1252.00",
    taskID: "tsk_1",
    sessionID: "ses_node",
    agent: "builder",
    skill: "backend",
    kind: "tool_error",
    failureClass: "tool_error",
    symptoms: ["bun test exited 1: 3 failing"],
    fingerprint: "fp",
    evidenceIDs: ["evd_9"],
    evidenceRefs: ["log://check/1"],
    attemptedStrategy: "switch_skill",
    retryHistory: [{ attempt: 1, kind: "tool_error", fingerprint: "fp", strategy: "retry", timestamp: 1 }],
    cause: { summary: "missing fixture", confidence: 0.6, status: "suspected", source: "classifier", evidenceIDs: [] },
    timestamp: 10,
    ...extra,
  }) as unknown as OrchestrationFailureRecord

const task = (extra: Partial<OrchestrationTaskView> = {}) =>
  ({
    taskID: "tsk_1",
    runID: "orn_1",
    nodeID: "15-1252.00",
    sessionID: "ses_node",
    state: "recovery_replanning",
    goal: "Write the exporter",
    dependencies: [],
    evidenceIDs: [],
    attempt: 2,
    ...extra,
  }) as unknown as OrchestrationTaskView

test("the recovery view says the state, error, cause, strategies, what is kept and what needs the person", () => {
  const facts = recoveryFacts({
    failure: failure({
      recovery: {
        status: "needs_you",
        reason: "the database credentials are missing",
        breaker: false,
        preserved: ["blackboard://orn_1/blk_a"],
        invalidated: ["tsk_3"],
        reconciled: [],
        unknown: ["op-key-1"],
      },
    } as Partial<OrchestrationFailureRecord>),
    task: task(),
  })
  expect(facts.title).toBe("Write the exporter")
  expect(facts.state).toBe("recovery replanning")
  expect(facts.cause).toBe("suspected (60%): missing fixture")
  expect(facts.strategies).toEqual(["attempt 1: retry after tool error", "now: switch skill"])
  expect(facts.preserved).toEqual(["blackboard://orn_1/blk_a"])
  expect(facts.invalidated).toEqual(["tsk_3"])
  expect(facts.action).toBe("waiting for you: the database credentials are missing")
  expect(facts.authorization).toHaveLength(2)
  expect(facts.evidence).toEqual(["evd_9", "log://check/1"])
  expect(facts.who).toBe("builder · skill backend")
  expect(facts.settled).toBe(false)
  expect(recoveryFacts({ failure: failure({ cause: undefined, attemptedStrategy: undefined }) }).cause).toBe(
    "not diagnosed yet",
  )
})

const run = {
  run: { id: "orn_1", mission: "Ship invoicing", outcome: undefined },
  nodes: [
    { nodeID: "lead", template: "lead", hops: 0, sessionID: "ses_lead", runID: "orn_1", verifierSessionIDs: [] },
    {
      nodeID: "15-1252.00",
      template: "software-developer",
      hops: 1,
      sessionID: "ses_node",
      runID: "orn_1",
      verifierSessionIDs: ["ses_v"],
      skill: "backend",
      model: "openai/gpt-5-mini",
      attempts: 2,
      recovery: { attempt: 1, strategy: "reframe", reason: "same failure twice" },
    },
  ],
  workOrders: [],
} as never

test("the agent manager inspects one agent from its ledger row, Kernel task and failures", () => {
  expect(boardAgents([run]).map((item) => item.node.nodeID)).toEqual(["lead", "15-1252.00"])
  const view = agentInspection({
    run,
    node: (run as { nodes: never[] }).nodes[1]!,
    tasks: [
      task({ dependencies: ["tsk_0" as never], state: "verifying" }),
      task({ taskID: "tsk_0" as never, goal: "Design the schema", nodeID: "other" as never }),
    ],
    failures: [failure()],
    blocked: new Set(),
  })
  expect(view.identity).toBe("software-developer · 15-1252.00")
  expect(view.skill).toBe("backend")
  expect(view.model).toBe("openai/gpt-5-mini")
  expect(view.objective).toBe("Write the exporter")
  expect(view.dependencies).toEqual(["Design the schema"])
  expect(view.state).toBe("verifying")
  expect(view.verification).toBe("being verified by 1 verifier")
  expect(view.attempts).toBe(2)
  expect(view.recovery).toBe("attempt 1: reframe — same failure twice")
  expect(view.failed).toEqual(["tool error: bun test exited 1: 3 failing → switch skill"])
  expect(view.cancellable).toBe(true)
  const lead = agentInspection({
    run,
    node: (run as { nodes: never[] }).nodes[0]!,
    tasks: [],
    failures: [],
    blocked: new Set(["ses_lead"]),
  })
  expect(lead.identity).toBe("lead · lead (lead)")
  expect(lead.state).toBe("waiting")
  expect(lead.objective).toBe("Ship invoicing")
  // No Kernel task is needed: an agent still at work can be stopped through its session.
  expect(lead.cancellable).toBe(true)
  expect(lead.blockers).toEqual(["waiting for your answer to a blocked action (see Needs-You)"])
})

test("/doctor reports failed work and what waits on the person, and opens /recovery history", () => {
  expect(recoveryCheck({ failures: [], issues: [] })).toEqual({
    id: "recovery",
    title: "Recovery",
    status: "ok",
    detail: "No failed orchestrated run in the last 30 days (a failed chat turn keeps its error in its session)",
  })
  const check = recoveryCheck({
    failures: [{ recovery: { status: "needs_you" } }, { recovery: { status: "recovered" } }, {}],
    issues: [{}],
  })
  expect(check.status).toBe("warn")
  expect(check.detail).toBe("3 failure(s) in 30 days · 2 not recovered · 1 waiting for you · 1 filed issue(s)")
  expect(check.fixCommand).toBe("/recovery history")
})

test("steering reports what it set off, and the inspector prefers the open task after a replan", () => {
  expect(affectedText(0)).toBe("no finished task is affected")
  expect(affectedText(2)).toBe("2 tasks to redo")
  const node = (run as { nodes: never[] }).nodes[1]!
  const view = agentInspection({
    run,
    node,
    tasks: [
      task({ taskID: "tsk_old" as never, state: "cancelled", timeUpdated: 9, goal: "old" }),
      task({ taskID: "tsk_new" as never, state: "executing", timeUpdated: 5, goal: "new" }),
    ],
    failures: [],
    blocked: new Set(),
  })
  expect(view.taskID).toBe("tsk_new")
  expect(view.cancellable).toBe(true)
})
