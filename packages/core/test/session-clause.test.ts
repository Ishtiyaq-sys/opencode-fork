import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { DerivedChecks } from "@opencode/core/derived-checks"
import { Instructions } from "@opencode/core/instructions/index"
import { MissionState } from "@opencode/core/session/mission-state"
import { SessionBlock } from "@opencode/core/session/block"
import { KV } from "@opencode/core/kv"
import { SessionClause } from "@opencode/core/session/clause"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { SessionTable } from "@opencode/core/session/sql"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, SessionProjector.node, SessionStore.node, SessionClause.node, SessionBlock.node, KV.node]), [
    Bus.node.replace(Bus.configured({ persist: true })),
  ]),
)
const sessionID = Session.ID.make("ses_clause_test")

const seed = Effect.gen(function* () {
  const db = (yield* Database.Service).db
  yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).run()
  yield* db.insert(SessionTable).values({ id: sessionID, project_id: Project.ID.global, slug: "t", directory: "/project", title: "t", version: "t" }).run()
})

describe("SessionClause", () => {
  it.effect("declares clauses once, in order, and settles each only with evidence", () =>
    Effect.gen(function* () {
      yield* seed
      const clauses = yield* SessionClause.Service
      expect((yield* clauses.declare(sessionID, ["make the chart", "  add a legend  ", "make the chart", ""])).map((c) => c.id)).toEqual(["c1", "c2"])
      expect((yield* clauses.declare(sessionID, ["export as png"])).map((c) => c.id)).toEqual(["c3"])

      const missing = yield* clauses.mark(sessionID, "c1", "satisfied").pipe(Effect.flip)
      expect(missing._tag).toBe("SessionClause.EvidenceRequired")
      expect((yield* clauses.mark(sessionID, "nope", "waived").pipe(Effect.flip))._tag).toBe("SessionClause.NotFound")

      yield* clauses.mark(sessionID, "c1", "satisfied", "chart.png sha256:ab12")
      yield* clauses.mark(sessionID, "c2", "waived")
      expect(yield* clauses.list(sessionID)).toEqual([
        { id: "c1", text: "make the chart", status: "satisfied", evidence: "chart.png sha256:ab12" },
        { id: "c2", text: "add a legend", status: "waived" },
        { id: "c3", text: "export as png", status: "open" },
      ])
    }),
  )

  it.effect("renders the state and reminds only while a clause is open", () =>
    Effect.gen(function* () {
      yield* seed
      const clauses = yield* SessionClause.Service
      expect(SessionClause.render(yield* clauses.list(sessionID))).toBeUndefined()
      expect(SessionClause.reminder([])).toBeUndefined()
      yield* clauses.declare(sessionID, ["a", "b"])
      yield* clauses.mark(sessionID, "c1", "satisfied", "ran test")
      const state = yield* clauses.list(sessionID)
      expect(SessionClause.render(state)).toBe('Request clauses: 1 of 2 settled\n- c1 [satisfied] a (evidence: ran test)\n- c2 [open] b')
      expect(SessionClause.reminder(state)).toContain('c2 "b"')
      yield* clauses.mark(sessionID, "c2", "waived")
      expect(SessionClause.reminder(yield* clauses.list(sessionID))).toBeUndefined()
    }),
  )

  it.effect("collapses a long list to the open clauses and a count", () =>
    Effect.sync(() => {
      const many = Array.from({ length: 20 }, (_, i) => ({ id: `c${i + 1}`, text: `t${i + 1}`, status: i < 18 ? ("satisfied" as const) : ("open" as const) }))
      const text = SessionClause.render(many, 12)!
      expect(text).toContain("18 settled clauses not listed")
      expect(text).toContain("c19 [open]")
      expect(text).not.toContain("c1 [satisfied]")
    }),
  )
  it.effect("mission state shows clauses and parked calls, and reads as removed when there is nothing to show", () =>
    Effect.gen(function* () {
      yield* seed
      const clauses = yield* SessionClause.Service
      const blocks = yield* SessionBlock.Service
      const [source] = MissionState.source(sessionID, clauses, blocks, "/nonexistent-dir")
      expect(yield* source!.read).toBe(Instructions.removed)
      yield* clauses.declare(sessionID, ["export as png"])
      yield* blocks.open({ sessionID, kind: "approval", summary: "bash needs approval: git push" })
      const value = yield* source!.read
      expect(value).toBe('Request clauses: 0 of 1 settled\n- c1 [open] export as png\n\n' + DerivedChecks.render([]) + '\n\nWaiting for an answer:\n- bash needs approval: git push')
      expect(source!.initial(value as string)).toStartWith("Mission state:\n")
      expect(source!.changed(value as string, "x")).toStartWith("Mission state is now:\n")
    }),
  )

  it.effect("mission state shows the model's own plan only when it has two or more steps", () =>
    Effect.gen(function* () {
      yield* seed
      const clauses = yield* SessionClause.Service
      const kv = yield* KV.Service
      yield* clauses.declare(sessionID, ["a"])
      const [source] = MissionState.source(sessionID, clauses, undefined, "/nonexistent-dir", kv)
      yield* kv.set(`plan:${sessionID}`, [{ content: "only step", status: "pending" }])
      expect(yield* source!.read).not.toContain("Plan:")
      yield* kv.set(`plan:${sessionID}`, [
        { content: "write it", status: "completed" },
        { content: "test it", status: "in_progress" },
      ])
      expect(yield* source!.read).toContain("Plan:\n- [completed] write it\n- [in_progress] test it")
    }),
  )

})
