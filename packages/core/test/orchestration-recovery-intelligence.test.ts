import { describe, expect, test } from "bun:test"
import path from "path"
import { Effect, Layer } from "effect"
import { AIError } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { Orchestration } from "@opencode/schema/orchestration"
import { AgentManager } from "@opencode/core/orchestration/agent-manager"
import { OrchestrationFailure } from "@opencode/core/orchestration/failure"
import { OrchestrationRecovery } from "@opencode/core/orchestration/recovery"
import { git, initRepo } from "./fixture/git"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { tmpdir } from "./fixture/tmpdir"
import { InMemoryTransport } from "@modelcontextprotocol/client"
import { McpServer } from "@modelcontextprotocol/server"
import { Mcp } from "@opencode/core/mcp/index"
import { McpTool } from "@opencode/core/tool/mcp"
import { Permission } from "@opencode/core/permission"
import { OrchestrationPrompt } from "@opencode/core/orchestration/prompt"

const runID = Orchestration.RunID.make("orn_recovery_intel")
const nodeID = Orchestration.NodeID.make("15-1252.00")
const evidence = (id: string) => Orchestration.VerificationEvidenceID.make(`evd_${id}`)

/** A failure record as `OrchestrationFailure.build` makes it, from a message signal with the given overrides. */
const record = (input: Partial<Parameters<typeof OrchestrationFailure.build>[0]> & { readonly message?: string; readonly at?: number }) =>
  OrchestrationFailure.build({
    runID,
    nodeID,
    failure: { attempt: 1, signal: { type: "message", message: input.message ?? "rate limit exceeded (429)" }, timestamp: input.at ?? 1000 },
    ...input,
  })

