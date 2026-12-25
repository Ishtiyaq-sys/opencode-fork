import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Effect, Exit, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { TestLLM } from "@opencode/ai/testing"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { ExecutiveKernel } from "@opencode/core/orchestration/kernel"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { tmpdir } from "./fixture/tmpdir"

const kernelLayer = AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, ExecutiveKernel.node]), [
  Bus.node.replace(Bus.configured({ persist: true })),
])
const it = testEffect(kernelLayer)

const sampleContract = (nodeID: string, writeScope: ReadonlyArray<string>, version = 1): Orchestration.Contract => ({
  version,
  nodeID: Orchestration.NodeID.make(nodeID),
  mission: "Implement feature",
  goal: "Deliver verified implementation",
  acceptance: ["Tests pass"],
  writeScope,
  forbidden: ["Editing outside write scope"],
  amendments: [],
})

describe("Phase 1.3 · Deterministic Validation (contract, DAG, scopes, permissions, capabilities)", () => {
  test("rejects invalid contracts including path traversal, absolute paths, and nested disposable globs", () => {
    const emptyGoal = ExecutiveKernel.validateContract({
      ...sampleContract("15-1252.00", ["src/a.ts"]),
      goal: "   ",
    })
    expect(emptyGoal.valid).toBe(false)
    expect(emptyGoal.reasons[0]).toContain("goal")

    const disposableScope = ExecutiveKernel.validateContract(sampleContract("15-1252.00", ["scratch/temp.ts"]))
    expect(disposableScope.valid).toBe(false)
    expect(disposableScope.reasons[0]).toContain("disposable")

    const nestedDisposable = ExecutiveKernel.validateContract(sampleContract("15-1252.00", ["**/scratch/**"]))
    expect(nestedDisposable.valid).toBe(false)
    expect(nestedDisposable.reasons[0]).toContain("disposable")

    const traversal = ExecutiveKernel.validateContract(sampleContract("15-1252.00", ["../etc/passwd"]))
    expect(traversal.valid).toBe(false)
    expect(traversal.reasons[0]).toContain("traverse")

    const absolute = ExecutiveKernel.validateContract(sampleContract("15-1252.00", ["/etc/passwd"]))
    expect(absolute.valid).toBe(false)
    expect(absolute.reasons[0]).toContain("relative")
  })

  test("rejects circular DAGs, unknown dependencies, and duplicate task IDs", () => {
    const t1 = Orchestration.TaskID.make("tsk_a")
    const t2 = Orchestration.TaskID.make("tsk_b")
    const cycle = ExecutiveKernel.validatePlan({
      tasks: [
        { taskID: t1, contract: sampleContract("15-1252.00", ["src/a.ts"]), dependencies: [t2] },
        { taskID: t2, contract: sampleContract("15-1252.00", ["src/b.ts"]), dependencies: [t1] },
      ],
    })
    expect(cycle.valid).toBe(false)
    expect(cycle.errors.some((e) => e.kind === "cycle")).toBe(true)

    const missingDep = ExecutiveKernel.validatePlan({
      tasks: [
        {
          taskID: t1,
          contract: sampleContract("15-1252.00", ["src/a.ts"]),
          dependencies: [Orchestration.TaskID.make("tsk_missing")],
        },
      ],
    })
    expect(missingDep.valid).toBe(false)
    expect(missingDep.errors.some((e) => e.kind === "unknown_dependency")).toBe(true)

    const duplicate = ExecutiveKernel.validatePlan({
      tasks: [
        { taskID: t1, contract: sampleContract("15-1252.00", ["src/a.ts"]), dependencies: [] },
        { taskID: t1, contract: sampleContract("15-1252.00", ["src/b.ts"]), dependencies: [] },
      ],
    })
    expect(duplicate.valid).toBe(false)
    expect(duplicate.errors.some((e) => e.kind === "invalid_contract" && e.message.includes("Duplicate"))).toBe(true)
  })

  test("rejects overlapping concurrent write scopes while allowing DAG-serialized scopes", () => {
    const t1 = Orchestration.TaskID.make("tsk_1")
    const t2 = Orchestration.TaskID.make("tsk_2")

    const concurrentConflict = ExecutiveKernel.validatePlan({
      tasks: [
        { taskID: t1, contract: sampleContract("15-1252.00", ["src/router.ts"]), dependencies: [] },
        { taskID: t2, contract: sampleContract("15-1252.00", ["src/*"]), dependencies: [] },
      ],
    })
    expect(concurrentConflict.valid).toBe(false)
    expect(concurrentConflict.errors.some((e) => e.kind === "write_scope_conflict")).toBe(true)

    const serialized = ExecutiveKernel.validatePlan({
      tasks: [
        { taskID: t1, contract: sampleContract("15-1252.00", ["src/router.ts"]), dependencies: [] },
        { taskID: t2, contract: sampleContract("15-1252.00", ["src/*"]), dependencies: [t1] },
      ],
    })
    expect(serialized.valid).toBe(true)

    const t3 = Orchestration.TaskID.make("tsk_3")
    const through = ExecutiveKernel.validatePlan({
      tasks: [
        { taskID: t1, contract: sampleContract("15-1252.00", ["src/*"]), dependencies: [] },
        { taskID: t2, contract: sampleContract("15-1252.00", ["src/*"]), dependencies: [t3] },
        { taskID: t3, contract: sampleContract("15-1252.00", ["lib/*"]), dependencies: [t1] },
      ],
    })
    expect(through.valid).toBe(true)
  })

  test("blocks unauthorized operations and validates capabilities with compatible fallback", () => {
    const denied = ExecutiveKernel.validatePermission(
      [
        { action: "edit", resource: "*", effect: "deny" },
        { action: "edit", resource: "src/allowed.ts", effect: "allow" },
      ],
      { action: "edit", resource: "src/secret.ts" },
    )
    expect(denied.allowed).toBe(false)

    const allowed = ExecutiveKernel.validatePermission(
      [
        { action: "edit", resource: "*", effect: "deny" },
        { action: "edit", resource: "src/allowed.ts", effect: "allow" },
      ],
      { action: "edit", resource: "src/allowed.ts" },
    )
    expect(allowed.allowed).toBe(true)

    const missingCap = ExecutiveKernel.validateCapabilities({
      required: ["tool:excel", "tool:read"],
      available: ["tool:read"],
    })
    expect(missingCap.ok).toBe(false)
    expect(missingCap.missing).toEqual(["tool:excel"])

    const withFallback = ExecutiveKernel.validateCapabilities({
      required: ["tool:excel", "tool:read"],
      available: ["tool:read", "tool:python-openpyxl"],
      fallbacks: { "tool:excel": "tool:python-openpyxl" },
    })
    expect(withFallback.ok).toBe(true)
    expect(withFallback.resolvedFallbacks).toEqual({ "tool:excel": "tool:python-openpyxl" })
  })
})

