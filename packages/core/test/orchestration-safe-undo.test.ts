import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { OrchestrationWorkspace } from "@opencode/core/orchestration/workspace"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppProcess } from "@opencode/util/process"
import { Effect, Layer } from "effect"
import { git, initRepo } from "./fixture/git"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)
const done = TestLLM.toolCall("w", "orchestration_done", { summary: "done" })
const pass = TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })

describe("S6c: after a restart the interrupted work can be rolled back", () => {
  it.live("a checkpoint left by a dead run opens a block; granting it restores the files, denying keeps them, both drop the ref", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({ "orchestration-worker": [done, done], "orchestration-verifier": [pass, pass] })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { safe_undo: true } })
      const dir = h.workdir.path
      yield* Effect.promise(async () => {
        await initRepo(dir)
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = 1\n")
        await git(dir, "add", ".")
        await git(dir, "commit", "-q", "-m", "base")
      })
      const proc = yield* AppProcess.Service.pipe(Effect.provide(AppNodeBuilder.build(LayerNode.group([AppProcess.node]))))
      // What a crashed run leaves behind: a checkpoint ref for a run that never ended, and a half-finished edit.
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir, ["src/*"])
      yield* OrchestrationWorkspace.saveCheckpoint(proc, dir, "run_dead/ses_dead", point!)
      yield* Effect.promise(() => Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = HALF\n"))

      yield* h.callRun("route-1", { writeScope: [], mission: "Prepare a PDF history report about plumbing" })
      const open = (yield* h.blocks.list({ sessionID: h.caller.id, open: true })).filter((block) => block.tool === "orchestration_recovery")
      expect(open).toHaveLength(1)
      expect(open[0]!.summary).toContain("ses_dead")
      // The work is still there until somebody decides.
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "src", "pay.ts"), "utf8"))).toBe("export const pay = HALF\n")

      yield* h.blocks.resolve(open[0]!.id, "granted")
      yield* Effect.promise(() => Bun.sleep(300))
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "src", "pay.ts"), "utf8"))).toBe("export const pay = 1\n")
      expect(yield* OrchestrationWorkspace.savedCheckpoints(proc, dir)).toEqual([])
    }),
  )
})
