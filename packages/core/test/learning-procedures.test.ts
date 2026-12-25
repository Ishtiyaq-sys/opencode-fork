import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import type { Learning } from "@opencode/schema/learning"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { KeelProcedures } from "@opencode/core/learning/procedures"
import { LearningService } from "@opencode/core/learning/service"
import { MemoryStore } from "@opencode/core/memory/store"
import { OrchestrationLedger } from "@opencode/core/orchestration/ledger"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, MemoryStore.node, OrchestrationLedger.node, KeelProcedures.node, LearningService.node]), [
    Database.node.replace(Database.configured({ path: ":memory:" })),
    Global.node.replace(tempGlobalLayer),
  ]),
)

const projectID = "prj_procedures"
const now = 1_766_000_000_000

const entry = (input: Partial<Learning.Entry> & Pick<Learning.Entry, "kind" | "text" | "trust">): Learning.Entry => ({
  handle: `memory://project:${projectID}/${input.text}`,
  scope: `project:${projectID}`,
  key: input.text,
  tier: "procedural",
  provenance: {
    kind: input.kind,
    trust: input.trust,
    origin: "execution",
    context: "run orn_1",
    applicability: { skill: "csv-export" },
    evidence: ["vev_1"],
    refs: [],
    observedAt: now,
    uses: 0,
    successes: 0,
    failures: 0,
  },
  timeCreated: now,
  timeUpdated: now,
  ...input,
})

describe("KeelProcedures pure rules (§7.4–7.5)", () => {
  it.effect("consolidates verified/confirmed procedural items, merges duplicates by content, keeps failed approaches as negative knowledge", () =>
    Effect.sync(() => {
      const proposals = KeelProcedures.proposalsOf(projectID, [
        entry({ kind: "verification_technique", text: "Verified worker with: `bun test test/csv.test.ts` (all exit 0).", trust: "verified" }),
        entry({ kind: "verification_technique", text: "Verified worker with:  `bun test test/csv.test.ts` (all exit 0)!", trust: "verified", handle: "memory://dup" }),
        entry({ kind: "task_strategy", text: "Unverified idea", trust: "observed" }),
        entry({ kind: "failed_approach", text: "Did not work: retry for a test_failed failure", trust: "verified" }),
        entry({ kind: "procedure", text: "Harmful habit", trust: "confirmed", provenance: { ...entry({ kind: "procedure", text: "x", trust: "confirmed" }).provenance, uses: 4, failures: 3, successes: 1 } }),
      ])
      expect(proposals).toHaveLength(2)
      const check = proposals.find((item) => item.polarity === "do")!
      expect(check.sources).toHaveLength(2)
      expect(check.verification).toEqual(["bun test test/csv.test.ts"])
      expect(check.capabilities).toEqual(["csv-export"])
      const avoid = proposals.find((item) => item.polarity === "avoid")!
      expect(avoid.name.startsWith("Avoid: ")).toBe(true)
      expect(avoid.failureConditions).toHaveLength(1)
    }),
  )

  it.effect("assesses: evidence-backed successes verify, negative transfer quarantines, a workload that keeps failing is excluded", () =>
    Effect.sync(() => {
      const base = { status: "candidate" as const, uses: 2, successes: 2, failures: 0, applicability: {} }
      const counter = { n: 0 }
      const reuse = (passed: boolean, workload: string, evidence: ReadonlyArray<string> = ["vev"], runID = `orn_${counter.n++}`) => ({ kind: "reuse" as const, passed, workload, evidence, runID })
      expect(KeelProcedures.assess(base, [reuse(true, "a"), reuse(true, "a")]).status).toBe("verified")
      expect(KeelProcedures.assess(base, [reuse(true, "a", []), reuse(true, "a", [])]).status).toBeUndefined()
      // One run, two evaluation rows: not two runs of evidence.
      expect(KeelProcedures.assess(base, [reuse(true, "a", ["v"], "orn_same"), reuse(true, "b", ["v"], "orn_same")]).status).toBeUndefined()
      expect(KeelProcedures.assess({ ...base, status: "verified", uses: 4, successes: 1, failures: 3 }, []).status).toBe("quarantined")
      const narrowed = KeelProcedures.assess({ ...base, status: "verified", uses: 4, successes: 2, failures: 2 }, [reuse(true, "a"), reuse(true, "a"), reuse(false, "b"), reuse(false, "b")])
      expect(narrowed.exclude).toEqual(["b"])
      const procedure = { name: "csv quoting", purpose: "export", steps: ["double the quotes"], capabilities: [], applicability: { excludedWorkloads: ["b"] } } as unknown as Learning.Procedure
      expect(KeelProcedures.fits(procedure, "fix csv quoting in export", "a")).toBeGreaterThan(0)
      expect(KeelProcedures.fits(procedure, "fix csv quoting in export", "b")).toBe(0)
    }),
  )
})

