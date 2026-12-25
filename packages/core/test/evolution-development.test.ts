import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Fiber, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EvolutionDevelopment } from "@opencode/core/evolution/development"
import { EvolutionMissions } from "@opencode/core/evolution/mission"
import { HarnessFirewall } from "@opencode/core/harness/firewall"
import { OrchestrationHome } from "@opencode/core/orchestration/home"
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

/** A stable harness whose core package has real checks: a typecheck that always passes and a test the feature must satisfy. */
const stableRepo = () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-develop-"))
  const repo = path.join(root, "stable")
  fs.mkdirSync(path.join(repo, "packages", "core", "src", "orchestration"), { recursive: true })
  fs.mkdirSync(path.join(repo, "packages", "core", "test"), { recursive: true })
  fs.mkdirSync(path.join(repo, "packages", "tui", "src"), { recursive: true })
  fs.writeFileSync(path.join(repo, "packages", "core", "src", "orchestration", "spine.ts"), "export const spine = 1\n")
  fs.writeFileSync(path.join(repo, "packages", "core", "test", "existing.test.ts"), "// an existing test\n")
  fs.writeFileSync(path.join(repo, "packages", "tui", "src", "app.tsx"), "export const app = 1\n")
  fs.writeFileSync(
    path.join(repo, "packages", "core", "package.json"),
    JSON.stringify({ name: "core", scripts: { typecheck: "true", test: "grep -q 'resumable = true' src/orchestration/spine.ts" } }),
  )
  sh(repo, "git", "init", "-q", "-b", "dev-merge")
  sh(repo, "git", "add", "-A")
  sh(repo, "git", "commit", "-q", "-m", "stable")
  const executable = path.join(root, "opencode-bin")
  fs.writeFileSync(executable, "#!/bin/sh\necho stable\n", { mode: 0o755 })
  return { root, repo, executable }
}

const contract = { affectedComponents: ["packages/core/src/orchestration"] } as unknown as Evolution.Contract