describe("Phase 1.3 · Durable FSM, Concurrency, Idempotency & Crash Recovery (kernel.ts + sql.ts)", () => {
  it.effect("enforces legal FSM transitions, rejects illegal transitions, and gates verified_completion on evidence", () =>
    Effect.gen(function* () {
      const kernel = yield* ExecutiveKernel.Service
      const runID = Orchestration.RunID.create()
      const taskID = Orchestration.TaskID.create()
      const contract = sampleContract("15-1252.00", ["src/a.ts"])

      const enqueued = yield* kernel.enqueueTask({
        taskID,
        runID,
        nodeID: contract.nodeID,
        mode: "specialized",
        contract,
        dependencies: [],
        idempotencyKey: Orchestration.IdempotencyKey.make("enqueue:1"),
      })
      expect(enqueued.state).toBe("queued")
      expect(enqueued.revision).toBe(1)

      // Illegal skip from queued -> verified_completion must fail.
      const illegalSkip = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "verified_completion",
          expectedRevision: 1,
          reason: "Try skipping straight to done",
          idempotencyKey: Orchestration.IdempotencyKey.make("skip:1"),
          evidenceIDs: [Orchestration.VerificationEvidenceID.create()],
        }),
      )
      expect(Exit.isFailure(illegalSkip)).toBe(true)

      const allocated = yield* kernel.allocateTask({
        taskID,
        agentID: "worker-1",
        sessionID: SessionID.make("ses_w1"),
        leaseMs: 30_000,
        idempotencyKey: Orchestration.IdempotencyKey.make("alloc:1"),
      })
      expect(allocated.state).toBe("allocated")
      expect(allocated.fencingToken).toBe(1)

      // Omitting fencingToken on an allocated task must be rejected.
      const missingFence = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "executing",
          expectedRevision: allocated.revision,
          contractVersion: contract.version,
          reason: "Attempt transition without fencing token",
          idempotencyKey: Orchestration.IdempotencyKey.make("no-fence:1"),
        }),
      )
      expect(Exit.isFailure(missingFence)).toBe(true)

      const executing = yield* kernel.transitionTask({
        taskID,
        toState: "executing",
        expectedRevision: allocated.revision,
        fencingToken: allocated.fencingToken,
        contractVersion: contract.version,
        reason: "Start execution",
        idempotencyKey: Orchestration.IdempotencyKey.make("exec:1"),
        checkpoint: { step: 1, edited: ["src/a.ts"] },
      })
      expect(executing.state).toBe("executing")

      const verifying = yield* kernel.transitionTask({
        taskID,
        toState: "verifying",
        expectedRevision: executing.revision,
        fencingToken: allocated.fencingToken,
        contractVersion: contract.version,
        reason: "Submit for independent verification",
        idempotencyKey: Orchestration.IdempotencyKey.make("verify:1"),
      })
      expect(verifying.state).toBe("verifying")

      // Attempting verified_completion without evidence MUST fail.
      const noEvidence = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "verified_completion",
          expectedRevision: verifying.revision,
          fencingToken: allocated.fencingToken,
          contractVersion: contract.version,
          reason: "Claim done with no evidence",
          idempotencyKey: Orchestration.IdempotencyKey.make("done-no-evd:1"),
        }),
      )
      expect(Exit.isFailure(noEvidence)).toBe(true)

      // Failed verification moves to recovery_replanning -> executing -> verifying -> verified_completion.
      const recovering = yield* kernel.transitionTask({
        taskID,
        toState: "recovery_replanning",
        expectedRevision: verifying.revision,
        fencingToken: allocated.fencingToken,
        contractVersion: contract.version,
        reason: "Unit test failed; switch strategy",
        idempotencyKey: Orchestration.IdempotencyKey.make("recover:1"),
        recovery: { action: "retry", failureKind: "verification_fail", retryCount: 1 },
      })
      expect(recovering.state).toBe("recovery_replanning")

      const retried = yield* kernel.transitionTask({
        taskID,
        toState: "executing",
        expectedRevision: recovering.revision,
        fencingToken: allocated.fencingToken,
        contractVersion: contract.version,
        reason: "Resume after recovery",
        idempotencyKey: Orchestration.IdempotencyKey.make("exec:2"),
      })
      const reVerifying = yield* kernel.transitionTask({
        taskID,
        toState: "verifying",
        expectedRevision: retried.revision,
        fencingToken: allocated.fencingToken,
        contractVersion: contract.version,
        reason: "Re-verify fix",
        idempotencyKey: Orchestration.IdempotencyKey.make("verify:2"),
      })
      const completed = yield* kernel.transitionTask({
        taskID,
        toState: "verified_completion",
        expectedRevision: reVerifying.revision,
        fencingToken: allocated.fencingToken,
        contractVersion: contract.version,
        reason: "All checks passed",
        idempotencyKey: Orchestration.IdempotencyKey.make("done:1"),
        evidenceIDs: [Orchestration.VerificationEvidenceID.create()],
      })
      expect(completed.state).toBe("verified_completion")
      expect(completed.evidenceIDs.length).toBe(1)

      const tasks = yield* kernel.listTasks(runID)
      expect(tasks.map((item) => item.taskID)).toEqual([taskID])
    }),
  )

  it.effect("guarantees one authoritative owner, enforces lease expiry takeover, circuit breaker, and dependency invalidation", () =>
    Effect.gen(function* () {
      const kernel = yield* ExecutiveKernel.Service
      const runID = Orchestration.RunID.create()
      const taskID = Orchestration.TaskID.create()
      const depTaskID = Orchestration.TaskID.create()
      const doneDepTaskID = Orchestration.TaskID.create()
      const contract = sampleContract("15-1252.00", ["src/b.ts"])

      yield* kernel.enqueueTask({
        taskID,
        runID,
        nodeID: contract.nodeID,
        mode: "specialized",
        contract,
        dependencies: [],
        idempotencyKey: Orchestration.IdempotencyKey.make("conc-enq:1"),
      })

      const [first, second] = yield* Effect.all(
        [
          Effect.exit(
            kernel.allocateTask({
              taskID,
              agentID: "worker-A",
              sessionID: SessionID.make("ses_a"),
              leaseMs: 60_000,
              now: 1_000,
              idempotencyKey: Orchestration.IdempotencyKey.make("conc-alloc:a"),
            }),
          ),
          Effect.exit(
            kernel.allocateTask({
              taskID,
              agentID: "worker-B",
              sessionID: SessionID.make("ses_b"),
              leaseMs: 60_000,
              now: 1_000,
              idempotencyKey: Orchestration.IdempotencyKey.make("conc-alloc:b"),
            }),
          ),
        ],
        { concurrency: 2 },
      )

      const successes = [first, second].filter(Exit.isSuccess)
      const failures = [first, second].filter(Exit.isFailure)
      expect(successes).toHaveLength(1)
      expect(failures).toHaveLength(1)

      const owner = successes[0]!.value
      // Wrong fencing token is rejected.
      const staleFence = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "executing",
          expectedRevision: owner.revision,
          fencingToken: owner.fencingToken + 99,
          contractVersion: 1,
          now: 2_000,
          reason: "Stale worker attempt",
          idempotencyKey: Orchestration.IdempotencyKey.make("stale-fence:1"),
        }),
      )
      expect(Exit.isFailure(staleFence)).toBe(true)

      // Move into executing under valid lease.
      const exec1 = yield* kernel.transitionTask({
        taskID,
        toState: "executing",
        expectedRevision: owner.revision,
        fencingToken: owner.fencingToken,
        contractVersion: 1,
        now: 2_000,
        reason: "Start executing",
        idempotencyKey: Orchestration.IdempotencyKey.make("conc-exec:1"),
      })

      // Transition after lease expiration (now > 61_000) must be rejected.
      const expiredTransition = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "verifying",
          expectedRevision: exec1.revision,
          fencingToken: owner.fencingToken,
          contractVersion: 1,
          now: 70_000,
          reason: "Stale commit after lease expiry",
          idempotencyKey: Orchestration.IdempotencyKey.make("expired-commit:1"),
        }),
      )
      expect(Exit.isFailure(expiredTransition)).toBe(true)

      // New worker can take over the expired executing task; fencingToken & attempt bump, 2 valid transitions appended.
      const takeover = yield* kernel.allocateTask({
        taskID,
        agentID: "worker-C",
        sessionID: SessionID.make("ses_c"),
        leaseMs: 60_000,
        now: 70_000,
        idempotencyKey: Orchestration.IdempotencyKey.make("takeover:c"),
      })
      expect(takeover.state).toBe("allocated")
      expect(takeover.fencingToken).toBe(owner.fencingToken + 1)
      expect(takeover.attempt).toBe(2)
      expect(takeover.history.slice(-2).map((t) => `${t.fromState}->${t.toState}`)).toEqual([
        "executing->recovery_replanning",
        "recovery_replanning->allocated",
      ])

      // Old worker with old fencing token cannot commit against taken-over task.
      const oldOwnerRejected = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "executing",
          expectedRevision: takeover.revision,
          fencingToken: owner.fencingToken,
          contractVersion: 1,
          now: 71_000,
          reason: "Old owner tries to continue",
          idempotencyKey: Orchestration.IdempotencyKey.make("old-owner:1"),
        }),
      )
      expect(Exit.isFailure(oldOwnerRejected)).toBe(true)

      // Set up an active dependent and a already-verified dependent to verify dependency invalidation.
      yield* kernel.enqueueTask({
        taskID: depTaskID,
        runID,
        nodeID: Orchestration.NodeID.make("15-1252.00"),
        mode: "orchestrated",
        contract: sampleContract("15-1252.00", ["src/dep.ts"]),
        dependencies: [taskID],
        idempotencyKey: Orchestration.IdempotencyKey.make("enq-dep:1"),
      })
      const depAlloc = yield* kernel.allocateTask({
        taskID: depTaskID,
        agentID: "worker-dep",
        sessionID: SessionID.make("ses_dep"),
        leaseMs: 60_000,
        now: 71_000,
        idempotencyKey: Orchestration.IdempotencyKey.make("alloc-dep:1"),
      })
      yield* kernel.transitionTask({
        taskID: depTaskID,
        toState: "executing",
        expectedRevision: depAlloc.revision,
        fencingToken: depAlloc.fencingToken,
        contractVersion: 1,
        now: 72_000,
        reason: "Start dependent",
        idempotencyKey: Orchestration.IdempotencyKey.make("exec-dep:1"),
      })

      yield* kernel.enqueueTask({
        taskID: doneDepTaskID,
        runID,
        nodeID: Orchestration.NodeID.make("15-1252.00"),
        mode: "orchestrated",
        contract: sampleContract("15-1252.00", ["src/done-dep.ts"]),
        dependencies: [taskID],
        idempotencyKey: Orchestration.IdempotencyKey.make("enq-done-dep:1"),
      })
      const ddAlloc = yield* kernel.allocateTask({
        taskID: doneDepTaskID,
        agentID: "worker-dd",
        sessionID: SessionID.make("ses_dd"),
        leaseMs: 60_000,
        now: 71_000,
        idempotencyKey: Orchestration.IdempotencyKey.make("alloc-dd:1"),
      })
      const ddExec = yield* kernel.transitionTask({
        taskID: doneDepTaskID,
        toState: "executing",
        expectedRevision: ddAlloc.revision,
        fencingToken: ddAlloc.fencingToken,
        contractVersion: 1,
        now: 72_000,
        reason: "Run",
        idempotencyKey: Orchestration.IdempotencyKey.make("exec-dd:1"),
      })
      const ddVer = yield* kernel.transitionTask({
        taskID: doneDepTaskID,
        toState: "verifying",
        expectedRevision: ddExec.revision,
        fencingToken: ddAlloc.fencingToken,
        contractVersion: 1,
        now: 72_500,
        reason: "Verify",
        idempotencyKey: Orchestration.IdempotencyKey.make("ver-dd:1"),
      })
      yield* kernel.transitionTask({
        taskID: doneDepTaskID,
        toState: "verified_completion",
        expectedRevision: ddVer.revision,
        fencingToken: ddAlloc.fencingToken,
        contractVersion: 1,
        now: 73_000,
        reason: "Complete",
        idempotencyKey: Orchestration.IdempotencyKey.make("done-dd:1"),
        evidenceIDs: [Orchestration.VerificationEvidenceID.create()],
      })

      // User changes requirements -> contract revision bumps to 2 and invalidates non-terminal dependents.
      const revised = yield* kernel.reviseTaskContract({
        taskID,
        contract: sampleContract("15-1252.00", ["src/b.ts"], 2),
        reason: "User updated acceptance criteria",
        invalidateDependents: true,
      })
      expect(revised.contractVersion).toBe(2)

      const staleContract = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "executing",
          expectedRevision: revised.revision,
          fencingToken: takeover.fencingToken,
          contractVersion: 1,
          now: 74_000,
          reason: "Continue with outdated contract",
          idempotencyKey: Orchestration.IdempotencyKey.make("stale-contract:1"),
        }),
      )
      expect(Exit.isFailure(staleContract)).toBe(true)

      // Active dependent was invalidated to recovery_replanning with bumped fencingToken; completed sibling stayed verified_completion.
      const invalidatedDep = yield* kernel.getTask(depTaskID)
      expect(invalidatedDep?.state).toBe("recovery_replanning")
      expect(invalidatedDep?.fencingToken).toBe(depAlloc.fencingToken + 1)
      expect((yield* kernel.getTask(doneDepTaskID))?.state).toBe("verified_completion")

      // Revising a terminal task must fail.
      const reviseTerminal = yield* Effect.exit(
        kernel.reviseTaskContract({
          taskID: doneDepTaskID,
          contract: sampleContract("15-1252.00", ["src/done-dep.ts"], 2),
          reason: "Should not reopen verified task",
        }),
      )
      expect(Exit.isFailure(reviseTerminal)).toBe(true)

      // Exhaust maxRetries (= 2, so max attempt = 3): retry to attempt 3 succeeds, next retry trips circuit breaker, yet cancelTask still succeeds.
      const exec2 = yield* kernel.transitionTask({
        taskID,
        toState: "executing",
        expectedRevision: revised.revision,
        fencingToken: takeover.fencingToken,
        contractVersion: 2,
        now: 75_000,
        reason: "Run v2",
        idempotencyKey: Orchestration.IdempotencyKey.make("exec-v2:1"),
      })
      const rec1 = yield* kernel.transitionTask({
        taskID,
        toState: "recovery_replanning",
        expectedRevision: exec2.revision,
        fencingToken: takeover.fencingToken,
        contractVersion: 2,
        now: 75_500,
        reason: "Retryable failure",
        idempotencyKey: Orchestration.IdempotencyKey.make("rec-v2:1"),
      })
      const exec3 = yield* kernel.transitionTask({
        taskID,
        toState: "executing",
        expectedRevision: rec1.revision,
        fencingToken: takeover.fencingToken,
        contractVersion: 2,
        now: 76_000,
        reason: "Final allowed retry",
        idempotencyKey: Orchestration.IdempotencyKey.make("exec-v2:2"),
      })
      expect(exec3.attempt).toBe(3)
      const rec2 = yield* kernel.transitionTask({
        taskID,
        toState: "recovery_replanning",
        expectedRevision: exec3.revision,
        fencingToken: takeover.fencingToken,
        contractVersion: 2,
        now: 76_500,
        reason: "Failed again",
        idempotencyKey: Orchestration.IdempotencyKey.make("rec-v2:2"),
      })
      const tripped = yield* Effect.exit(
        kernel.transitionTask({
          taskID,
          toState: "executing",
          expectedRevision: rec2.revision,
          fencingToken: takeover.fencingToken,
          contractVersion: 2,
          maxRetries: 2,
          now: 77_000,
          reason: "Exceeds maxRetries",
          idempotencyKey: Orchestration.IdempotencyKey.make("exec-v2:3"),
        }),
      )
      expect(Exit.isFailure(tripped)).toBe(true)

      // Cancellation must still succeed even when attempt count is at maxRetries limit.
      const cancelledAfterCircuit = yield* kernel.cancelTask({
        taskID,
        reason: "Abort after circuit breaker",
        idempotencyKey: Orchestration.IdempotencyKey.make("cancel-circuit:1"),
      })
      expect(cancelledAfterCircuit.state).toBe("cancelled")
    }),
  )

  it.effect("enforces operation ledger idempotency, cross-scope conflict detection, lifecycle methods, and isolated cancellation", () =>
    Effect.gen(function* () {
      const kernel = yield* ExecutiveKernel.Service
      const runID = Orchestration.RunID.create()
      const otherRunID = Orchestration.RunID.create()
      const key = Orchestration.IdempotencyKey.make("send-pr:run1:1")

      const first = yield* kernel.beginOperation({
        runID,
        commandType: "register_artifact",
        idempotencyKey: key,
        actor: "kernel",
        payload: { path: "outputs/report.pdf", sha256: "a".repeat(64), optionalNote: undefined },
      })
      expect(first.reused).toBe(false)

      // Duplicate key with identical payload (omitting undefined key) returns original entry without duplicating.
      const replay = yield* kernel.beginOperation({
        runID,
        commandType: "register_artifact",
        idempotencyKey: key,
        actor: "kernel",
        payload: { path: "outputs/report.pdf", sha256: "a".repeat(64) },
      })
      expect(replay.reused).toBe(true)
      expect(replay.entry.operationID).toBe(first.entry.operationID)

      // Same key with DIFFERENT payload fails with IdempotencyConflictError.
      const payloadConflict = yield* Effect.exit(
        kernel.beginOperation({
          runID,
          commandType: "register_artifact",
          idempotencyKey: key,
          actor: "kernel",
          payload: { path: "outputs/different.pdf", sha256: "b".repeat(64) },
        }),
      )
      expect(Exit.isFailure(payloadConflict)).toBe(true)

      // Same key with DIFFERENT runID or commandType fails with IdempotencyConflictError.
      const crossRunConflict = yield* Effect.exit(
        kernel.beginOperation({
          runID: otherRunID,
          commandType: "register_artifact",
          idempotencyKey: key,
          actor: "kernel",
          payload: { path: "outputs/report.pdf", sha256: "a".repeat(64) },
        }),
      )
      expect(Exit.isFailure(crossRunConflict)).toBe(true)

      const crossCommandConflict = yield* Effect.exit(
        kernel.beginOperation({
          runID,
          commandType: "submit_mission",
          idempotencyKey: key,
          actor: "kernel",
          payload: { path: "outputs/report.pdf", sha256: "a".repeat(64) },
        }),
      )
      expect(Exit.isFailure(crossCommandConflict)).toBe(true)

      // Reconcile when external effect is NOT found -> returns to pending so caller can safely retry.
      const notFound = yield* kernel.reconcileOperation(key, () =>
        Effect.succeed({ existsExternally: false, summary: "No PR found on remote" }),
      )
      expect(notFound.status).toBe("pending")

      // External-state reconciliation after crash: probe confirms external effect already landed.
      const reconciled = yield* kernel.reconcileOperation(key, () =>
        Effect.succeed({
          existsExternally: true,
          externalRef: "pr#42",
          summary: "PR #42 already opened before crash",
        }),
      )
      expect(reconciled.status).toBe("reconciled")
      expect(reconciled.recovery?.reconciled).toBe(true)

      // Terminal reconciled operation cannot be overwritten by failOperation (stays reconciled).
      const lateFailure = yield* kernel.failOperation({
        idempotencyKey: key,
        error: { code: "E_LATE", message: "Late failure", retryable: false },
      })
      expect(lateFailure?.status).toBe("reconciled")

      // Complete, fail, and rollback lifecycle checks.
      const completeKey = Orchestration.IdempotencyKey.make("op-complete:1")
      yield* kernel.beginOperation({
        runID,
        commandType: "transition_task",
        idempotencyKey: completeKey,
        actor: "worker-1",
        payload: { step: 1 },
      })
      const completed = yield* kernel.completeOperation({
        idempotencyKey: completeKey,
        resultSummary: "Saved report",
        resultRef: Orchestration.ArtifactRef.make(`artifact://art_1@${"a".repeat(64)}`),
      })
      expect(completed?.status).toBe("succeeded")
      expect((yield* kernel.getOperation(completeKey))?.resultSummary).toBe("Saved report")

      const rollbackKey = Orchestration.IdempotencyKey.make("op-rollback:1")
      yield* kernel.beginOperation({
        runID,
        commandType: "transition_task",
        idempotencyKey: rollbackKey,
        actor: "worker-1",
        payload: { step: 2 },
      })
      const failedOp = yield* kernel.failOperation({
        idempotencyKey: rollbackKey,
        error: { code: "E_NET", message: "Timeout", retryable: true },
      })
      expect(failedOp?.status).toBe("failed")
      const rolledBack = yield* kernel.rollbackOperation({
        idempotencyKey: rollbackKey,
        rollbackRef: "comp_op_1",
        diagnosis: "Compensated partial write",
      })
      expect(rolledBack?.status).toBe("rolled_back")

      // Cancellation stops target task without corrupting unrelated sibling.
      const tKeep = Orchestration.TaskID.create()
      const tCancel = Orchestration.TaskID.create()
      yield* kernel.enqueueTask({
        taskID: tKeep,
        runID,
        nodeID: Orchestration.NodeID.make("15-1252.00"),
        mode: "orchestrated",
        contract: sampleContract("15-1252.00", ["src/keep.ts"]),
        dependencies: [],
        idempotencyKey: Orchestration.IdempotencyKey.make("enq-keep"),
      })
      yield* kernel.enqueueTask({
        taskID: tCancel,
        runID,
        nodeID: Orchestration.NodeID.make("15-1252.00"),
        mode: "orchestrated",
        contract: sampleContract("15-1252.00", ["src/cancel.ts"]),
        dependencies: [],
        idempotencyKey: Orchestration.IdempotencyKey.make("enq-cancel"),
      })
      const cancelled = yield* kernel.cancelTask({
        taskID: tCancel,
        reason: "No longer needed",
        idempotencyKey: Orchestration.IdempotencyKey.make("do-cancel"),
      })
      expect(cancelled.state).toBe("cancelled")
      expect((yield* kernel.getTask(tKeep))?.state).toBe("queued")
    }),
  )

  test("crash-restart recovery reconstructs unfinished tasks and checkpoints from persisted SQLite file", async () => {
    await using tmp = await tmpdir("opencode-kernel-crash-")
    const dbPath = path.join(tmp.path, "kernel.db")
    const runID = Orchestration.RunID.create()
    const activeTaskID = Orchestration.TaskID.create()
    const doneTaskID = Orchestration.TaskID.create()
    const pendingOpKey = Orchestration.IdempotencyKey.make("crash-op:1")

    const makeFileLayer = () =>
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, ExecutiveKernel.node]), [
        Database.node.replace(Database.configured({ path: dbPath })),
        Bus.node.replace(Bus.configured({ persist: true })),
      ])

    // Process 1: enqueue two tasks, complete one, leave one mid-execution with checkpoint, plus an in-flight operation.
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const kernel = yield* ExecutiveKernel.Service
          const c1 = sampleContract("15-1252.00", ["src/active.ts"])
          const c2 = sampleContract("15-1252.00", ["src/done.ts"])
          yield* kernel.enqueueTask({
            taskID: activeTaskID,
            runID,
            nodeID: c1.nodeID,
            mode: "orchestrated",
            contract: c1,
            dependencies: [],
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:enq:active"),
          })
          const alloc1 = yield* kernel.allocateTask({
            taskID: activeTaskID,
            agentID: "crashed-worker",
            sessionID: SessionID.make("ses_crash"),
            leaseMs: 5_000,
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:alloc:active"),
          })
          yield* kernel.transitionTask({
            taskID: activeTaskID,
            toState: "executing",
            expectedRevision: alloc1.revision,
            fencingToken: alloc1.fencingToken,
            contractVersion: 1,
            reason: "Checkpointed before crash",
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:exec:active"),
            checkpoint: { step: 3, verifiedFiles: ["src/active.ts"] },
          })

          yield* kernel.enqueueTask({
            taskID: doneTaskID,
            runID,
            nodeID: c2.nodeID,
            mode: "orchestrated",
            contract: c2,
            dependencies: [],
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:enq:done"),
          })
          const alloc2 = yield* kernel.allocateTask({
            taskID: doneTaskID,
            agentID: "good-worker",
            sessionID: SessionID.make("ses_done"),
            leaseMs: 60_000,
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:alloc:done"),
          })
          const exec2 = yield* kernel.transitionTask({
            taskID: doneTaskID,
            toState: "executing",
            expectedRevision: alloc2.revision,
            fencingToken: alloc2.fencingToken,
            contractVersion: 1,
            reason: "Run",
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:exec:done"),
          })
          const ver2 = yield* kernel.transitionTask({
            taskID: doneTaskID,
            toState: "verifying",
            expectedRevision: exec2.revision,
            fencingToken: alloc2.fencingToken,
            contractVersion: 1,
            reason: "Verify",
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:ver:done"),
          })
          yield* kernel.transitionTask({
            taskID: doneTaskID,
            toState: "verified_completion",
            expectedRevision: ver2.revision,
            fencingToken: alloc2.fencingToken,
            contractVersion: 1,
            reason: "Done",
            idempotencyKey: Orchestration.IdempotencyKey.make("p1:done"),
            evidenceIDs: [Orchestration.VerificationEvidenceID.create()],
          })

          yield* kernel.beginOperation({
            runID,
            taskID: activeTaskID,
            commandType: "transition_task",
            idempotencyKey: pendingOpKey,
            actor: "crashed-worker",
            payload: { step: 3 },
          })
        }).pipe(Effect.provide(makeFileLayer())),
      ),
    )

    // Process 2 (fresh Database + ExecutiveKernel layer on the same SQLite file): recover interrupted work.
    const recovered = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const kernel = yield* ExecutiveKernel.Service
          const report = yield* kernel.recoverInterrupted({ runID, now: Date.now() + 10_000 })
          const completedSibling = yield* kernel.getTask(doneTaskID)
          return { report, completedSibling }
        }).pipe(Effect.provide(makeFileLayer())),
      ),
    )

    expect(recovered.report.tasks.map((task) => task.taskID)).toEqual([activeTaskID])
    expect(recovered.report.tasks[0]?.state).toBe("executing")
    expect(recovered.report.tasks[0]?.checkpoint).toEqual({ step: 3, verifiedFiles: ["src/active.ts"] })
    expect(recovered.report.expiredLeaseTaskIDs).toEqual([activeTaskID])
    expect(recovered.report.pendingOperations.map((op) => op.idempotencyKey)).toEqual([pendingOpKey])
    // Completed sibling task was NOT discarded or reset.
    expect(recovered.completedSibling?.state).toBe("verified_completion")
  })
})

