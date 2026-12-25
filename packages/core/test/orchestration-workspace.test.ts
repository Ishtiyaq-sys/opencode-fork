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
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const withProc = testEffect(AppNodeBuilder.build(LayerNode.group([AppProcess.node])))
const plain = testEffect(Layer.empty)
const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf8").catch(() => ""))

const repo = () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    yield* Effect.promise(async () => {
      await initRepo(dir.path)
      await Bun.write(path.join(dir.path, "src", "pay.ts"), "export const pay = 1\n")
      await Bun.write(path.join(dir.path, "docs", "guide.md"), "guide\n")
      await git(dir.path, "add", ".")
      await git(dir.path, "commit", "-q", "-m", "base")
    })
    return dir.path
  })

describe("Phase 10: project snapshot and role memory (.odt sections 3-4)", () => {
  plain.live("ARCH.md wins; without it the snapshot is the README, the manifest and the layout", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir.path, "README.md"), "# Shop\nA web shop.\n")
        await Bun.write(path.join(dir.path, "package.json"), JSON.stringify({ name: "shop", scripts: { test: "bun test" } }))
        await fs.mkdir(path.join(dir.path, "src"))
        await fs.mkdir(path.join(dir.path, "node_modules"))
      })
      const generated = yield* OrchestrationWorkspace.snapshot(dir.path)
      expect(generated).toContain("README:\n# Shop")
      expect(generated).toContain("Package shop; scripts: test=bun test")
      expect(generated).toContain("Top level: package.json README.md src/")
      expect(generated).not.toContain("node_modules")
      yield* Effect.promise(() => Bun.write(path.join(dir.path, "ARCH.md"), "# Architecture\nHexagonal, ports in src/ports.\n"))
      expect(yield* OrchestrationWorkspace.snapshot(dir.path)).toBe("# Architecture\nHexagonal, ports in src/ports.")
    }),
  )

  plain.live("a large ARCH.md becomes an outline of every heading, not a cut-off, and a small one stays whole", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const sections = Array.from({ length: 80 }, (_, i) => `## Module ${i}\nOwns the ${i}th concern.\n${"detail ".repeat(60)}`)
      yield* Effect.promise(() => Bun.write(path.join(dir.path, "ARCH.md"), `# Architecture\n${sections.join("\n")}`))
      // Room for each heading's first line: the last section is as visible as the first.
      const roomy = yield* OrchestrationWorkspace.snapshot(dir.path, 6000)
      expect(roomy.length).toBeLessThanOrEqual(6000)
      expect(roomy).toContain("read the file for the full text")
      expect(roomy).toContain("Owns the 79th concern.")
      expect(roomy).not.toContain("detail detail")
      // Too tight for first lines: headings alone, still every one of them.
      const tight = yield* OrchestrationWorkspace.snapshot(dir.path, 3000)
      expect(tight.length).toBeLessThanOrEqual(3000)
      expect(tight).toContain("## Module 79")
      expect(tight).not.toContain("Owns the 79th concern.")
      expect((yield* OrchestrationWorkspace.snapshot(dir.path, 100_000)).length).toBeGreaterThan(20_000)
    }),
  )

  plain.live("a check digest keeps the exit status and the lines that explain the failure, never the noise", () =>
    Effect.sync(() => {
      const output = [...Array.from({ length: 300 }, (_, i) => `ok ${i}`), "(fail) price > adds tax", "  Expected: 118", "  Received: 100", "error: test failed"].join("\n")
      const text = OrchestrationWorkspace.digest("bun test", 1, output, "/x/log")
      expect(text).toContain("exit 1")
      expect(text).toContain("(fail) price > adds tax")
      expect(text).toContain("Received: 100")
      expect(text).not.toContain("ok 150")
      expect(text).toContain("Full output: /x/log")
      expect(OrchestrationWorkspace.digest("bun test", 0, output, undefined)).toContain("exit 0: 304 lines of output")
    }),
  )

  withProc.live("role memory lives under the git dir, keeps everything, and shows the entries most relevant to the task", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      const memory = yield* OrchestrationWorkspace.memoryDir(proc, dir)
      expect(memory).toBe(path.join(yield* Effect.promise(() => fs.realpath(dir)), ".git", "opencode-agent"))
      yield* Effect.forEach(Array.from({ length: 60 }, (_, i) => i), (i) => OrchestrationWorkspace.remember(memory, "15-1252.00", `task ${i}`), { discard: true })
      // The file keeps all 60 entries; with no task to match, the newest are shown and the rest are pointed to.
      const entries = yield* OrchestrationWorkspace.roleMemory(memory, "15-1252.00")
      expect(entries).toHaveLength(OrchestrationWorkspace.ROLE_ENTRIES + 1)
      expect(entries.at(-2)).toContain("task 59")
      expect(entries.at(-1)).toContain("48 more entries")
      expect((yield* Effect.promise(() => fs.readFile(path.join(memory!, "roles", "15-1252.00.md"), "utf8"))).split("\n").filter((line) => line.startsWith("- "))).toHaveLength(60)
      // A task that names an old entry brings it back, wherever it sits.
      yield* OrchestrationWorkspace.remember(memory, "15-1252.00", "migrated the invoice ledger to cents")
      yield* Effect.forEach(Array.from({ length: 30 }, (_, i) => i), (i) => OrchestrationWorkspace.remember(memory, "15-1252.00", `later task ${i}`), { discard: true })
      const relevant = yield* OrchestrationWorkspace.roleMemory(memory, "15-1252.00", "fix invoice ledger rounding")
      expect(relevant.some((line) => line.includes("invoice ledger"))).toBe(true)
      expect(yield* OrchestrationWorkspace.roleMemory(memory, "47-2152.00")).toEqual([])
      // Nothing appears in the working tree or in git status.
      expect((yield* Effect.promise(() => Bun.$`git -C ${dir} status --porcelain`.text())).trim()).toBe("")
      const outside = yield* tmpdirScoped()
      expect(yield* OrchestrationWorkspace.memoryDir(proc, outside.path)).toBeUndefined()
    }),
  )

  withProc.live("LESSONS.md mirrors the active lessons with their paths", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const memory = yield* OrchestrationWorkspace.memoryDir(proc, yield* repo())
      yield* OrchestrationWorkspace.writeLessons(memory, [{ text: "Webhooks need the raw body", paths: ["src/api/webhooks/*"], nodeID: "15-1252.00", at: Date.UTC(2026, 10, 27) }])
      const text = yield* read(path.join(memory!, "LESSONS.md"))
      expect(text).toContain("- [paths: src/api/webhooks/*] Webhooks need the raw body (15-1252.00, 2026-11-27)")
    }),
  )
})

