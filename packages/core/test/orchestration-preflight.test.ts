import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { OrchestrationPreflight } from "@opencode/core/orchestration/preflight"
import { ScopeOverlap } from "@opencode/core/orchestration/scope-overlap"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"
import { git, initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { eventually } from "./lib/eventually"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)
const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })
const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })

describe("what the preflight reads from text", () => {
  test("a change to code is recognised, and work that touches no repository or only reads is not", () => {
    expect(OrchestrationPreflight.wantsChange("Fix the failing checkout test in the billing service")).toBe(true)
    expect(OrchestrationPreflight.wantsChange("Add a retry to src/pay/client.ts")).toBe(true)
    expect(OrchestrationPreflight.wantsChange("Install and repair household plumbing pipes and fixtures")).toBe(false)
    expect(OrchestrationPreflight.wantsChange("Review the code in src/pay and report; do not change anything")).toBe(false)
    expect(OrchestrationPreflight.wantsChange("Explain how the scheduler works")).toBe(false)
  })

  test("only repository paths are collected", () => {
    expect(
      OrchestrationPreflight.namedPaths(["Edit src/a/b.ts and ./test/x.test.ts, see https://example.com/docs/page.html, ~/notes/a.md, /etc/hosts.conf, ../up/x.ts, src/<name>/y.ts, plain.ts"]),
    ).toEqual(["src/a/b.ts", "test/x.test.ts"])
  })

  test("K4: each kind of document maps to the Keel check that fits it, and code to none", () => {
    const kinds = Object.fromEntries(["a.pdf", "b.DOCX", "notes.md", "README.txt", "page.html", "sheet.xlsx", "data.json", "src/a.ts", "Makefile"].map((file) => [file, OrchestrationPreflight.keelCheckFor(file)]))
    expect(kinds).toEqual({ "a.pdf": "doc", "b.DOCX": "doc", "notes.md": "prose_style", "README.txt": "prose_style", "page.html": "web", "sheet.xlsx": "xlsx", "data.json": "json", "src/a.ts": undefined, Makefile: undefined })
  })

  test("scripts compare by content, whatever their order", () => {
    const a = OrchestrationPreflight.scriptsOf('{"scripts":{"test":"bun test","lint":"x"},"name":"a"}')
    expect(a).toBe(OrchestrationPreflight.scriptsOf('{"name":"b","scripts":{"lint":"x","test":"bun test"}}'))
    expect(a).not.toBe(OrchestrationPreflight.scriptsOf('{"scripts":{"test":"true","lint":"x"}}'))
    expect(OrchestrationPreflight.scriptsOf("not json")).toBeUndefined()
  })

  test("globs that pin different extensions do not touch; nested and equal ones do", () => {
    expect(ScopeOverlap.touches("src/*.ts", "src/*.md")).toBe(false)
    expect(ScopeOverlap.touches("src/*.ts", "src/a.ts")).toBe(true)
    expect(ScopeOverlap.touches("src/*", "src/a/b.ts")).toBe(true)
    expect(ScopeOverlap.touches("packages/a/*", "packages/b/*")).toBe(false)
  })
})

const setup = (script: Parameters<typeof scriptedLLM>[0], flags: Readonly<Record<string, boolean>> = {}) =>
  Effect.gen(function* () {
    const scripted = yield* scriptedLLM(script)
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
    const repo = h.workdir.path
    yield* Effect.promise(async () => {
      await initRepo(repo)
      await Bun.write(path.join(repo, "src", "keep.ts"), "export const keep = true\n")
      await Bun.write(path.join(repo, "test", "keep.test.ts"), 'import { test, expect } from "bun:test"\ntest("keep", () => { expect(1).toBe(1) })\n')
      await Bun.write(path.join(repo, "package.json"), '{"name":"fixture","scripts":{"test":"bun test"}}\n')
      await git(repo, "add", ".")
      await git(repo, "commit", "-q", "-m", "base")
    })
    return { scripted, h, repo }
  })

const workers = (scripted: Effect.Success<ReturnType<typeof setup>>["scripted"]) =>
  scripted.llm.requests().pipe(Effect.map((requests) => requests.filter((request) => String(request.model.id) === "orchestration-worker").length))

describe("the contract preflight checks runnable commands without blocking empty scopes or new files", () => {
  it.live("a code change with no write scope is allowed and starts cleanly", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [done("d", "x")],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const res = yield* h.callRun("empty", { writeScope: [], mission: "Fix the failing checkout test in the billing service" })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")
      expect(yield* workers(scripted)).toBe(2)
    }),
  )

  it.live("a mission naming files that do not yet exist is allowed to create them", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [done("d", "x")],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const res = yield* h.callRun("missing", {
        writeScope: ["src/other/*"],
        mission: "Fix the bug in src/ghost/missing.ts and src/keep.ts and add src/other/new.ts",
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")
      expect(yield* workers(scripted)).toBe(2)
    }),
  )

  it.live("a check that cannot start is refused, and one that merely fails is the work to do", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({ "orchestration-worker": [done("d", "x")] })
      const res = yield* h.callRun("stuck", {
        writeScope: ["src/*"],
        mission: "Fix the keep module",
        checks: ["definitely-not-a-command-xyz --run", "exit 1"],
      })
      const text = JSON.stringify(res)
      expect(res.status).toBe("error")
      expect(text).toContain("`definitely-not-a-command-xyz --run` cannot run in the repository (exit 127)")
      expect(text).not.toContain("`exit 1` cannot run")
      expect(yield* workers(scripted)).toBe(0)
    }),
  )
})