const base: AgentManager.AdaptFacts = {
  kind: "test_failed",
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

describe("semantic progress detection (3.2 §5.5)", () => {
  test("the same output with no new evidence changes the approach once, then opens the breaker", () => {
    const facts = { ...base, stalled: true, verification: { action: "retry", strategy: "same" } } as const
    expect(AgentManager.adapt(facts)).toMatchObject({ action: "retry", strategy: "reframe" })
    expect(AgentManager.adapt({ ...facts, reframed: true })).toMatchObject({ action: "stop", breaker: true, reason: expect.stringContaining("same output") })
    // An untried stronger model is still a meaningful alternative.
    expect(AgentManager.adapt({ ...facts, reframed: true, higherTier: true, verification: { action: "escalate" } })).toMatchObject({ action: "switch_model", target: "higher" })
    expect(AgentManager.adapt({ ...facts, stalled: false }).action).toBe("retry")
    // A kind whose policy never reframes keeps it: a stalled harness defect is not run again, only moved to a failover once.
    const defect = { ...base, kind: "harness_defect", stalled: true } as const
    expect(AgentManager.adapt(defect)).toMatchObject({ action: "stop", reason: expect.stringContaining("harness defect") })
    expect(AgentManager.adapt({ ...defect, failover: true })).toMatchObject({ action: "switch_model", target: "failover" })
  })

  test("the digest ignores ids, numbers and paths but not a different result", () => {
    const first = OrchestrationFailure.digest(["harness check `bun test` exited 1: 3 failed in /tmp/a1/x.ts (evd_abc12345)"])
    expect(OrchestrationFailure.digest(["harness check `bun test` exited 1: 4 failed in /tmp/b2/y.ts (evd_zzz99999)"])).toBe(first)
    expect(OrchestrationFailure.digest(["harness check `bun test` exited 1: TypeError in parser"])).not.toBe(first)
  })
})

describe("provider health and tool reliability (3.2 §5.5)", () => {
  test("provider-caused failures weigh against nodes the provider served; work failures do not count against it", () => {
    const failures = [
      record({ model: "flaky/m1", sessionID: "ses_a" as never }),
      record({ model: "flaky/m1", sessionID: "ses_b" as never, message: "service unavailable (503)" }),
      // A failing test is the work's failure, not the provider's.
      record({ model: "steady/m2", sessionID: "ses_c" as never, failure: { attempt: 1, signal: { type: "verification", checks: [{ command: "bun test", exitCode: 1, output: "1 fail" }], findings: [] }, timestamp: 1 } }),
    ]
    const nodes = [
      { session_id: "ses_a" as never, model: "flaky/m1", outcome: "failed" as const },
      { session_id: "ses_b" as never, model: "flaky/m1", outcome: "failed" as const },
      { session_id: "ses_d" as never, model: "flaky/m1", outcome: "passed" as const },
      { session_id: "ses_c" as never, model: "steady/m2", outcome: "failed" as const },
      { session_id: "ses_e" as never, model: "steady/m2", outcome: "passed" as const },
    ]
    const health = OrchestrationRecovery.providerHealth({ failures, nodes })
    expect(health.map((item) => item.subject)).toEqual(["flaky", "steady"])
    expect(health[0]).toMatchObject({ successes: 1, failures: 2, kinds: ["rate_limit", "provider_outage"] })
    expect(health[1]).toMatchObject({ successes: 2, failures: 0 })
    expect(health[0]!.score).toBeLessThan(health[1]!.score)
  })

  test("placement prefers the healthier provider among those not cooling down, keeping configured order on a tie", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const capacity = AgentManager.makeCapacity(4, { pressure: () => 0, now: () => 0 })
        const configured = { providerID: "flaky", id: "m1" }
        const mirror = { providerID: "steady", id: "m2" }
        expect(yield* AgentManager.pickModel([configured, mirror], capacity)).toBe(configured)
        expect(yield* AgentManager.pickModel([configured, mirror], capacity, new Map([["flaky", 0.25], ["steady", 0.75]]))).toBe(mirror)
        // No history for either: even odds, so the configured model stays.
        expect(yield* AgentManager.pickModel([configured, mirror], capacity, new Map())).toBe(configured)
        yield* capacity.report("steady", "rate_limited")
        expect(yield* AgentManager.pickModel([configured, mirror], capacity, new Map([["flaky", 0.25], ["steady", 0.75]]))).toBe(configured)
      }),
    ))

  test("tool reliability comes from settled external calls and failure records; workers are warned about tools that fail more than they work", () => {
    const op = (tool: string, status: Orchestration.OperationStatus, n: number): Orchestration.OperationLedgerEntry => ({
      schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
      operationID: Orchestration.OperationID.make(`opr_${tool}_${n}`),
      runID,
      nodeID,
      commandType: "external_call",
      idempotencyKey: Orchestration.IdempotencyKey.make(`k_${tool}_${n}`),
      actor: "agent-manager",
      status,
      attempt: 1,
      revision: 1,
      payload: { tool, args: "h" },
      timeCreated: n,
    })
    const tools = OrchestrationRecovery.toolReliability({
      failures: [record({ tool: "notion_create_page" })],
      operations: [op("notion_create_page", "failed", 1), op("notion_create_page", "succeeded", 2), op("slack_post", "succeeded", 3), op("slack_post", "running", 4)],
    })
    expect(tools.map((item) => [item.subject, item.successes, item.failures])).toEqual([
      ["notion_create_page", 1, 2],
      ["slack_post", 1, 0],
    ])
    const notes = OrchestrationRecovery.toolNotes(tools)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain("notion_create_page failed 2 of its last 3")
  })
})

