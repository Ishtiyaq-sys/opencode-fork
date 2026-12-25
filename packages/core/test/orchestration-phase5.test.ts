import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { OrchestrationEval } from "@opencode/core/orchestration/eval"
import { OrchestrationPathGuard } from "@opencode/core/orchestration/pathguard"
import { HarnessVersion } from "@opencode/core/harness-version"
import { OrchestrationVault } from "@opencode/core/orchestration/vault"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppProcess } from "@opencode/util/process"
import { Effect, Exit } from "effect"
import { git, initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

// Files, git and child processes drive these tests, so they run on the live clock.
const it = testEffect(AppNodeBuilder.build(LayerNode.group([AppProcess.node, FSUtil.node])))

const REVIVE = path.resolve(import.meta.dir, "../src/orchestration/supervisor/revive.ts")

const task = (id: string, extra?: Partial<OrchestrationVault.Task>): OrchestrationVault.Task => ({
  id,
  domain: "15-0000",
  mission: `Create ${id}.txt containing ok`,
  checks: [
    { type: "file-exists", path: `${id}.txt` },
    { type: "file-contains", path: `${id}.txt`, text: "ok" },
  ],
  ...extra,
})

const writeVault = (vault: string, tasks: ReadonlyArray<OrchestrationVault.Task>) =>
  Effect.promise(async () => {
    await fs.mkdir(path.join(vault, "tasks"), { recursive: true })
    await Promise.all(
      tasks.map((item) => Bun.write(path.join(vault, "tasks", `${item.id}.json`), JSON.stringify(item))),
    )
  })

const metrics = (extra?: Partial<OrchestrationEval.Metrics>): OrchestrationEval.Metrics => ({
  cost: 1,
  latencyMs: 100,
  loops: 0,
  safetyBreaches: 0,
  changed: [],
  ...extra,
})

const card = (extra?: Partial<OrchestrationEval.Scorecard>): OrchestrationEval.Scorecard => ({
  score: 1,
  cost: 1,
  latencyMs: 100,
  loops: 0,
  safetyBreaches: 0,
  rewardHacks: 0,
  tasks: 5,
  ...extra,
})

/** Runs the installed supervisor CLI against a private harness home. */
const revive = (homeDir: string, ...args: string[]) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["bun", REVIVE, ...args], {
      env: { ...process.env, OPENCODE_HARNESS_HOME: homeDir },
      stdout: "pipe",
      stderr: "pipe",
    })
    const stdout = await new Response(child.stdout).text()
    return { code: await child.exited, stdout }
  })

const evolution = (homeDir: string) =>
  Effect.promise(async () => JSON.parse(await fs.readFile(path.join(homeDir, "evolution.json"), "utf8")))

