import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Permission } from "@opencode/core/permission"
import { Skill } from "@opencode/core/skill"
import { KeelService } from "@opencode/core/orchestration/keel-service"
import { SkillIsolation } from "@opencode/core/orchestration/skill-isolation"
import { VerificationEvidenceTable } from "@opencode/core/orchestration/sql"
import { SkillLoadTable } from "@opencode/core/skill-pool/sql"
import type { Orchestration } from "@opencode/schema/orchestration"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const skill = (id: string, description: string) =>
  ({ id, name: id, description, path: `/skills/${id}/SKILL.md`, content: "" }) as unknown as Skill.Info

const catalog = [
  skill("spreadsheet-modeling", "Build financial spreadsheet models with formulas, scenarios and revenue forecasts"),
  skill("slide-design", "Design presentation slide decks with charts, layout and visual hierarchy"),
  skill("research-citations", "Research a topic across sources and verify every citation and claim"),
  skill("spreadsheet-modelling", "Build financial spreadsheet models with formulas scenarios and revenue forecasts quickly"),
  skill("frontend-design", "Distinctive visual look for interfaces"),
  skill("test-driven-development", "Red, green, refactor"),
  skill("systematic-debugging", "Root cause before repair"),
  skill("mp-tdd", "Loop of failing checks"),
  skill("xlsx", "Workbooks"),
]

const skills = Layer.succeed(Skill.Service, Skill.Service.of({ list: () => Effect.succeed(catalog), approval: (id: string) => Effect.succeed({ resources: [id, `${id}@1`], save: [] }) } as unknown as Skill.Interface))
const database = AppNodeBuilder.build(LayerNode.group([Database.node]), [
  Database.node.replace(Database.configured({ path: ":memory:" })),
  Global.node.replace(tempGlobalLayer),
])
const it = testEffect(KeelService.layer.pipe(Layer.provide(skills), Layer.provideMerge(database)))

const denied = (rules: Permission.Ruleset, id: string) => Permission.evaluate("skill", id, rules).effect === "deny"