describe("deadlock and lock contention diagnostics (3.2 §5.5)", () => {
  test("cycles, orphaned waits, stale leases, overlapping scopes, tree locks and capacity waits are named with what they involve", () => {
    const task = (id: string, state: Orchestration.TaskState, extra: { readonly deps?: ReadonlyArray<string>; readonly scope?: ReadonlyArray<string>; readonly lease?: number } = {}) => ({
      taskID: Orchestration.TaskID.make(`tsk_${id}`),
      nodeID: Orchestration.NodeID.make(`n-${id}`),
      state,
      dependencies: (extra.deps ?? []).map((dep) => Orchestration.TaskID.make(`tsk_${dep}`)),
      writeScope: extra.scope ?? [],
      ...(extra.lease === undefined ? {} : { leaseExpiresAt: extra.lease, assignedAgentID: "agent-1" }),
    })
    const findings = OrchestrationRecovery.locks({
      tasks: [
        task("a", "queued", { deps: ["b"] }),
        task("b", "queued", { deps: ["a"] }),
        task("c", "cancelled"),
        task("d", "queued", { deps: ["c"] }),
        task("e", "executing", { scope: ["src/api/*"], lease: 50 }),
        task("f", "executing", { scope: ["src/api/routes.ts"], lease: 500 }),
        task("g", "verified_completion", { scope: ["src/api/*"] }),
      ],
      treeLocks: [{ directory: "/repo", owner: "lock_1_x", expires: 10 }],
      capacity: { max: 2, limit: 2, active: 2, waiting: { worker: 3, verifier: 1 }, providers: { flaky: { limit: 1, active: 1, coolUntil: 900 } } },
      now: 100,
    })
    const kinds = findings.map((item) => item.kind)
    expect(kinds).toEqual(["dependency_cycle", "orphaned_wait", "stale_lease", "scope_contention", "tree_lock", "capacity_wait"])
    expect(findings[0]!.taskIDs.map(String).toSorted()).toEqual(["tsk_a", "tsk_b"])
    expect(findings[1]!.taskIDs.map(String)).toEqual(["tsk_d", "tsk_c"])
    expect(findings[2]).toMatchObject({ taskIDs: ["tsk_e"], subjects: ["agent-1"] })
    expect(findings[3]).toMatchObject({ taskIDs: ["tsk_e", "tsk_f"], subjects: ["src/api/*"] })
    expect(findings[4]!.summary).toContain("lease ran out")
    expect(findings[5]).toMatchObject({ subjects: ["flaky"], summary: expect.stringContaining("3 worker(s) and 1 verifier(s) wait") })
    expect(OrchestrationRecovery.locks({ tasks: [task("x", "verified_completion")], treeLocks: [], now: 0 })).toEqual([])
  })
})

describe("recovery replay, timeline and effectiveness (3.2 §5.5)", () => {
  const history = (fingerprints: ReadonlyArray<string>, strategies: ReadonlyArray<Orchestration.RecoveryAction>) =>
    fingerprints.map((fingerprint, index) => ({ attempt: index + 1, kind: "test_failed" as const, fingerprint, strategy: strategies[index], timestamp: 100 + index }))

  test("each attempt replays as repeated, changed, resolved or unresolved, and strategies are scored per kind", () => {
    const recovered: Orchestration.FailureRecord = {
      ...record({ message: "x" }),
      kind: "test_failed",
      failureClass: "verification_fail",
      fingerprint: "fp-b",
      retryHistory: history(["fp-a"], ["retry"]),
      attemptedStrategy: "replan",
      recovery: { status: "recovered", reason: "passed", breaker: false, preserved: [], invalidated: [], reconciled: [], unknown: [] },
      timestamp: 200,
    }
    const stopped: Orchestration.FailureRecord = {
      ...record({ message: "y" }),
      kind: "test_failed",
      failureClass: "verification_fail",
      fingerprint: "fp-c",
      retryHistory: history(["fp-c", "fp-c"], ["retry", "replan"]),
      attemptedStrategy: "replan",
      recovery: { status: "irrecoverable", reason: "breaker", breaker: true, preserved: [], invalidated: [], reconciled: [], unknown: [] },
      timestamp: 300,
    }
    const steps = OrchestrationRecovery.steps([recovered, stopped])
    expect(steps.map((step) => [step.attempt, step.strategy, step.result])).toEqual([
      [1, "retry", "changed"],
      [2, "replan", "resolved"],
      [1, "retry", "repeated"],
      [2, "replan", "repeated"],
      [3, undefined, "unresolved"],
    ])
    expect(OrchestrationRecovery.effectiveness(steps)).toEqual([
      { kind: "test_failed", strategy: "replan", tried: 2, resolved: 1, changed: 0, repeated: 1, rate: 0.5 },
      { kind: "test_failed", strategy: "retry", tried: 2, resolved: 0, changed: 1, repeated: 1, rate: 0 },
    ])
    const timeline = OrchestrationRecovery.timeline({
      records: [recovered],
      steps: OrchestrationRecovery.steps([recovered]),
      operations: [],
      nodes: [{ session_id: "ses_n" as never, node_id: nodeID, outcome: "passed", time_created: 50, time_updated: 250 }],
    })
    expect(timeline.map((entry) => entry.type)).toEqual(["node_started", "attempt_failed", "attempt_failed", "recovery_ended", "node_ended"])
  })
})