describe("KeelProcedures lifecycle through the learning queue (§7.4–7.6)", () => {
  it.live("taught knowledge consolidates into a candidate; reuse with evidence verifies it; correct, rollback, quarantine, restore and retire version it", () =>
    Effect.gen(function* () {
      const learning = yield* LearningService.Service
      const procedures = yield* KeelProcedures.Service
      yield* learning.setProjectEnabled(projectID, "/repo", true)
      yield* learning.enqueue({ kind: "teach", projectID, payload: { text: "Export CSV through the streaming writer in src/csv.ts and run `bun test test/csv.test.ts`", experience: "procedure" } })
      yield* learning.runNext
      const [candidate] = yield* procedures.list(projectID)
      expect(candidate).toMatchObject({ version: 1, status: "candidate", polarity: "do", origin: "user", verification: ["bun test test/csv.test.ts"] })
      // Not offered in prompts until verified; discoverable as a candidate.
      expect(yield* procedures.match({ projectID, query: "export csv streaming writer" })).toEqual([])
      expect((yield* procedures.match({ projectID, query: "export csv streaming writer", candidates: true })).map((p) => p.id)).toEqual([candidate!.id])

      const handle = KeelProcedures.handleOf(candidate!.id, 1)
      // Two parts of one run carrying it, and the same run reported twice, are one evaluation.
      yield* procedures.evaluate({ projectID, runID: "orn_a", passed: true, uses: [{ handle, workload: "csv-export", evidence: ["vev_a"] }, { handle, workload: "csv-export", evidence: [] }] })
      yield* procedures.evaluate({ projectID, runID: "orn_a", passed: true, uses: [{ handle, workload: "csv-export", evidence: ["vev_a"] }] })
      expect((yield* procedures.detail(projectID, candidate!.id))!.current).toMatchObject({ status: "candidate", uses: 1 })
      yield* procedures.evaluate({ projectID, runID: "orn_b", passed: true, uses: [{ handle, workload: "csv-export", evidence: ["vev_b"] }] })
      const verified = (yield* procedures.detail(projectID, candidate!.id))!
      expect(verified.current).toMatchObject({ status: "verified", uses: 2, successes: 2 })
      expect(verified.evaluations.filter((evaluation) => evaluation.kind === "reuse")).toHaveLength(2)
      expect((yield* procedures.match({ projectID, query: "export csv streaming writer" })).length).toBe(1)

      const corrected = yield* procedures.act(projectID, { id: candidate!.id, action: "correct", changes: { steps: ["Use the streaming writer and quote every field"] }, reason: "quoting matters" })
      expect(corrected).toMatchObject({ version: 2, status: "candidate", origin: "user", parentVersion: 1, steps: ["Use the streaming writer and quote every field"] })
      const rolled = yield* procedures.act(projectID, { id: candidate!.id, action: "rollback", version: 1 })
      expect(rolled).toMatchObject({ version: 3, status: "verified", parentVersion: 2 })
      expect(rolled.steps[0]).toContain("streaming writer in src/csv.ts")
      const detail = (yield* procedures.detail(projectID, candidate!.id))!
      expect(detail.versions.map((version) => [version.version, version.status])).toEqual([
        [3, "verified"],
        [2, "superseded"],
        [1, "superseded"],
      ])
      expect((yield* procedures.act(projectID, { id: candidate!.id, action: "quarantine", reason: "suspicious" })).status).toBe("quarantined")
      expect(yield* procedures.match({ projectID, query: "export csv streaming writer" })).toEqual([])
      expect((yield* procedures.act(projectID, { id: candidate!.id, action: "restore" })).status).toBe("candidate")
      expect((yield* procedures.act(projectID, { id: candidate!.id, action: "approve" })).status).toBe("verified")
      const noop = yield* procedures.act(projectID, { id: candidate!.id, action: "correct", changes: { name: "  ", steps: [] } }).pipe(Effect.flip)
      expect(noop.message).toContain("differs")
      // A version that was quarantined never comes back verified through rollback.
      yield* procedures.act(projectID, { id: candidate!.id, action: "quarantine", reason: "harm" })
      yield* procedures.act(projectID, { id: candidate!.id, action: "correct", changes: { steps: ["Something else entirely"] } })
      const back = yield* procedures.act(projectID, { id: candidate!.id, action: "rollback", version: 3 })
      expect(back.status).toBe("candidate")
      yield* procedures.act(projectID, { id: candidate!.id, action: "approve" })
      expect((yield* procedures.act(projectID, { id: candidate!.id, action: "retire" })).status).toBe("retired")
      const revived = yield* procedures.act(projectID, { id: candidate!.id, action: "rollback", version: 1 }).pipe(Effect.flip)
      expect(revived.message).toContain("withdrawn for good")
      const refused = yield* procedures.act(projectID, { id: candidate!.id, action: "approve" }).pipe(Effect.flip)
      expect(refused.message).toContain("cannot be approved")
      const other = yield* procedures.act("prj_other", { id: candidate!.id, action: "retire" }).pipe(Effect.flip)
      expect(other.message).toContain("no procedure")
    }),
  )

  it.live("negative transfer quarantines a verified procedure; a workload where it keeps failing gets a narrowed new version", () =>
    Effect.gen(function* () {
      const learning = yield* LearningService.Service
      const procedures = yield* KeelProcedures.Service
      yield* learning.setProjectEnabled(projectID, "/repo", true)
      yield* learning.enqueue({ kind: "teach", projectID, payload: { text: "Cache the parsed manifest between builds", experience: "procedure" } })
      yield* learning.enqueue({ kind: "teach", projectID, payload: { text: "Lint before committing generated files", experience: "procedure" } })
      yield* learning.runNext
      yield* learning.runNext
      const all = yield* procedures.list(projectID, "candidate")
      const cache = all.find((procedure) => procedure.steps[0]!.startsWith("Cache"))!
      const lint = all.find((procedure) => procedure.steps[0]!.startsWith("Lint"))!
      yield* procedures.act(projectID, { id: cache.id, action: "approve" })
      yield* procedures.act(projectID, { id: lint.id, action: "approve" })
      const run = (id: string, version: number, passed: boolean, workload: string, n: number) =>
        procedures.evaluate({ projectID, runID: `orn_${id}_${n}`, passed, uses: [{ handle: KeelProcedures.handleOf(id, version), workload, evidence: passed ? ["vev"] : [] }] })
      // Failures spread over workloads (no single workload to exclude): more failures than successes is negative transfer.
      yield* run(cache.id, 1, false, "frontend", 1)
      yield* run(cache.id, 1, false, "docs", 2)
      yield* run(cache.id, 1, true, "backend", 3)
      const cached = (yield* procedures.detail(projectID, cache.id))!.current
      expect(cached.status).toBe("quarantined")
      expect(cached.reason).toContain("negative transfer")

      yield* run(lint.id, 1, true, "backend", 1)
      yield* run(lint.id, 1, false, "docs", 2)
      yield* run(lint.id, 1, false, "docs", 3)
      const linted = (yield* procedures.detail(projectID, lint.id))!.current
      expect(linted).toMatchObject({ version: 2, status: "verified", applicability: { excludedWorkloads: ["docs"] } })
      expect(yield* procedures.match({ projectID, query: "lint committing generated files", workload: "docs" })).toEqual([])
      expect((yield* procedures.match({ projectID, query: "lint committing generated files", workload: "backend" })).length).toBe(1)
    }),
  )
})