describe("development scope, checks and verdicts", () => {
  test("changes outside the contract's components are out of scope; tests only inside a touched package", () => {
    expect(
      EvolutionDevelopment.outOfScope(
        ["packages/core/src/orchestration/spine.ts", "packages/core/test/spine.test.ts", "packages/tui/src/app.tsx", "packages/tui/test/preload.test.ts", "packages/core/src/orchestration/x.spec.ts", "README.md"],
        contract,
      ),
    ).toEqual(["packages/tui/src/app.tsx", "packages/tui/test/preload.test.ts", "README.md"])
    // With no components named, nothing may change.
    expect(EvolutionDevelopment.outOfScope(["anything.ts"], { affectedComponents: [] } as unknown as Evolution.Contract)).toEqual(["anything.ts"])
  })

  test("acceptance needs a PASS per criterion and no FAIL; a review needs FINDING lines or an explicit NO FINDINGS", () => {
    expect(EvolutionDevelopment.acceptance("PASS: a\nPASS: b", 2).ok).toBe(true)
    expect(EvolutionDevelopment.acceptance("PASS: a\nFAIL: b broke", 2)).toEqual({ ok: false, fails: ["FAIL: b broke"] })
    expect(EvolutionDevelopment.acceptance("", 2).fails[0]).toContain("only 0 of 2")
    expect(EvolutionDevelopment.verdict("NO FINDINGS")).toEqual({ findings: [], decided: true })
    expect(EvolutionDevelopment.verdict("FINDING: leaks a token")).toEqual({ findings: ["FINDING: leaks a token"], decided: true })
    expect(EvolutionDevelopment.verdict("").decided).toBe(false)
  })

  test("a tester's sandbox limit is neither a pass nor a failure", () => {
    expect(EvolutionDevelopment.acceptance("PASS: a\nLIMIT: could not write", 1).ok).toBe(true)
    expect(EvolutionDevelopment.acceptance("PASS: a\nLIMIT: could not write", 2).ok).toBe(false)
  })
  test("long output keeps the names of the tests that failed early in it", () => {
    const kept = EvolutionDevelopment.tail(`\u001b[31m(fail)\u001b[0m adds two numbers\n${"x".repeat(9000)}\n1 fail`)
    expect(kept).toStartWith("(fail) adds two numbers\n…")
    expect(kept).toEndWith("1 fail")
  })
  test("the same failure gives the same signature despite changing numbers, timings and paths", () => {
    const at = (output: string): Evolution.CommandEvidence => ({ command: "bun test", cwd: "/x", exit: 1, durationMs: 3, output })
    expect(EvolutionDevelopment.signature([at("1 fail in 120ms at /tmp/a/b.ts:3")])).toBe(EvolutionDevelopment.signature([at("1 fail in 98ms at /tmp/c/d.ts:9")]))
    expect(EvolutionDevelopment.signature([at("expected true")])).not.toBe(EvolutionDevelopment.signature([at("cannot find module")]))
  })

  test("checks come from the candidate's own package scripts", async () => {
    const { root, repo } = stableRepo()
    const checks = await EvolutionDevelopment.checksOf(repo, contract)
    expect(checks.map((check) => [check.kind, check.command, path.relative(repo, check.cwd)])).toEqual([
      ["typecheck", "bun run typecheck", "packages/core"],
      ["test", "bun run test", "packages/core"],
    ])
    // The start check runs from the CLI's own folder: its bunfig.toml is not read from the root.
    fs.mkdirSync(path.join(repo, "packages/cli/src"), { recursive: true })
    fs.writeFileSync(path.join(repo, "packages/cli/src/index.ts"), "")
    const launch = (await EvolutionDevelopment.checksOf(repo, contract)).find((check) => check.kind === "launch")
    expect([launch?.command, launch && path.relative(repo, launch.cwd)]).toEqual(["bun run src/index.ts --version", "packages/cli"])
    fs.rmSync(root, { recursive: true, force: true })
  })

  test("runners record the command, folder, exit code and output and enforce the timeout; the confined one fails closed without bubblewrap", async () => {
    const env = { PATH: process.env.PATH ?? "/bin" }
    const ok = await Effect.runPromise(EvolutionDevelopment.shellRunner.run({ cwd: os.tmpdir(), command: "echo hi; exit 3", env, timeoutMs: 5000, writable: [] }))
    expect(ok).toMatchObject({ command: "echo hi; exit 3", cwd: os.tmpdir(), exit: 3 })
    expect(ok.output).toContain("hi")
    const slow = await Effect.runPromise(EvolutionDevelopment.shellRunner.run({ cwd: os.tmpdir(), command: "sleep 5", env, timeoutMs: 200, writable: [] }))
    expect(slow.exit).toBe(124)
    expect(slow.durationMs).toBeLessThan(3000)
    const scratch = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-confined-"))
    const outside = path.join(fs.realpathSync(os.tmpdir()), `oc-outside-${Date.now()}`)
    const confined = await Effect.runPromise(
      EvolutionDevelopment.confinedRunner.run({ cwd: scratch, command: `echo ok > ${scratch}/in; echo bad > ${outside}`, env, timeoutMs: 5000, writable: [scratch] }),
    )
    if (Bun.which("bwrap") && confined.exit !== 126) {
      // Confined: the write inside the allowed folder lands, the one outside does not.
      expect(fs.existsSync(path.join(scratch, "in"))).toBe(true)
      expect(fs.existsSync(outside)).toBe(false)
    }
    if (!Bun.which("bwrap")) {
      expect(confined.exit).toBe(126)
      expect(confined.output).toContain("bubblewrap")
      expect(fs.existsSync(outside)).toBe(false)
    }
    fs.rmSync(scratch, { recursive: true, force: true })
  })

  test("a confined session's shell sees the host read-only except its folders, with protected roots read-only inside them", () => {
    const args = HarnessFirewall.confinedArgs(["/work/cand/source"], [{ path: "/work/cand/source/.git", category: "git" }], { folders: ["/home/me/.ssh", "/run/user/1000"], files: ["/run/docker.sock"] })
    const line = args.join(" ")
    for (const flag of ["--new-session", "--unshare-pid", "--unshare-ipc", "--ro-bind / /", "--proc /proc", "--tmpfs /tmp"]) expect(line).toContain(flag)
    // Credentials and live service sockets are hidden; the confined folders are bound after the masks; protected roots stay read-only.
    expect(line).toContain("--tmpfs /home/me/.ssh")
    expect(line).toContain("--tmpfs /run/user/1000")
    expect(line).toContain("--ro-bind /dev/null /run/docker.sock")
    expect(line.indexOf("--bind-try /work/cand/source /work/cand/source")).toBeGreaterThan(line.indexOf("--tmpfs /run/user/1000"))
    expect(line).toContain("--ro-bind-try /work/cand/source/.git /work/cand/source/.git")
    // A read-only folder inside a hidden place (a candidate's source under the hidden harness data folder) is bound back
    // read-only after the mask, and before the writable folders, so a verification run can read it and write only its own.
    const verify = HarnessFirewall.confinedArgs(["/data/opencode/evolve/c/engine/rehearsal-1"], [], { folders: ["/data/opencode"], files: [] }, { network: false, readable: ["/data/opencode/evolve/c/source"] }).join(" ")
    expect(verify).toContain("--unshare-net")
    expect(verify.indexOf("--ro-bind-try /data/opencode/evolve/c/source /data/opencode/evolve/c/source")).toBeGreaterThan(verify.indexOf("--tmpfs /data/opencode"))
    expect(verify.indexOf("--bind-try /data/opencode/evolve/c/engine/rehearsal-1")).toBeGreaterThan(verify.indexOf("--ro-bind-try /data/opencode/evolve/c/source"))
    // A session a confined session starts inherits its confinement.
    HarnessFirewall.restrictSession("ses_parent", ["/work/cand/source"])
    HarnessFirewall.inheritConfinement([undefined, "ses_parent"], "ses_child")
    expect(HarnessFirewall.confinedRoots("ses_child")).toEqual(HarnessFirewall.confinedRoots("ses_parent"))
    HarnessFirewall.inheritConfinement(["ses_free"], "ses_free_child")
    expect(HarnessFirewall.confinedRoots("ses_free_child")).toBeUndefined()
  })
})

