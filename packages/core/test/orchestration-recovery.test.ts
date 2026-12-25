import { describe, expect, test } from "bun:test"
import path from "path"
import { Effect, Layer } from "effect"
import type { LLMRequest } from "@opencode/ai/effect"
import { AIError } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { Orchestration } from "@opencode/schema/orchestration"
import { AgentManager } from "@opencode/core/orchestration/agent-manager"
import { git, initRepo } from "./fixture/git"
import { testEffect } from "./lib/effect"
import { nodeSessions, orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

/** A failure with nothing tried yet; each case overrides what its evidence shows. */
const base: AgentManager.AdaptFacts = {
  kind: "unknown",
  repeats: 0,
  newEvidence: false,
  backoffs: 0,
  failover: false,
  higherTier: false,
  reframed: false,
  reallocatable: false,
  provisionable: [],
  provisioned: false,
  modeEscalated: false,
  external: "none",
}
const adapt = (facts: Partial<AgentManager.AdaptFacts>) => AgentManager.adapt({ ...base, ...facts })

describe("AgentManager.adapt: recovery by failure class (3.2)", () => {
  test("env_missing: provision from a trusted recipe, then repair from inside the task, then park for a person", () => {
    expect(adapt({ kind: "env_missing", provisionable: ["Capability gap: FFmpeg ..."] })).toMatchObject({ action: "provision" })
    expect(adapt({ kind: "invalid_dependency", provisionable: ["x"], provisioned: true })).toMatchObject({ action: "retry", strategy: "reframe" })
    expect(adapt({ kind: "env_missing", reframed: true })).toMatchObject({ action: "park" })
  })

  test("tool_error: the fallback model is the safe alternative; without one the branch stops", () => {
    expect(adapt({ kind: "tool_error", failover: true })).toMatchObject({ action: "switch_model", target: "failover" })
    expect(adapt({ kind: "tool_error" })).toMatchObject({ action: "stop", breaker: false })
    expect(adapt({ kind: "harness_defect" }).reason).toContain("recorded for diagnosis")
  })

  test("skill_clash: a different isolated specialist first, then a mode escalation for Direct or Specialized work", () => {
    expect(adapt({ kind: "ownership_conflict", reallocatable: true })).toMatchObject({ action: "switch_skill" })
    expect(adapt({ kind: "skill_clash", mode: "specialized" })).toMatchObject({ action: "escalate_mode", to: "orchestrated" })
    expect(adapt({ kind: "skill_clash", mode: "specialized", modeEscalated: true, verification: { action: "retry", strategy: "same" } })).toMatchObject({ action: "retry" })
  })

  test("model_limit: a stronger model, then the fallback, then a rebuilt smaller context, never past that", () => {
    expect(adapt({ kind: "context_exhausted", higherTier: true, failover: true })).toMatchObject({ action: "switch_model", target: "higher" })
    expect(adapt({ kind: "model_limit", failover: true })).toMatchObject({ action: "switch_model", target: "failover" })
    expect(adapt({ kind: "invalid_model_response" })).toMatchObject({ action: "retry", strategy: "reframe" })
    expect(adapt({ kind: "context_exhausted", reframed: true })).toMatchObject({ action: "stop" })
  })

  test("verification_fail: targeted correction, a stronger model on a repeated blocker, Quality First for stalled Direct work", () => {
    expect(adapt({ kind: "test_failed", verification: { action: "retry", strategy: "same" } })).toMatchObject({ action: "retry", strategy: "same" })
    expect(adapt({ kind: "build_failed", higherTier: true, verification: { action: "escalate" } })).toMatchObject({ action: "switch_model", target: "higher" })
    const stalled = { action: "stop", reason: "no progress" } as const
    expect(adapt({ kind: "verification_fail", mode: "direct", verification: stalled })).toMatchObject({ action: "escalate_mode", to: "quality_first" })
    expect(adapt({ kind: "verification_fail", mode: "orchestrated", verification: stalled })).toMatchObject({ action: "stop", reason: "no progress" })
  })

  test("permission_denied is parked for a person and never bypassed, even with a fallback model available", () => {
    expect(adapt({ kind: "permission_denied", failover: true, higherTier: true })).toMatchObject({ action: "park" })
    expect(adapt({ kind: "credential_expired", failover: true })).toMatchObject({ action: "park" })
  })

  test("transient failures back off on the same model, then fail over, then open the breaker", () => {
    expect(adapt({ kind: "rate_limit", repeats: 5 })).toEqual({ action: "backoff", delayMs: AgentManager.BACKOFF_MS, reason: expect.any(String) })
    expect(adapt({ kind: "provider_outage", backoffs: 1 })).toMatchObject({ action: "backoff", delayMs: AgentManager.BACKOFF_MS * 2 })
    expect(adapt({ kind: "timeout", backoffs: AgentManager.MAX_BACKOFFS, failover: true })).toMatchObject({ action: "switch_model", target: "failover" })
    expect(adapt({ kind: "rate_limit", backoffs: AgentManager.MAX_BACKOFFS })).toMatchObject({ action: "stop", breaker: true })
    // Only a fallback model that was actually available is claimed as tried.
    expect(adapt({ kind: "rate_limit", backoffs: AgentManager.MAX_BACKOFFS }).reason).not.toContain("and the fallback model")
  })

  test("a backoff waits at least as long as the provider's retry-after asked", () => {
    expect(adapt({ kind: "rate_limit", retryAfterMs: 20_000 })).toMatchObject({ action: "backoff", delayMs: 20_000 })
    expect(adapt({ kind: "rate_limit", backoffs: 1, retryAfterMs: 10 })).toMatchObject({ action: "backoff", delayMs: AgentManager.BACKOFF_MS * 2 })
  })

  test("a contract check that timed out is the work's failure: the progress-aware decision applies, not a provider backoff", () => {
    expect(adapt({ kind: "timeout", higherTier: true, verification: { action: "escalate" } })).toMatchObject({ action: "switch_model", target: "higher" })
    expect(adapt({ kind: "timeout", verification: { action: "retry", strategy: "reframe" } })).toMatchObject({ action: "retry", strategy: "reframe" })
  })

  test("an identical failure repeated without new evidence opens the circuit breaker; new evidence or an untried stronger model does not", () => {
    const repeated = { kind: "test_failed", repeats: AgentManager.BREAKER_REPEATS, verification: { action: "retry", strategy: "same" } } as const
    expect(adapt(repeated)).toMatchObject({ action: "stop", breaker: true })
    expect(adapt({ ...repeated, newEvidence: true })).toMatchObject({ action: "retry" })
    expect(adapt({ ...repeated, higherTier: true, verification: { action: "escalate" } })).toMatchObject({ action: "switch_model", target: "higher" })
  })

  test("an external operation with an unknown outcome parks the node before any retry, whatever the kind", () => {
    expect(adapt({ kind: "rate_limit", external: "unknown" })).toMatchObject({ action: "park" })
    expect(adapt({ kind: "rate_limit", external: "reconciled" })).toMatchObject({ action: "backoff" })
  })
})

describe("AgentManager.affected: dependency impact (3.2)", () => {
  test("only the failed task's transitive dependents lose their input; siblings and upstream are untouched", () => {
    const tasks = [{ id: "a" }, { id: "b", dependsOn: ["a"] }, { id: "c", dependsOn: ["b"] }, { id: "d" }, { id: "e", dependsOn: ["d", "b"] }]
    expect(AgentManager.affected(tasks, "a")).toEqual(["b", "c", "e"])
    expect(AgentManager.affected(tasks, "d")).toEqual(["e"])
    expect(AgentManager.affected(tasks, "c")).toEqual([])
  })
})

// Real git and shell processes drive these runs, so they use the live clock.
const live = testEffect(Layer.empty)
const flags = { executive_kernel: true, adaptive_recovery: true }
const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })

const repo = (directory: string) =>
  Effect.promise(async () => {
    await initRepo(directory)
    await Bun.write(path.join(directory, "src", "keep.ts"), "export const keep = true\n")
    await git(directory, "add", ".")
    await git(directory, "commit", "-q", "-m", "base")
  })

describe("reconciliation before retry (3.2)", () => {
  live.live("a node's open operations are read back through the Kernel ledger; one without a read-back stays unknown", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      const runID = Orchestration.RunID.create()
      const nodeID = Orchestration.NodeID.make("15-1252.00")
      const key = (text: string) => Orchestration.IdempotencyKey.make(text)
      const begin = (text: string, node?: Orchestration.NodeID) =>
        h.kernel.beginOperation({ runID, ...(node ? { nodeID: node } : {}), commandType: "register_artifact", idempotencyKey: key(text), actor: "test", payload: { text } })
      yield* begin("page-created", nodeID)
      yield* begin("message-never-sent", nodeID)
      yield* begin("record-modified", nodeID)
      yield* begin("other-node", Orchestration.NodeID.make("15-1251.00"))
      yield* begin("finished", nodeID)
      yield* h.kernel.completeOperation({ idempotencyKey: Orchestration.IdempotencyKey.make("finished") })
      const probes: Record<string, { readonly existsExternally: boolean; readonly externalRef?: string }> = {
        "page-created": { existsExternally: true, externalRef: "page:42" },
        "message-never-sent": { existsExternally: false },
      }
      const probe = (entry: Orchestration.OperationLedgerEntry) => {
        const found = probes[entry.idempotencyKey]
        return found ? Effect.succeed(found) : undefined
      }

      const first = yield* AgentManager.reconcile({ kernel: h.kernel, runID, nodeID, probe })
      expect({ ...first }).toEqual({ status: "unknown", reconciled: [key("page-created")], absent: [key("message-never-sent")], unknown: [key("record-modified")] })
      expect((yield* h.kernel.getOperation(Orchestration.IdempotencyKey.make("page-created")))?.status).toBe("reconciled")
      // The read-back said it never happened: it is pending again, safe to perform.
      expect((yield* h.kernel.getOperation(Orchestration.IdempotencyKey.make("message-never-sent")))?.status).toBe("pending")
      expect((yield* h.kernel.getOperation(Orchestration.IdempotencyKey.make("record-modified")))?.status).toBe("running")
      // Another node's operation is not this node's to reconcile.
      expect((yield* h.kernel.getOperation(Orchestration.IdempotencyKey.make("other-node")))?.status).toBe("running")

      probes["record-modified"] = { existsExternally: true }
      const second = yield* AgentManager.reconcile({ kernel: h.kernel, runID, nodeID, probe })
      expect(second.status).toBe("reconciled")
      expect(second.unknown).toEqual([])
      expect(AgentManager.adapt({ ...base, kind: "test_failed", external: second.status, verification: { action: "retry", strategy: "same" } }).action).toBe("retry")
      expect(AgentManager.adapt({ ...base, kind: "test_failed", external: first.status, verification: { action: "retry", strategy: "same" } }).action).toBe("park")
    }),
  )
})

