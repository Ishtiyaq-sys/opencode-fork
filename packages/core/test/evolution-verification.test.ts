import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EvolutionDevelopment } from "@opencode/core/evolution/development"
import { EvolutionMissions } from "@opencode/core/evolution/mission"
import { EvolutionVerification } from "@opencode/core/evolution/verification"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { Session } from "@opencode/core/session"
import type { Evolution } from "@opencode/schema/evolution"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } })
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** A stable harness with real package scripts, a CLI, an OpenAPI document, migrations and a dependent package. */
const stableRepo = () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-verify-"))
  const repo = path.join(root, "stable")
  const core = path.join(repo, "packages", "core")
  write(path.join(core, "package.json"), JSON.stringify({ name: "core", scripts: { typecheck: "true", test: "grep -q 'resumable = true' src/orchestration/spine.ts" } }))
  write(path.join(core, "src", "orchestration", "spine.ts"), "export const spine = 1\n")
  write(path.join(core, "test", "spine.test.ts"), `import { expect, test } from "bun:test"\ntest("spine", () => {\n  expect(1).toBe(1)\n  expect(2).toBe(2)\n})\n`)
  write(path.join(core, "test", "harness-firewall.test.ts"), `import { expect, test } from "bun:test"\ntest("protected", () => expect(true).toBe(true))\n`)
  write(path.join(core, "src", "database", "migration.gen.ts"), `export const migrations = [{ id: "20990101000000_existing", statements: ["CREATE TABLE IF NOT EXISTS evolve_fixture (id TEXT PRIMARY KEY)"] }]\n`)
  write(path.join(repo, "packages", "app", "package.json"), JSON.stringify({ name: "app", devDependencies: { core: "workspace:*" }, scripts: { test: "true" } }))
  // Like the real CLI, it starts only with the preload its own folder's bunfig.toml names.
  write(path.join(repo, "packages", "cli", "bunfig.toml"), 'preload = ["./preload.ts"]\n')
  write(path.join(repo, "packages", "cli", "preload.ts"), "globalThis.preloaded = true\n")
  write(path.join(repo, "packages", "cli", "src", "index.ts"), "if (!globalThis.preloaded) process.exit(3); console.log(process.argv.includes('--help') ? 'usage: opencode' : '1.0.0')\n")
  write(path.join(repo, "packages", "protocol", "openapi.json"), JSON.stringify({ paths: { "/a": { get: {} }, "/b": { post: {} } } }))
  sh(repo, "git", "init", "-q", "-b", "dev-merge")
  sh(repo, "git", "add", "-A")
  sh(repo, "git", "commit", "-q", "-m", "stable")
  const executable = path.join(root, "opencode-bin")
  fs.writeFileSync(executable, "#!/bin/sh\necho stable\n", { mode: 0o755 })
  return { root, repo, executable }
}

