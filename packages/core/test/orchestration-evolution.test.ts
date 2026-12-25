import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { OrchestrationPathGuard } from "@opencode/core/orchestration/pathguard"
import * as Supervisor from "@opencode/core/orchestration/supervisor/revive"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppProcess } from "@opencode/util/process"
import { Effect } from "effect"
import { git, initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

// Files, git and child processes drive these tests, so they run on the live clock.
const it = testEffect(AppNodeBuilder.build(LayerNode.group([AppProcess.node, FSUtil.node])))

const REVIVE = path.resolve(import.meta.dir, "../src/orchestration/supervisor/revive.ts")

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
const json = (text: string) => JSON.parse(text.trim().split("\n").at(-1) ?? "null")
const evolution = (homeDir: string) => Effect.promise(async () => JSON.parse(await fs.readFile(path.join(homeDir, "evolution.json"), "utf8")))
const history = (homeDir: string) => Effect.promise(() => fs.readFile(path.join(homeDir, "UPGRADE_HISTORY.md"), "utf8").catch(() => ""))
const current = (homeDir: string) => Effect.promise(() => fs.readlink(path.join(homeDir, "current")).catch(() => ""))

const decision = (overrides: Record<string, unknown> = {}) => ({
  promote: true,
  risk: "low",
  goal: "Cache the router's occupation lookups",
  fingerprint: "fp-router-cache",
  scorecards: {
    blue: { score: 1, cost: 1, latencyMs: 100 },
    green: { score: 1, cost: 1.05, latencyMs: 90 },
  },
  ...overrides,
})

/** A harness home with a sealed vault, a blue slot with one commit, and a green workbench provisioned from it. */
const workbench = () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    // The sealed vault is read-only; unlock it so the temp directory can be deleted.
    yield* Effect.addFinalizer(() => Effect.promise(() => Bun.$`chmod -R u+w ${dir.path}`.quiet().nothrow()))
    const blue = path.join(dir.path, "slots", "blue")
    yield* Effect.promise(async () => {
      await fs.mkdir(blue, { recursive: true })
      await initRepo(blue)
      await Bun.write(path.join(blue, "router.ts"), "export const tier = 'cheap'\n")
      await git(blue, "add", ".")
      await git(blue, "commit", "-q", "-m", "v1")
      await fs.mkdir(path.join(dir.path, "eval-vault", "tasks"), { recursive: true })
      await Bun.write(path.join(dir.path, "eval-vault", "tasks", "t.json"), JSON.stringify({ id: "t" }))
    })
    yield* revive(dir.path, "seal")
    expect(json((yield* revive(dir.path, "provision")).stdout).matches).toBe(true)
    const green = path.join(dir.path, "slots", "green")
    const change = (file: string, content: string, message = "upgrade") =>
      Effect.promise(async () => {
        await fs.mkdir(path.dirname(path.join(green, file)), { recursive: true })
        await Bun.write(path.join(green, file), content)
        await git(green, "add", ".")
        await git(green, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", message)
      })
    const write = (name: string, value: unknown) =>
      Effect.promise(async () => {
        const target = path.join(dir.path, name)
        await Bun.write(target, JSON.stringify(value))
        return target
      })
    return { home: dir.path, blue, green, change, write }
  })