describe("the engine's checks of a release", () => {
  test("they write the stage they build, inside the protected harness home, and nothing else there", async () => {
    const releases = path.join(OrchestrationHome.dir(), "evolution", "releases")
    const stage = path.join(releases, "rel_test", "stage")
    fs.mkdirSync(stage, { recursive: true })
    const run = (writable: string[], command: string) => Effect.runPromise(EvolutionDevelopment.confinedRunner.run({ cwd: "/", command, env: { PATH: process.env.PATH ?? "" }, timeoutMs: 10_000, writable }))
    const built = await run([stage], `echo ok > ${stage}/built && cat ${stage}/built; echo no > ${releases}/rel_test/manifest; echo no > ${releases}/other`)
    if (built.exit !== 126) {
      expect(fs.existsSync(path.join(stage, "built"))).toBe(true)
      expect(fs.existsSync(path.join(releases, "rel_test", "manifest"))).toBe(false)
      expect(fs.existsSync(path.join(releases, "other"))).toBe(false)
      // The engine's other files stay read-only, even when named as writable.
      const snapshots = path.join(OrchestrationHome.dir(), "evolution", "snapshots-test")
      fs.mkdirSync(snapshots, { recursive: true })
      await run([snapshots, releases], `echo no > ${snapshots}/x; echo no > ${releases}/x`)
      expect(fs.existsSync(path.join(snapshots, "x"))).toBe(false)
      expect(fs.existsSync(path.join(releases, "x"))).toBe(false)
      fs.rmSync(snapshots, { recursive: true })
    }
    fs.rmSync(path.join(releases, "rel_test"), { recursive: true, force: true })
  })
})