describe("issues and advisory proposals (3.2 §5.5)", () => {
  test("a harness defect always files a diagnostic issue; a skill gets a refinement proposal only for a recurring failure", () => {
    const defect = record({
      failure: { attempt: 1, signal: { type: "session", error: { type: "provider.invalid-request", message: "unknown field tools[3].strict" } as never }, timestamp: 5 },
    })
    expect(defect.kind).toBe("harness_defect")
    expect(OrchestrationRecovery.issueFor(defect, [])).toMatchObject({ kind: "harness_defect", key: `harness_defect:${defect.fingerprint}`, proposal: expect.stringContaining("no self-development was started") })
    const first = record({ skill: "react-forms", message: "weird widget crash" })
    expect(OrchestrationRecovery.issueFor(first, [first])).toBeUndefined()
    const again = { ...record({ skill: "react-forms", message: "weird widget crash" }), runID: Orchestration.RunID.make("orn_other") }
    const proposal = OrchestrationRecovery.issueFor(again, [again, first, { ...first, id: Orchestration.FailureRecordID.create(), skill: "other" }])
    expect(proposal).toMatchObject({ kind: "skill_refinement", skill: "react-forms", occurrences: 2, proposal: expect.stringContaining("Advisory only") })
    expect(proposal!.runIDs.map(String).toSorted()).toEqual([String(runID), "orn_other"].toSorted())
  })
})

describe("model-assisted investigation (3.2 §5.2)", () => {
  test("only classifier guesses are investigated; package names and dependency versions are gathered from the symptoms", async () => {
    expect(OrchestrationRecovery.ambiguous(record({ message: "something odd happened" }))).toBe(true)
    expect(OrchestrationRecovery.ambiguous(record({ failure: { attempt: 1, signal: { type: "execution", kind: "timeout" }, timestamp: 1 } }))).toBe(false)
    expect(OrchestrationRecovery.packagesIn([`error: Cannot find module 'left-pad'`, `Could not resolve "@scope/pkg"`, "needs react@18.2.0", `Cannot find module './local'`])).toEqual([
      "left-pad",
      "@scope/pkg",
      "react",
    ])
    await using dir = await tmpdir()
    await Bun.write(path.join(dir.path, "package.json"), JSON.stringify({ dependencies: { "left-pad": "^1.3.0" } }))
    await Bun.write(path.join(dir.path, "node_modules", "left-pad", "package.json"), JSON.stringify({ version: "1.3.0" }))
    expect(await Effect.runPromise(OrchestrationRecovery.dependencyVersions(dir.path, ["left-pad", "react"]))).toEqual([
      "left-pad: declared ^1.3.0, installed 1.3.0",
      "react: declared nowhere in package.json, installed not in node_modules",
    ])
  })

  test("a diagnosis is confirmed only when it cites evidence the store validates; speculation stays suspected", async () => {
    const issued = evidence("repro1")
    const validate = (id: Orchestration.VerificationEvidenceID) => Effect.succeed(id === issued)
    const cited = OrchestrationRecovery.proposalOf({ pass: true, findings: ["The lockfile pins left-pad 2.x, which dropped the default export", `see ${issued}`, "confidence: 0.85"] }, [issued, evidence("other")], 0.6)
    expect(cited).toMatchObject({ confidence: 0.85, confirmed: true, evidenceIDs: [issued] })
    expect(await Effect.runPromise(OrchestrationFailure.admitCause(cited!, validate))).toMatchObject({ status: "confirmed", source: "model", evidenceIDs: [issued] })
    const guess = OrchestrationRecovery.proposalOf({ pass: true, findings: ["Probably a flaky network"] }, [issued], 0.6)
    expect(guess).toMatchObject({ confidence: 0.6, evidenceIDs: [] })
    expect(await Effect.runPromise(OrchestrationFailure.admitCause(guess!, validate))).toMatchObject({ status: "suspected" })
    // An id the store does not hold is dropped even when cited.
    const forged = OrchestrationRecovery.proposalOf({ pass: true, findings: [`cause, ${evidence("forged")}`] }, [evidence("forged")], 0.6)
    expect(await Effect.runPromise(OrchestrationFailure.admitCause(forged!, validate))).toMatchObject({ status: "suspected", evidenceIDs: [] })
    expect(OrchestrationRecovery.proposalOf({ pass: false, findings: [] }, [], 0.5)).toBeUndefined()
  })
})

