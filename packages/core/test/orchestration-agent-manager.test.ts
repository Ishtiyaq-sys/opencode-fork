import { describe, expect, test } from "bun:test"
import { Deferred, Effect, Fiber, Ref } from "effect"
import { AgentManager } from "@opencode/core/orchestration/agent-manager"
import { HarnessFirewall } from "@opencode/core/harness/firewall"

const facts = (over: Partial<AgentManager.RiskFacts> = {}): AgentManager.RiskFacts => ({
  template: "worker",
  checks: 1,
  acceptance: 0,
  writeScope: ["src/fix.ts"],
  changed: ["src/fix.ts"],
  finished: true,
  license: false,
  physical: false,
  ...over,
})

describe("AgentManager risk-adaptive verification", () => {
  test("a small worker fix with passing harness checks is low risk and needs no verifier session", () => {
    expect(AgentManager.assessRisk(facts())).toBe("low")
    expect(AgentManager.verificationPlan("low", facts())).toEqual([])
  })

  test("work with no deterministic check, or explicit acceptance criteria, gets one independent review", () => {
    expect(AgentManager.assessRisk(facts({ checks: 0 }))).toBe("moderate")
    expect(AgentManager.assessRisk(facts({ acceptance: 2 }))).toBe("moderate")
    expect(AgentManager.verificationPlan("moderate", facts({ checks: 0 }))).toEqual(["acceptance"])
  })

  test("a lead combining several child results, or a multi-artifact deliverable, is high risk and adds a consistency check", () => {
    expect(AgentManager.assessRisk(facts({ template: "lead", children: 2 }))).toBe("high")
    expect(AgentManager.verificationPlan("high", facts({ template: "lead", children: 3 }))).toEqual(["acceptance", "consistency"])
    const multi = facts({ writeScope: ["out/report.pdf", "out/model.xlsx", "out/deck.pptx"] })
    expect(AgentManager.assessRisk(multi)).toBe("high")
    expect(AgentManager.verificationPlan("high", multi)).toEqual(["acceptance", "consistency"])
  })

  test("licensed or physical work is high risk: its human sign-off gate is the release authorization", () => {
    expect(AgentManager.assessRisk(facts({ license: true }))).toBe("high")
    expect(AgentManager.verificationPlan("high", facts({ physical: true }))).toEqual(["acceptance"])
  })

  test("a changed sensitive file makes the work critical even under a broad scope", () => {
    expect(AgentManager.assessRisk(facts({ writeScope: ["src/**"], changed: ["src/auth/token.ts"] }))).toBe("critical")
  })

  test("low risk needs measured changes from a finished worker", () => {
    expect(AgentManager.assessRisk(facts({ changed: [] }))).toBe("moderate")
    expect(AgentManager.assessRisk(facts({ changed: undefined }))).toBe("moderate")
    expect(AgentManager.assessRisk(facts({ finished: false }))).toBe("moderate")
  })

  test("security-sensitive work is critical and adds a security check", () => {
    const auth = facts({ writeScope: ["src/auth/session.ts"] })
    expect(AgentManager.assessRisk(auth)).toBe("critical")
    expect(AgentManager.verificationPlan("critical", auth)).toEqual(["acceptance", "security"])
  })

  test("verifier count follows the facts, not a fixed number", () => {
    const sizes = new Set(
      [facts(), facts({ checks: 0 }), facts({ template: "lead", children: 2, writeScope: ["src/auth/**"] })].map(
        (item) => AgentManager.verificationPlan(AgentManager.assessRisk(item), item).length,
      ),
    )
    expect([...sizes].sort()).toEqual([0, 1, 3])
  })

  test("verdicts combine without voting: one failing lens fails, and disagreement is named for investigation", () => {
    expect(AgentManager.combine([{ lens: "acceptance", verdict: { pass: true, findings: [] } }])).toEqual({ pass: true, findings: [] })
    const mixed = AgentManager.combine([
      { lens: "acceptance", verdict: { pass: true, findings: [] } },
      { lens: "security", verdict: { pass: false, findings: ["token logged"] } },
    ])
    expect(mixed.pass).toBe(false)
    expect(mixed.findings[0]).toBe("[security] token logged")
    expect(mixed.findings.at(-1)).toContain("verifiers disagreed")
    expect(AgentManager.combine([])).toEqual({ pass: false, findings: ["No verification ran"] })
  })

  test("every lens gives its verifier a focus line", () => {
    for (const lens of ["acceptance", "consistency", "security"] as const) expect(AgentManager.focus(lens)).toContain("Verification focus")
  })
})