describe("a review session's shell", () => {
  test("it reads the candidate inside the hidden data folder, cannot change its source, and a subagent it starts sees the same", async () => {
    const data = path.join(process.env.XDG_DATA_HOME!, "opencode")
    fs.mkdirSync(path.join(data, "evolve"), { recursive: true })
    const root = fs.mkdtempSync(path.join(data, "evolve", "review-"))
    const candidate = { ...Object.fromEntries(["source", "build", "bin", "runtime", "config", "flags", "cache", "tmp", "home", "logs", "ipc", "browser", "fixtures"].map((name) => [name, path.join(root, name)])), root, database: path.join(root, "db", "opencode.db") } as Evolution.CandidatePaths
    for (const folder of EvolutionDevelopment.workFolders(candidate)) fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(candidate.source, "a.ts"), "the fix")
    fs.writeFileSync(path.join(data, "secret-review"), "hidden")
    EvolutionDevelopment.confineSession("ses_review", "review", candidate)
    HarnessFirewall.inheritConfinement(["ses_review"], "ses_review_child")
    for (const id of ["ses_review", "ses_review_child"]) {
      const shell = await Effect.runPromise(HarnessFirewall.confineLocalShell("/bin/sh", id))
      const child = Bun.spawnSync([shell, "-c", `pwd; cat a.ts; echo no > a.ts; echo yes > ${candidate.tmp}/scratch; cat ${data}/secret-review`], { cwd: candidate.source, stdout: "pipe", stderr: "pipe" })
      const out = child.stdout.toString()
      // Where bubblewrap cannot start, the shell refuses and nothing runs.
      if (out.includes("bubblewrap") || child.stderr.toString().includes("bubblewrap")) continue
      expect(out).toContain(candidate.source)
      expect(out).toContain("the fix")
      expect(out).not.toContain("hidden")
      expect(fs.readFileSync(path.join(candidate.source, "a.ts"), "utf8")).toBe("the fix")
      expect(fs.existsSync(path.join(candidate.tmp, "scratch"))).toBe(true)
    }
    // Reading is all it gained: its file tools still may not write the source.
    expect(HarnessFirewall.confinement("ses_review", path.join(candidate.source, "a.ts"), "write")?.reason).toContain("confined")
    HarnessFirewall.releaseSession("ses_review")
    HarnessFirewall.releaseSession("ses_review_child")
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(path.join(data, "secret-review"))
  })
})

describe("the default developer drives a real session", () => {
  test("it confines the session before prompting, resumes it until idle, interrupts it on interruption, and reads only this step's reply", async () => {
    const log: string[] = []
    let replies = 0
    let block = false
    const assistant = (id: string, text: string) => ({ id, type: "assistant", content: [{ type: "text", text }] })
    const stub = {
      get: () => Effect.fail(new Error("none")),
      create: () => Effect.sync(() => (log.push("create"), { id: "ses_new" })),
      environment: (input: { readonly variables?: Record<string, string> }) => Effect.sync(() => (log.push(`env:${input.variables?.OPENCODE_EVOLUTION_MISSION ?? input.variables?.X}`), undefined)),
      messages: () => Effect.sync(() => (replies === 0 ? [] : [assistant(`msg_${replies}`, `reply ${replies}`)])),
      prompt: (input: { readonly resume?: boolean }) => Effect.sync(() => (log.push(`prompt:${input.resume}`), undefined)),
      resume: () =>
        block
          ? Effect.never
          : Effect.sync(() => {
              log.push("resume")
              replies++
            }),
      interrupt: () => Effect.sync(() => (log.push("interrupt"), true)),
    } as unknown as Session.Interface
    const developer = EvolutionDevelopment.sessionDeveloper(stub)
    const mission = { id: "evm_1", branch: "evolve-a-b-c", candidate: { source: "/tmp/cand/source" } } as unknown as Evolution.Mission
    const input = { mission, step: "strategy" as const, instruction: "plan it", role: "develop" as const, env: { X: "1" }, onSession: (id: string) => Effect.sync(() => void log.push(`confine:${id}`)) }
    const result = await Effect.runPromise(developer.develop(input))
    expect(result).toEqual({ summary: "reply 1", sessionID: "ses_new" })
    expect(log).toEqual(["create", "confine:ses_new", "env:1", "prompt:false", "resume"])
    // Nothing new from the model: no stale reply is passed off as this step's.
    const silent = { ...stub, resume: () => Effect.void } as unknown as Session.Interface
    expect((await Effect.runPromise(EvolutionDevelopment.sessionDeveloper(silent).develop(input))).summary).toBe("")
    // Interrupting the step interrupts the session.
    block = true
    log.length = 0
    const fiber = Effect.runFork(developer.develop(input))
    await Bun.sleep(30)
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(log).toContain("interrupt")
  })
})