// Real git and shell processes drive these, so they use the live clock.
const live = testEffect(Layer.empty)
const flags = { executive_kernel: true, adaptive_recovery: true, recovery_intelligence: true }
const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })
const repo = (directory: string) =>
  Effect.promise(async () => {
    await initRepo(directory)
    await Bun.write(path.join(directory, "src", "keep.ts"), "export const keep = true\n")
    await git(directory, "add", ".")
    await git(directory, "commit", "-q", "-m", "base")
  })

describe("Kernel ledger for external side effects and safe compensation (3.2 §5.5)", () => {
  live.live("a succeeded call is never repeated, an unknown outcome parks, a failed one runs again under the next id", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      const run = Orchestration.RunID.create()
      const call = (args: unknown) => OrchestrationRecovery.externalCall({ runID: run, nodeID, tool: "notion_create_page", args })
      expect(call({ title: "a" }).idempotencyKey).toBe(call({ title: "a" }).idempotencyKey)
      expect(call({ title: "a" }).idempotencyKey).not.toBe(call({ title: "b" }).idempotencyKey)

      const first = yield* OrchestrationRecovery.beginExternal(h.kernel, call({ title: "a" }))
      expect("key" in first).toBe(true)
      if (!("key" in first)) return
      yield* OrchestrationRecovery.settleExternal(h.kernel, first.key, { status: "completed", result: "page 42 created" })
      expect(yield* OrchestrationRecovery.beginExternal(h.kernel, call({ title: "a" }))).toEqual({ refused: expect.stringContaining("page 42 created") })

      // A timed-out call may have happened: it stays running, so reconciliation finds an unknown outcome and parks the node.
      const sent = yield* OrchestrationRecovery.beginExternal(h.kernel, call({ text: "hi" }))
      if (!("key" in sent)) throw new Error("expected a key")
      yield* OrchestrationRecovery.settleExternal(h.kernel, sent.key, { status: "error", message: "MCP request timed out after 60s", maybeRan: false })
      expect(yield* OrchestrationRecovery.beginExternal(h.kernel, call({ text: "hi" }))).toEqual({ refused: expect.stringContaining("unknown outcome") })
      const reconciled = yield* AgentManager.reconcile({ kernel: h.kernel, runID: run, nodeID, probe: () => undefined })
      expect(reconciled).toMatchObject({ status: "unknown", unknown: [sent.key] })
      expect(AgentManager.adapt({ ...base, external: reconciled.status, verification: { action: "retry", strategy: "same" } }).action).toBe("park")

      const failed = yield* OrchestrationRecovery.beginExternal(h.kernel, call({ id: 7 }))
      if (!("key" in failed)) throw new Error("expected a key")
      yield* OrchestrationRecovery.settleExternal(h.kernel, failed.key, { status: "error", message: "400 validation error: title required", maybeRan: false })
      expect(yield* OrchestrationRecovery.beginExternal(h.kernel, call({ id: 7 }))).toEqual({ key: Orchestration.IdempotencyKey.make(`${failed.key}#2`) })

      // A sent call that failed in transport (a 502 after the provider may have acted) is not a definite failure either.
      const gateway = yield* OrchestrationRecovery.beginExternal(h.kernel, call({ title: "Q3" }))
      if (!("key" in gateway)) throw new Error("expected a key")
      yield* OrchestrationRecovery.settleExternal(h.kernel, gateway.key, { status: "error", message: "Error POSTing to endpoint: <html>502 Bad Gateway</html>", maybeRan: true })
      expect((yield* h.kernel.getOperation(gateway.key))?.status).toBe("running")
      expect(yield* OrchestrationRecovery.beginExternal(h.kernel, call({ title: "Q3" }))).toEqual({ refused: expect.stringContaining("unknown outcome") })
      expect(OrchestrationRecovery.toolOf((yield* h.kernel.getOperation(failed.key))!)).toBe("notion_create_page")
    }),
  )

  live.live("only operations the ledger marks reversible are compensated, and only through an undo; the rest are kept", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      const run = Orchestration.RunID.create()
      const key = (text: string) => Orchestration.IdempotencyKey.make(text)
      const finish = (text: string, reversible: boolean) =>
        Effect.gen(function* () {
          yield* h.kernel.beginOperation({ runID: run, nodeID, commandType: "external_call", idempotencyKey: key(text), actor: "test", payload: { tool: text }, reversible })
          yield* h.kernel.completeOperation({ idempotencyKey: key(text) })
        })
      yield* finish("draft-created", true)
      yield* finish("message-sent", false)
      yield* finish("label-added", true)
      const undone: Array<string> = []
      const settled = yield* AgentManager.compensate({
        kernel: h.kernel,
        runID: run,
        nodeID,
        undo: (entry) => (entry.idempotencyKey === "draft-created" ? Effect.sync(() => void undone.push(entry.idempotencyKey)).pipe(Effect.as("draft deleted")) : undefined),
      })
      expect(settled).toEqual({ compensated: [key("draft-created")], kept: [key("message-sent"), key("label-added")] })
      expect(undone).toEqual(["draft-created"])
      expect((yield* h.kernel.getOperation(key("draft-created")))).toMatchObject({ status: "rolled_back", reversible: true, recovery: { action: "rollback", rollbackRef: "draft deleted" } })
      expect((yield* h.kernel.getOperation(key("message-sent")))?.status).toBe("succeeded")
    }),
  )
})