describe("AgentManager verification depth is not fixed by role", () => {
  test("a lead with at most one child result has nothing to reconcile: one acceptance verifier", () => {
    for (const children of [0, 1]) {
      const lead = facts({ template: "lead", children, changed: undefined })
      expect(AgentManager.assessRisk(lead)).toBe("moderate")
      expect(AgentManager.verificationPlan(AgentManager.assessRisk(lead), lead)).toEqual(["acceptance"])
    }
  })
})

describe("AgentManager targeted recovery", () => {
  const base = { attemptsAtTier: 1, baseAttempts: 2, stuck: false, higherTier: false, reframed: false, moved: true, extra: 0 }
  test("the base attempts always run; a repeated blocker inside them is retried from a rebuilt context", () => {
    expect(AgentManager.recover(base)).toEqual({ action: "retry", strategy: "same" })
    expect(AgentManager.recover({ ...base, stuck: true })).toEqual({ action: "retry", strategy: "reframe" })
  })
  test("a repeated failure changes strategy instead of repeating: stronger tier, else one reframe, else stop", () => {
    const stuck = { ...base, attemptsAtTier: 2, stuck: true }
    expect(AgentManager.recover({ ...stuck, higherTier: true })).toEqual({ action: "escalate" })
    expect(AgentManager.recover(stuck)).toEqual({ action: "retry", strategy: "reframe" })
    expect(AgentManager.recover({ ...stuck, reframed: true }).action).toBe("stop")
  })
  test("distinct failures that move the work earn bounded extra attempts, not exactly two", () => {
    const moving = { ...base, attemptsAtTier: 2 }
    expect(AgentManager.recover(moving)).toEqual({ action: "retry", strategy: "same" })
    expect(AgentManager.recover({ ...moving, extra: AgentManager.MAX_PROGRESS_ATTEMPTS - 1 }).action).toBe("retry")
    expect(AgentManager.recover({ ...moving, extra: AgentManager.MAX_PROGRESS_ATTEMPTS }).action).toBe("stop")
    expect(AgentManager.recover({ ...moving, extra: AgentManager.MAX_PROGRESS_ATTEMPTS, higherTier: true })).toEqual({ action: "escalate" })
    expect(AgentManager.recover({ ...moving, moved: false }).action).toBe("stop")
  })
  test("provider errors are classified apart from the work's own failures", () => {
    expect(AgentManager.failureKind("429 Too Many Requests")).toBe("rate_limited")
    expect(AgentManager.failureKind("upstream 503 Service Unavailable")).toBe("unavailable")
    expect(AgentManager.failureKind("TypeError: x is undefined")).toBe("work")
  })
})

describe("AgentManager adaptive capacity", () => {
  const hold = (capacity: AgentManager.Capacity, kind: AgentManager.PermitKind, provider: string | undefined, log: string[], name: string) =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>()
      const fiber = yield* capacity.withPermit(kind, provider)(Effect.sync(() => log.push(name)).pipe(Effect.andThen(Deferred.await(release)))).pipe(Effect.forkChild)
      return { release: Deferred.succeed(release, undefined), fiber }
    })
  const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 20 }))

  test("a rate-limited provider gets half its share while another provider keeps running; a success restores a slot", async () => {
    let clock = 0
    const capacity = AgentManager.makeCapacity(3, { pressure: () => 0, now: () => clock, coolMs: 100 })
    const log: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* capacity.report("a", "rate_limited")
        // A burst of 429s inside one cool-down window halves once.
        yield* capacity.report("a", "rate_limited")
        expect((yield* capacity.snapshot).providers.a!.limit).toBe(1)
        expect(yield* capacity.healthy("a")).toBe(false)
        const first = yield* hold(capacity, "worker", "a", log, "a1")
        yield* hold(capacity, "worker", "a", log, "a2")
        yield* hold(capacity, "worker", "b", log, "b1")
        yield* settle
        // a2 waits for provider a; b1 is not blocked behind it.
        expect(log).toEqual(["a1", "b1"])
        clock = 200
        expect(yield* capacity.healthy("a")).toBe(true)
        yield* capacity.report("a", "ok")
        yield* settle
        expect(log).toEqual(["a1", "b1", "a2"])
        yield* first.release
      }),
    )
  })

  test("system pressure halves the pool, and a freed permit goes to a waiting verifier before a worker", async () => {
    let load = 1
    const capacity = AgentManager.makeCapacity(4, { pressure: () => load })
    const log: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        expect((yield* capacity.snapshot).limit).toBe(2)
        const w1 = yield* hold(capacity, "worker", "p", log, "w1")
        yield* hold(capacity, "worker", "p", log, "w2")
        yield* hold(capacity, "worker", "p", log, "w3")
        yield* hold(capacity, "verifier", "p", log, "v1")
        yield* settle
        expect(log).toEqual(["w1", "w2"])
        expect((yield* capacity.snapshot).waiting).toEqual({ worker: 1, verifier: 1 })
        yield* w1.release
        yield* settle
        expect(log).toEqual(["w1", "w2", "v1"])
        load = 0
        yield* capacity.resize(4)
        yield* settle
        expect(log).toEqual(["w1", "w2", "v1", "w3"])
      }),
    )
  })

  test("an interrupted waiter leaves the queue and a finished holder releases its permit", async () => {
    const capacity = AgentManager.makeCapacity(1, { pressure: () => 0 })
    const log: string[] = []
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* hold(capacity, "worker", undefined, log, "w1")
        const second = yield* hold(capacity, "worker", undefined, log, "w2")
        yield* settle
        yield* Fiber.interrupt(second.fiber)
        expect((yield* capacity.snapshot).waiting.worker).toBe(0)
        yield* first.release
        yield* Fiber.join(first.fiber)
        expect((yield* capacity.snapshot).active).toBe(0)
      }),
    )
  })

  test("placement skips a provider that is cooling down and keeps the configured model when none is healthy", async () => {
    const capacity = AgentManager.makeCapacity(2, { pressure: () => 0, now: () => 0 })
    const a = { providerID: "a", id: "m1" }
    const b = { providerID: "b", id: "m2" }
    await Effect.runPromise(
      Effect.gen(function* () {
        expect(yield* AgentManager.pickModel([a, b], capacity)).toBe(a)
        yield* capacity.report("a", "unavailable")
        expect(yield* AgentManager.pickModel([a, b], capacity)).toBe(b)
        yield* capacity.report("b", "rate_limited")
        expect(yield* AgentManager.pickModel([a, b], capacity)).toBe(a)
      }),
    )
  })
})