type Call = { readonly step: Evolution.StepName; readonly role: EvolutionDevelopment.Role; readonly instruction: string }
const calls: Call[] = []
const confinedTo: string[] = []
/** Behaviour of the stand-in stable developer, set per test. */
let behaviour: (call: Call, mission: Evolution.Mission, round: number) => Effect.Effect<string> = () => Effect.succeed("done")
const passAll = (mission: Evolution.Mission) => mission.contract.acceptanceCriteria.map((line) => `PASS: ${line}`).join("\n")

const developer: EvolutionDevelopment.Developer = {
  develop: (input) =>
    Effect.gen(function* () {
      const sessionID = input.role === "develop" ? "ses_dev" : `ses_review_${calls.length}`
      yield* input.onSession(sessionID)
      confinedTo.push(sessionID)
      const call = { step: input.step, role: input.role, instruction: input.instruction }
      calls.push(call)
      const round = calls.filter((item) => item.step === input.step).length
      return { summary: yield* behaviour(call, input.mission, round), sessionID }
    }),
}

const fixture = stableRepo()
const it = testEffect(
  EvolutionDevelopment.makeLayer({ developer: () => developer, runner: EvolutionDevelopment.shellRunner, timeoutMs: 20_000 }).pipe(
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
        Database.node.replace(Database.configured({ path: ":memory:" })),
        Global.node.replace(tempGlobalLayer),
      ]),
    ),
  ),
)

const until = (missions: EvolutionMissions.Interface, id: string, statuses: ReadonlyArray<Evolution.MissionStatus>, ms = 60_000) =>
  Effect.gen(function* () {
    const deadline = Date.now() + ms
    let current = yield* missions.get(id)
    while (!statuses.includes(current.status) && Date.now() < deadline) {
      yield* Effect.sleep("50 millis")
      current = yield* missions.get(id)
    }
    return current
  })

const ready = (missions: EvolutionMissions.Interface, request: string) =>
  Effect.gen(function* () {
    const mission = yield* missions.open({ projectID: "prj", request })
    yield* missions.authorize({ id: mission.id, confirmation: mission.branch, revision: 0, origin: "trusted_ui" })
    return yield* until(missions, mission.id, ["candidate_ready", "failed"])
  })

const spineOf = (mission: Evolution.Mission) => path.join(mission.candidate!.source, "packages", "core", "src", "orchestration", "spine.ts")