describe("KeelService — universal skill allocation (2.0A)", () => {
  it.effect("a request no skill fits allocates nothing: no specialist, no rules, no prompt text", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({ owner: "ses_a", entry: "direct", task: "what time zone is UTC+2" })
      expect(allocation.topology).toBe("none")
      expect(allocation.specialists).toEqual([])
      expect(KeelService.note(allocation)).toBeUndefined()
    }),
  )

  it.effect("one fitting skill is one specialist that starts with that skill", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({ owner: "ses_b", entry: "direct", task: "build a revenue forecast spreadsheet model with formulas" })
      expect(allocation.topology).toBe("single")
      expect(allocation.specialists.map((item) => item.skill.id)).toEqual(["spreadsheet-modeling"])
      const rules = allocation.specialists[0]!.permissions
      expect(denied(rules, "spreadsheet-modeling")).toBe(false)
      expect(denied(rules, "slide-design")).toBe(false)
      // The near-duplicate variant is the same job and is never planned beside it.
      expect([...allocation.specialists[0]!.also, ...allocation.deferred].map((item) => item.id)).not.toContain("spreadsheet-modelling")
    }),
  )

  it.effect("several independent skills become one isolated specialist each, never two skills in one context", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({
        owner: "ses_c",
        entry: "direct",
        task: "research the market with verified citation sources, build a revenue forecast spreadsheet model, then design presentation slide charts",
      })
      expect(allocation.topology).toBe("isolated")
      expect(allocation.specialists.map((item) => item.skill.id).toSorted()).toEqual(["research-citations", "slide-design", "spreadsheet-modeling"])
      for (const specialist of allocation.specialists) {
        expect(denied(specialist.permissions, specialist.skill.id)).toBe(false)
        expect(specialist.also).toEqual([])
      }
      expect(KeelService.note(allocation)).toContain("own subagent")
    }),
  )

  it.effect("a caller with room for one specialist gets the best skill; the rest are named, not loaded", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({
        owner: "ses_d",
        entry: "subagent",
        task: "build a revenue forecast spreadsheet model with formulas and design presentation slide charts",
        capacity: 1,
      })
      expect(allocation.topology).toBe("single")
      expect(allocation.specialists).toHaveLength(1)
      expect(allocation.deferred.length).toBe(1)
    }),
  )

  it.effect("explicit skills keep their order, unknown ones are reported unavailable", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({
        owner: "ses_e",
        entry: "orchestration",
        task: "anything",
        skills: ["slide-design", "not-installed"],
        capacity: 1,
      })
      expect(allocation.specialists.map((item) => item.skill.id)).toEqual(["slide-design"])
      expect(allocation.unavailable).toEqual(["not-installed"])
    }),
  )

  it.effect("delegation never widens authority: a skill the parent denies is not allocated, and no rule grants writes", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const parent: Permission.Ruleset = [{ action: "skill", resource: "spreadsheet-modeling", effect: "deny" }]
      const allocation = yield* keel.allocate({
        owner: "ses_f",
        entry: "evolve",
        task: "build a revenue forecast spreadsheet model with formulas",
        parents: [[], parent],
      })
      expect(allocation.specialists.map((item) => item.skill.id)).not.toContain("spreadsheet-modeling")
      expect(allocation.unavailable).toContain("spreadsheet-modeling")
      for (const specialist of allocation.specialists)
        expect(specialist.permissions.every((rule) => rule.action === "skill")).toBe(true)
    }),
  )

  it.effect("review fixes: a parent's ask stays ask, and a version the parent denies is never reopened", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const task = "design presentation slide charts layout"
      const asked = yield* keel.allocate({ owner: "ses_k", entry: "subagent", task, parents: [[{ action: "skill", resource: "*", effect: "ask" }]] })
      expect(Permission.evaluate("skill", "slide-design", asked.specialists[0]!.permissions).effect).toBe("ask")
      const pinned = yield* keel.allocate({ owner: "ses_l", entry: "subagent", task, parents: [[{ action: "skill", resource: "*", effect: "allow" }, { action: "skill", resource: "slide-design@1", effect: "deny" }]] })
      expect(pinned.unavailable).toContain("slide-design")
      expect(pinned.specialists.map((item) => item.skill.id)).not.toContain("slide-design")
    }),
  )

  it.effect("a page with tests is one specialist whose skills go together", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({ owner: "ses_page", entry: "direct", task: "make a landing page and add tests", capacity: 1 })
      expect(allocation.topology).toBe("composed")
      expect(allocation.specialists).toHaveLength(1)
      expect(allocation.specialists[0]!.also.map((item) => item.id)).toEqual(["test-driven-development"])
      const rules = allocation.specialists[0]!.permissions
      expect(["frontend-design", "test-driven-development", "xlsx"].map((id) => denied(rules, id))).toEqual([false, false, false])
      expect(KeelService.note(allocation)).toContain("load it in this same context when you reach that part")
    }),
  )

  it.effect("separate deliverables stay apart, and only the page takes the way of working along", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({ owner: "ses_parts", entry: "direct", task: "make a landing page with tests and an excel price list" })
      expect(allocation.topology).toBe("isolated")
      expect(allocation.specialists.map((item) => [item.skill.id, ...item.also.map((skill) => skill.id)])).toEqual([["xlsx"], ["frontend-design", "test-driven-development"]])
    }),
  )

  it.effect("named skills share a context only when they go together", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const together = (skills: ReadonlyArray<string>) => keel.allocate({ owner: "ses_named", entry: "subagent", task: "anything", skills, compose: skills, capacity: 1 })
      const page = yield* together(["frontend-design", "systematic-debugging", "xlsx", "mp-tdd", "test-driven-development"])
      // The workbook is a deliverable of its own, and the two test skills do one job.
      expect(page.specialists[0]!.also.map((item) => item.id)).toEqual(["systematic-debugging", "mp-tdd"])
      expect(page.deferred.map((item) => item.id)).toEqual(["xlsx", "test-driven-development"])
      // Without being asked for together, the rest wait for a specialist of their own.
      expect((yield* keel.allocate({ owner: "ses_named", entry: "orchestration", task: "x", skills: ["frontend-design", "mp-tdd"], capacity: 1 })).topology).toBe("single")
    }),
  )

  it.effect("a context loads as many skills as its work turns out to need; two that conflict come with a note that keeps them apart", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const hold = (skill: string, sessionID = "ses_g") => keel.hold({ sessionID, skill })
      expect(yield* hold("frontend-design")).toBeUndefined()
      expect(yield* hold("frontend-design")).toBeUndefined()
      expect(yield* hold("test-driven-development")).toBeUndefined()
      expect(yield* hold("xlsx")).toContain("each makes a deliverable of its own")
      expect(yield* hold("mp-tdd")).toContain("they do the same job")
      expect(yield* hold("systematic-debugging")).toBeUndefined()
      expect(yield* hold("research-citations")).toBeUndefined()
      expect(yield* keel.holding("ses_g")).toEqual(["frontend-design", "test-driven-development", "xlsx", "mp-tdd", "systematic-debugging", "research-citations"])
      // Rules found to contradict when two skills were read side by side are named from then on.
      SkillIsolation.checked.set("test-pair", [{ skills: ["research-citations", "slide-design"], work: "w", rules: ["a", "b"], winner: "slide-design", reason: "r" }])
      yield* Effect.addFinalizer(() => Effect.sync(() => void SkillIsolation.checked.delete("test-pair")))
      expect(yield* hold("slide-design", "ses_h")).toBeUndefined()
      expect(yield* hold("research-citations", "ses_h")).toContain("contradict")
    }),
  )

  it.effect("a child may load any skill its parents may, later too, and never one a parent denies", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const effect = (rules: Permission.Ruleset, id: string) => Permission.evaluate("skill", id, rules).effect
      const open: Permission.Ruleset = [{ action: "skill", resource: "*", effect: "allow" }]
      const mixed = yield* keel.inherited([[...open, { action: "skill", resource: "xlsx", effect: "deny" }], [...open, { action: "skill", resource: "mp-tdd", effect: "ask" }]])
      expect(["frontend-design", "xlsx", "mp-tdd", "installed-later"].map((id) => effect(mixed, id))).toEqual(["allow", "deny", "ask", "allow"])
      // A parent that allows one skill only does not let its child load the rest, whatever another parent allows.
      const one = yield* keel.inherited([[{ action: "skill", resource: "*", effect: "deny" }, { action: "skill", resource: "xlsx", effect: "allow" }, { action: "skill", resource: "xlsx@1", effect: "allow" }], open])
      expect(["xlsx", "frontend-design", "installed-later"].map((id) => effect(one, id))).toEqual(["allow", "deny", "deny"])
      const child = yield* keel.allocate({ owner: "ses_child", entry: "subagent", task: "x", skills: ["frontend-design"], capacity: 1, parents: [[...open, { action: "skill", resource: "xlsx", effect: "deny" }]] })
      expect(["frontend-design", "slide-design", "xlsx"].map((id) => effect(child.specialists[0]!.permissions, id))).toEqual(["allow", "allow", "deny"])
    }),
  )

  it.effect("release ends an allocation and clears it from the owner's active list", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      const allocation = yield* keel.allocate({ owner: "ses_i", entry: "direct", task: "design presentation slide charts layout" })
      expect((yield* keel.active("ses_i")).map((item) => item.id)).toEqual([allocation.id])
      expect((yield* keel.release(allocation.id))?.id).toBe(allocation.id)
      expect(yield* keel.active("ses_i")).toEqual([])
      expect(yield* keel.release(allocation.id)).toBeUndefined()
    }),
  )

  it.effect("verified outcomes are stored and rank a proven skill ahead of an unproven tie", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      for (const n of [1, 2, 3]) yield* outcome({ skill: "spreadsheet-modelling", session: `ses_good${n}`, passed: true })
      for (const n of [1, 2, 3]) yield* outcome({ skill: "spreadsheet-modeling", session: `ses_bad${n}`, passed: false })
      const history = yield* keel.history()
      expect(history.get("spreadsheet-modelling")).toMatchObject({ passed: 3, judged: 3 })
      expect(history.get("spreadsheet-modeling")).toMatchObject({ passed: 0, judged: 3 })
      // Both variants fit the task equally; evidence now decides which one is the specialist's skill.
      expect((yield* keel.discover({ task: FORECAST }))[0]?.id).toBe("spreadsheet-modelling")
    }),
  )
})

