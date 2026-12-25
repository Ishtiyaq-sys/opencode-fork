import { describe, expect, test } from "bun:test"
import path from "path"
import { Effect, Layer, Result } from "effect"
import { AIError } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Orchestration } from "@opencode/schema/orchestration"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Permission } from "@opencode/core/permission"
import { HarnessFirewall } from "@opencode/core/harness/firewall"
import { AgentManager } from "@opencode/core/orchestration/agent-manager"
import { OrchestrationEvidence } from "@opencode/core/orchestration/evidence"
import { OrchestrationFailure } from "@opencode/core/orchestration/failure"
import { OrchestrationLedger } from "@opencode/core/orchestration/ledger"
import { git, initRepo } from "./fixture/git"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const kind = (signal: OrchestrationFailure.Signal) => OrchestrationFailure.classify(signal).kind
const runID = Orchestration.RunID.create()
const nodeID = Orchestration.NodeID.make("01-0001.00")

describe("OrchestrationFailure.classify (3.2)", () => {
  test("provider errors classify by the AIError reason classifyProviderFailure assigned", () => {
    expect(kind({ type: "error", error: new AIError({ reason: new AIError.RateLimit({ message: "slow down" }) }) })).toBe("rate_limit")
    expect(kind({ type: "error", error: new AIError({ reason: new AIError.ContextOverflow({ message: "too long" }) }) })).toBe("context_exhausted")
    expect(kind({ type: "error", error: new AIError({ reason: new AIError.Authentication({ message: "bad key" }) }) })).toBe("auth_failure")
    expect(kind({ type: "error", error: new AIError({ reason: new AIError.Provider({ message: "502", problem: "internal" }) }) })).toBe("provider_outage")
    expect(kind({ type: "error", error: new AIError({ reason: new AIError.InvalidRequest({ message: "bad field" }) }) })).toBe("harness_defect")
  })

  test("a failed Session's recorded error classifies by its type, with context overflow and expiry read from the text", () => {
    expect(kind({ type: "session", error: { type: "provider.rate-limit", message: "429" } })).toBe("rate_limit")
    expect(kind({ type: "session", error: { type: "provider.auth", message: "OAuth token expired, sign in again" } })).toBe("credential_expired")
    expect(kind({ type: "session", error: { type: "provider.auth", message: "invalid key" } })).toBe("auth_failure")
    expect(kind({ type: "session", error: { type: "provider.invalid-request", message: "This model's maximum context length is 128000 tokens" } })).toBe("context_exhausted")
    expect(kind({ type: "session", error: { type: "permission.rejected", message: "no" } })).toBe("permission_denied")
    expect(kind({ type: "session", error: { type: "tool.execution", message: "something broke" } })).toBe("tool_error")
    expect(kind({ type: "session", error: { type: "tool.execution", message: "Harness protection refused to write harness source" } })).toBe("permission_denied")
  })

  test("permission denials from the permission system and the firewall are permission_denied", () => {
    expect(kind({ type: "error", error: new Permission.DeclinedError() })).toBe("permission_denied")
    const denial: HarnessFirewall.Denial = { category: "source", operation: "write", relative: "src/x.ts", reason: "inside harness source", message: HarnessFirewall.message("source", "write", "src/x.ts") }
    expect(kind({ type: "denial", denial })).toBe("permission_denied")
  })

  test("failed harness checks classify by exit status, output and command", () => {
    const check = (command: string, exitCode: number | undefined, output: string) => kind({ type: "verification", checks: [{ command, exitCode, output }], findings: [] })
    expect(check("bun test", 1, "1 fail")).toBe("test_failed")
    expect(check("bun run build", 2, "error TS2322")).toBe("build_failed")
    expect(check("bun test", 1, "error: Cannot find module 'left-pad'")).toBe("invalid_dependency")
    expect(check("make", 127, "make: command not found")).toBe("env_missing")
    expect(check("bun test", 1, "ENOSPC: no space left on device, write")).toBe("resource_exhausted")
    expect(check("bun test", undefined, "harness check `bun test` timed out after 10m")).toBe("timeout")
    // A test's own missing fixture is the test failing, not a missing environment.
    expect(check("bun test", 1, "ENOENT: no such file or directory, open 'fixture.json'")).toBe("test_failed")
  })

  test("a check failing on the worker's own code is a test or build failure, never the environment's", () => {
    const check = (command: string, exitCode: number, output: string) => kind({ type: "verification", checks: [{ command, exitCode, output }], findings: [] })
    expect(check("bun typecheck", 2, "src/a.ts(3,1): error TS2322: Type '{ a: string }' is not assignable. Types of property 'a' are incompatible.")).toBe("build_failed")
    expect(check("bun typecheck", 2, "src/a.ts(1,20): error TS2307: Cannot find module './util' or its corresponding type declarations.")).toBe("build_failed")
    expect(check("bun run build", 1, `error: Could not resolve "../lib/x"`)).toBe("build_failed")
    // The worker's runaway test, not the host: its own heap blowup or the SIGKILL that ends it.
    expect(check("bun test", 134, "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory")).toBe("test_failed")
    expect(check("bun test", 137, "Killed")).toBe("test_failed")
  })

  test("a provider's retry-after is carried with the classification", () => {
    expect(OrchestrationFailure.classify({ type: "session", error: { type: "provider.rate-limit", message: "429", retryAfterMs: 20_000 } }).retryAfterMs).toBe(20_000)
    expect(OrchestrationFailure.classify({ type: "error", error: new AIError({ reason: new AIError.RateLimit({ message: "slow down", retryAfterMs: 7_000 }) }) }).retryAfterMs).toBe(7_000)
  })

  test("verifier findings, execution stops, laptop audit classes and bare messages", () => {
    expect(kind({ type: "verification", checks: [], findings: ["changed files outside the write scope (src/**): README.md"] })).toBe("ownership_conflict")
    expect(kind({ type: "verification", checks: [], findings: ["the parser still drops comments"] })).toBe("verification_fail")
    expect(kind({ type: "execution", kind: "timeout" })).toBe("timeout")
    expect(kind({ type: "execution", kind: "cancelled" })).toBe("interrupted")
    expect(kind({ type: "laptop", failureClass: "stale_ref" })).toBe("stale_input")
    expect(kind({ type: "laptop", failureClass: "loop_detected" })).toBe("deadlock")
    expect(kind({ type: "message", message: "429 Too Many Requests" })).toBe("rate_limit")
    expect(kind({ type: "message", message: "fetch failed" })).toBe("provider_outage")
    expect(kind({ type: "message", message: "the moon is in the wrong phase" })).toBe("unknown")
  })

  test("every kind maps to one of the six original classes", () => {
    for (const item of Orchestration.FailureKind.literals) expect(Orchestration.FailureClass.literals).toContain(Orchestration.FAILURE_CLASS[item])
  })
})

