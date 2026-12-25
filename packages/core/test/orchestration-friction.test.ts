import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { OrchestrationInvariants } from "@opencode/core/orchestration/invariants"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { OrchestrationSettings } from "@opencode/core/orchestration/settings"
import { OrchestrationWorkspace } from "@opencode/core/orchestration/workspace"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppProcess } from "@opencode/util/process"
import { Effect, Layer } from "effect"
import { git, initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const withProc = testEffect(AppNodeBuilder.build(LayerNode.group([AppProcess.node])))
const plain = testEffect(Layer.empty)
const write = (file: string, text: string) => Effect.promise(() => Bun.write(file, text))

describe("budget ceilings", () => {
  plain.live("0, a negative or a non-finite ceiling means no ceiling; a positive one is enforced", () =>
    Effect.sync(() => {
      expect(OrchestrationSettings.overBudget(1_000, 0)).toBe(false)
      expect(OrchestrationSettings.overBudget(1_000, Infinity)).toBe(false)
      expect(OrchestrationSettings.overBudget(1_000, Number.NaN)).toBe(false)
      expect(OrchestrationSettings.overBudget(5, 5)).toBe(false)
      expect(OrchestrationSettings.overBudget(5.01, 5)).toBe(true)
    }),
  )
})

describe("checks run where their test runner must start", () => {
  plain.live("a repository-relative bun test runs inside the package that owns the files", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      yield* write(path.join(dir, "package.json"), "{}")
      yield* write(path.join(dir, "packages", "core", "package.json"), "{}")
      yield* write(path.join(dir, "packages", "core", "test", "a.test.ts"), "")
      yield* write(path.join(dir, "packages", "core", "test", "b.test.ts"), "")
      yield* write(path.join(dir, "packages", "web", "package.json"), "{}")
      yield* write(path.join(dir, "packages", "web", "c.test.ts"), "")
      yield* write(path.join(dir, "root.test.ts"), "")
      const local = (command: string) => OrchestrationWorkspace.localizeCheck(dir, command)
      expect(yield* local("bun test packages/core/test/a.test.ts")).toBe('cd "packages/core" && bun test test/a.test.ts')
      expect(yield* local("bun test packages/core/test/a.test.ts packages/core/test/b.test.ts -t adds")).toBe(
        'cd "packages/core" && bun test test/a.test.ts test/b.test.ts -t adds',
      )
      expect(yield* local("bun test packages/core/test")).toBe('cd "packages/core" && bun test test')
      // Left exactly as written: already local, spanning two packages, at the root, with operators, or not a test run.
      for (const command of ["bun test test/a.test.ts", "bun test packages/core/test/a.test.ts packages/web/c.test.ts", "bun test root.test.ts", "bun test packages/core/test/a.test.ts && echo ok", "bun typecheck", "bun test"])
        expect(yield* local(command)).toBe(command)
    }),
  )
})

describe("project rules come from the project's own tsconfig", () => {
  plain.live("compiler options along the extends chain and the package's import style become rules; no tsconfig, no rules", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      yield* write(path.join(dir, "tsconfig.base.json"), '{\n  // shared\n  "compilerOptions": { "verbatimModuleSyntax": true, "strict": true, },\n}')
      yield* write(path.join(dir, "pkg", "tsconfig.json"), '{ "extends": "../tsconfig.base.json", "compilerOptions": { "noUncheckedIndexedAccess": true } }')
      for (const name of ["a", "b", "c"]) yield* write(path.join(dir, "pkg", "src", `${name}.ts`), `import { x } from "./other.js"\nexport const ${name} = x\n`)
      const lines = yield* OrchestrationInvariants.forScope(dir, ["pkg/src/*.ts"])
      expect(lines[0]).toBe(`From ${path.join("pkg", "tsconfig.json")}:`)
      expect(lines.join("\n")).toContain("`import type`")
      expect(lines.join("\n")).toContain("end in `.js`")
      expect(lines.join("\n")).toContain("noUncheckedIndexedAccess")
      expect(lines.join("\n")).toContain("`strict`")
      const bare = (yield* tmpdirScoped()).path
      expect(yield* OrchestrationInvariants.forScope(bare, ["src/*"])).toEqual([])
    }),
  )

  plain.live("node16 resolution requires extensions whatever the files do", () =>
    Effect.sync(() => {
      expect(OrchestrationInvariants.rules({ moduleResolution: "NodeNext" }, "none", "tsconfig.json").join(" ")).toContain("explicit `.js` extension")
      expect(OrchestrationInvariants.rules({}, undefined, "tsconfig.json")).toEqual([])
    }),
  )
})

describe("progress is measured, not guessed", () => {
  withProc.live("the fingerprint changes only when the tree's content changes", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = (yield* tmpdirScoped()).path
      yield* Effect.promise(async () => {
        await initRepo(dir)
        await Bun.write(path.join(dir, "a.ts"), "1\n")
        await git(dir, "add", ".")
        await git(dir, "commit", "-q", "-m", "base")
        await Bun.write(path.join(dir, "mine.txt"), "the developer's\n")
      })
      const point = (yield* OrchestrationWorkspace.checkpoint(proc, dir))!
      const fingerprint = () => OrchestrationWorkspace.progress(proc, dir, point)
      expect(yield* fingerprint()).toBe(OrchestrationWorkspace.UNCHANGED)
      yield* write(path.join(dir, "new.ts"), "x\n")
      const first = yield* fingerprint()
      expect(first).not.toBe(OrchestrationWorkspace.UNCHANGED)
      expect(yield* fingerprint()).toBe(first)
      yield* write(path.join(dir, "new.ts"), "y\n")
      expect(yield* fingerprint()).not.toBe(first)
      yield* Effect.promise(() => fs.writeFile(path.join(dir, "a.ts"), "2\n"))
      expect(yield* fingerprint()).not.toBe(first)
    }),
  )
})

describe("a worker that runs out of steps while making progress continues", () => {
  const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })
  const repo = (dir: string) =>
    Effect.promise(async () => {
      await initRepo(dir)
      await Bun.write(path.join(dir, "src", "plumbing", "keep.ts"), "export const keep = 1\n")
      await git(dir, "add", ".")
      await git(dir, "commit", "-q", "-m", "base")
    })
  const workerText = (requests: ReadonlyArray<{ readonly model: { readonly id: unknown }; readonly messages: unknown }>) =>
    requests.filter((request) => request.model.id === "orchestration-worker").map((request) => JSON.stringify(request.messages)).at(-1) ?? ""

  plain.live("stopping without finishing after writing a file earns a continuation, not a spent attempt", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          sh("w1", "printf 'export const a = 1\\n' > src/plumbing/a.ts"),
          TestLLM.text("I ran out of room; more to do.", "stop-1"),
          TestLLM.toolCall("w2", "orchestration_done", { summary: "a written" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("continue", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).toBe("passed")
      expect(res.output.results[0]?.attempts).toBe(1)
      expect(workerText(yield* scripted.llm.requests())).toContain("You stopped before finishing")
    }),
  )

  plain.live("stopping without finishing and without changing anything is judged as it is", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.text("nothing done", "s1"), TestLLM.text("still nothing", "s2"), TestLLM.text("again", "s3"), TestLLM.text("again", "s4")],
        "orchestration-verifier": [1, 2, 3, 4].map((n) => TestLLM.toolCall(`v${n}`, "orchestration_verdict", { pass: false, findings: ["nothing was written"] })),
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("stall", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).not.toBe("passed")
      expect(JSON.stringify(yield* scripted.llm.requests())).not.toContain("You stopped before finishing")
    }),
  )
})

void OrchestrationRun
