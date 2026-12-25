import { describe, expect, test } from "bun:test"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { KV } from "@opencode/core/kv"
import { ContextIntelligence } from "@opencode/core/session/context-intelligence"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { Effect, Fiber, Layer, Stream } from "effect"
import { git, initRepo } from "./fixture/git"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { sources, unimported, unpublished, unread } from "./lib/wiring"

const root = path.resolve(import.meta.dir, "../../..")
const production = await sources(root, ["packages/{core,server,cli,tui,app,plugin,ai,plugin-browser,gui-plugins}/src/**/*.{ts,tsx}", "scripts/*.ts"])
const events = Object.entries(HarnessEvent).flatMap(([name, value]) => ("type" in Object(value) ? [name] : []))

/**
 * The laptop module left out on purpose (item 5.1): `mcp` would let other programs drive this computer. A new unwired module
 * fails this test.
 */
const UNWIRED_LAPTOP = ["packages/core/src/orchestration/laptop/mcp.ts"]

describe("5.1 wiring audit", () => {
  test("every harness contract event has a production publisher", () => {
    expect(events.length).toBeGreaterThanOrEqual(10)
    expect(unpublished(production, "HarnessEvent", events)).toEqual([])
  })

  test("every flag is read by production code", () => {
    // `harness_probe` is test-only by its own description. `capability_cards` gates nothing: cards always show, since hiding
    // them would leave a parked session with no way to be answered. It stays only so existing configs keep decoding.
    expect(unread(production, Object.keys(ConfigFlag.registry)).toSorted()).toEqual(["capability_cards", "harness_probe"])
  })

  test("the only unwired laptop module is the recorded one", () => {
    const entry = new Set(["benchmarks"].map((name) => `packages/core/src/orchestration/laptop/${name}.ts`))
    expect(unimported(production, "packages/core/src/orchestration/laptop/").filter((file) => !entry.has(file))).toEqual(UNWIRED_LAPTOP)
  })

  test("a disconnected publisher, flag reader or module is detected", () => {
    const cut = (from: RegExp, to: string) => new Map([...production].map(([file, text]) => [file, text.replace(from, to)]))
    expect(unpublished(cut(/publish\(\s*HarnessEvent\.SkillLoaded/g, "ignore(HarnessEvent.SkillLoaded"), "HarnessEvent", events)).toEqual(["SkillLoaded"])
    expect(unread(cut(/enabled\("shell_sandbox"\)/g, "off()"), ["shell_sandbox"])).toEqual(["shell_sandbox"])
    expect(unimported(cut(/from "\.\/verify\.js"/g, 'from "./gone.js"'), "packages/core/src/orchestration/laptop/")).toContain("packages/core/src/orchestration/laptop/verify.ts")
  })
})

// Real git and shell processes drive these runs.
const it = testEffect(Layer.empty)

const setup = Effect.gen(function* () {
  const scripted = yield* scriptedLLM({
    "orchestration-worker": Array.from({ length: 6 }, (_, i) => [
      TestLLM.toolCall(`w${i}`, "shell", { command: `printf 'ok ${i}\\n' > src/out.txt` }),
      TestLLM.toolCall(`d${i}`, "orchestration_done", { summary: "wrote src/out.txt" }),
    ]).flat(),
    "orchestration-verifier": [TestLLM.toolCall("v1", "orchestration_verdict", { pass: true, findings: [] })],
  })
  const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { executive_kernel: true } })
  yield* Effect.promise(async () => {
    await initRepo(h.workdir.path)
    await Bun.write(path.join(h.workdir.path, "src", "keep.ts"), "export const keep = true\n")
    await git(h.workdir.path, "add", ".")
    await git(h.workdir.path, "commit", "-q", "-m", "base")
  })
  const run = h.callRun("mode", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.txt"] })
  const verifiers = scripted.llm.requests().pipe(Effect.map((all) => all.filter((request) => request.model.id === "orchestration-verifier").length))
  return { h, run, verifiers }
})