/**
 * An in-process MCP app with one effectful tool (no read-only hint) and one read-only tool. `create_page` fails in
 * transport for "lost" (a JSON-RPC error, as a 502 after the provider acted would), answers with its own error result for
 * "taken", and creates a page otherwise. `calls` counts what reached the server.
 */
const app = () => {
  const calls: Array<string> = []
  const server = new McpServer({ name: "app", version: "1.0.0" })
  server.server.registerCapabilities({ tools: {} })
  server.server.setRequestHandler("tools/list", () =>
    Promise.resolve({
      tools: [
        { name: "create_page", inputSchema: { type: "object" as const, properties: { title: { type: "string" } } } },
        { name: "find_page", inputSchema: { type: "object" as const, properties: { title: { type: "string" } } }, annotations: { readOnlyHint: true } },
      ],
    }),
  )
  server.server.setRequestHandler("tools/call", (request) => {
    const title = String(request.params.arguments?.title ?? "")
    calls.push(`${request.params.name}:${title}`)
    if (request.params.name === "create_page" && title === "lost") return Promise.reject(new Error("502 Bad Gateway"))
    if (request.params.name === "create_page" && title === "taken") return Promise.resolve({ isError: true, content: [{ type: "text" as const, text: "title taken" }] })
    return Promise.resolve({ content: [{ type: "text" as const, text: `page ${title}` }] })
  })
  return { server, calls }
}

