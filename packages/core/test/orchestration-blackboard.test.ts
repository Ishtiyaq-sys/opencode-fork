import { describe, expect } from "bun:test"
import path from "node:path"
import { Effect, Fiber, Stream } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Blackboard } from "@opencode/core/orchestration/blackboard"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const blackboardLayer = AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Blackboard.node]), [
  Database.node.replace(Database.configured({ path: ":memory:" })),
  Global.node.replace(tempGlobalLayer),
])

const it = testEffect(blackboardLayer)

const makeRun = () => Orchestration.RunID.create()
const makeNode = (id: string) => Orchestration.NodeID.make(id)
const makeEvidence = () => Orchestration.VerificationEvidenceID.create()
const makeSession = (suffix: string) => SessionID.make(`ses_bb_${suffix}`)

describe("Blackboard — SQLite Shared Blackboard (Phase 1.4)", () => {
  it.effect("separates assumptions from verified facts and requires evidence for verified facts", () =>
    Effect.gen(function* () {
      const bb = yield* Blackboard.Service
      const runID = makeRun()
      const researcher = makeNode("researcher")

      // High confidence assumption stays unverified and is never confused with a verified fact.
      const assumption = yield* bb.write({
        runID,
        projectID: "proj_fin",
        authorNodeID: researcher,
        kind: "assumption",
        scope: "research",
        key: "tam-growth-rate",
        summary: "Assumed 14% annual TAM growth",
        value: { cagr: 0.14, note: "estimated from industry benchmark" },
        confidence: 0.95,
      })
      expect(assumption.deduplicated).toBe(false)
      expect(assumption.entry.kind).toBe("assumption")
      expect(assumption.entry.verified).toBe(false)
      expect(assumption.entry.status).toBe("unverified")
      expect(String(assumption.handle)).toBe(`blackboard://${runID}/${assumption.entry.id}`)

      // Proposing a verified fact WITHOUT evidence must fail deterministically.
      const rejected = yield* bb
        .write({
          runID,
          projectID: "proj_fin",
          authorNodeID: researcher,
          kind: "fact",
          scope: "research",
          key: "annual-revenue",
          summary: "Annual revenue is 50 lakh INR",
          value: { revenueInrLakh: 50 },
          confidence: 0.99,
          verified: true,
        })
        .pipe(Effect.flip)
      expect(rejected._tag).toBe("Blackboard.EvidenceRequiredError")

      // Promoting the assumption with valid verification evidence succeeds and supersedes the original row.
      const evidenceID = makeEvidence()
      const promoted = yield* bb.promote({
        entryID: assumption.entry.id,
        evidenceID,
        actor: "verifier",
        caller: { projectID: "proj_fin", runID, callerNodeID: makeNode("verifier") },
        summary: "Verified 14% annual TAM growth from audited report",
      })
      expect(promoted.entry.kind).toBe("fact")
      expect(promoted.entry.verified).toBe(true)
      expect(promoted.entry.status).toBe("verified")
      expect(promoted.entry.evidenceID).toBe(evidenceID)
      expect(promoted.entry.revision).toBe(2)
      expect(promoted.entry.previousRevision).toBe(1)
      expect(promoted.supersededEntryID).toBe(assumption.entry.id)

      // Default read hides superseded records; includeSuperseded exposes full history.
      const activeOnly = yield* bb.read(
        { runID, scope: "research", key: "tam-growth-rate", detail: "full" },
        { projectID: "proj_fin", runID, callerNodeID: researcher },
      )
      expect(activeOnly.items).toHaveLength(1)
      expect(activeOnly.items[0]?.id).toBe(promoted.entry.id)

      const withHistory = yield* bb.history(runID, "research", "tam-growth-rate", {
        projectID: "proj_fin",
        runID,
        callerNodeID: researcher,
      })
      expect(withHistory).toHaveLength(2)
      expect(withHistory[0]?.status).toBe("superseded")
      expect(withHistory[1]?.status).toBe("verified")
    }),
  )

  it.effect("enforces cross-agent ACLs, cross-project isolation, and protected Keel state boundaries", () =>
    Effect.gen(function* () {
      const bb = yield* Blackboard.Service
      const runID = makeRun()
      const otherRunID = makeRun()
      const researcher = makeNode("researcher")
      const finance = makeNode("finance")
      const outsider = makeNode("outsider")

      // Protected Keel namespaces must be rejected deterministically.
      const keelRejected = yield* bb
        .write({
          runID,
          projectID: "proj_a",
          authorNodeID: researcher,
          kind: "decision",
          scope: "keel:internal",
          key: "routing-override",
          summary: "Attempt to mutate protected keel state",
          value: { override: true },
          confidence: 0.5,
        })
        .pipe(Effect.flip)
      expect(keelRejected._tag).toBe("Blackboard.ProtectedStateError")

      // Write scoped entry authorized only for researcher and finance in proj_a.
      const written = yield* bb.write({
        runID,
        projectID: "proj_a",
        authorNodeID: researcher,
        kind: "fact",
        scope: "market",
        key: "revenue-q4",
        summary: "Q4 revenue 50 lakh INR",
        value: { q4RevenueInrLakh: 50 },
        confidence: 1,
        verified: true,
        evidenceID: makeEvidence(),
        authorizedReaders: ["researcher", "finance"],
        handoffToNodeID: finance,
      })

      // Authorized finance specialist reads it cleanly.
      const financeView = yield* bb.get(written.entry.id, {
        projectID: "proj_a",
        runID,
        callerNodeID: finance,
      })
      expect(financeView.value).toEqual({ q4RevenueInrLakh: 50 })

      // Handoff query surfaces it to finance.
      const handoffs = yield* bb.handoffs(runID, finance, {
        projectID: "proj_a",
        runID,
        callerNodeID: finance,
      })
      expect(handoffs.map((item) => item.id)).toContain(written.entry.id)

      // Unauthorized agent in same project & run is rejected.
      const deniedAgent = yield* bb
        .get(written.entry.id, { projectID: "proj_a", runID, callerNodeID: outsider })
        .pipe(Effect.flip)
      expect(deniedAgent._tag).toBe("Blackboard.UnauthorizedAccessError")

      // Cross-project caller is rejected even if using an authorized node name.
      const deniedProject = yield* bb
        .get(written.entry.id, { projectID: "proj_b", runID, callerNodeID: finance })
        .pipe(Effect.flip)
      expect(deniedProject._tag).toBe("Blackboard.UnauthorizedAccessError")

      // Cross-run caller is rejected.
      const deniedRun = yield* bb
        .get(written.entry.id, { projectID: "proj_a", runID: otherRunID, callerNodeID: finance })
        .pipe(Effect.flip)
      expect(deniedRun._tag).toBe("Blackboard.UnauthorizedAccessError")
    }),
  )

  it.effect("protects verified facts from silent replacement, enforces optimistic concurrency, detects contradictions, and deduplicates", () =>
    Effect.gen(function* () {
      const bb = yield* Blackboard.Service
      const bus = yield* Bus.Service
      const runID = makeRun()
      const researcher = makeNode("researcher")
      const finance = makeNode("finance")
      const ev1 = makeEvidence()
      const ev2 = makeEvidence()

      const events: Array<{ readonly type: string }> = []
      const collector = yield* bus.subscribe([Blackboard.Event.Written, Blackboard.Event.ContradictionDetected]).pipe(
        Stream.take(3),
        Stream.runForEach((event) => Effect.sync(() => void events.push({ type: event.type }))),
        Effect.forkChild({ startImmediately: true }),
      )

      const first = yield* bb.write({
        runID,
        projectID: "proj_1",
        authorNodeID: researcher,
        kind: "fact",
        scope: "financials",
        key: "ebitda",
        summary: "EBITDA is 12.5 crore",
        value: { ebitdaCrore: 12.5 },
        confidence: 1,
        verified: true,
        evidenceID: ev1,
      })

      // Exact duplicate write deduplicates without creating a new row.
      const dup = yield* bb.write({
        runID,
        projectID: "proj_1",
        authorNodeID: researcher,
        kind: "fact",
        scope: "financials",
        key: "ebitda",
        summary: "EBITDA is 12.5 crore",
        value: { ebitdaCrore: 12.5 },
        confidence: 1,
        verified: true,
        evidenceID: ev1,
      })
      expect(dup.deduplicated).toBe(true)
      expect(dup.entry.id).toBe(first.entry.id)

      // Same author trying to silently replace a verified fact without expectedRevision + evidence fails.
      const silentReplace = yield* bb
        .write({
          runID,
          projectID: "proj_1",
          authorNodeID: researcher,
          kind: "fact",
          scope: "financials",
          key: "ebitda",
          summary: "EBITDA changed without evidence",
          value: { ebitdaCrore: 99 },
          confidence: 0.8,
        })
        .pipe(Effect.flip)
      expect(silentReplace._tag).toBe("Blackboard.VerifiedFactProtectedError")

      // Different agent publishing conflicting finding records a contradiction while preserving verified fact.
      const conflict = yield* bb.write({
        runID,
        projectID: "proj_1",
        authorNodeID: finance,
        kind: "finding",
        scope: "financials",
        key: "ebitda",
        summary: "Finance sheet shows EBITDA 11.8 crore",
        value: { ebitdaCrore: 11.8 },
        confidence: 0.7,
      })
      expect(conflict.entry.status).toBe("disputed")
      expect(conflict.entry.verified).toBe(false)
      expect(conflict.contradictions).toEqual([first.entry.id])

      const disputed = yield* bb.contradictions(runID, { projectID: "proj_1", runID, callerNodeID: researcher })
      expect(disputed.map((item) => item.id)).toContain(conflict.entry.id)

      // Explicit revision with stale expectedRevision fails optimistic concurrency.
      const stale = yield* bb
        .revise({
          entryID: first.entry.id,
          expectedRevision: 99,
          authorNodeID: researcher,
          summary: "Updated EBITDA",
          value: { ebitdaCrore: 12.7 },
          verified: true,
          evidenceID: ev2,
          caller: { projectID: "proj_1", runID, callerNodeID: researcher },
        })
        .pipe(Effect.flip)
      expect(stale._tag).toBe("Blackboard.ConcurrencyConflictError")

      // Valid revision with expectedRevision = 1 and new evidence succeeds.
      const revised = yield* bb.revise({
        entryID: first.entry.id,
        expectedRevision: 1,
        authorNodeID: researcher,
        summary: "Audited EBITDA revision 12.7 crore",
        value: { ebitdaCrore: 12.7 },
        verified: true,
        evidenceID: ev2,
        caller: { projectID: "proj_1", runID, callerNodeID: researcher },
      })
      expect(revised.entry.revision).toBe(3)
      expect(revised.entry.previousRevision).toBe(1)
      expect(revised.supersededEntryID).toBe(first.entry.id)
      expect(revised.entry.verified).toBe(true)

      yield* Fiber.join(collector)
      expect(events.some((event) => event.type === "blackboard.contradiction")).toBe(true)
    }),
  )

  it.effect("supports progressive disclosure, pagination, temporal validity, and concurrent specialist writes", () =>
    Effect.gen(function* () {
      const bb = yield* Blackboard.Service
      const runID = makeRun()
      const now = 1_700_000_000_000

      // Expired entry excluded by default, visible with includeExpired.
      yield* bb.write({
        runID,
        projectID: "proj_p",
        authorNodeID: makeNode("researcher"),
        kind: "finding",
        scope: "quotes",
        key: "fx-rate",
        summary: "Stale FX rate",
        value: { usdInr: 82.0 },
        confidence: 0.8,
        observedAt: now - 10_000,
        validUntil: now - 1_000,
      })

      // 8 concurrent specialist writes without losing any entry.
      const writes = yield* Effect.forEach(
        Array.from({ length: 8 }, (_, index) => index),
        (index) =>
          bb.write({
            runID,
            projectID: "proj_p",
            authorNodeID: makeNode(`specialist-${index}`),
            authorSessionID: makeSession(`${index}`),
            kind: index % 2 === 0 ? "finding" : "decision",
            scope: "parallel",
            key: `metric-${index}`,
            summary: `Metric ${index} summary`,
            value: { index, payload: "x".repeat(400) },
            confidence: 0.85,
            observedAt: now,
          }),
        { concurrency: 8 },
      )
      expect(writes).toHaveLength(8)

      // Progressive disclosure summary mode omits heavy value payloads and paginates cleanly.
      const page1 = yield* bb.read(
        { runID, scope: "parallel", detail: "summary", limit: 3, offset: 0, now },
        { projectID: "proj_p", runID, callerNodeID: makeNode("designer") },
      )
      expect(page1.total).toBe(8)
      expect(page1.items).toHaveLength(3)
      expect(page1.hasMore).toBe(true)
      expect("value" in (page1.items[0] ?? {})).toBe(false)

      // Expired entry hidden by default, shown when includeExpired: true.
      const activeQuotes = yield* bb.read(
        { runID, scope: "quotes", now },
        { projectID: "proj_p", runID, callerNodeID: makeNode("designer") },
      )
      expect(activeQuotes.items).toHaveLength(0)

      const expiredQuotes = yield* bb.read(
        { runID, scope: "quotes", includeExpired: true, now },
        { projectID: "proj_p", runID, callerNodeID: makeNode("designer") },
      )
      expect(expiredQuotes.items).toHaveLength(1)
    }),
  )

  it.live("persists blackboard entries across database restart on disk", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const dbPath = path.join(dir.path, "blackboard-restart.sqlite")
      const runID = makeRun()
      const ev = makeEvidence()

      const makeLayer = () =>
        AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Blackboard.node]), [
          Database.node.replace(Database.configured({ path: dbPath })),
          Global.node.replace(tempGlobalLayer),
        ])

      const createdID = yield* Effect.gen(function* () {
        const bb = yield* Blackboard.Service
        const res = yield* bb.write({
          runID,
          projectID: "proj_restart",
          authorNodeID: makeNode("researcher"),
          kind: "fact",
          scope: "company",
          key: "revenue",
          summary: "Annual revenue 50 lakh",
          value: { revenueInrLakh: 50 },
          confidence: 1,
          verified: true,
          evidenceID: ev,
        })
        return res.entry.id
      }).pipe(Effect.provide(makeLayer()))

      // Simulate process restart with brand-new Database + Blackboard layer over same SQLite file.
      const reloaded = yield* Effect.gen(function* () {
        const bb = yield* Blackboard.Service
        return yield* bb.get(createdID, {
          projectID: "proj_restart",
          runID,
          callerNodeID: makeNode("finance"),
        })
      }).pipe(Effect.provide(makeLayer()))

      expect(reloaded.id).toBe(createdID)
      expect(reloaded.value).toEqual({ revenueInrLakh: 50 })
      expect(reloaded.verified).toBe(true)
    }),
  )
})
