import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { OrchestrationDepth } from "@opencode/core/orchestration/depth"
import { OrchestrationVault } from "@opencode/core/orchestration/vault"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { TestLLM } from "@opencode/ai/testing"
import { Effect, Layer } from "effect"
import { withEnv } from "./fixture/env"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { executeTool } from "./lib/tool"

const plain = testEffect(Layer.empty)
const SEED = path.resolve(import.meta.dir, "../vault-seed")

describe("Phase 9: adaptive depth (H6.1.2, H1.5.3)", () => {
  plain.live("a node's family and a measured limit that can only tighten the configured one", () =>
    Effect.sync(() => {
      expect(OrchestrationDepth.domainOf("47-2152.00")).toBe("47")
      expect(OrchestrationDepth.domainOf("47-0000")).toBe("47")
      expect(OrchestrationDepth.domainOf("EXT-C4-03")).toBe("EXT-C4-03")
      const policy = { "47": { depth: 2, at: 1, score: 0.9 } }
      expect(OrchestrationDepth.limitFor(policy, "47-2152.00", 4)).toBe(2)
      expect(OrchestrationDepth.limitFor(policy, "47-2152.00", 1)).toBe(1)
      expect(OrchestrationDepth.limitFor(policy, "15-1252.00", 4)).toBe(4)
      expect(OrchestrationDepth.limitFor({}, "47-2152.00", 4)).toBe(4)
    }),
  )

  plain.live("the elbow of a sweep becomes the domain's depth", () =>
    Effect.sync(() => {
      const rows = [
        { depth: 1, score: 0.5, cost: 1, mergeFailures: 0 },
        { depth: 2, score: 0.9, cost: 2, mergeFailures: 0 },
        { depth: 3, score: 0.92, cost: 4, mergeFailures: 1 },
        { depth: 4, score: 0.93, cost: 9, mergeFailures: 3 },
      ]
      expect(OrchestrationDepth.fromSweep("47", rows, 5)).toEqual({ "47": { depth: 2, at: 5, score: 0.9 } })
      expect(OrchestrationDepth.fromSweep("47", [], 5)).toEqual({})
    }),
  )

  plain.live("a policy file is read back, and a corrupt one means no policy", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      expect(yield* OrchestrationDepth.read(home.path)).toEqual({})
      yield* OrchestrationDepth.write(home.path, { "47": { depth: 3, at: 1, score: 1 } })
      expect(yield* OrchestrationDepth.read(home.path)).toEqual({ "47": { depth: 3, at: 1, score: 1 } })
      yield* Effect.promise(() => Bun.write(OrchestrationDepth.file(home.path), "{ broken"))
      expect(yield* OrchestrationDepth.read(home.path)).toEqual({})
    }),
  )

  plain.live("a run still works under a measured depth of one, and the policy never raises a limit", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* OrchestrationDepth.write(home.path, { "47": { depth: 1, at: 1, score: 1 } })
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w", "orchestration_done", { summary: "done" })],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        h.callRun("depth", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] }),
      )
      expect(res.output.outcome).toBe("passed")
      expect(res.output.hops).toBe(1)
    }),
  )
})

const withFs = testEffect(AppNodeBuilder.build(LayerNode.group([FSUtil.node])))

describe("Phase 9: the sweep action", () => {
  withFs.live("runs the vault at depth 1 to 4, reports score and cost per depth, and records the elbow", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* Effect.addFinalizer(() => Effect.promise(() => Bun.$`chmod -R u+w ${home.path}`.quiet().nothrow()))
      yield* Effect.promise(async () => {
        await fs.cp(SEED, path.join(home.path, "eval-vault"), { recursive: true })
      })
      yield* OrchestrationVault.seal(path.join(home.path, "eval-vault"))
      // A stand-in harness: a deeper tree solves more tasks.
      const runner = [
        `case "$MISSION" in`,
        `  "Sum the amount column"*) [ "$DEPTH" -ge 2 ] && { mkdir -p out; echo 1234.5 > out/total.txt; } ;;`,
        `  "Rename every .txt file"*) [ "$DEPTH" -ge 3 ] && { mv inbox/a.txt inbox/a.md; mv inbox/b.txt inbox/b.md; } ;;`,
        `esac`,
        `echo COST=$DEPTH`,
      ].join("\n")
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { settings: { evolution: { runner } } })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const result = yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        executeTool(h.tools, {
          sessionID: h.caller.id,
          agent: h.caller.agent!,
          messageID: SessionMessage.ID.make("msg_sweep"),
          call: { type: "tool-call", id: "sweep", name: "orchestration_evolve", input: { action: "sweep" } },
        }),
      )
      const text = JSON.stringify(result)
      expect(text).toContain("N=1 score 0.00 cost 1.00")
      expect(text).toContain("N=2 score 0.14 cost 2.00")
      expect(text).toContain("N=3 score 0.29 cost 3.00")
      expect(text).toContain("→ depth 3")
      const policy = yield* OrchestrationDepth.read(home.path)
      expect(policy["15"]?.depth).toBe(3)
    }),
  )
})