describe("AgentManager dependency scheduling", () => {
  const tasks = [
    { id: "a" },
    { id: "b" },
    { id: "c", dependsOn: ["a"] },
  ]

  test("a dependent starts as soon as its own dependency ends, not when the whole wave ends", async () => {
    const order = await Effect.runPromise(
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([])
        const releaseB = yield* Deferred.make<void>()
        const fiber = yield* AgentManager.runDag(
          tasks,
          (task) =>
            Effect.gen(function* () {
              yield* Ref.update(log, (items) => [...items, `start ${task.id}`])
              if (task.id === "b") yield* Deferred.await(releaseB)
              if (task.id === "c") yield* Deferred.succeed(releaseB, undefined)
              yield* Ref.update(log, (items) => [...items, `end ${task.id}`])
            }),
          { concurrency: 4 },
        ).pipe(Effect.forkChild)
        yield* Fiber.join(fiber)
        return yield* Ref.get(log)
      }),
    )
    // c ran (and released b) while b was still running: no wave barrier.
    expect(order.indexOf("start c")).toBeLessThan(order.indexOf("end b"))
  })

  test("concurrency is bounded by the permit count", async () => {
    const peak = await Effect.runPromise(
      Effect.gen(function* () {
        const live = yield* Ref.make(0)
        const max = yield* Ref.make(0)
        yield* AgentManager.runDag(
          [{ id: "1" }, { id: "2" }, { id: "3" }, { id: "4" }, { id: "5" }],
          () =>
            Effect.gen(function* () {
              const now = yield* Ref.updateAndGet(live, (n) => n + 1)
              yield* Ref.update(max, (m) => Math.max(m, now))
              yield* Effect.sleep("5 millis")
              yield* Ref.update(live, (n) => n - 1)
            }),
          { concurrency: 2 },
        )
        return yield* Ref.get(max)
      }),
    )
    expect(peak).toBe(2)
  })

  test("the task on the critical path starts first when permits are scarce", async () => {
    const first = await Effect.runPromise(
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([])
        yield* AgentManager.runDag(
          [{ id: "leaf" }, { id: "root" }, { id: "mid", dependsOn: ["root"] }, { id: "top", dependsOn: ["mid"] }],
          (task) => Ref.update(log, (items) => [...items, task.id]),
          { concurrency: 1 },
        )
        return (yield* Ref.get(log))[0]
      }),
    )
    expect(first).toBe("root")
  })

  test("a dependency outside the task set counts as already finished (a resumed task)", async () => {
    const ran = await Effect.runPromise(
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([])
        yield* AgentManager.runDag([{ id: "b", dependsOn: ["done-before"] }], (task) => Ref.update(log, (items) => [...items, task.id]), { concurrency: 1 })
        return yield* Ref.get(log)
      }),
    )
    expect(ran).toEqual(["b"])
  })

  test("cancelling the schedule interrupts every running worker, so their leases are released", async () => {
    const released = await Effect.runPromise(
      Effect.gen(function* () {
        const count = yield* Ref.make(0)
        const started = yield* Deferred.make<void>()
        const fiber = yield* AgentManager.runDag(
          [{ id: "a" }, { id: "b" }],
          (task) =>
            (task.id === "b" ? Deferred.succeed(started, undefined) : Effect.void).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Ref.update(count, (n) => n + 1)),
            ),
          { concurrency: 2 },
        ).pipe(Effect.forkChild)
        yield* Deferred.await(started)
        yield* Fiber.interrupt(fiber)
        return yield* Ref.get(count)
      }),
    )
    expect(released).toBe(2)
  })

  test("an infrastructure error in one task stops the others instead of leaving them running", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const stopped = yield* Ref.make(false)
        const exit = yield* AgentManager.runDag(
          [{ id: "ok" }, { id: "bad" }],
          (task) =>
            task.id === "bad"
              ? Effect.sleep("2 millis").pipe(Effect.andThen(Effect.fail("boom")))
              : Effect.never.pipe(Effect.onInterrupt(() => Ref.set(stopped, true))),
          { concurrency: 2 },
        ).pipe(Effect.exit)
        return { failed: exit._tag === "Failure", stopped: yield* Ref.get(stopped) }
      }),
    )
    expect(result).toEqual({ failed: true, stopped: true })
  })

  test("a cycle is refused instead of waiting forever", async () => {
    const exit = await Effect.runPromiseExit(
      AgentManager.runDag([{ id: "a", dependsOn: ["b"] }, { id: "b", dependsOn: ["a"] }], () => Effect.void, { concurrency: 1 }),
    )
    expect(exit._tag).toBe("Failure")
  })
})