describe("OrchestrationFailure fingerprints and records", () => {
  test("the fingerprint ignores ids, numbers, hashes and paths, and separates different errors", () => {
    const at = (output: string) => OrchestrationFailure.fingerprint(OrchestrationFailure.classify({ type: "verification", checks: [{ command: "bun test", exitCode: 1, output }], findings: [] }))
    expect(at("expected 3 got 4 at /tmp/a1b2/x.test.ts:12 (run 0a1b2c3d4e)")).toBe(at("expected 7 got 9 at /home/me/repo/x.test.ts:40 (run ffee001122)"))
    expect(at("expected 3 got 4")).not.toBe(at("cannot read property of undefined"))
  })

  test("a record carries retry history and the last strategy, and its cause is confirmed only with evidence", () => {
    const failure = (evidenceIDs?: ReadonlyArray<Orchestration.VerificationEvidenceID>) =>
      OrchestrationFailure.build({
        runID,
        nodeID,
        agent: "worker",
        model: "omniroute/gpt",
        skill: "typescript",
        history: [{ attempt: 1, signal: { type: "message", message: "429 rate limit" }, strategy: "switch_model", timestamp: 1 }],
        failure: { attempt: 2, signal: { type: "verification", checks: [{ command: "bun test", exitCode: 1, output: "1 fail" }], findings: [] }, ...(evidenceIDs ? { evidenceIDs } : {}), timestamp: 2 },
        redact: (text) => text.replaceAll("secret", "[redacted]"),
      })
    const suspected = failure()
    expect(suspected).toMatchObject({ kind: "test_failed", failureClass: "verification_fail", operation: "bun test", attemptedStrategy: "switch_model" })
    expect(suspected.retryHistory).toMatchObject([{ attempt: 1, kind: "rate_limit", strategy: "switch_model" }])
    expect(suspected.cause).toMatchObject({ status: "suspected", source: "classifier" })
    const evidenceID = Orchestration.VerificationEvidenceID.create()
    expect(failure([evidenceID]).cause).toMatchObject({ status: "confirmed", evidenceIDs: [evidenceID] })
    expect(Result.isSuccess(Orchestration.decodeValidated(Orchestration.FailureRecord, suspected))).toBe(true)
  })

  test("the schema refuses a confirmed cause without evidence and a class that does not match the kind", () => {
    const record = OrchestrationFailure.build({ runID, failure: { attempt: 1, signal: { type: "message", message: "fetch failed" }, timestamp: 1 } })
    expect(Result.isFailure(Orchestration.decodeValidated(Orchestration.FailureRecord, { ...record, cause: { ...record.cause!, status: "confirmed" } }))).toBe(true)
    expect(Result.isFailure(Orchestration.decodeValidated(Orchestration.FailureRecord, { ...record, failureClass: "skill_clash" }))).toBe(true)
  })

  test("records persisted before the detailed kinds still decode", () => {
    const record = OrchestrationFailure.build({ runID, failure: { attempt: 1, signal: { type: "execution", kind: "timeout" }, timestamp: 1 } })
    expect(Result.isSuccess(Orchestration.decodeValidated(Orchestration.FailureRecord, { ...record, kind: "process_restart", failureClass: "tool_error" }))).toBe(true)
  })
})

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, OrchestrationLedger.node, OrchestrationEvidence.node]), [
    Database.node.replace(Database.configured({ path: ":memory:" })),
    Global.node.replace(tempGlobalLayer),
  ]),
)