describe("verification analysis", () => {
  const contract = { affectedComponents: ["packages/core/src/orchestration"] } as unknown as Evolution.Contract
  test("weakened tests, new skips, deleted tests and changed baseline fixtures are found", () => {
    const findings = EvolutionVerification.integrity({
      contract,
      changed: [
        { status: "M", file: "packages/core/test/a.test.ts", before: "expect(1)\nexpect(2)\n", after: "expect(1)\ntest.skip('x')\n" },
        { status: "D", file: "packages/core/test/b.test.ts", before: "expect(1)", after: "" },
        { status: "M", file: "packages/core/test/fixtures/golden.json", before: "{}", after: "{\"x\":1}" },
        { status: "A", file: "packages/core/test/c.test.ts", before: "", after: "expect(1)" },
      ],
    })
    expect(findings).toEqual([
      "1 assertion(s) removed from packages/core/test/a.test.ts",
      "1 new skipped, conditional, todo or focused test(s) in packages/core/test/a.test.ts",
      "test deleted: packages/core/test/b.test.ts",
      "baseline fixture changed outside the contract: packages/core/test/fixtures/golden.json",
    ])
  })

  test("mutants change one operator on the changed lines only", () => {
    const made = EvolutionVerification.mutants("const a = 1\nif (x === y && ok) return true\n", [2])
    expect(made.map((item) => `${item.from}→${item.to}`)).toEqual(["===→!==", "&&→||", "true→false"])
    expect(made[0]!.text).toBe("const a = 1\nif (x !== y && ok) return true\n")
    expect(EvolutionVerification.mutants("const a = true\n", [])).toEqual([])
  })

  test("protocol operations are read from an OpenAPI document and breaking changes found", () => {
    expect([...EvolutionVerification.operations(JSON.stringify({ paths: { "/x": { get: {}, parameters: [] } } }))!.keys()]).toEqual(["GET /x"])
    expect(EvolutionVerification.operations("not json")).toBeUndefined()
    const before = EvolutionVerification.operations(
      JSON.stringify({ paths: { "/x": { get: { parameters: [{ name: "a", in: "query" }], responses: { "200": {}, "404": {} } } }, "/y": { post: {} } } }),
    )!
    const after = EvolutionVerification.operations(
      JSON.stringify({ paths: { "/x": { get: { parameters: [{ name: "a", in: "query", required: true }], responses: { "200": {} } } }, "/z": { get: {} } } }),
    )!
    expect(EvolutionVerification.breaking(before, after)).toEqual(["GET /x: newly required query:a", "GET /x: response 404 removed", "removed POST /y"])
  })

  test("a neutered typecheck script and a test moved out of the suites are found", () => {
    const findings = EvolutionVerification.integrity({
      contract,
      changed: [
        { status: "M", file: "packages/core/package.json", before: JSON.stringify({ scripts: { typecheck: "tsgo" } }), after: JSON.stringify({ scripts: { typecheck: "true" } }) },
        { status: "R", file: "packages/core/src/a.ts", from: "packages/core/test/a.test.ts", before: "expect(1)", after: "expect(1)" },
      ],
    })
    expect(findings.some((line) => line.startsWith("test or typecheck script changed in packages/core/package.json"))).toBe(true)
    expect(findings).toContain("test moved out of the suites: packages/core/test/a.test.ts → packages/core/src/a.ts")
  })

  test("name-status output with -z keeps unusual names and renames", () => {
    expect(EvolutionVerification.nameStatus("M\0a b\tc.ts\0R100\0old.ts\0new.ts\0D\0gone.ts\0")).toEqual([
      { status: "M", file: "a b\tc.ts", from: "a b\tc.ts" },
      { status: "R", file: "new.ts", from: "old.ts" },
      { status: "D", file: "gone.ts", from: "gone.ts" },
    ])
  })

  test("the engine reads the expected migrations from the candidate's files, never by running them", () => {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-migrations-"))
    const folder = path.join(root, "packages", "core", "src", "database")
    write(path.join(folder, "migration", "20990101000000_a.ts"), `const migration = { id: "20990101000000_a", statements: ["SELECT 1"] }\nexport default migration\n`)
    write(path.join(folder, "migration", "20990102000000_b.ts"), `const migration = { id: "20990102000000_b", up: () => undefined }\nexport default migration\n`)
    write(path.join(folder, "migration.gen.ts"), `import m00 from "./migration/20990101000000_a.js"\nimport m01 from "./migration/20990102000000_b.js"\nexport const migrations = [m00, m01]\n`)
    expect(EvolutionVerification.expectedMigrations(root)).toEqual([
      { id: "20990101000000_a", imperative: false },
      { id: "20990102000000_b", imperative: true },
    ])
    expect(EvolutionVerification.expectedMigrations(path.join(root, "missing"))).toEqual([])
  })

  test("test configuration, test scripts and renamed tests count toward integrity", () => {
    const findings = EvolutionVerification.integrity({
      contract,
      changed: [
        { status: "M", file: "packages/core/bunfig.toml", before: "", after: "preload = ['x']" },
        { status: "M", file: "packages/core/package.json", before: JSON.stringify({ scripts: { test: "bun test" } }), after: JSON.stringify({ scripts: { test: "true" } }) },
        { status: "R", file: "packages/core/test/moved.test.ts", before: "expect(1)\nexpect(2)", after: "expect(1)\nif (false) test('x', () => {})" },
      ],
    })
    expect(findings).toContain("test configuration changed: packages/core/bunfig.toml")
    expect(findings.some((line) => line.startsWith("test or typecheck script changed in packages/core/package.json"))).toBe(true)
    expect(findings).toContain("1 assertion(s) removed from packages/core/test/moved.test.ts")
    expect(findings.some((line) => line.includes("conditional") && line.includes("moved.test.ts"))).toBe(true)
  })
})