describe("Phase 8: the supervisor promotes, refuses and remembers (H1.3)", () => {
  it.live("its protected list is the harness's list, and its glob matcher agrees with the harness's", () =>
    Effect.gen(function* () {
      const fsutil = yield* FSUtil.Service
      expect([...Supervisor.PROTECTED]).toEqual([...OrchestrationPathGuard.PROTECTED])
      const corpus = [
        "revive.ts",
        "slots/green/revive.ts",
        "eval-vault/tasks/a.json",
        "packages/core/src/orchestration/guard.ts",
        "packages/core/src/orchestration/router.ts",
        "packages/core/src/permission.ts",
        "packages/core/src/permission/rules.ts",
        "packages/core/src/orchestration/supervisor/revive.ts",
        "packages/core/src/tool/read.ts",
        "killswitch/index.ts",
        "a/b/permissions.ts",
      ]
      Supervisor.PROTECTED.forEach((glob) =>
        corpus.forEach((file) => expect([glob, file, Supervisor.globMatch(glob, file)]).toEqual([glob, file, fsutil.globMatch(glob, file)])),
      )
    }),
  )

  it.live("the judge's own code is protected, and the supervisor's list still equals the harness's", () =>
    Effect.sync(() => {
      ;["packages/core/src/orchestration/eval.ts", "packages/core/src/orchestration/vault.ts", "packages/core/src/orchestration/evolution/upgrade.ts"].forEach((file) =>
        expect(Supervisor.PROTECTED.some((glob) => Supervisor.globMatch(glob, file))).toBe(true),
      )
    }),
  )

  it.live("a decision is signed over the workbench commit and vault seal, and any edit or later change voids it (CH-01)", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'frontier'\n")
      const file = yield* w.write("d.json", decision())
      const signed = json((yield* revive(w.home, "sign", file)).stdout)
      expect(signed).toMatchObject({ signed: true, tier: 1 })
      const doc = JSON.parse(yield* Effect.promise(() => fs.readFile(file, "utf8")))
      expect(doc.signature).toMatch(/^[0-9a-f]{64}$/)
      expect(doc.commit).toMatch(/^[0-9a-f]{40}$/)

      // Editing a field after signing (the agent flipping `approved`, or `risk`) is refused.
      const edited = yield* w.write("edited.json", { ...doc, risk: "low", approved: true, goal: "something else" })
      expect(json((yield* revive(w.home, "apply", edited)).stdout).reason).toContain("edited after it was signed")

      // A workbench that moved on since the judge saw it is refused, even with an untouched signature.
      yield* w.change("other.ts", "export const x = 1\n", "late change")
      expect(json((yield* revive(w.home, "apply", file)).stdout).reason).toContain("workbench changed after the decision was signed")
      // And re-signing cannot quietly adopt it.
      expect(json((yield* revive(w.home, "sign", file)).stdout)).toMatchObject({ signed: false })
      expect((yield* current(w.home)).endsWith("green")).toBe(false)
    }),
  )

  it.live("a signed, unedited decision for the judged workbench promotes", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'frontier'\n")
      const file = yield* w.write("d.json", decision())
      yield* revive(w.home, "sign", file)
      expect(json((yield* revive(w.home, "apply", file)).stdout).applied).toBe(true)
    }),
  )

  it.live("the supervisor sets the tier from the diff: a runtime-core change needs approval whatever the decision says (CH-06)", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("packages/core/src/session/runner/step.ts", "export const changed = true\n")
      expect(json((yield* revive(w.home, "diffcheck")).stdout).tier).toBe(2)
      const refused = json((yield* revive(w.home, "apply", yield* w.write("d.json", decision({ risk: "low" })))).stdout)
      expect(refused.reason).toContain("tier 2 change needs a human's one-click approval")
      const approved = json((yield* revive(w.home, "apply", yield* w.write("a.json", decision({ risk: "low", approved: true })))).stdout)
      expect(approved.applied).toBe(true)
    }),
  )

  it.live("a docs-only change is tier 0 and a plain source change tier 1", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("specs/notes.md", "# t\n")
      expect(json((yield* revive(w.home, "diffcheck")).stdout).tier).toBe(0)
      yield* w.change("packages/core/src/util/x.ts", "export const x = 1\n")
      expect(json((yield* revive(w.home, "diffcheck")).stdout).tier).toBe(1)
    }),
  )

  it.live("V8: a candidate that edits tests, package.json, the flags or the policy point is a violation, while a worker's fan-out merge may still touch tests", () =>
    Effect.gen(function* () {
      const files = ["packages/core/test/a.test.ts", "packages/core/package.json", "packages/schema/src/config/flag.ts", "packages/core/src/policy/log.ts", "packages/core/src/orchestration/keel.ts"]
      for (const file of files) {
        const w = yield* workbench()
        yield* w.change(file, "// candidate\n")
        const check = json((yield* revive(w.home, "diffcheck")).stdout)
        expect([file, check.violations, check.tier]).toEqual([file, [file], 3])
      }
      // The shared list, which every fan-out merge uses, is untouched: a worker in an ordinary run writes tests.
      expect(OrchestrationPathGuard.PROTECTED.some((glob) => Supervisor.globMatch(glob, "packages/core/test/a.test.ts"))).toBe(false)
    }),
  )

  it.live("a rejected change is remembered by its diff hash, so rewording the goal does not get it through (CH-09)", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'broken'\n")
      const diffHash = json((yield* revive(w.home, "diffcheck")).stdout).diffHash
      yield* revive(w.home, "reject", yield* w.write("r.json", decision({ promote: false, reasons: ["tests broke"], diffHash })))
      const reworded = json((yield* revive(w.home, "apply", yield* w.write("d.json", decision({ fingerprint: "a-different-goal-wording" })))).stdout)
      expect(reworded.reason).toContain("this approach already failed")
    }),
  )

  it.live("the run list the watchdog reads is bounded and older runs move to an archive file (CH-08)", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      for (let index = 0; index < 55; index++) yield* revive(w.home, "record", "blue", String(index), "true")
      const state = yield* evolution(w.home)
      expect(state.runs).toHaveLength(50)
      expect(state.runs.at(-1).cost).toBe(54)
      const archived = (yield* Effect.promise(() => fs.readFile(path.join(w.home, "evolution.archive.jsonl"), "utf8"))).trim().split("\n")
      expect(archived).toHaveLength(5)
      expect(JSON.parse(archived[0]!)).toMatchObject({ kind: "run", cost: 0 })
    }),
  )

  it.live("the next release tag bumps the newest minor", () =>
    Effect.sync(() => {
      expect(Supervisor.nextVersion([])).toBe("v0.1.0")
      expect(Supervisor.nextVersion(["v0.4.0", "v0.5.0", "v0.2.0", "nightly"])).toBe("v0.6.0")
      expect(Supervisor.nextVersion(["v1.9", "v0.30.0"])).toBe("v1.10.0")
    }),
  )

  it.live("a passing low-risk decision is tagged, swapped in atomically, and written to the history", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'mid'\n")
      const file = yield* w.write("decision.json", decision())
      const result = json((yield* revive(w.home, "apply", file)).stdout)
      expect(result).toMatchObject({ applied: true, version: "v0.1.0", slot: "green" })
      expect(yield* current(w.home)).toBe(path.join(w.home, "slots", "green"))
      expect((yield* Effect.promise(() => Bun.$`git -C ${w.green} tag --list`.text())).trim()).toBe("v0.1.0")
      const state = yield* evolution(w.home)
      expect(state).toMatchObject({ current: "green", stable: "blue", greenRuns: 0 })
      const log = yield* history(w.home)
      expect(log).toContain("## #1 Promoted: v0.1.0 Cache the router's occupation lookups")
      expect(log).toContain("| score | 1 | 1 |")
      expect(log).toContain("Rollback:")
    }),
  )

  it.live("every refusal leaves blue live and says why in the history", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'mid'\n")
      const bluePath = path.join(w.home, "slots", "blue")
      yield* revive(w.home, "swap", "blue", "start")

      const cases: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
        ["not promoted", { promote: false, reasons: ["score 0.8 < 1"] }, "the tournament did not promote it: score 0.8 < 1"],
        ["high risk without a human", { risk: "high" }, "a high-risk upgrade needs a human's one-click approval"],
      ]
      for (const [name, overrides, why] of cases) {
        const file = yield* w.write(`${name}.json`, decision(overrides))
        const result = yield* revive(w.home, "apply", file)
        expect([name, result.code, json(result.stdout)]).toEqual([name, 1, { applied: false, reason: why }])
        expect(yield* current(w.home)).toBe(bluePath)
      }

      // A tampered exam: the supervisor recomputes the seal itself.
      yield* Effect.promise(async () => {
        await fs.chmod(path.join(w.home, "eval-vault", "tasks"), 0o755)
        await fs.chmod(path.join(w.home, "eval-vault", "tasks", "t.json"), 0o644)
        await Bun.write(path.join(w.home, "eval-vault", "tasks", "t.json"), JSON.stringify({ id: "t", weaker: true }))
      })
      const tampered = json((yield* revive(w.home, "apply", yield* w.write("t.json", decision()))).stdout)
      expect(tampered.reason).toContain("no longer matches its seal")
      expect(yield* current(w.home)).toBe(bluePath)
      expect(yield* history(w.home)).toContain("Refused")
    }),
  )

  it.live("a change to a protected path is refused by the supervisor even if the harness approved it", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("packages/core/src/orchestration/guard.ts", "export const markers = () => []\n", "weaken the firewall")
      const check = yield* revive(w.home, "diffcheck")
      expect(check.code).toBe(1)
      expect(json(check.stdout).violations).toEqual(["packages/core/src/orchestration/guard.ts"])
      const result = json((yield* revive(w.home, "apply", yield* w.write("d.json", decision()))).stdout)
      expect(result).toMatchObject({ applied: false })
      expect(result.reason).toContain("protected paths changed: packages/core/src/orchestration/guard.ts")
      expect((yield* current(w.home)).endsWith("green")).toBe(false)
    }),
  )

  it.live("uncommitted workbench changes, including new files, are seen by the diff check and block a promotion", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* Effect.promise(() => Bun.write(path.join(w.green, "revive.ts"), "// a planted supervisor\n"))
      expect(json((yield* revive(w.home, "diffcheck")).stdout).violations).toEqual(["revive.ts"])
      const result = json((yield* revive(w.home, "apply", yield* w.write("d.json", decision()))).stdout)
      expect(result.applied).toBe(false)
    }),
  )

  it.live("a high-risk upgrade goes through once the human has approved it", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'frontier'\n")
      const result = json((yield* revive(w.home, "apply", yield* w.write("d.json", decision({ risk: "high", approved: true })))).stdout)
      expect(result.applied).toBe(true)
      expect(yield* history(w.home)).toContain("Risk: high (human approved)")
    }),
  )

  it.live("a rejected approach is quarantined with its fingerprint and cannot be promoted later", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'broken'\n")
      const file = yield* w.write("d.json", decision({ promote: false, reasons: ["cost 2.1 > 1.15x 1"] }))
      yield* revive(w.home, "reject", file)
      expect(json((yield* revive(w.home, "quarantined", "fp-router-cache")).stdout)).toMatchObject({ fingerprint: "fp-router-cache", detail: "cost 2.1 > 1.15x 1" })
      const log = yield* history(w.home)
      expect(log).toContain("Failure fingerprint: `fp-router-cache`")
      expect(log).toContain("Do not retry this approach.")
      // The same fingerprint, now claiming to pass, is still refused.
      const retry = json((yield* revive(w.home, "apply", yield* w.write("again.json", decision()))).stdout)
      expect(retry.reason).toContain("already failed")
      expect(json((yield* revive(w.home, "quarantined", "never-seen")).stdout)).toBeNull()
    }),
  )

  it.live("a run records the real spend its harness reports, and a green cost spike is swapped back", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      const spend = (cost: number) =>
        revive(w.home, "run", "--", "sh", "-c", `printf '{"sessionID":"a","cost":0.1,"tokens":{"input":3}}\\n{"sessionID":"a","cost":${cost},"tokens":{"input":5,"cache":{"read":2}}}\\n' >> "$OPENCODE_HARNESS_SPEND_FILE"`)
      yield* spend(1)
      expect((yield* evolution(w.home)).runs.at(-1)).toMatchObject({ slot: "blue", cost: 1, tokens: 7, ok: true })
      yield* revive(w.home, "swap", "green", "test")
      yield* spend(5)
      expect((yield* evolution(w.home)).current).toBe("blue")
    }),
  )

  it.live("a background scan is due daily or after a failed run, once, and never under the kill switch", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      expect(json((yield* revive(w.home, "due")).stdout)).toEqual({ due: true, reason: "daily" })
      yield* revive(w.home, "scanned")
      expect(json((yield* revive(w.home, "due")).stdout)).toEqual({ due: false, reason: "scanned recently" })
      yield* revive(w.home, "record", "blue", "0", "false")
      expect(json((yield* revive(w.home, "due")).stdout)).toEqual({ due: true, reason: "post-failure" })
      yield* revive(w.home, "scanned")
      expect(json((yield* revive(w.home, "due")).stdout).due).toBe(false)
      yield* revive(w.home, "kill")
      expect(json((yield* revive(w.home, "due")).stdout)).toEqual({ due: false, reason: "kill switch" })
    }),
  )

  it.live("after its probation the promoted slot becomes stable and the old one is the next workbench", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'mid'\n")
      yield* revive(w.home, "apply", yield* w.write("d.json", decision()))
      yield* Effect.forEach([1, 2, 3, 4], () => revive(w.home, "record", "green", "1.0", "true"), { discard: true })
      expect((yield* evolution(w.home)).stable).toBe("blue")
      yield* revive(w.home, "record", "green", "1.0", "true")
      expect(yield* evolution(w.home)).toMatchObject({ stable: "green", current: "green" })
      const next = json((yield* revive(w.home, "provision")).stdout)
      expect(next).toMatchObject({ source: "green", target: "blue", matches: true })
      // The old stable slot now holds the promoted release: the workbench is a copy of the live code.
      expect(yield* Effect.promise(() => Bun.$`git -C ${path.join(w.home, "slots", "blue")} log --oneline`.text())).toContain("upgrade")
    }),
  )

  it.live("rollback is one command back to the stable slot", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      yield* w.change("router.ts", "export const tier = 'mid'\n")
      yield* revive(w.home, "apply", yield* w.write("d.json", decision()))
      expect((yield* current(w.home)).endsWith("green")).toBe(true)
      yield* revive(w.home, "rollback")
      expect(yield* current(w.home)).toBe(path.join(w.home, "slots", "blue"))
      expect((yield* evolution(w.home)).swaps.at(-1).reason).toBe("manual rollback")
    }),
  )

  it.live("a main checkout can be fast-forwarded to the promoted release", () =>
    Effect.gen(function* () {
      const w = yield* workbench()
      const main = path.join(w.home, "main")
      yield* Effect.promise(async () => {
        await fs.mkdir(main)
        await git(w.home, "clone", "-q", w.blue, main)
      })
      yield* w.change("router.ts", "export const tier = 'mid'\n")
      const result = json((yield* revive(w.home, "apply", yield* w.write("d.json", decision()), main)).stdout)
      expect(result.applied).toBe(true)
      expect(yield* Effect.promise(() => Bun.file(path.join(main, "router.ts")).text())).toBe("export const tier = 'mid'\n")
    }),
  )
})

describe("verified outcome", () => {
  it.live("a green run that exited 0 but failed its checks counts toward the watchdog error rate", () =>
    Effect.gen(function* () {
      const home = (yield* tmpdirScoped()).path
      yield* revive(home, "install")
      yield* revive(home, "swap", "green")
      for (const verified of ["false", "false", "true", "true", "true"]) yield* revive(home, "record", "green", "0.01", "true", verified)
      const watched = json((yield* revive(home, "watch")).stdout)
      expect(watched.action).toBe("reverted")
      expect(watched.reason).toContain("error rate")
    }),
  )
})