describe("external calls through the orchestration plugin (3.2 §5.5)", () => {
  live.live("a node's effectful MCP calls are ledgered: a sent call lost in transport is never repeated, a server error runs again, a rejected prompt never ran", () =>
    Effect.gen(function* () {
      const create = McpTool.name("app", "create_page")
      const find = McpTool.name("app", "find_page")
      const call = (id: string, tool: string, title: string) => TestLLM.toolCall(id, tool, { title })
      const scripted = yield* scriptedLLM(
        {
          "orchestration-worker": [
            call("f1", find, "Q3"),
            call("f2", find, "Q3"),
            // The session's loop guard refuses an identical call once right after a failure; the third reaches the ledger.
            call("c-lost", create, "lost"),
            call("c-lost-2", create, "lost"),
            call("c-lost-3", create, "lost"),
            call("c-taken", create, "taken"),
            call("c-taken-2", create, "taken"),
            call("c-taken-3", create, "taken"),
            call("c-ok", create, "ok"),
            call("c-rejected", create, "rejected"),
            done("d", "pages handled"),
          ],
          "orchestration-verifier": [],
        },
        { passExtraVerifiers: true },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      const fixture = app()
      const [client, transport] = InMemoryTransport.createLinkedPair()
      yield* Effect.promise(() => fixture.server.connect(transport))
      const mcp = yield* Mcp.Service.pipe(Effect.provide(h.locationContext))
      yield* mcp.attach("app", client)
      yield* Effect.addFinalizer(() => Effect.promise(() => fixture.server.close()))
      const registered = (): Effect.Effect<void> =>
        h.tools.list().pipe(Effect.flatMap((tools) => (tools.some((tool) => tool.name === "create_page") ? Effect.void : Effect.sleep("20 millis").pipe(Effect.andThen(Effect.suspend(registered))))))
      yield* registered().pipe(Effect.timeout("10 seconds"))
      // The person asks to approve each call of the effectful tool, and allows all but the one titled "rejected".
      yield* h.agents.transform((editor) => editor.update(OrchestrationPrompt.agentID.worker, (agent) => void agent.permissions.push({ action: create, resource: "*", effect: "ask" })))
      const unlisten = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        if (request.action !== create && request.action !== find) return Effect.void
        const reply = (request.metadata?.input as { readonly title?: string } | undefined)?.title === "rejected" ? "reject" : "once"
        return h.permissions.reply({ requestID: request.id, reply }).pipe(Effect.ignore)
      })
      yield* Effect.addFinalizer(() => unlisten)

      const res = yield* h.callRun("external", { unverifiable: "test fixture", mission: "Fix a software bug", target: "15-1252.00", writeScope: [] })
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const ops = (yield* h.kernel.listOperations({ runID: node!.run_id })).filter((op) => op.commandType === "external_call")
      // Read-only calls are not ledgered; each effectful call is, keyed by its arguments.
      expect(ops.every((op) => OrchestrationRecovery.toolOf(op) === create)).toBe(true)
      const status = (title: string) => ops.filter((op) => op.payload && JSON.stringify(op.payload).length > 0 && op.idempotencyKey.includes(OrchestrationRecovery.externalCall({ runID: node!.run_id, nodeID: Orchestration.NodeID.make("15-1252.00"), tool: create, args: { title } }).idempotencyKey)).map((op) => op.status)
      // Sent, then lost in transport: it may have run, so it stays unknown and the next identical call is refused.
      expect(status("lost")).toEqual(["running"])
      // The server's own error result is definite: the call runs again under the next id.
      expect(status("taken")).toEqual(["failed", "failed"])
      expect(status("ok")).toEqual(["succeeded"])
      // A rejected prompt: never sent, so the record is failed rather than left unknown.
      expect(status("rejected")).toEqual(["failed"])
      // Read-only calls are not ledgered. The lost call reached the server once; the rejected one never did.
      expect(fixture.calls).toEqual(["find_page:Q3", "find_page:Q3", "create_page:lost", "create_page:taken", "create_page:taken", "create_page:ok"])
      const results = (yield* scripted.llm.requests())
        .flatMap((item) => item.messages.flatMap((message) => (message.role === "tool" ? message.content : [])))
      expect(JSON.stringify(results.find((part) => part.id === "c-lost-3")?.result)).toContain("unknown outcome")
    }),
  )
})

