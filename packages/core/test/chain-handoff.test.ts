import { describe, expect } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { BudgetLedger } from "@opencode/core/budget/ledger"
import { Bus } from "@opencode/core/bus"
import { ChainFolder } from "@opencode/core/chain/folder"
import { ChainHandoff } from "@opencode/core/chain/handoff"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { Location } from "@opencode/core/location"
import { OrchestrationNodeTable, OrchestrationRunTable } from "@opencode/core/orchestration/sql"
import { ProjectTable } from "@opencode/core/project/sql"
import { SessionClause } from "@opencode/core/session/clause"
import { SessionProjector } from "@opencode/core/session/projector"
import { SkillLoadTable } from "@opencode/core/skill-pool/sql"
import { Orchestration } from "@opencode/schema/orchestration"
import { Project } from "@opencode/schema/project"
import { AbsolutePath } from "@opencode/schema/schema"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionID } from "@opencode/schema/session-id"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SessionProjector.node, IdentityStamp.node, BudgetLedger.node, SessionClause.node, ChainHandoff.node]),
    [Bus.node.replace(Bus.configured({ persist: true })), Global.node.replace(tempGlobalLayer)],
  ),
)
const where = Location.Ref.make({ directory: AbsolutePath.make("/a") })

describe("L3/L4: a handoff built from stored facts, in a folder the chain shares", () => {
  it.effect("collects the request, skills, runs and taint, writes them outside the project and reads them back", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const handoff = yield* ChainHandoff.Service
      const clauses = yield* SessionClause.Service
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: where.directory, sandboxes: [] }).run()
      const first = SessionID.make("ses_h1")
      const second = SessionID.make("ses_h2")
      const create = (sessionID: SessionID) =>
        bus.publish(SessionEvent.Created, { sessionID, location: where, projectID: Project.ID.global, slug: sessionID, version: "test", title: "Fix payments" })
      yield* create(first)
      yield* create(second)
      yield* bus.publish(SessionEvent.Continued, { sessionID: second, from: first })

      yield* clauses.declare(second, ["Retry failed charges", "Keep the old API"])
      yield* db.insert(SkillLoadTable).values({ id: "l1", session_id: second, name: "humanizer", hash: "a".repeat(64), loaded_at: 1 }).run()
      const runID = Orchestration.RunID.create()
      yield* db.insert(OrchestrationRunTable).values({ id: runID, caller_session_id: second, mission: "Repair the charge retry", route: "fast", directory: "/a" }).run()
      yield* db
        .insert(OrchestrationNodeTable)
        .values({ session_id: SessionID.make("ses_node"), run_id: runID, parent_session_id: second, node_id: "n1" as never, template: "worker", tier: "inherit", hops: 1, tainted: true })
        .run()

      const facts = yield* handoff.facts(second)
      expect(facts).toMatchObject({ part: 2, title: "Fix payments", tainted: true, needsApproval: false })
      expect(facts?.chain as string).toBe("chn_h1")
      expect(facts?.clauses.map((clause) => clause.text)).toEqual(["Retry failed charges", "Keep the old API"])
      expect(facts?.skills).toEqual([{ name: "humanizer", hash: "a".repeat(64) }])
      // The test project has no package.json, so there is nothing to verify and the section is left out.
      expect(facts?.verify).toEqual([])
      expect(ChainHandoff.render({ ...facts!, verify: ["bun run typecheck"] })).toContain("## Verify first\nRun these before changing anything and say what they show:\n- `bun run typecheck`")
      expect(ChainHandoff.render(facts!)).not.toContain("Verify first")
      expect(facts?.runs).toEqual([{ id: runID, mission: "Repair the charge retry", outcome: null }])

      const written = yield* handoff.write(facts!)
      expect(written.json).toContain(ChainFolder.dir("", facts!.chain))
      expect(yield* Effect.promise(() => fs.readFile(written.markdown, "utf8"))).toContain("Retry failed charges")
      expect((yield* handoff.read(facts!.chain, 2))?.skills).toEqual(facts?.skills)
      expect(yield* handoff.read(facts!.chain, 9)).toBeUndefined()
      expect(yield* handoff.facts(SessionID.make("ses_none"))).toBeUndefined()
    }),
  )

  it.effect("L6: the handoff lists the project's own check commands to run first", () =>
    Effect.gen(function* () {
      const dir = yield* Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "handoff-")))
      yield* Effect.promise(() => Bun.write(path.join(dir, "package.json"), JSON.stringify({ scripts: { typecheck: "tsc", test: "bun test", dev: "x" } })))
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const handoff = yield* ChainHandoff.Service
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make(dir), sandboxes: [] }).onConflictDoNothing().run()
      const id = SessionID.make("ses_verify")
      yield* bus.publish(SessionEvent.Created, { sessionID: id, location: Location.Ref.make({ directory: AbsolutePath.make(dir) }), projectID: Project.ID.global, slug: "v", version: "test" })
      expect((yield* handoff.facts(id))?.verify).toEqual(["bun run typecheck", "bun run test"])
      yield* Effect.promise(() => fs.rm(dir, { recursive: true }))
    }),
  )

  it.effect("a chain at eight parts asks before another is started", () =>
    Effect.sync(() => {
      const base = { chain: "chn_x", sessionID: "ses_x", title: null, clauses: [], plan: [], waiting: [], changed: [], skills: [], runs: [], tainted: false, spent: undefined, verify: [] } as never as ChainHandoff.Facts
      expect(ChainHandoff.render({ ...base, part: 8, needsApproval: true })).toContain("ask the person")
      expect(ChainHandoff.render({ ...base, part: 3, needsApproval: false })).not.toContain("ask the person")
    }),
  )
})