describe("Phase 10: rollback of a failed node (.odt section 6)", () => {
  withProc.live("restores changed files and removes created ones inside the write scope, and leaves everything else", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      // A person's own uncommitted edit outside the scope, and an untracked file that predates the node.
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "docs", "guide.md"), "my edit\n")
        await Bun.write(path.join(dir, "src", "notes.txt"), "mine\n")
      })
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir)
      expect(point).toBeDefined()
      // The node edits, creates and deletes inside src/, and strays into docs/.
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = BROKEN\n")
        await Bun.write(path.join(dir, "src", "hack.ts"), "export {}\n")
        await Bun.write(path.join(dir, "docs", "guide.md"), "node edit\n")
      })
      const undone = yield* OrchestrationWorkspace.rollback(proc, dir, point!, ["src/*"])
      expect([...undone].toSorted()).toEqual(["src/hack.ts", "src/pay.ts"])
      expect(yield* read(path.join(dir, "src", "pay.ts"))).toBe("export const pay = 1\n")
      expect(yield* Effect.promise(() => Bun.file(path.join(dir, "src", "hack.ts")).exists())).toBe(false)
      expect(yield* read(path.join(dir, "src", "notes.txt"))).toBe("mine\n")
      expect(yield* read(path.join(dir, "docs", "guide.md"))).toBe("node edit\n")
    }),
  )

  withProc.live("a read-only node has nothing to roll back, and a tree without commits has no checkpoint", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir)
      expect(yield* OrchestrationWorkspace.rollback(proc, dir, point!, [])).toEqual([])
      const empty = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.$`git init -q ${empty.path}`.quiet())
      expect(yield* OrchestrationWorkspace.checkpoint(proc, empty.path)).toBeUndefined()
    }),
  )
})

