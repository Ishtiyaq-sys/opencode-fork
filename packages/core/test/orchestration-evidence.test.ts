import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Orchestration } from "@opencode/schema/orchestration"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { AgentManager } from "@opencode/core/orchestration/agent-manager"
import { OrchestrationEvidence } from "@opencode/core/orchestration/evidence"
import { VerificationEvidenceTable } from "@opencode/core/orchestration/sql"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, OrchestrationEvidence.node]), [
    Database.node.replace(Database.configured({ path: ":memory:" })),
    Global.node.replace(tempGlobalLayer),
  ]),
)

const runID = Orchestration.RunID.create()
const nodeID = Orchestration.NodeID.make("01-0001.00")

describe("OrchestrationEvidence — durable verification evidence (M2)", () => {
  it.effect("persists a verification with its check, commands, exit status and tree, and validates only ids it issued", () =>
    Effect.gen(function* () {
      const store = yield* AgentManager.EvidenceStore
      const id = yield* store.record(
        AgentManager.evidenceOf({
          runID,
          nodeID,
          acceptance: ["tests pass"],
          goal: "fix the parser",
          lenses: [],
          checks: 1,
          verdict: { pass: true, findings: ["harness check `bun test` exit 0"] },
          check: { checkID: `${runID}/${nodeID}/a1`, commands: [{ command: "bun test", exitCode: 0 }], commit: "abc123", tree: "t1" },
        }),
      )
      expect(yield* store.validate(id)).toBe(true)
      expect(yield* store.validate(Orchestration.VerificationEvidenceID.create())).toBe(false)

      const db = (yield* Database.Service).db
      const row = yield* db.select().from(VerificationEvidenceTable).where(eq(VerificationEvidenceTable.id, id)).get()
      expect(row).toMatchObject({
        run_id: runID,
        node_id: nodeID,
        check_id: `${runID}/${nodeID}/a1`,
        verifier_kind: "deterministic",
        commands_json: [{ command: "bun test", exitCode: 0 }],
        verdict: "pass",
        passed: true,
        commit_sha: "abc123",
        tree_hash: "t1",
      })
      expect(row?.evidence_json.acceptanceCriteria).toEqual(["tests pass"])
    }),
  )

  it.effect("refuses evidence whose verdict contradicts passed, and records nothing", () =>
    Effect.gen(function* () {
      const store = yield* AgentManager.EvidenceStore
      const evidence = AgentManager.evidenceOf({ runID, nodeID, acceptance: [], goal: "g", lenses: [], checks: 1, verdict: { pass: true, findings: [] } })
      const refused = yield* store.record({ ...evidence, passed: false }).pipe(Effect.flip)
      expect(refused.message).toContain("passed must be true if and only if verdict is pass")
      const db = (yield* Database.Service).db
      expect(yield* db.select().from(VerificationEvidenceTable).all()).toHaveLength(0)
    }),
  )

  it.effect("records failed verifications too, so a failure record can cite them", () =>
    Effect.gen(function* () {
      const store = yield* AgentManager.EvidenceStore
      const id = yield* store.record(
        AgentManager.evidenceOf({
          runID,
          nodeID,
          acceptance: [],
          goal: "g",
          lenses: [],
          checks: 1,
          verdict: { pass: false, findings: ["harness check `bun test` exit 1"] },
          check: { checkID: "c", commands: [{ command: "bun test", exitCode: 1 }] },
        }),
      )
      expect(yield* store.validate(id)).toBe(true)
      const db = (yield* Database.Service).db
      expect((yield* db.select().from(VerificationEvidenceTable).where(eq(VerificationEvidenceTable.id, id)).get())?.passed).toBe(false)
    }),
  )
})