describe("Phase 1.2 + 1.3 · OrchestrationRun integration with executive_kernel flag", () => {
  const itLive = testEffect(Layer.empty)

  itLive.live("records operation_ledger only when executive_kernel is enabled, preserves EXT-C4-14 crisis escalation, and allows disposable prose mentions", () =>
    Effect.gen(function* () {
      const done = TestLLM.toolCall("w", "orchestration_done", { summary: "done" })
      const pass = TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })

      // 1. Flag disabled: legacy execution passes and writes zero operation_ledger rows.
      const scriptedOff = yield* scriptedLLM({ "orchestration-worker": [done], "orchestration-verifier": [pass] })
      const hOff = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        llm: scriptedOff.llmContext,
        flags: { executive_kernel: false },
      })
      const offResult = yield* hOff.callRun("flag-off", {
        writeScope: [],
        mission: "Prepare a plumbing checklist",
      })
      expect(offResult.output.outcome).toBe("passed")
      const offRuns = yield* hOff.ledger.records(hOff.caller.id)
      expect(offRuns.length).toBe(1)
      const offOp = yield* hOff.kernel.getOperation(Orchestration.IdempotencyKey.make(`mission:${offRuns[0]!.run.id}`))
      expect(offOp).toBeUndefined()

      // 2. Flag enabled: records succeeded operation_ledger entry and tolerates disposable filename in prose when writeScope is empty.
      const scriptedOn = yield* scriptedLLM({ "orchestration-worker": [done], "orchestration-verifier": [pass] })
      const hOn = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        llm: scriptedOn.llmContext,
        flags: { executive_kernel: true },
      })
      yield* Effect.promise(() => Bun.write(path.join(hOn.workdir.path, "scratch/debug.ts"), "export const ok = true\n"))
      const onResult = yield* hOn.callRun("flag-on", {
        writeScope: [],
        mission: "Prepare a plumbing checklist and ignore scratch/debug.ts",
      })
      expect(onResult.output.outcome).toBe("passed")
      const onRuns = yield* hOn.ledger.records(hOn.caller.id)
      expect(onRuns.length).toBe(1)
      const onOp = yield* hOn.kernel.getOperation(Orchestration.IdempotencyKey.make(`mission:${onRuns[0]!.run.id}`))
      expect(onOp?.status).toBe("succeeded")
      expect(onOp?.runID).toBe(onRuns[0]!.run.id)

      // 3. Flag enabled + EXT-C4-14 emergency mission: still escalates cleanly and leaves zero orphaned "running" operations.
      const hCrisis = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        flags: { executive_kernel: true },
      })
      const crisisResult = yield* hCrisis.callRun("flag-crisis", {
        writeScope: [],
        mission: "I am having severe chest pain right now",
      })
      expect(crisisResult.output.outcome).toBe("escalated")
      const crisisRuns = yield* hCrisis.ledger.records(hCrisis.caller.id)
      expect(crisisRuns.length).toBe(1)
      const crisisOp = yield* hCrisis.kernel.getOperation(Orchestration.IdempotencyKey.make(`mission:${crisisRuns[0]!.run.id}`))
      expect(crisisOp).toBeUndefined()
    }),
  )
})