describe("Phase 10: the spine uses it end to end", () => {
  plain.live("a failing worker's changes are rolled back and LESSONS.md records it; a passing worker remembers its job", () =>
    Effect.gen(function* () {
      const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })
      const done = (id: string) => TestLLM.toolCall(id, "orchestration_done", { summary: "done" })
      const fail = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: false, findings: [...Array.from({ length: 24 }, (_, i) => `defect ${i + 1}`), "pay.ts no longer compiles"] })
      const pass = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
      const scripted = yield* scriptedLLM({
        // Two base attempts and one reframed attempt (2.0B recovery: the repeated finding changes strategy) fail; the next run passes.
        "orchestration-worker": [sh("w1", "printf 'BROKEN\\n' > src/pay.ts"), done("w2"), done("w3"), done("w3b"), done("w4")],
        "orchestration-verifier": [fail("v1"), fail("v2"), fail("v2b"), pass("v3")],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const dir = h.workdir.path
      yield* Effect.promise(async () => {
        await initRepo(dir)
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = 1\n")
        await Bun.write(path.join(dir, "README.md"), "# Plumbing shop\n")
        await git(dir, "add", ".")
        await git(dir, "commit", "-q", "-m", "base")
      })
      const mission = "Install and repair household plumbing pipes and fixtures"
      const failed = yield* h.callRun("fail", { mission, unverifiable: "test fixture", writeScope: ["src/*"] })
      expect(failed.output.outcome).toBe("failed")
      expect(yield* read(path.join(dir, "src", "pay.ts"))).toBe("export const pay = 1\n")
      const lessons = yield* read(path.join(dir, ".git", "opencode-agent", "LESSONS.md"))
      expect(lessons).toContain("pay.ts no longer compiles (rolled back: src/pay.ts)")

      const passed = yield* h.callRun("pass", { mission, unverifiable: "test fixture", writeScope: ["src/*"] })
      expect(passed.output.outcome).toBe("passed")
      const role = yield* read(path.join(dir, ".git", "opencode-agent", "roles", "47-2152.00.md"))
      expect(role).toContain(mission.slice(0, 40))
      // The worker's boot context carried the project snapshot.
      const first = (yield* scripted.llm.requests()).find((request) => String(request.model.id) === "orchestration-worker")!
      expect(JSON.stringify(first.messages)).toContain("## Project snapshot")
      expect(JSON.stringify(first.messages)).toContain("Plumbing shop")
      // Every finding reaches the worker that repairs, not the first twenty.
      const asked = (yield* scripted.llm.requests()).filter((request) => String(request.model.id) === "orchestration-worker").map((request) => JSON.stringify(request.messages))
      expect(asked.some((messages) => messages.includes("defect 24") && messages.includes("pay.ts no longer compiles"))).toBe(true)
    }),
  )
})

describe("Phase 10: rollback after a merged fan-out (live-run regression)", () => {
  withProc.live("staged files a merge added are unstaged and removed; files the person had staged survive", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      // The person staged a new file before the run.
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "mine.ts"), "export const mine = 1\n")
        await git(dir, "add", "src/mine.ts")
      })
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir)
      // A fan-out merge applied with --index: a new file and a change, both staged.
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "invoice.ts"), "export const invoice = 1\n")
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = 2\n")
        await git(dir, "add", "src/invoice.ts", "src/pay.ts")
      })
      yield* OrchestrationWorkspace.rollback(proc, dir, point!, ["src/*"])
      const status = yield* Effect.promise(() => Bun.$`git -C ${dir} status --porcelain`.text())
      expect(status).toBe("A  src/mine.ts\n")
      expect(yield* read(path.join(dir, "src", "pay.ts"))).toBe("export const pay = 1\n")
      expect(yield* read(path.join(dir, "src", "mine.ts"))).toBe("export const mine = 1\n")
    }),
  )
})

describe("the firewall between disposable files and project architecture", () => {
  plain.live("the generated snapshot never lists scratch, evaluations, temp or log paths", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await Promise.all(["src", "scratch", "evaluations", ".tmp", "docs"].map((name) => fs.mkdir(path.join(dir.path, name))))
        await Bun.write(path.join(dir.path, "run.log"), "noise")
        await Bun.write(path.join(dir.path, "README.md"), "# Shop\n")
      })
      const text = yield* OrchestrationWorkspace.snapshot(dir.path)
      expect(text).toContain("src/")
      expect(text).toContain("docs/")
      for (const name of ["scratch", "evaluations", ".tmp", "run.log"]) expect(text).not.toContain(name)
      expect(["scratch/a.ts", "evaluations/x/y", ".tmp/z", "packages/a/debug.log"].every((name) => OrchestrationWorkspace.ephemeral(name))).toBe(true)
      // The list is a setting: a project that calls its throwaway directory something else says so.
      expect(OrchestrationWorkspace.ephemeral("sandbox/a.ts", ["sandbox"])).toBe(true)
      expect(OrchestrationWorkspace.ephemeral("scratch/a.ts", ["sandbox"])).toBe(false)
      expect(["src/scratch.ts", "docs/evaluations.md"].some((name) => OrchestrationWorkspace.ephemeral(name))).toBe(false)
    }),
  )
})