describe("5.1 the chosen mode governs the run", () => {
  it.live("Quality First chosen for the session verifies even a low-risk fix independently, and the run keeps the mode", () =>
    Effect.gen(function* () {
      const { h, run, verifiers } = yield* setup
      ContextIntelligence.setModePreference(h.caller.id, "quality_first")
      yield* Effect.addFinalizer(() => Effect.sync(() => ContextIntelligence.setModePreference(h.caller.id, "auto")))
      expect((yield* run).output.outcome).toBe("passed")
      expect(yield* verifiers).toBeGreaterThan(0)
      expect(ContextIntelligence.getSessionState(h.caller.id)?.decision.mode).toBe("quality_first")
    }),
  )

  it.live("Auto leaves a low-risk fix to its harness checks; /why shows the evidence and the feed hears the verdict", () =>
    Effect.gen(function* () {
      const { h, run, verifiers } = yield* setup
      const heard = yield* h.bus.subscribe(HarnessEvent.VerdictRecorded).pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped({ startImmediately: true }))
      expect((yield* run).output.outcome).toBe("passed")
      expect(yield* verifiers).toBe(0)
      const why = ContextIntelligence.toWhyView(ContextIntelligence.getSessionState(h.caller.id)!)
      expect(why.verificationProgress).toMatchObject({ passed: 1, failed: 0 })
      expect(why.verificationProgress.evidence[0]?.verifierKind).toBe("deterministic")
      const event = [...(yield* Fiber.join(heard).pipe(Effect.timeout("5 seconds")))][0]
      expect(event?.data).toMatchObject({ pass: true, findings: 1, identity: { sessionID: h.caller.id } })
    }),
  )

  it.live("a node that fails its own checks shows its failed evidence in /why", () =>
    Effect.gen(function* () {
      const { h } = yield* setup
      const res = yield* h.callRun("fails", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/missing.txt"] })
      expect(res.output.outcome).toBe("failed")
      const progress = ContextIntelligence.toWhyView(ContextIntelligence.getSessionState(h.caller.id)!).verificationProgress
      expect(progress.passed).toBe(0)
      expect(progress.failed).toBeGreaterThan(0)
    }),
  )

  it.live("each worker has a Kernel task that follows it: verified with its evidence, or open again after a failure", () =>
    Effect.gen(function* () {
      const { h, run } = yield* setup
      expect((yield* run).output.outcome).toBe("passed")
      const [passed] = yield* h.ledger.records(h.caller.id)
      const [task] = yield* h.kernel.listTasks(passed!.run.id)
      expect(task).toMatchObject({ state: "verified_completion", attempt: 1, sessionID: passed!.nodes.find((node) => node.template === "worker")!.sessionID })
      expect(task!.history.map((item) => item.toState)).toEqual(["queued", "allocated", "executing", "verifying", "verified_completion"])
      expect(task!.evidenceIDs.length).toBe(1)

      yield* h.callRun("fails", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/missing.txt"] })
      const failed = (yield* h.ledger.records(h.caller.id)).find((record) => record.run.id !== passed!.run.id)!
      const [open] = yield* h.kernel.listTasks(failed.run.id)
      expect(open?.state).toBe("recovery_replanning")
      expect(open!.attempt).toBe(failed.nodes.find((node) => node.template === "worker")!.attempts!)
    }),
  )

  testEffect(AppNodeBuilder.build(KV.node)).effect("a chosen mode survives a restart, and Auto forgets it", () =>
    Effect.gen(function* () {
      const kv = yield* KV.Service
      const id = "ses_mode_restart"
      yield* ContextIntelligence.chooseMode(kv, id, "orchestrated")
      // A new process starts with an empty map.
      ContextIntelligence.setModePreference(id, "auto")
      expect(yield* ContextIntelligence.restoreMode(kv, id)).toBe("orchestrated")
      yield* ContextIntelligence.chooseMode(kv, id, "auto")
      expect(yield* ContextIntelligence.restoreMode(kv, id)).toBe("auto")
    }),
  )
})