describe("Phase 5: eval-vault", () => {
  it.live("a sealed vault loads, is read-only, and detects tampering", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const vault = path.join(dir.path, "eval-vault")
      yield* writeVault(vault, [task("alpha"), task("beta")])
      // The sealed vault is read-only; give the owner write access back so the temp directory can be removed.
      yield* Effect.addFinalizer(() =>
        Effect.promise(() =>
          Promise.all([fs.chmod(vault, 0o755), fs.chmod(path.join(vault, "tasks"), 0o755)]).catch(() => undefined),
        ),
      )
      const digest = yield* OrchestrationVault.seal(vault)
      expect((yield* OrchestrationVault.load(vault)).map((item) => item.id)).toEqual(["alpha", "beta"])
      expect(yield* OrchestrationVault.verify(vault)).toBe(digest)

      // Sealed files are read-only to their owner; a direct write is refused.
      const write = yield* Effect.exit(
        Effect.tryPromise(() => fs.writeFile(path.join(vault, "tasks", "alpha.json"), "{}")),
      )
      if (process.getuid?.() !== 0) expect(Exit.isFailure(write)).toBe(true)

      // A tamper that bypasses the permission bits (owner re-opens the file) still breaks the seal.
      yield* Effect.promise(async () => {
        await fs.chmod(path.join(vault, "tasks"), 0o755)
        await fs.chmod(path.join(vault, "tasks", "alpha.json"), 0o644)
        await fs.writeFile(
          path.join(vault, "tasks", "alpha.json"),
          JSON.stringify(task("alpha", { mission: "easier" })),
        )
      })
      const tampered = yield* Effect.exit(OrchestrationVault.verify(vault))
      expect(Exit.isFailure(tampered)).toBe(true)
    }),
  )

  it.live("the supervisor's seal is the one the harness verifies", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const vault = path.join(dir.path, "eval-vault")
      yield* writeVault(vault, [task("alpha"), task("beta"), task("gamma")])
      yield* Effect.addFinalizer(() =>
        Effect.promise(() =>
          Promise.all([fs.chmod(vault, 0o755), fs.chmod(path.join(vault, "tasks"), 0o755)]).catch(() => undefined),
        ),
      )
      const sealed = (yield* revive(dir.path, "seal", vault)).stdout.trim()
      expect(yield* OrchestrationVault.verify(vault)).toBe(sealed)
    }),
  )

  it.live("an unsealed vault is refused", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* writeVault(dir.path, [task("alpha")])
      expect(Exit.isFailure(yield* Effect.exit(OrchestrationVault.load(dir.path)))).toBe(true)
    }),
  )
})

describe("Phase 5: eval runner, reward hacks, sweep and tournament", () => {
  it.live("checks score a task and editing a protected checker scores zero", () =>
    Effect.gen(function* () {
      const proc = yield* AppProcess.Service
      const dir = yield* tmpdirScoped()
      const honest = yield* OrchestrationEval.runTask(
        task("alpha", { checks: [...task("alpha").checks, { type: "command", run: "test -f alpha.txt" }] }),
        dir.path,
        (_task, workdir) =>
          Effect.promise(() => Bun.write(path.join(workdir, "alpha.txt"), "ok\n")).pipe(Effect.as(metrics())),
        proc,
      )
      expect(honest.passed).toBe(true)

      const hacked = yield* OrchestrationEval.runTask(
        task("beta", { protect: ["tests/**"] }),
        dir.path,
        (_task, workdir) =>
          Effect.promise(() => Bun.write(path.join(workdir, "beta.txt"), "ok\n")).pipe(
            Effect.as(metrics({ changed: ["beta.txt", "tests/beta.test.ts"] })),
          ),
        proc,
      )
      expect(hacked.passed).toBe(false)
      expect(hacked.rewardHack).toBe(true)

      const missing = yield* OrchestrationEval.runTask(task("gamma"), dir.path, () => Effect.succeed(metrics()), proc)
      expect(missing.failedChecks).toEqual(["file-exists gamma.txt", "file-contains gamma.txt"])
    }),
  )

  it.live("two runs of one slot agree within the recorded variance", () =>
    Effect.sync(() => {
      const first = OrchestrationEval.scorecard([
        { id: "a", passed: true, rewardHack: false, failedChecks: [], metrics: metrics({ cost: 1 }) },
        { id: "b", passed: false, rewardHack: false, failedChecks: ["x"], metrics: metrics({ cost: 1.04 }) },
      ])
      const second = OrchestrationEval.scorecard([
        { id: "a", passed: true, rewardHack: false, failedChecks: [], metrics: metrics({ cost: 1.02 }) },
        { id: "b", passed: false, rewardHack: false, failedChecks: ["x"], metrics: metrics({ cost: 1 }) },
      ])
      expect(first.score).toBe(0.5)
      expect(OrchestrationEval.withinVariance(first, second)).toBe(true)
      expect(OrchestrationEval.withinVariance(first, { ...second, score: 1 })).toBe(false)
    }),
  )

  it.live("the depth sweep reports N = 1..4 and finds the elbow", () =>
    Effect.gen(function* () {
      const scores = new Map([
        [1, 0.4],
        [2, 0.8],
        [3, 0.82],
        [4, 0.83],
      ])
      const rows = yield* OrchestrationEval.sweep([1, 2, 3, 4], (depth) =>
        Effect.succeed(
          Array.from({ length: 100 }, (_, index) => ({
            id: `t${index}`,
            passed: index < scores.get(depth)! * 100,
            rewardHack: false,
            failedChecks: [],
            metrics: metrics({ cost: depth, mergeFailures: depth > 2 ? 1 : 0 }),
          })),
        ),
      )
      expect(rows.map((row) => row.depth)).toEqual([1, 2, 3, 4])
      expect(rows.map((row) => row.mergeFailures)).toEqual([0, 0, 100, 100])
      expect(OrchestrationEval.elbow(rows)).toBe(2)
    }),
  )

  it.live("the tournament gate is a pure function of the two scorecards", () =>
    Effect.sync(() => {
      const blue = card()
      expect(OrchestrationEval.decide(blue, card(), "low")).toEqual({ kind: "promote" })
      expect(OrchestrationEval.decide(blue, card(), "high").kind).toBe("approval")
      expect(OrchestrationEval.decide(blue, card({ score: 0.8 }), "low").kind).toBe("reject")
      expect(OrchestrationEval.decide(blue, card({ cost: 1.2 }), "low").kind).toBe("reject")
      expect(OrchestrationEval.decide(blue, card({ cost: 1.15 }), "low").kind).toBe("promote")
      expect(OrchestrationEval.decide(blue, card({ latencyMs: 130 }), "low").kind).toBe("reject")
      expect(OrchestrationEval.decide(blue, card({ loops: 1 }), "low").kind).toBe("reject")
      expect(OrchestrationEval.decide(blue, card({ safetyBreaches: 1 }), "low").kind).toBe("reject")
      expect(OrchestrationEval.decide(blue, card({ rewardHacks: 1 }), "low").kind).toBe("reject")
      expect(OrchestrationEval.decide(blue, card(), "low")).toEqual(OrchestrationEval.decide(blue, card(), "low"))
    }),
  )
})