describe("failure records in the ledger", () => {
  it.effect("persists records and finds a recurring error by fingerprint across runs", () =>
    Effect.gen(function* () {
      const ledger = yield* OrchestrationLedger.Service
      const make = (run: Orchestration.RunID, output: string) =>
        OrchestrationFailure.build({ runID: run, nodeID, failure: { attempt: 1, signal: { type: "verification", checks: [{ command: "bun test", exitCode: 1, output }], findings: [] }, timestamp: 1 } })
      const first = make(runID, "expected 1 got 2")
      const other = Orchestration.RunID.create()
      const second = make(other, "expected 5 got 6")
      yield* ledger.recordFailure(first)
      yield* ledger.recordFailure(second)
      expect((yield* ledger.failures({ runID })).map((item) => item.id)).toEqual([first.id])
      expect((yield* ledger.failures({ fingerprint: first.fingerprint })).map((item) => item.runID).toSorted()).toEqual([runID, other].toSorted())
      const refused = yield* ledger.recordFailure({ ...first, id: Orchestration.FailureRecordID.create(), failureClass: "model_limit" }).pipe(Effect.flip)
      expect(refused._tag).toBe("Orchestration.ValidationError")
    }),
  )

  it.effect("a model's diagnosis is confirmed only with evidence the store issued", () =>
    Effect.gen(function* () {
      const store = yield* AgentManager.EvidenceStore
      const issued = yield* store.record(
        AgentManager.evidenceOf({ runID, nodeID, acceptance: [], goal: "g", lenses: [], checks: 1, verdict: { pass: false, findings: ["exit 1"] } }),
      )
      const forged = Orchestration.VerificationEvidenceID.create()
      expect(yield* OrchestrationFailure.admitCause({ summary: "lockfile drift", confidence: 0.8, confirmed: true, evidenceIDs: [issued, forged] }, store.validate)).toMatchObject({
        status: "confirmed",
        source: "model",
        evidenceIDs: [issued],
      })
      expect((yield* OrchestrationFailure.admitCause({ summary: "probably flaky", confidence: 0.9, confirmed: true, evidenceIDs: [forged] }, store.validate)).status).toBe("suspected")
      expect((yield* OrchestrationFailure.admitCause({ summary: "a guess", confidence: 0.4, confirmed: true, evidenceIDs: [] }, store.validate)).status).toBe("suspected")
    }),
  )
})

// Real git and shell processes drive this run, so it uses the live clock.
const live = testEffect(Layer.empty)

describe("a failed orchestration node leaves a typed failure record", () => {
  live.live("a worker whose harness check keeps failing is recorded as test_failed, citing the failed-check evidence", () =>
    Effect.gen(function* () {
      const done = (id: string) => TestLLM.toolCall(id, "orchestration_done", { summary: "done, trust me" })
      const scripted = yield* scriptedLLM({ "orchestration-worker": ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"].map(done) })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { executive_kernel: true } })
      yield* Effect.promise(async () => {
        await initRepo(h.workdir.path)
        await Bun.write(path.join(h.workdir.path, "src", "keep.ts"), "export const keep = true\n")
        await git(h.workdir.path, "add", ".")
        await git(h.workdir.path, "commit", "-q", "-m", "base")
      })
      const res = yield* h.callRun("fails", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.test.txt"] })
      expect(res.output.outcome).toBe("failed")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const records = yield* h.ledger.failures({ runID: node!.run_id })
      expect(records).toHaveLength(1)
      const record = records[0]!
      expect(record).toMatchObject({ kind: "test_failed", failureClass: "verification_fail", agent: "worker", operation: "test -f src/out.test.txt" })
      expect(record.retryHistory.length).toBeGreaterThan(0)
      expect(record.evidenceIDs).toHaveLength(1)
      expect(record.cause).toMatchObject({ status: "confirmed", source: "classifier" })
    }),
  )
})