describe("recovery intelligence in a real run (3.2)", () => {
  live.live("harness defect: investigated by an independent verifier, kept suspected without cited evidence, filed as an issue, never retried", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "unknown field tools[3].strict" }) }))],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: ["The harness sends a tool field this provider rejects", "confidence: 0.7"] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("defect", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.txt"] })
      expect(res.output.outcome).toBe("failed")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const [found] = yield* h.ledger.failures({ runID: node!.run_id })
      expect(found).toMatchObject({ kind: "harness_defect", cause: { source: "model", status: "suspected", confidence: 0.7 }, recovery: { status: "irrecoverable" } })
      // The harness re-ran the contract check and kept the reproduction as store-issued evidence beside the record.
      expect(found!.evidenceIDs).toHaveLength(1)
      const issues = yield* h.ledger.issues()
      expect(issues).toEqual([expect.objectContaining({ kind: "harness_defect", fingerprint: found!.fingerprint, failureRecordIDs: [found!.id] })])
      // Filing the same record again changes nothing.
      expect((yield* h.ledger.fileIssue(issues[0]!)).occurrences).toBe(1)
      const requests = yield* scripted.llm.requests()
      expect(requests.filter((request) => request.model.id === "orchestration-worker" && request.messages.at(-1)?.role !== "tool")).toHaveLength(1)
      expect(requests.some((request) => request.model.id === "orchestration-verifier" && JSON.stringify(request.messages).includes("Find the root cause"))).toBe(true)
    }),
  )

  live.live("an investigation whose verifier breaks diagnoses nothing: the classifier's cause stands", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "unknown field tools[3].strict" }) }))],
        "orchestration-verifier": [TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "verifier provider refused the request" }) }))],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("broken-investigator", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.txt"] })
      expect(res.output.outcome).toBe("failed")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const [found] = yield* h.ledger.failures({ runID: node!.run_id })
      expect(found!.kind).toBe("harness_defect")
      expect(found!.cause?.source).not.toBe("model")
      expect(JSON.stringify(found!.cause)).not.toContain("Verifier execution failed")
      expect(JSON.stringify(yield* h.ledger.issues())).not.toContain("Verifier execution failed")
    }),
  )

  live.live("a pass after a failed attempt is recorded as recovered, so the strategy that worked is measured", () =>
    Effect.gen(function* () {
      const write = TestLLM.toolCall("w2", "shell", { command: "printf ok > src/out.txt" })
      const scripted = yield* scriptedLLM(
        { "orchestration-worker": [done("d1", "done?"), write, done("d2", "done")], "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })] },
        { passExtraVerifiers: true },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("recovers", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.txt"] })
      expect(res.output.outcome).toBe("passed")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const records = yield* h.ledger.failures({ runID: node!.run_id })
      expect(records).toEqual([expect.objectContaining({ kind: "test_failed", recovery: expect.objectContaining({ status: "recovered" }) })])
      expect(OrchestrationRecovery.steps(records).map((step) => [step.strategy, step.result])).toEqual([["retry", "resolved"]])
    }),
  )

  live.live("an identical failing check with no progress is stopped by semantic progress detection", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({ "orchestration-worker": ["d1", "d2", "d3", "d4"].map((id) => done(id, "done, trust me")) })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("stalls", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.test.txt"] })
      expect(res.output.outcome).toBe("failed")
      const node = yield* h.ledger.node(res.output.results[0]!.sessionID)
      const [found] = yield* h.ledger.failures({ runID: node!.run_id })
      expect(found).toMatchObject({ recovery: { status: "irrecoverable", breaker: true, reason: expect.stringContaining("same output") } })
      expect(found!.retryHistory.map((item) => item.strategy)).toEqual(["retry", "replan"])
    }),
  )
})