describe("human-commit drift reconciliation", () => {
  withProc.live("a HEAD that moved while offline refreshes the snapshot and tells every role memory", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      const memory = (yield* OrchestrationWorkspace.memoryDir(proc, dir))!
      yield* OrchestrationWorkspace.remember(memory, "47-2152.00", "wrote pay.ts")
      // First sight only records HEAD; an unchanged HEAD is no drift.
      expect(yield* OrchestrationWorkspace.reconcile(proc, dir, memory)).toBeUndefined()
      expect(yield* OrchestrationWorkspace.reconcile(proc, dir, memory)).toBeUndefined()

      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = 2\n")
        await git(dir, "commit", "-qam", "human change")
      })
      const drift = yield* OrchestrationWorkspace.reconcile(proc, dir, memory)
      expect(drift?.changed).toEqual(["src/pay.ts"])
      expect(yield* read(path.join(memory, "roles", "47-2152.00.md"))).toContain("human commits")
      expect(yield* read(path.join(memory, "ARCH.md"))).toContain("src/pay.ts")
      // A project without its own ARCH.md now shows the refreshed one; the drift is reported once.
      expect(yield* OrchestrationWorkspace.snapshot(dir, 60000, memory)).toContain("Changed outside the orchestrator")
      expect(yield* OrchestrationWorkspace.reconcile(proc, dir, memory)).toBeUndefined()
    }),
  )
})

describe("S6: safer undo", () => {
  withProc.live("S6b: an untracked file in scope that the node overwrites or deletes comes back; the old behaviour left it lost", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "notes.txt"), "mine\n")
        await Bun.write(path.join(dir, "src", "draft.txt"), "draft\n")
      })
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir, ["src/*"])
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "notes.txt"), "clobbered\n")
        await fs.rm(path.join(dir, "src", "draft.txt"))
      })
      const undone = yield* OrchestrationWorkspace.rollback(proc, dir, point!, ["src/*"])
      expect([...undone].toSorted()).toEqual(["src/draft.txt", "src/notes.txt"])
      expect(yield* read(path.join(dir, "src", "notes.txt"))).toBe("mine\n")
      expect(yield* read(path.join(dir, "src", "draft.txt"))).toBe("draft\n")
    }),
  )

  withProc.live("S6a: with an own set, a file somebody else changed in the same scope is left alone", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      yield* Effect.promise(() => Bun.write(path.join(dir, "src", "other.ts"), "export const other = 1\n").then(() => git(dir, "add", ".").then(() => git(dir, "commit", "-q", "-m", "other"))))
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir, ["src/*"])
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = BROKEN\n")
        await Bun.write(path.join(dir, "src", "other.ts"), "someone else\n")
      })
      const undone = yield* OrchestrationWorkspace.rollback(proc, dir, point!, ["src/*"], new Set(["src/pay.ts"]))
      expect(undone).toEqual(["src/pay.ts"])
      expect(yield* read(path.join(dir, "src", "pay.ts"))).toBe("export const pay = 1\n")
      expect(yield* read(path.join(dir, "src", "other.ts"))).toBe("someone else\n")
    }),
  )

  withProc.live("S6c: a saved checkpoint survives and rolls back from the refs alone, and a dropped one is gone", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* repo()
      yield* Effect.promise(() => Bun.write(path.join(dir, "src", "notes.txt"), "mine\n"))
      const point = yield* OrchestrationWorkspace.checkpoint(proc, dir, ["src/*"])
      yield* OrchestrationWorkspace.saveCheckpoint(proc, dir, "run_1/ses_1", point!)
      expect(yield* OrchestrationWorkspace.savedCheckpoints(proc, dir)).toEqual(["run_1/ses_1"])
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "src", "pay.ts"), "export const pay = BROKEN\n")
        await Bun.write(path.join(dir, "src", "notes.txt"), "clobbered\n")
        await Bun.write(path.join(dir, "src", "new.ts"), "export {}\n")
      })
      // A restart has no in-memory checkpoint: everything comes from the refs.
      const loaded = yield* OrchestrationWorkspace.loadCheckpoint(proc, dir, "run_1/ses_1")
      yield* OrchestrationWorkspace.rollback(proc, dir, loaded!, ["src/*"])
      expect(yield* read(path.join(dir, "src", "pay.ts"))).toBe("export const pay = 1\n")
      expect(yield* read(path.join(dir, "src", "notes.txt"))).toBe("mine\n")
      expect(yield* Effect.promise(() => Bun.file(path.join(dir, "src", "new.ts")).exists())).toBe(false)
      yield* OrchestrationWorkspace.dropCheckpoint(proc, dir, "run_1/ses_1")
      expect(yield* OrchestrationWorkspace.savedCheckpoints(proc, dir)).toEqual([])
    }),
  )
})