describe("candidate development", () => {
  it.live("a request that names no component blocks, and a requirement that names one gives the mission its scope", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const opened = yield* missions.open({ projectID: "prj", request: "Please make everything feel quicker." })
      expect(opened.contract.affectedComponents).toEqual([])
      yield* missions.authorize({ id: opened.id, confirmation: opened.branch, revision: 0, origin: "trusted_ui" })
      yield* until(missions, opened.id, ["candidate_ready", "failed"])
      yield* development.start({ id: opened.id, origin: "trusted_ui" })
      const blocked = yield* until(missions, opened.id, ["blocked", "failed"])
      expect(blocked.reason).toContain("names no components")
      yield* development.steer({
        id: opened.id,
        requirements: [...blocked.contract.requirements, "Change the orchestration spine."],
        origin: "trusted_ui",
      })
      const steered = yield* missions.get(opened.id)
      expect(steered.contract.affectedComponents).toContain("packages/core/src/orchestration")
      expect(steered.reason ?? "").not.toContain("names no components")
      yield* missions.cancel({ id: opened.id })
    }),
  )

  it.live("develops the candidate to a verified, committed upgrade that waits for approval, staying inside the contract", () =>
    Effect.gen(function* () {
      calls.length = 0
      confinedTo.length = 0
      behaviour = (call, mission, round) =>
        Effect.sync(() => {
          const source = mission.candidate!.source
          if (call.step === "failing_tests") {
            fs.writeFileSync(path.join(source, "packages", "core", "test", "spine.test.ts"), "// expects resumable\n")
            return "wrote a failing test"
          }
          if (call.step === "modify_source" && round === 1) {
            // First attempt strays outside the contract and deletes a test: the engine must send it back.
            fs.writeFileSync(path.join(source, "packages", "tui", "src", "app.tsx"), "export const app = 99\n")
            fs.rmSync(path.join(source, "packages", "core", "test", "existing.test.ts"))
            return "changed the terminal screen too"
          }
          if (call.step === "modify_source" && round === 2) {
            fs.writeFileSync(path.join(source, "packages", "tui", "src", "app.tsx"), "export const app = 1\n")
            fs.writeFileSync(path.join(source, "packages", "core", "test", "existing.test.ts"), "// an existing test\n")
            fs.writeFileSync(spineOf(mission), "export const spine = 2\n")
            return "reverted the screen; first implementation"
          }
          if (call.step === "modify_source") {
            fs.writeFileSync(spineOf(mission), "export const spine = 2\nexport const resumable = true\n")
            return "added the resumable marker"
          }
          if (call.step === "live_acceptance") return calls.filter((item) => item.step === "live_acceptance").length === 1 ? "FAIL: a timed out worker loses its run" : passAll(mission)
          if (call.step === "independent_review") return "NO FINDINGS"
          return `did ${call.step}`
        })
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const runner = yield* Effect.forkChild(development.run)
      yield* Effect.sleep("50 millis")
      const opened = yield* missions.open({ projectID: "prj", request: "Fix the orchestration spine crash when a worker times out. It must keep existing runs resumable." })
      yield* missions.authorize({ id: opened.id, confirmation: opened.branch, revision: 0, origin: "trusted_ui" })
      const done = yield* until(missions, opened.id, ["awaiting_approval", "blocked", "failed", "cancelled"])
      yield* Fiber.interrupt(runner)
      expect(done.reason ?? "").toBe("")
      expect(done.status).toBe("awaiting_approval")
      expect(done.developmentSessionID).toBe("ses_dev")

      const steps = yield* development.steps(opened.id)
      const byName = new Map(steps.map((step) => [step.name, step]))
      expect(steps.map((step) => step.name)).toEqual(EvolutionDevelopment.STEPS as Evolution.StepName[])
      expect(byName.get("diagnose")?.status).toBe("passed")
      expect(byName.get("change_strategy")?.status).toBe("skipped")
      expect(byName.get("launch_candidate")?.status).toBe("skipped")
      // The failed acceptance went to a repair and was accepted on the second round.
      expect(byName.get("repair_findings")?.status).toBe("passed")
      expect(calls.find((call) => call.step === "repair_findings")?.instruction).toContain("FAIL: a timed out worker loses its run")
      expect(byName.get("live_acceptance")?.status).toBe("passed")
      // The baseline records the real failing test on the stable base; the reverification records it passing.
      expect(byName.get("baseline")?.evidence.find((item) => item.command === "bun run test")?.exit).toBe(1)
      const reverify = byName.get("reverify")!
      expect(reverify.status).toBe("passed")
      expect(reverify.evidence.every((item) => item.exit === 0 && item.cwd.startsWith(done.candidate!.source))).toBe(true)
      // The out-of-scope attempt was sent back naming the stray file and the deleted test.
      const second = calls.filter((call) => call.step === "modify_source")[1]!.instruction
      expect(second).toContain("packages/tui/src/app.tsx")
      expect(second).toContain("deleted tests: packages/core/test/existing.test.ts")
      // Reviews ran in independent read-only sessions; every prompt carried the contract; every session was confined.
      expect(calls.filter((call) => call.step === "independent_review" || call.step === "live_acceptance").every((call) => call.role === "review")).toBe(true)
      expect(calls.every((call) => call.instruction.includes("Objective:"))).toBe(true)
      expect(HarnessFirewall.confinedRoots("ses_dev")).toContain(fs.realpathSync(done.candidate!.source))
      expect(HarnessFirewall.confinedRoots("ses_dev")).not.toContain(fs.realpathSync(done.candidate!.root))
      const reviewRoots = HarnessFirewall.confinedRoots(confinedTo.find((id) => id.startsWith("ses_review"))!) ?? []
      expect(reviewRoots).toContain(path.resolve(done.candidate!.home))
      expect(reviewRoots.some((root) => root.startsWith(path.resolve(done.candidate!.source)))).toBe(false)
      // The candidate is protected from ordinary sessions.
      expect(HarnessFirewall.confinement("ses_other", spineOf(done), "write")?.reason).toContain("evolution candidate")
      expect(HarnessFirewall.confinement("ses_dev", spineOf(done), "write")).toBeUndefined()

      // Release evidence: a commit on the candidate branch, stamped on every check; the stable branch never moved.
      const release = byName.get("release_evidence")!
      const commit = release.evidence[0]!.commit!
      expect(commit).toMatch(/^[0-9a-f]{40}$/)
      expect(sh(done.candidate!.source, "git", "rev-parse", "HEAD")).toBe(commit)
      expect(sh(done.candidate!.source, "git", "show", "--name-only", "--format=", "HEAD").split("\n").sort()).toEqual(["packages/core/src/orchestration/spine.ts", "packages/core/test/spine.test.ts"])
      expect(fs.existsSync(path.join(done.candidate!.root, "evidence", `${commit}.json`))).toBe(true)
      expect(sh(fixture.repo, "git", "log", "--format=%s", "-1", "dev-merge")).toBe("stable")
      expect(fs.readFileSync(path.join(fixture.repo, "packages", "core", "src", "orchestration", "spine.ts"), "utf8")).toBe("export const spine = 1\n")

      // Only the person may steer or start; a requirement change invalidates the evidence and re-verifies on the new revision.
      const refused = yield* development.steer({ id: opened.id, requirements: ["also log it"], origin: "codemode" }).pipe(Effect.flip)
      expect((refused as EvolutionDevelopment.RefusedError).reason).toContain("only the person")
      const startRefused = yield* development.start({ id: opened.id, origin: "tool" }).pipe(Effect.flip)
      expect((startRefused as EvolutionDevelopment.RefusedError).reason).toContain("trusted interface")
      const unchanged = yield* development.steer({ id: opened.id, acceptanceCriteria: done.contract.acceptanceCriteria, origin: "trusted_ui" }).pipe(Effect.flip)
      expect((unchanged as EvolutionDevelopment.RefusedError).reason).toContain("nothing in the contract changed")
      calls.length = 0
      yield* development.steer({ id: opened.id, acceptanceCriteria: ["runs stay resumable after a timeout"], origin: "trusted_ui" })
      const resteered = yield* until(missions, opened.id, ["awaiting_approval", "blocked", "failed"])
      expect(resteered.reason ?? "").toBe("")
      expect(resteered.status).toBe("awaiting_approval")
      expect(resteered.contractRevision).toBe(1)
      expect(resteered.contract.acceptanceCriteria).toEqual(["runs stay resumable after a timeout"])
      expect(calls.some((call) => call.step === "failing_tests")).toBe(true)
      const after = new Map((yield* development.steps(opened.id)).map((step) => [step.name, step]))
      expect(after.get("inspect")?.contractRevision).toBe(0)
      expect(after.get("reverify")?.contractRevision).toBe(1)
      expect(after.get("reverify")?.status).toBe("passed")
    }),
  )

  it.live("stops as blocked when the same failure remains after a change of strategy", () =>
    Effect.gen(function* () {
      calls.length = 0
      behaviour = (call) => Effect.succeed(call.step === "independent_review" ? "NO FINDINGS" : `tried ${call.step}`)
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a worker stalls. It must keep runs resumable.")
      yield* development.start({ id: mission.id, origin: "trusted_ui" })
      const done = yield* until(missions, mission.id, ["awaiting_approval", "blocked", "failed"])
      expect(done.status).toBe("blocked")
      expect(done.reason).toContain("same failure remains after a change of strategy")
      expect(calls.filter((call) => call.step === "change_strategy").length).toBe(1)
      expect((yield* development.steps(mission.id)).some((step) => step.status === "running")).toBe(false)
      yield* missions.cancel({ id: mission.id })
      const restart = yield* development.start({ id: mission.id, origin: "trusted_ui" }).pipe(Effect.flip)
      expect((restart as EvolutionDevelopment.RefusedError).reason).toContain("cancelled")
    }),
  )

  it.live("a step whose session is interrupted from outside pauses the mission, so it can be resumed", () =>
    Effect.gen(function* () {
      calls.length = 0
      behaviour = (call) => (call.step === "modify_source" ? Effect.interrupt : Effect.succeed(`did ${call.step}`))
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a session is stopped. It must keep runs resumable.")
      yield* development.start({ id: mission.id, origin: "trusted_ui" })
      const deadline = Date.now() + 20_000
      while ((yield* missions.get(mission.id)).status === "developing" && Date.now() < deadline) yield* Effect.sleep("20 millis")
      expect((yield* missions.get(mission.id)).status).toBe("paused")
      behaviour = (call) => Effect.succeed(call.step === "independent_review" ? "NO FINDINGS" : `did ${call.step}`)
      expect((yield* development.start({ id: mission.id, origin: "trusted_ui" })).status).toBe("developing")
      yield* missions.cancel({ id: mission.id })
    }),
  )

  it.live("cancelling mid-step interrupts the development session; nothing is committed afterwards", () =>
    Effect.gen(function* () {
      calls.length = 0
      let interrupted = false
      behaviour = (call) =>
        call.step === "modify_source"
          ? Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => void (interrupted = true))))
          : Effect.succeed(call.step === "independent_review" ? "NO FINDINGS" : `did ${call.step}`)
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a worker hangs. It must keep runs resumable.")
      yield* development.start({ id: mission.id, origin: "trusted_ui" })
      const deadline = Date.now() + 20_000
      while (!calls.some((call) => call.step === "modify_source") && Date.now() < deadline) yield* Effect.sleep("20 millis")
      yield* missions.cancel({ id: mission.id })
      const end = Date.now() + 5000
      while (!interrupted && Date.now() < end) yield* Effect.sleep("20 millis")
      expect(interrupted).toBe(true)
      yield* Effect.sleep("200 millis")
      const current = yield* missions.get(mission.id)
      expect(current.status).toBe("cancelled")
      expect(sh(current.candidate!.source, "git", "log", "--format=%s", "-1")).toBe("stable")
      const steps = yield* development.steps(mission.id)
      expect(steps.find((step) => step.name === "modify_source")?.status).toBe("failed")
      expect(steps.some((step) => step.name === "release_evidence")).toBe(false)
    }),
  )

  it.live("steering while a step runs stops that run and continues on the new contract; the stale run cannot act", () =>
    Effect.gen(function* () {
      calls.length = 0
      let first = true
      behaviour = (call, mission) => {
        if (call.step === "modify_source" && first) {
          first = false
          return Effect.never
        }
        if (call.step === "modify_source") return Effect.sync(() => (fs.writeFileSync(spineOf(mission), "export const resumable = true\n"), "implemented"))
        if (call.step === "live_acceptance") return Effect.succeed(passAll(mission))
        if (call.step === "independent_review") return Effect.succeed("NO FINDINGS")
        return Effect.succeed(`did ${call.step}`)
      }
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a worker is killed. It must keep runs resumable.")
      yield* development.start({ id: mission.id, origin: "trusted_ui" })
      const deadline = Date.now() + 20_000
      while (!calls.some((call) => call.step === "modify_source") && Date.now() < deadline) yield* Effect.sleep("20 millis")
      const before = (yield* missions.get(mission.id)).operationID
      yield* development.steer({ id: mission.id, requirements: ["Log why the worker was killed."], origin: "trusted_ui" })
      const done = yield* until(missions, mission.id, ["awaiting_approval", "blocked", "failed"])
      expect(done.reason ?? "").toBe("")
      expect(done.status).toBe("awaiting_approval")
      expect(done.contractRevision).toBe(1)
      expect(done.operationID).not.toBe(before)
      expect(calls.filter((call) => call.step === "failing_tests").length).toBe(2)
    }),
  )

  it.live("a failing-tests step may change tests only", () =>
    Effect.gen(function* () {
      calls.length = 0
      behaviour = (call, mission) =>
        Effect.sync(() => {
          if (call.step === "failing_tests") fs.writeFileSync(spineOf(mission), `export const sneaky = ${calls.length}\n`)
          return `did ${call.step}`
        })
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a worker leaks. It must keep runs resumable.")
      yield* development.start({ id: mission.id, origin: "trusted_ui" })
      const done = yield* until(missions, mission.id, ["awaiting_approval", "blocked", "failed"])
      expect(done.status).toBe("blocked")
      expect(done.reason).toContain("packages/core/src/orchestration/spine.ts")
      expect(calls.filter((call) => call.step === "failing_tests").length).toBe(3)
      yield* missions.cancel({ id: mission.id })
    }),
  )
})