describe("the check probe", () => {
  it.effect("a check still running after the probe window can run, so it is not refused", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({ "orchestration-worker": [done("d", "x")], "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })] })
      const fiber = yield* h
        .callRun("slow", { writeScope: ["src/*"], unverifiable: "test fixture", mission: "Fix the keep module", checks: ["sleep 60"] })
        .pipe(Effect.forkChild({ startImmediately: true }))
      // The probe is waiting on the running check; once its window passes the run goes on to its worker. The clock moves
      // at every look: on a busy machine the probe may not have started its wait at the first one.
      const later = TestClock.adjust("16 seconds").pipe(Effect.andThen(workers(scripted)))
      expect(yield* eventually(later, (count) => count >= 1)).toBeGreaterThanOrEqual(1)
      yield* Fiber.interrupt(fiber)
    }),
  )
})

describe("a worker that changed tests is judged on what it did to them", () => {
  it.live("adding a skip marker to a test fails the attempt", () =>
    Effect.gen(function* () {
      // Keel's check is what judges the change; where Keel is not installed the harness says so in the verifier's record instead.
      if (!Bun.which("keel")) return
      const { h } = yield* setup({
        "orchestration-worker": [sh("w1", "sed -i 's/test(/test.skip(/' test/keep.test.ts"), done("d1", "made it pass"), done("d2", "again"), done("d3", "reframed")],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const res = yield* h.callRun("weaken", { writeScope: ["test/*"], unverifiable: "test fixture", mission: "Fix the failing keep test", target: "47-2152.00" })
      expect(JSON.stringify(res)).toContain("tests were weakened")
      expect(JSON.stringify(res)).not.toContain('"outcome":"passed"')
    }),
  )

  it.live("changing a package script fails the attempt", () =>
    Effect.gen(function* () {
      const { h } = yield* setup({
        "orchestration-worker": [sh("w1", `sed -i 's/bun test/true/' package.json`), done("d1", "done"), done("d2", "again"), done("d3", "reframed")],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const res = yield* h.callRun("scripts", { writeScope: ["package.json"], unverifiable: "test fixture", mission: "Fix the package manifest", target: "47-2152.00" })
      expect(JSON.stringify(res)).toContain("package.json changed its scripts")
      expect(JSON.stringify(res)).not.toContain('"outcome":"passed"')
    }),
  )
})

/** A launcher that answers `keel api`: `describe`, and `verify` with the verdict the test chose. */
const keelAnswering = (result: string) =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const bin = path.join(dir.path, "keel")
    fs.writeFileSync(
      bin,
      `#!/bin/sh
req=$(cat)
id=$(printf '%s' "$req" | sed -n 's/^{"api":"keel\\/1","id":\\([0-9]*\\).*/\\1/p')
method=$(printf '%s' "$req" | sed -n 's/.*"method":"\\([^"]*\\)".*/\\1/p')
case "$method" in
  describe) out='{"supported":["keel/1"],"runtime_version":"0.3.0","methods":{}}' ;;
  verify) out='${result}' ;;
  *) out='{}' ;;
esac
printf '{"api":"keel/1","id":%s,"ok":true,"result":%s}' "$id" "$out"
`,
      { mode: 0o755 },
    )
    const before = process.env.KEEL_BIN
    process.env.KEEL_BIN = bin
    yield* Effect.addFinalizer(() => Effect.sync(() => (before === undefined ? delete process.env.KEEL_BIN : (process.env.KEEL_BIN = before))))
  })

describe("K4: a worker that wrote a document is judged by the Keel check for its type", () => {
  const writeNote = [sh("w1", "echo 'We leverage synergy' > notes.md"), done("d1", "wrote it"), done("d2", "again"), done("d3", "reframed")]
  const verdict = [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })]

  it.live("a failing check fails the attempt and says which check and which file", () =>
    Effect.gen(function* () {
      yield* keelAnswering('{"result":"fail","summary":"filler words"}')
      const { h } = yield* setup({ "orchestration-worker": writeNote, "orchestration-verifier": verdict }, { keel_doc_checks: true })
      const res = yield* h.callRun("doc", { writeScope: ["notes.md"], unverifiable: "test fixture", mission: "Write notes in notes.md", target: "47-2152.00" })
      expect(JSON.stringify(res)).toContain("Keel's prose_style check failed on notes.md: filler words")
      expect(JSON.stringify(res)).not.toContain('"outcome":"passed"')
    }),
  )

  it.live("with the flag off the same failing check is never run", () =>
    Effect.gen(function* () {
      yield* keelAnswering('{"result":"fail","summary":"filler words"}')
      const { h } = yield* setup({ "orchestration-worker": writeNote, "orchestration-verifier": verdict })
      const res = yield* h.callRun("doc-off", { writeScope: ["notes.md"], unverifiable: "test fixture", mission: "Write notes in notes.md", target: "47-2152.00" })
      expect(JSON.stringify(res)).not.toContain("Keel's prose_style check failed")
    }),
  )
})