describe("AgentManager worker authority", () => {
  test("a worker cannot inherit evolve authority: a grant copied into its context authorizes nothing", () => {
    expect(HarnessFirewall.purpose()).toBe("task")
    const copied: HarnessFirewall.CandidateGrant = {
      purpose: "evolution_candidate",
      userAction: "evolve",
      candidateRoot: "/tmp/candidate",
      mission: "m",
      revision: 1,
      expiresAt: Date.now() + 60_000,
      worker: "other-task-worker",
    }
    expect(HarnessFirewall.authorizes(copied, "/tmp/candidate/src/a.ts")).toBe(false)
    expect(HarnessFirewall.mintCandidateGrant({ candidateRoot: "/tmp/c", revision: 1, ttlMs: 1, worker: "w" }).ok).toBe(false)
  })
})

describe("AgentManager verified Blackboard publication (item 3.1 evidence store boundary)", () => {
  const evidence = AgentManager.evidenceOf({
    runID: "orn_test" as never,
    nodeID: "47-2152.00" as never,
    acceptance: ["No leaks"],
    goal: "Fix pipes",
    lenses: ["acceptance"],
    checks: 1,
    verdict: { pass: true, findings: ["checked the sink"] },
  })
  const store = (valid: boolean, ids: string[]): AgentManager.EvidenceStoreInterface => ({
    record: (item) => Effect.sync(() => (ids.push(item.method), `evd_${ids.length}` as never)),
    validate: () => Effect.succeed(valid),
  })

  test("evidence describes how the node was verified, and is independent only when a verifier session judged it", () => {
    expect(evidence.verifierKind).toBe("rubric")
    expect(evidence.independent).toBe(true)
    expect(evidence.acceptanceCriteria).toEqual(["No leaks"])
    const checksOnly = AgentManager.evidenceOf({ runID: "orn_t" as never, nodeID: "x" as never, acceptance: [], goal: "g", lenses: [], checks: 2, verdict: { pass: true, findings: [] } })
    expect(checksOnly.verifierKind).toBe("deterministic")
    expect(checksOnly.independent).toBe(false)
    expect(checksOnly.acceptanceCriteria).toEqual(["g"])
  })

  test("a result is promoted only with evidence the store issued and validates", async () => {
    const ids: string[] = []
    const promoted: string[] = []
    const promote = (id: string) => Effect.sync(() => (promoted.push(id), { handle: `blackboard://${id}` }))
    expect(await Effect.runPromise(AgentManager.publishVerified({ store: store(true, ids), promote, evidence }))).toEqual({ handle: "blackboard://evd_1" })
    expect(await Effect.runPromise(AgentManager.publishVerified({ store: store(false, ids), promote, evidence }))).toBeUndefined()
    expect(promoted).toEqual(["evd_1"])
  })

  test("a store error or a failed verdict leaves the result unverified", async () => {
    const failing: AgentManager.EvidenceStoreInterface = { record: () => Effect.fail(new Error("store down")), validate: () => Effect.succeed(true) }
    const promote = () => Effect.succeed("promoted")
    expect(await Effect.runPromise(AgentManager.publishVerified({ store: failing, promote, evidence }))).toBeUndefined()
    expect(await Effect.runPromise(AgentManager.publishVerified({ store: store(true, []), promote, evidence: { ...evidence, passed: false } }))).toBeUndefined()
  })
})
