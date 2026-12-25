import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import type { LLMRequest } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { OrchestrationLedger } from "@opencode/core/orchestration/ledger"
import { OrchestrationRunTable } from "@opencode/core/orchestration/sql"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { git, initRepo } from "./fixture/git"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

// Real git and shell processes drive these tests, so they run on the live clock.
const it = testEffect(Layer.empty)

const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })
const verdict = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })
const fan = (id: string, gate?: string) =>
  TestLLM.toolCall(id, "orchestration_fanout", {
    tasks: [
      { id: "a", nodeID: "47-2152.00", task: "TASK-A write a" },
      { id: "b", nodeID: "47-2152.00", task: "TASK-B write b", dependsOn: ["a"] },
      { id: "c", nodeID: "47-2152.00", task: "TASK-C write c", dependsOn: ["b"] },
    ],
    ...(gate ? { gate } : {}),
  })

const route = (request: LLMRequest) => {
  const id = String(request.model.id)
  if (id !== "orchestration-worker") return id
  const text = JSON.stringify(request.messages)
  const goal = /## Goal\\n([^\\]*)/.exec(text)?.[1] ?? text
  const marker = ["TASK-A", "TASK-B", "TASK-C"].find((item) => goal.includes(item))
  return marker ? `${id}#${marker}` : id
}

describe("crash recovery of a fan-out DAG", () => {
  it.live("a restarted run re-adopts task A's patch and executes only tasks B and C", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM(
        {
          // Run 1 is cut off at the gate; run 2 is the restart and passes.
          "orchestration-lead": [fan("l1", "exit 1"), done("d1", "first"), fan("l2"), done("d2", "second")],
          // Task A has a script for run 1 only: asking for it again in run 2 would exhaust the script and fail the test.
          "orchestration-worker#TASK-A": [sh("wa", "printf 'export const a = 1\\n' > src/a.ts"), done("da", "a")],
          "orchestration-worker#TASK-B": [
            sh("wb1", "printf 'export const b = 2\\n' > src/b.ts"), done("db1", "b"),
            sh("wb2", "printf 'export const b = 2\\n' > src/b.ts"), done("db2", "b"),
          ],
          "orchestration-worker#TASK-C": [
            sh("wc1", "printf 'export const c = 3\\n' > src/c.ts"), done("dc1", "c"),
            sh("wc2", "printf 'export const c = 3\\n' > src/c.ts"), done("dc2", "c"),
          ],
          "orchestration-verifier": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => verdict(`v${n}`)),
        },
        { route },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const repo = h.workdir.path
      yield* Effect.promise(async () => {
        await initRepo(repo)
        await Bun.write(path.join(repo, "src", "keep.ts"), "export const keep = true\n")
        await git(repo, "add", ".")
        await git(repo, "commit", "-q", "-m", "base")
      })
      const input = { unverifiable: "test fixture", mission: "Renovate building plumbing", target: "47-0000", writeScope: ["src/*"] }

      yield* h.callRun("first", input)
      const first = (yield* h.ledger.records(h.caller.id))[0]!
      // The process dies right after task A: B and C left no patch, and the run is marked interrupted as a restart would.
      const roots = yield* Effect.promise(async () => {
        const parent = path.join(Global.Path.tmp, "orchestration", first.run.id)
        const dirs = (await fs.readdir(parent)).map((name) => path.join(parent, name))
        await Promise.all(dirs.flatMap((dir) => ["b", "c"].map((id) => fs.rm(path.join(dir, `${id}.patch`), { force: true }))))
        return dirs
      })
      expect(yield* Effect.promise(() => Bun.file(path.join(roots[0]!, "a.patch")).exists())).toBe(true)
      yield* h.ledger.endRun({ runID: first.run.id, outcome: "failed", reason: "interrupted" })
      expect(yield* h.ledger.interrupted(h.caller.id, "orn_other" as typeof first.run.id)).toMatchObject({ runID: first.run.id })

      const before = (yield* scripted.llm.requests()).map(route)
      yield* h.callRun("second", input)
      const after = (yield* scripted.llm.requests()).map(route).slice(before.length)

      expect(after).not.toContain("orchestration-worker#TASK-A")
      expect(after).toContain("orchestration-worker#TASK-B")
      expect(after).toContain("orchestration-worker#TASK-C")
      const files = yield* Effect.promise(() => fs.readdir(path.join(repo, "src")))
      expect(files).toEqual(expect.arrayContaining(["a.ts", "b.ts", "c.ts"]))
    }),
  )
})

const ledgered = testEffect(AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, IdentityStamp.node])))

describe("a second process on the same data", () => {
  ledgered.live("leaves a run another live process works on alone, and settles the runs whose process is gone", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const gone = Bun.spawn(["true"])
      yield* Effect.promise(() => gone.exited)
      const row = (id: string, pid: number | null, created = Date.now()) => ({
        id: Orchestration.RunID.make(`orn_${id}`),
        caller_session_id: SessionID.make("ses_caller"),
        mission: id,
        route: "direct" as Orchestration.Route,
        pid,
        time_created: created,
        time_updated: created,
      })
      // The parent is a live process other than this one; its record from before the machine started has no owner left.
      yield* db.insert(OrchestrationRunTable).values([row("live", process.ppid), row("gone", gone.pid), row("old", null), row("reused_pid", process.ppid, 1)]).run()
      const outcomes = Effect.gen(function* () {
        const ledger = yield* OrchestrationLedger.Service
        yield* ledger.startRun({ runID: Orchestration.RunID.make("orn_mine"), callerSessionID: SessionID.make("ses_caller"), mission: "mine", route: "direct" as Orchestration.Route })
        return yield* db.select().from(OrchestrationRunTable).all()
      })
      const rows = yield* outcomes.pipe(Effect.provide(Layer.fresh(OrchestrationLedger.layer)), Effect.scoped)
      expect(rows.filter((item) => item.reason === "interrupted").map((item) => item.mission).toSorted()).toEqual(["gone", "old", "reused_pid"])
      expect(rows.find((item) => item.mission === "live")?.outcome).toBeNull()
      expect(rows.find((item) => item.mission === "mine")?.pid).toBe(process.pid)
    }),
  )
})