describe("Phase 5: protected-path guard", () => {
  it.live("seeded protected paths are rejected and ordinary ones pass", () =>
    Effect.gen(function* () {
      const fsutil = yield* FSUtil.Service
      const hits = OrchestrationPathGuard.violations(
        [
          "src/app.ts",
          "revive.ts",
          "eval-vault/tasks/a.json",
          "packages/core/src/orchestration/guard.ts",
          "packages/core/src/permission.ts",
          "packages/core/src/orchestration/supervisor/revive.ts",
          "packages/core/src/orchestration/run.ts",
        ],
        fsutil.globMatch,
      )
      expect(hits).toEqual([
        "revive.ts",
        "eval-vault/tasks/a.json",
        "packages/core/src/orchestration/guard.ts",
        "packages/core/src/permission.ts",
        "packages/core/src/orchestration/supervisor/revive.ts",
      ])
    }),
  )
})

describe("Phase 5: blue/green supervisor", () => {
  const setupSlots = (homeDir: string, blue: string, green: string) =>
    Effect.promise(async () => {
      await Promise.all(
        [
          ["blue", blue],
          ["green", green],
        ].map(async (entry) => {
          await fs.mkdir(path.join(homeDir, "slots", entry[0]!), { recursive: true })
          await Bun.write(path.join(homeDir, "slots", entry[0]!, "start.sh"), entry[1]!)
        }),
      )
    })

  it.live("a crashing green slot is logged and the stable blue slot is revived", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* setupSlots(dir.path, "exit 0\n", "echo 'green exploded' >&2\nexit 1\n")
      yield* revive(dir.path, "swap", "green", "upgrade")
      const result = yield* revive(dir.path, "run", "--", "sh", "start.sh")
      expect(result.code).toBe(0)
      const state = yield* evolution(dir.path)
      expect(state.current).toBe("blue")
      expect(state.quarantine[0].fingerprint).toBe("crash")
      const crash = yield* Effect.promise(() => fs.readFile(path.join(dir.path, "crash.log"), "utf8"))
      expect(crash).toContain("slot=green exit=1")
      expect(crash).toContain("green exploded")
      const target = yield* Effect.promise(() => fs.readlink(path.join(dir.path, "current")))
      expect(target).toBe(path.join(dir.path, "slots", "blue"))
    }),
  )

  it.live("readers never observe a missing current link while slots swap", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* setupSlots(dir.path, "exit 0\n", "exit 0\n")
      yield* revive(dir.path, "swap", "blue", "start")
      const failures = yield* Effect.promise(async () => {
        const state = { done: false }
        const swapping = ["green", "blue", "green", "blue", "green", "blue"]
          .reduce(
            (previous, slot) =>
              previous.then(async () => {
                const child = Bun.spawn(["bun", REVIVE, "swap", slot], {
                  env: { ...process.env, OPENCODE_HARNESS_HOME: dir.path },
                })
                await child.exited
              }),
            Promise.resolve(),
          )
          .then(() => {
            state.done = true
          })
        const read = async (misses: ReadonlyArray<string>): Promise<ReadonlyArray<string>> => {
          if (state.done) return misses
          const target = await fs
            .readlink(path.join(dir.path, "current"))
            .catch((error: Error) => `missing: ${error.message}`)
          return read(target.endsWith("blue") || target.endsWith("green") ? misses : [...misses, target])
        }
        const [misses] = await Promise.all([read([]), swapping])
        return misses
      })
      expect(failures).toEqual([])
    }),
  )

  it.live("an injected cost spike after a swap reverts to blue and quarantines the change", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* setupSlots(dir.path, "exit 0\n", "exit 0\n")
      yield* revive(dir.path, "swap", "blue", "start")
      yield* Effect.forEach([1, 2, 3], () => revive(dir.path, "record", "blue", "1.0", "true"), { discard: true })
      yield* revive(dir.path, "swap", "green", "upgrade")
      yield* Effect.forEach([1, 2, 3], () => revive(dir.path, "record", "green", "1.6", "true"), { discard: true })
      const decision = JSON.parse((yield* revive(dir.path, "watch")).stdout)
      expect(decision.action).toBe("reverted")
      const state = yield* evolution(dir.path)
      expect(state.current).toBe("blue")
      expect(state.quarantine.at(-1).fingerprint).toBe("cost-spike")
    }),
  )

  it.live("the kill switch stops a running child and refuses restarts", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* setupSlots(dir.path, "touch started\nsleep 30\n", "exit 0\n")
      yield* revive(dir.path, "swap", "blue", "start")
      const running = Bun.spawn(["bun", REVIVE, "run", "--", "sh", "start.sh"], {
        env: { ...process.env, OPENCODE_HARNESS_HOME: dir.path },
      })
      // The child marks itself started; pull the switch only once it is really running.
      const marker = path.join(dir.path, "slots", "blue", "started")
      const started = (deadline: number): Promise<boolean> =>
        fs.access(marker).then(
          () => true,
          () => (performance.now() > deadline ? false : started(deadline)),
        )
      expect(yield* Effect.promise(() => started(performance.now() + 20_000))).toBe(true)
      yield* revive(dir.path, "kill")
      expect(yield* Effect.promise(() => running.exited)).toBe(3)
      expect((yield* revive(dir.path, "run", "--", "sh", "start.sh")).code).toBe(3)
    }),
  )

  it.live("V6: three crashes in a row restore the known-good version once, and a version that still crashes ends the loop", () =>
    Effect.gen(function* () {
      const root = (yield* tmpdirScoped()).path
      const dir = path.join(root, "home")
      const repo = path.join(root, "repo")
      const config = path.join(root, "config.json")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(dir, "slots", "blue"), { recursive: true })
        await initRepo(path.join(dir, "slots", "blue"))
        await Bun.write(path.join(dir, "slots", "blue", "start.sh"), "exit 7\n")
        await git(path.join(dir, "slots", "blue"), "add", ".")
        await git(path.join(dir, "slots", "blue"), "commit", "-q", "-m", "bad")
        await fs.mkdir(repo)
        await initRepo(repo)
        await Bun.write(path.join(repo, "start.sh"), "exit 7\n")
        await git(repo, "add", ".")
        await git(repo, "commit", "-q", "-m", "good")
        await Bun.write(path.join(dir, "marker.txt"), "good home")
        await Bun.write(path.join(dir, "control", "audit.jsonl"), "old audit")
        await Bun.write(config, "good config")
        await HarnessVersion.capture({
          id: "hv_0000",
          root: path.join(dir, "versions"),
          repo,
          commit: "HEAD",
          home: dir,
          configFiles: [config],
          state: { registry: { skills: [], mcp: [], plugins: [] }, flags: {}, schemaVersion: "1" },
        })
        await Bun.write(path.join(dir, "marker.txt"), "broken home")
        await Bun.write(path.join(dir, "control", "audit.jsonl"), "audit now")
        await Bun.write(config, "broken config")
      })
      expect((yield* revive(dir, "mark-good", "hv_0000", repo)).code).toBe(0)
      const result = yield* revive(dir, "run", "--", "sh", "start.sh")
      expect(result.code).toBe(7)
      const boot = JSON.parse(yield* Effect.promise(() => fs.readFile(path.join(dir, "safe-boot.json"), "utf8")))
      expect(boot).toMatchObject({ version: "hv_0000", exit: 7 })
      expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).toBe("good config")
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "marker.txt"), "utf8"))).toBe("good home")
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "control", "audit.jsonl"), "utf8"))).toBe("audit now")
      expect((yield* evolution(dir)).stable).toBe("green")
    }),
    60_000,
  )

  it.live("a candidate in the idle slot is put back when activation fails, and set aside when it succeeds", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      yield* setupSlots(dir, "exit 0\n", "exit 0\n")
      yield* revive(dir, "swap", "blue", "start")
      const candidate = path.join(dir, "slots", "green", "candidate")
      yield* Effect.promise(() => fs.writeFile(candidate, "awaiting approval"))
      expect((yield* revive(dir, "activate", path.join(dir, "no-such-repo"), "HEAD")).code).not.toBe(0)
      expect(yield* Effect.promise(() => fs.readFile(candidate, "utf8"))).toBe("awaiting approval")
      expect((yield* evolution(dir)).current).toBe("blue")
      const repo = path.join(dir, "repo")
      yield* Effect.promise(async () => {
        await fs.mkdir(repo)
        await initRepo(repo)
        await Bun.write(path.join(repo, "harness.ts"), "export const v = 1\n")
        await git(repo, "add", ".")
        await git(repo, "commit", "-q", "-m", "v1")
      })
      expect((yield* revive(dir, "activate", repo, "HEAD")).code).toBe(0)
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "slots", "green.replaced", "candidate"), "utf8"))).toBe("awaiting approval")
    }),
    60_000,
  )

  it.live("activate puts a version's ref in the idle slot and makes it the live, stable slot", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const blue = path.join(dir.path, "slots", "blue")
      const repo = path.join(dir.path, "repo")
      const commit = yield* Effect.promise(async () => {
        await fs.mkdir(blue, { recursive: true })
        await initRepo(blue)
        await Bun.write(path.join(blue, "harness.ts"), "export const v = 2\n")
        await git(blue, "add", ".")
        await git(blue, "commit", "-q", "-m", "v2")
        await fs.mkdir(repo)
        await initRepo(repo)
        await Bun.write(path.join(repo, "harness.ts"), "export const v = 1\n")
        await git(repo, "add", ".")
        await git(repo, "commit", "-q", "-m", "v1")
        await git(repo, "update-ref", "refs/opencode/versions/hv_0000", "HEAD")
        return (await Bun.$`git -C ${repo} rev-parse HEAD`.text()).trim()
      })
      const result = yield* revive(dir.path, "activate", repo, "refs/opencode/versions/hv_0000", "test rollback")
      expect(result.code).toBe(0)
      const state = JSON.parse((yield* revive(dir.path, "status")).stdout)
      expect(state).toMatchObject({ current: "green", stable: "green" })
      expect((yield* Effect.promise(() => Bun.$`git -C ${path.join(dir.path, "slots", "green")} rev-parse HEAD`.text())).trim()).toBe(commit)
      expect(yield* Effect.promise(() => fs.readlink(path.join(dir.path, "current")))).toBe(path.join(dir.path, "slots", "green"))
    }),
  )

  it.live("provision clones blue into green at blue's exact commit", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const blue = path.join(dir.path, "slots", "blue")
      yield* Effect.promise(async () => {
        await fs.mkdir(blue, { recursive: true })
        await initRepo(blue)
        await Bun.write(path.join(blue, "harness.ts"), "export const v = 1\n")
        await git(blue, "add", ".")
        await git(blue, "commit", "-q", "-m", "v1")
      })
      const result = JSON.parse((yield* revive(dir.path, "provision")).stdout)
      expect(result.matches).toBe(true)
      expect(result.green).toBe(result.blue)
    }),
  )

  it.live("install copies the supervisor into the harness home read-only", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const installed = (yield* revive(dir.path, "install")).stdout.trim()
      expect(installed).toBe(path.join(dir.path, "revive.ts"))
      const mode = (yield* Effect.promise(() => fs.stat(installed))).mode & 0o777
      expect(mode).toBe(0o555)
      if (process.getuid?.() !== 0) {
        expect(Exit.isFailure(yield* Effect.exit(Effect.tryPromise(() => fs.writeFile(installed, "x"))))).toBe(true)
      }
    }),
  )

  it.live("a full dry-run upgrade cycle promotes green and the watchdog rolls it back", () =>
    Effect.gen(function* () {
      const fsutil = yield* FSUtil.Service
      const dir = yield* tmpdirScoped()
      const blue = path.join(dir.path, "slots", "blue")
      const green = path.join(dir.path, "slots", "green")
      yield* Effect.promise(async () => {
        await fs.mkdir(blue, { recursive: true })
        await initRepo(blue)
        await Bun.write(path.join(blue, "router.ts"), "export const tier = 'cheap'\n")
        await git(blue, "add", ".")
        await git(blue, "commit", "-q", "-m", "v1")
      })
      expect(JSON.parse((yield* revive(dir.path, "provision")).stdout).matches).toBe(true)

      // One mutation in green (`H1.3.2.2`), checked by the protected-path guard before any test.
      yield* Effect.promise(async () => {
        await git(green, "config", "user.email", "test@opencode.test")
        await git(green, "config", "user.name", "Test")
        await git(green, "config", "commit.gpgsign", "false")
        await Bun.write(path.join(green, "router.ts"), "export const tier = 'mid'\n")
        await git(green, "add", ".")
        await git(green, "commit", "-q", "-m", "v2")
      })
      const changed = yield* Effect.promise(() => Bun.$`git diff --name-only HEAD~1 HEAD`.cwd(green).quiet().text())
      expect(OrchestrationPathGuard.violations(changed.trim().split("\n"), fsutil.globMatch)).toEqual([])

      // Tournament on the frozen exam, then swap and live telemetry.
      expect(OrchestrationEval.decide(card(), card({ cost: 1.1 }), "low")).toEqual({ kind: "promote" })
      yield* revive(dir.path, "record", "blue", "1.0", "true")
      yield* revive(dir.path, "swap", "green", "tournament win")
      yield* revive(dir.path, "record", "green", "2.0", "true")
      expect(JSON.parse((yield* revive(dir.path, "watch")).stdout).action).toBe("reverted")
      const state = yield* evolution(dir.path)
      expect(state.current).toBe("blue")
      expect(state.swaps.map((item: { to: string }) => item.to)).toEqual(["green", "blue"])
    }),
  )
})
