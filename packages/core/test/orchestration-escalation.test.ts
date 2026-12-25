import { describe, expect } from "bun:test"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Effect, Layer } from "effect"
import { git, initRepo } from "./fixture/git"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

// Real git and shell processes drive these tests, so they run on the live clock.
const it = testEffect(Layer.empty)

const sel = (model: string) => ({ providerID: Provider.ID.make("test"), model: Model.ID.make(model) })
const tiers = { cheap: sel("cheap"), mid: sel("mid"), frontier: sel("frontier") }
const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })
const verdict = (id: string, pass: boolean, findings: ReadonlyArray<string> = []) =>
  TestLLM.toolCall(id, "orchestration_verdict", { pass, findings })
const write = (id: string) => TestLLM.toolCall(id, "shell", { command: "printf 'same\\n' > src/out.txt" })

// The worker leaves the same tree both times, and the verifier words its complaint differently each time.
const run = (flag: boolean) =>
  Effect.gen(function* () {
    const scripted = yield* scriptedLLM({
      "orchestration-worker": [write("w1"), done("d1", "try 1"), write("w2"), done("d2", "try 2"), done("d3", "try 3")],
      "orchestration-verifier": [
        verdict("v1", false, ["The output is wrong"]),
        verdict("v2", false, ["Nothing has changed since the last attempt"]),
        verdict("v3", true),
      ],
    })
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
      llm: scripted.llmContext,
      settings: { tiers },
      flags: { orch_escalation: flag },
    })
    yield* Effect.promise(async () => {
      await initRepo(h.workdir.path)
      await Bun.write(path.join(h.workdir.path, "src", "keep.ts"), "export const keep = true\n")
      await git(h.workdir.path, "add", ".")
      await git(h.workdir.path, "commit", "-q", "-m", "base")
    })
    const res = yield* h.callRun("escalation", {
      unverifiable: "test fixture",
      mission: "Install plumbing pipes",
      target: "47-2152.00",
      writeScope: ["src/*"],
    })
    const node = res.output.results[0]!
    return { node, model: String((yield* h.sessions.get(node.sessionID)).model?.id) }
  })

describe("orch_escalation: workers start at frontier tier directly with no cheap downgrade", () => {
  it.live(
    "repeated identical trees at the top tier change strategy (one reframed attempt) without downgrading to cheap",
    () =>
      Effect.gen(function* () {
        const { node, model } = yield* run(true)
        // 2.0B recovery: the repeated tree is no progress and no stronger tier exists, so the third attempt is reframed and passes.
        expect(node.outcome).toBe("passed")
        expect(node.attempts).toBe(3)
        expect(model).toBe("frontier")
      }),
  )

  it.live("without orch_escalation the worker also starts on frontier tier for the initial attempts", () =>
    Effect.gen(function* () {
      const { node, model } = yield* run(false)
      expect(node.outcome).toBe("failed")
      expect(node.attempts).toBe(2)
      expect(model).toBe("frontier")
    }),
  )
})