describe("verified skill performance", () => {
  it.effect("a claim is kept but never counted: no evidence, evidence of another run, or evidence that says otherwise", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      yield* outcome({ skill: "slide-design", session: "ses_c1", passed: true, evidence: "none" })
      yield* outcome({ skill: "slide-design", session: "ses_c2", passed: true, evidence: "other-run" })
      yield* outcome({ skill: "slide-design", session: "ses_c3", passed: true, evidence: "opposite" })
      // A session that never loaded the skill proves nothing about it.
      yield* outcome({ skill: "slide-design", session: "ses_c4", passed: true, load: false })
      expect((yield* keel.history()).get("slide-design")).toBeUndefined()
      const rows = yield* keel.outcomes("slide-design")
      expect(rows.map((row) => row.status)).toEqual(["claimed", "claimed", "claimed", "claimed"])
    }),
  )

  it.effect("one run of one session counts once, however often it is reported, and retries are kept beside it", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      yield* outcome({ skill: "slide-design", session: "ses_d1", passed: true, retries: 2 })
      yield* outcome({ skill: "slide-design", session: "ses_d1", passed: true, retries: 2 })
      expect((yield* keel.history()).get("slide-design")).toMatchObject({ passed: 1, judged: 1, retries: 2 })
    }),
  )

  it.effect("one piece of evidence proves one outcome", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      yield* outcome({ skill: "slide-design", session: "ses_e1", passed: true, evidenceID: "vev_shared" })
      yield* outcome({ skill: "slide-design", session: "ses_e2", passed: true, evidenceID: "vev_shared" })
      expect((yield* keel.history()).get("slide-design")).toMatchObject({ judged: 1 })
    }),
  )

  it.effect("records the version the session loaded, the model, the workload, cost, latency, failure class and evidence", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      yield* outcome({ skill: "slide-design", session: "ses_f1", passed: false, version: "hash-a", model: "p/small", workload: "27-1024.00", failureClass: "verification_failure", cost: 0.02 })
      const [row] = yield* keel.outcomes("slide-design")
      expect(row).toMatchObject({ skill_version: "hash-a", model: "p/small", workload: "27-1024.00", failure_class: "verification_failure", cost_usd: 0.02, latency_ms: 10, status: "verified", passed: false })
      expect(row!.evidence_id).toStartWith("vev_")
    }),
  )

  it.effect("history narrows to a version, model and workload, so an old version's record never judges the new one", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      for (const n of [1, 2, 3]) yield* outcome({ skill: "slide-design", session: `ses_g${n}`, passed: false, version: "old", model: "p/small", workload: "w1" })
      yield* outcome({ skill: "slide-design", session: "ses_g4", passed: true, version: "new", model: "p/large", workload: "w2" })
      expect((yield* keel.history({ versions: new Map([["slide-design", "new"]]) })).get("slide-design")).toMatchObject({ passed: 1, judged: 1 })
      expect((yield* keel.history({ model: "p/small" })).get("slide-design")).toMatchObject({ passed: 0, judged: 3 })
      expect((yield* keel.history({ workload: "w2" })).get("slide-design")).toMatchObject({ passed: 1, judged: 1 })
    }),
  )

  it.effect("selection follows the record for the model at hand and falls back to the whole record", () =>
    Effect.gen(function* () {
      const keel = yield* KeelService.Service
      for (const n of [1, 2, 3]) {
        yield* outcome({ skill: "spreadsheet-modeling", session: `ses_h${n}`, passed: true, model: "p/large" })
        yield* outcome({ skill: "spreadsheet-modeling", session: `ses_i${n}`, passed: false, model: "p/small" })
        yield* outcome({ skill: "spreadsheet-modelling", session: `ses_j${n}`, passed: true, model: "p/small" })
        yield* outcome({ skill: "spreadsheet-modelling", session: `ses_k${n}`, passed: false, model: "p/large" })
      }
      expect((yield* keel.discover({ task: FORECAST, model: "p/large" }))[0]?.id).toBe("spreadsheet-modeling")
      expect((yield* keel.discover({ task: FORECAST, model: "p/small" }))[0]?.id).toBe("spreadsheet-modelling")
    }),
  )
})