let reviews = { acceptance: "PASS: works", adversarial: "PASS: held", review: "NO FINDINGS" }
const developer: EvolutionDevelopment.Developer = {
  develop: (input) =>
    input.onSession("ses_review").pipe(
      Effect.as({
        summary: input.instruction.startsWith("Independently")
          ? reviews.review
          : input.mission.contract.acceptanceCriteria.map(() => (input.instruction.startsWith("Act as an adversarial") ? reviews.adversarial : reviews.acceptance)).join("\n"),
      }),
    ),
}

const fixture = stableRepo()
const live = path.join(fixture.root, "live.db")
const it = testEffect(
  EvolutionVerification.makeLayer({ runner: EvolutionDevelopment.shellRunner }).pipe(
    Layer.provideMerge(EvolutionDevelopment.makeLayer({ developer: () => developer, runner: EvolutionDevelopment.shellRunner })),
    Layer.provideMerge(
      EvolutionMissions.makeLayer(() => ({
        repo: fixture.repo,
        executable: fixture.executable,
        candidates: path.join(fixture.root, "candidates"),
        home: path.join(fixture.root, "evolution-home"),
        configFiles: [],
        protectedPaths: [fixture.repo],
        copyExecutable: true,
      })),
    ),
    Layer.provideMerge(Layer.succeed(Session.Service, Session.Service.of({} as Session.Interface))),
    Layer.provideMerge(
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Global.node, RuntimeScheduler.node]), [
        Database.node.replace(Database.configured({ path: live })),
        Global.node.replace(tempGlobalLayer),
      ]),
    ),
  ),
)

const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean, ms = 120_000) =>
  Effect.gen(function* () {
    const deadline = Date.now() + ms
    let value = yield* read
    while (!done(value) && Date.now() < deadline) {
      yield* Effect.sleep("100 millis")
      value = yield* read
    }
    return value
  })