describe("adaptive recovery in a real run (3.2)", () => {
  live.live("verification_fail: an identical failing check with no progress opens the breaker and is reported irrecoverable", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({ "orchestration-worker": ["d1", "d2", "d3", "d4"].map((id) => done(id, "done, trust me")) })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("fails", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.test.txt"] })
      expect(res.output.outcome).toBe("failed")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const [record] = yield* h.ledger.failures({ runID: node!.run_id })
      expect(record).toMatchObject({ kind: "test_failed", failureClass: "verification_fail", recovery: { status: "irrecoverable", breaker: true } })
      // Two corrections ran (the second from a rebuilt context) before the third identical failure stopped the branch.
      expect(record!.retryHistory.map((item) => item.strategy)).toEqual(["retry", "replan"])
      expect(record!.evidenceIDs).toHaveLength(1)
      expect((yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-worker" && request.messages.at(-1)?.role !== "tool")).toHaveLength(3)
    }),
  )

  live.live("env_missing: a missing command is repaired from inside the task once, then parked for a person", () =>
    Effect.gen(function* () {
      // The check needs a command only once the output exists, so preflight (which refuses a check that cannot start) passes.
      const touch = TestLLM.toolCall("w1", "shell", { command: "printf ok > src/out.txt" })
      const scripted = yield* scriptedLLM({ "orchestration-worker": [touch, ...["d1", "d2", "d3"].map((id) => done(id, "done"))] })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("missing tool", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test ! -f src/out.txt || definitely-not-a-command-3a91"] })
      expect(res.output.outcome).toBe("escalated")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const [record] = yield* h.ledger.failures({ runID: node!.run_id })
      expect(record).toMatchObject({ kind: "env_missing", failureClass: "env_missing", recovery: { status: "needs_you", breaker: false } })
      expect(record!.retryHistory.map((item) => item.strategy)).toEqual(["replan"])
      expect(record!.attemptedStrategy).toBe("park")
    }),
  )

  live.live("permission_denied class: a rejected credential parks the node at once, with no retry and no fallback", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.failAfter(new AIError({ reason: new AIError.Authentication({ message: "invalid api key" }) }))],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("auth", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.txt"] })
      expect(res.output.outcome).toBe("escalated")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const [record] = yield* h.ledger.failures({ runID: node!.run_id })
      expect(record).toMatchObject({ kind: "auth_failure", recovery: { status: "needs_you" }, attemptedStrategy: "park" })
      expect(record!.retryHistory).toEqual([])
      expect((yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-worker" && request.messages.at(-1)?.role !== "tool")).toHaveLength(1)
    }),
  )

  live.live("a lead whose check fails on a missing dependency is parked, never re-prompted into a second fan-out", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({ "orchestration-lead": ["l1", "l2", "l3"].map((id) => done(id, "done")), "orchestration-verifier": [] }, { passExtraVerifiers: true })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("lead env", {
        unverifiable: "test fixture",
        mission: "Build software features",
        target: "15-1250",
        writeScope: ["src/*"],
        checks: [`printf "error: Cannot find module 'left-pad'\\n"; exit 1`],
      })
      expect(res.output.outcome).toBe("escalated")
      expect((yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-lead" && request.messages.at(-1)?.role !== "tool")).toHaveLength(1)
    }),
  )

  live.live("partial workflow: a failed branch keeps its passed sibling on the Blackboard and invalidates only its own dependent", () =>
    Effect.gen(function* () {
      const route = (request: LLMRequest) => {
        const id = String(request.model.id)
        if (id !== "orchestration-worker") return id
        const text = JSON.stringify(request.messages)
        const goal = /## Goal\\n([^\\]*)/.exec(text)?.[1] ?? text
        const marker = ["TASK-A", "TASK-B", "TASK-C"].find((item) => goal.includes(item))
        return marker ? `${id}#${marker}` : id
      }
      const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })
      const scripted = yield* scriptedLLM(
        {
          "orchestration-lead": [
            TestLLM.toolCall("l-fan", "orchestration_fanout", {
              tasks: [
                { id: "b", nodeID: "15-1252.00", task: "TASK-B write b", writeScope: ["src/b.test.ts"], checks: ["bun test src/b.test.ts"] },
                { id: "a", nodeID: "15-1252.00", task: "TASK-A write a", writeScope: ["src/a.test.ts"], checks: ["bun test src/a.test.ts"], dependsOn: ["b"] },
                { id: "c", nodeID: "15-1252.00", task: "TASK-C after a", writeScope: ["src/c.ts"], dependsOn: ["a"] },
              ],
            }),
            done("l-done", "fanned out"),
          ],
          "orchestration-worker#TASK-A": [done("da1", "a?"), done("da2", "a again?"), done("da3", "a reframed?")],
          "orchestration-worker#TASK-B": [sh("wb", `printf 'import { test } from "bun:test"\\ntest("b", () => {})\\n' > src/b.test.ts`), done("db", "b")],
          "orchestration-verifier": [],
        },
        { route, passExtraVerifiers: true },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      yield* h.callRun("fanout", { unverifiable: "test fixture", mission: "Build software features", target: "15-1250", writeScope: ["src/*"] })
      const requests = yield* scripted.llm.requests()
      expect(requests.filter((request) => route(request) === "orchestration-worker#TASK-C")).toHaveLength(0)
      const lead = (yield* nodeSessions(h.store, h.caller.id)).find((child) => String(child.agent) === "orchestration-lead")
      const runID = (yield* h.ledger.node(lead!.id))!.run_id
      const records = yield* h.ledger.failures({ runID })
      const failed = records.find((record) => record.recovery?.invalidated.includes("c"))
      expect(failed).toMatchObject({ kind: "test_failed", recovery: { status: "irrecoverable", invalidated: ["c"] } })
      // b passed first and its Blackboard result is listed as preserved, untouched by a's failure.
      const passed = (yield* h.ledger.nodes(runID)).find((row) => row.outcome === "passed" && row.template === "worker")
      expect(passed).toBeDefined()
      expect(failed!.recovery!.preserved).toHaveLength(1)
      expect(failed!.recovery!.preserved[0]).toMatch(/^blackboard:\/\//)
    }),
  )
})