describe("skills that build on other skills", () => {
  it.live("each required skill is its own specialist that runs first; a missing or circular one is refused with the reason", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const write = (id: string, front: string) =>
        Effect.promise(() => Bun.write(`${root.path}/${id}/SKILL.md`, `---\nname: ${id}\ndescription: d\n${front}---\nbody`)).pipe(
          Effect.as({ ...skill(id, "d"), path: `${root.path}/${id}/SKILL.md` } as Skill.Info),
        )
      const list = [
        yield* write("extract", ""),
        yield* write("report", "requires:\n  skills: [extract]\n"),
        yield* write("orphan", "requires:\n  skills: [absent]\n"),
        yield* write("loop-a", "requires:\n  skills: [loop-b]\n"),
        yield* write("loop-b", "requires:\n  skills: [loop-a]\n"),
      ]
      const layer = KeelService.layer.pipe(
        Layer.provide(Layer.succeed(Skill.Service, Skill.Service.of({ list: () => Effect.succeed(list), approval: (id: string) => Effect.succeed({ resources: [id], save: [] }) } as unknown as Skill.Interface))),
      )
      yield* Effect.gen(function* () {
        const keel = yield* KeelService.Service
        const allocation = yield* keel.allocate({ owner: "ses_r", entry: "direct", task: "t", skills: ["report"] })
        expect(allocation.topology).toBe("sequential")
        expect(allocation.specialists.map((item) => [item.skill.id, item.after])).toEqual([["extract", []], ["report", ["extract"]]])
        // Neither context may load the other's skill: the dependency hands over its result, not its instructions.
        expect(KeelService.note(allocation)).toContain("`report` starts after `extract`")
        // Every real caller has room for one: what must run first takes it, and the skill built on it waits for that result.
        const one = yield* keel.allocate({ owner: "ses_s", entry: "direct", task: "t", skills: ["report"], capacity: 1 })
        expect([one.specialists[0]!.skill.id, one.deferred.map((item) => item.id)]).toEqual(["extract", ["report"]])
        expect(KeelService.note(one)).toContain("give `report` its own subagent with the finished result")
        const then = yield* keel.allocate({ owner: "ses_u", entry: "subagent", task: "t", skills: ["report"], capacity: 1, finished: ["extract"] })
        expect([then.specialists.map((item) => [item.skill.id, item.after]), then.deferred, then.next]).toEqual([[["report", []]], [], []])
        const bad = yield* keel.allocate({ owner: "ses_t", entry: "direct", task: "t", skills: ["orphan", "loop-a"] })
        expect([bad.topology, bad.unavailable]).toEqual(["none", ["orphan", "loop-a"]])
      }).pipe(Effect.provide(layer, { local: true }))
    }),
  )
})