describe("candidate verification", () => {
  it.live("verifies the exact candidate tree with real commands, a sealed migration rehearsal and independent examinations, and goes stale on change", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const verification = yield* EvolutionVerification.Service
      const opened = yield* missions.open({ projectID: "prj", request: "Fix the orchestration spine crash when a worker times out. It must keep runs resumable." })
      yield* missions.authorize({ id: opened.id, confirmation: opened.branch, revision: 0, origin: "trusted_ui" })
      const mission = yield* until(missions.get(opened.id).pipe(Effect.orDie), (value) => value.status === "candidate_ready" || value.status === "failed")
      expect(mission.status).toBe("candidate_ready")
      const source = mission.candidate!.source
      // The candidate's change: the feature, its test, and a new migration.
      write(path.join(source, "packages", "core", "src", "orchestration", "spine.ts"), "export const spine = 1\nexport const resumable = true\n")
      write(path.join(source, "packages", "core", "test", "resume.test.ts"), `import { expect, test } from "bun:test"\ntest("resumable", () => expect(true).toBe(true))\n`)
      write(
        path.join(source, "packages", "core", "src", "database", "migration.gen.ts"),
        `export const migrations = [{ id: "20990101000000_existing", statements: ["CREATE TABLE IF NOT EXISTS evolve_fixture (id TEXT PRIMARY KEY)"] }, { id: "20990102000000_note", statements: ["ALTER TABLE session_v2 ADD COLUMN evolve_note text"] }]\n`,
      )

      expect(yield* verification.verify({ id: mission.id, origin: "codemode" }).pipe(Effect.flip, Effect.map((error) => ("reason" in error ? error.reason : error._tag)))).toContain("only the person")
      yield* verification.verify({ id: mission.id, origin: "trusted_ui" })
      const report = (yield* until(verification.report(mission.id).pipe(Effect.orDie), (value) => value !== undefined && value.status !== "running"))!
      const by = new Map(report.checks.map((check) => [check.category, check]))
      const summary = report.checks.map((check) => `${check.category}:${check.status}`).join(" ")
      // Every check ran against this exact tree and recorded its commands.
      expect(report.tree).toMatch(/^[0-9a-f]{40}$/)
      expect(report.fresh).toBe(true)
      expect(report.environment.bun).toBe(Bun.version)
      expect(by.get("build")?.status).toBe("passed")
      expect(by.get("typecheck")?.status).toBe("passed")
      expect(by.get("tests")).toMatchObject({ status: "passed" })
      expect(by.get("tests")!.evidence[0]).toMatchObject({ command: "bun run test", exit: 0, commit: report.commit })
      // The dependent package's suite ran as regression.
      expect(by.get("regression")?.status).toBe("passed")
      expect(by.get("regression")!.evidence[0]!.cwd).toBe(path.join(source, "packages", "app"))
      expect(by.get("terminal")?.status, summary).toBe(Bun.which("script") ? "passed" : "skipped")
      expect(by.get("protocol")?.status).toBe("passed")
      expect(by.get("protected_roots")?.status).toBe("passed")
      // The test runner here is not a sandbox: the probe proves it, and the evidence is cleaned up.
      expect(by.get("sandbox")?.status).toBe("failed")
      expect(fs.readdirSync(fixture.repo).some((name) => name.startsWith(".evolve-sandbox-probe"))).toBe(false)
      // The rehearsal applied the candidate's new migration to a copy of the stable database; sessions preserved.
      expect(by.get("migration"), JSON.stringify(by.get("migration"))).toMatchObject({ status: "passed" })
      expect(by.get("migration")!.details).toContain("applied 20990102000000_note")
      expect(by.get("migration")!.evidence[0]!.output).toBe("")
      expect(by.get("sessions")?.status).toBe("passed")
      expect(fs.readdirSync(mission.candidate!.tmp).some((name) => name.startsWith("rehearsal-"))).toBe(false)
      expect(fs.readdirSync(path.join(mission.candidate!.root, "engine")).some((name) => /^(rehearsal|mutation|index)-/.test(name))).toBe(false)
      expect(by.get("performance")?.status).not.toBe("skipped")
      expect(by.get("test_integrity")?.status).toBe("passed")
      expect(by.get("mutation")).toMatchObject({ status: "passed", summary: "1 of 1 mutant(s) killed by the tests" })
      expect(fs.readFileSync(path.join(source, "packages", "core", "src", "orchestration", "spine.ts"), "utf8")).toBe("export const spine = 1\nexport const resumable = true\n")
      for (const kind of ["acceptance", "adversarial", "review"] as const) expect(by.get(kind)?.status).toBe("passed")
      expect(report.status).toBe("failed")

      // A change makes the report stale; weakened tests, a removed operation and failed examinations are found.
      write(path.join(source, "packages", "core", "test", "spine.test.ts"), `import { expect, test } from "bun:test"\ntest.skip("spine", () => {\n  expect(1).toBe(1)\n})\n`)
      write(path.join(source, "packages", "protocol", "openapi.json"), JSON.stringify({ paths: { "/a": { get: {} } } }))
      expect((yield* verification.report(mission.id))?.fresh).toBe(false)
      reviews = { acceptance: "FAIL: runs are lost", adversarial: "FAIL: a double timeout breaks it", review: "FINDING: the spine ignores the timeout" }
      yield* verification.verify({ id: mission.id, origin: "trusted_ui" })
      const second = (yield* until(verification.report(mission.id).pipe(Effect.orDie), (value) => value !== undefined && value.tree !== report.tree && value.status !== "running"))!
      const again = new Map(second.checks.map((check) => [check.category, check]))
      expect(again.get("test_integrity")?.details).toEqual(["1 assertion(s) removed from packages/core/test/spine.test.ts", "1 new skipped, conditional, todo or focused test(s) in packages/core/test/spine.test.ts"])
      expect(again.get("protocol")).toMatchObject({ status: "failed", details: ["removed POST /b"] })
      expect(again.get("acceptance")?.details[0]).toBe("FAIL: runs are lost")
      expect(again.get("review")?.details[0]).toBe("FINDING: the spine ignores the timeout")
      expect(second.fresh).toBe(true)
      yield* missions.cancel({ id: mission.id })
    }),
  )
})