const FORECAST = "build financial spreadsheet models with formulas scenarios revenue forecasts"
const RUN = "orn_test"

/** Seeds what a real node leaves behind (the skill load and the verifier's evidence), then reports its outcome. */
const outcome = (input: {
  readonly skill: string
  readonly session: string
  readonly passed: boolean
  readonly retries?: number
  readonly version?: string
  readonly load?: boolean
  readonly model?: string
  readonly workload?: string
  readonly failureClass?: string
  readonly cost?: number
  readonly evidence?: "none" | "other-run" | "opposite"
  readonly evidenceID?: string
}) =>
  Effect.gen(function* () {
    const keel = yield* KeelService.Service
    const db = (yield* Database.Service).db
    if (input.load !== false)
      yield* db.insert(SkillLoadTable).values({ id: crypto.randomUUID(), session_id: input.session, name: input.skill, hash: input.version ?? "v1", loaded_at: 1 }).onConflictDoNothing().run().pipe(Effect.orDie)
    const id = (input.evidenceID ?? `vev_${input.session}`) as Orchestration.VerificationEvidenceID
    const passed = input.evidence === "opposite" ? !input.passed : input.passed
    if (input.evidence !== "none")
      yield* db
        .insert(VerificationEvidenceTable)
        .values({ id, run_id: (input.evidence === "other-run" ? "orn_other" : RUN) as Orchestration.RunID, node_id: "15-1252.00" as Orchestration.NodeID, verifier_kind: "deterministic", method: "check", commands_json: [], verdict: passed ? "pass" : "fail", passed, summary: "", evidence_json: {} as Orchestration.VerificationEvidence, time_created: 1 })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
    yield* keel.recordOutcome({
      skill: input.skill,
      mode: "single",
      entry: "orchestration",
      runID: RUN,
      sessionID: input.session,
      passed: input.passed,
      retries: input.retries ?? 0,
      latencyMs: 10,
      ...(input.evidence === "none" ? {} : { evidenceID: id }),
      ...(input.model ? { model: input.model } : {}),
      ...(input.workload ? { workload: input.workload } : {}),
      ...(input.failureClass ? { failureClass: input.failureClass } : {}),
      ...(input.cost === undefined ? {} : { costUSD: input.cost }),
    })
  })
