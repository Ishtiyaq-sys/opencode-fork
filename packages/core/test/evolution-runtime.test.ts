import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Fiber, Layer } from "effect"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EvolutionDevelopment } from "@opencode/core/evolution/development"
import { EvolutionMissions } from "@opencode/core/evolution/mission"
import { EvolutionRuntime } from "@opencode/core/evolution/runtime"
import { HarnessFirewall } from "@opencode/core/harness/firewall"
import { Bus } from "@opencode/core/bus"
import { PersistentPty as PersistentPtySchema } from "@opencode/schema/persistent-pty"
import { PersistentPty } from "@opencode/core/persistent-pty"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { Session } from "@opencode/core/session"
import type { Evolution } from "@opencode/schema/evolution"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }
const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, { cwd, env: gitEnv })
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}

const stableRepo = () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-runtime-"))
  const repo = path.join(root, "stable")
  fs.mkdirSync(path.join(repo, "packages", "core", "src", "orchestration"), { recursive: true })
  fs.mkdirSync(path.join(repo, "packages", "cli", "src"), { recursive: true })
  fs.writeFileSync(path.join(repo, "packages", "core", "src", "orchestration", "spine.ts"), "export const spine = 1\n")
  // Like the real CLI, it starts only with the preload its own folder's bunfig.toml names.
  fs.writeFileSync(path.join(repo, "packages", "cli", "bunfig.toml"), 'preload = ["./preload.ts"]\n')
  fs.writeFileSync(path.join(repo, "packages", "cli", "preload.ts"), "globalThis.preloaded = true\n")
  fs.writeFileSync(path.join(repo, "packages", "cli", "src", "index.ts"), "if (!globalThis.preloaded) process.exit(3); console.log(`candidate ${process.argv.slice(2).join(' ')} db=${process.env.OPENCODE_DB} secret=${process.env.SECRET_TOKEN ?? 'none'} key=${process.env.TEST_PROVIDER_KEY ?? 'none'}`)\n")
  fs.writeFileSync(path.join(repo, "notes.md"), "stable notes\n")
  sh(repo, "git", "init", "-q", "-b", "dev-merge")
  sh(repo, "git", "add", "-A")
  sh(repo, "git", "commit", "-q", "-m", "stable")
  const executable = path.join(root, "opencode-bin")
  fs.writeFileSync(executable, "#!/bin/sh\necho stable\n", { mode: 0o755 })
  return { root, repo, executable }
}

describe("candidate credentials", () => {
  test("only named, present variables are shared, never the stable server's own", () => {
    const env = { OPENROUTER_API_KEY: "k", OPENCODE_SERVER_PASSWORD: "p" }
    expect(EvolutionRuntime.credentialsOf(["OPENROUTER_API_KEY"], env)).toEqual({ refused: [], missing: [], values: { OPENROUTER_API_KEY: "k" } })
    expect(EvolutionRuntime.credentialsOf(["OPENCODE_SERVER_PASSWORD", "bad name", "ABSENT_KEY"], env)).toEqual({ refused: ["OPENCODE_SERVER_PASSWORD", "bad name"], missing: ["ABSENT_KEY"], values: {} })
    // Names that would undo the isolation are never shareable.
    expect(EvolutionRuntime.credentialsOf(["HOME", "PATH", "LD_PRELOAD", "NODE_OPTIONS", "BUN_INSTALL", "XDG_CONFIG_HOME", "GIT_DIR"], { HOME: "/h" }).refused).toEqual(["HOME", "PATH", "LD_PRELOAD", "NODE_OPTIONS", "BUN_INSTALL", "XDG_CONFIG_HOME", "GIT_DIR"])
  })
})

// A blocking stand-in developer: development restarts after a sync, and is paused again by the test.
const developer: EvolutionDevelopment.Developer = { develop: (input) => input.onSession("ses_dev").pipe(Effect.andThen(Effect.never)) }

type Created = { readonly sessionID: string; readonly command: string; readonly args: ReadonlyArray<string>; readonly cwd?: string; readonly env: Readonly<Record<string, string>> }
const created: Created[] = []
const removed: string[] = []
const terminals = new Map<string, "running" | "exited">()
const ptyStub = {
  create: (sessionID: string, input: Omit<Created, "sessionID">) =>
    Effect.sync(() => {
      created.push({ sessionID, ...input })
      const id = `pty_${created.length}`
      terminals.set(id, "running")
      return { id, status: "running" } as unknown as PersistentPty.Info
    }),
  get: (id: string) => {
    const status = terminals.get(id)
    return status ? Effect.succeed({ id, status, exitCode: status === "exited" ? 3 : undefined } as unknown as PersistentPty.Info) : Effect.fail(new Error("gone"))
  },
  remove: (id: string) => Effect.sync(() => void (removed.push(id), terminals.delete(id))),
} as unknown as PersistentPty.Interface

// No bubblewrap in this sandbox: the launch path is exercised with a stand-in that shows what would be confined.
const confined: Array<{ readonly roots: ReadonlyArray<string>; readonly argv: ReadonlyArray<string>; readonly terminal?: boolean }> = []
const confine: typeof import("@opencode/core/harness/firewall").HarnessFirewall.confineToFolders = (roots, argv, options = {}) =>
  Effect.sync(() => {
    confined.push({ roots, argv, ...(options.terminal ? { terminal: true } : {}) })
    return { argv: ["bwrap", ...HarnessFirewall.confinedArgs(roots, [], { folders: [], files: [] }, { terminal: options.terminal ?? false }), "--", ...argv] }
  })

const fixture = stableRepo()
process.env.SECRET_TOKEN = "production-secret"
process.env.TEST_PROVIDER_KEY = "test-key"
const missionsLayer = EvolutionMissions.makeLayer(() => ({
  repo: fixture.repo,
  executable: fixture.executable,
  candidates: path.join(fixture.root, "candidates"),
  home: path.join(fixture.root, "evolution-home"),
  configFiles: [],
  protectedPaths: [fixture.repo],
  copyExecutable: true,
}))
const it = testEffect(
  EvolutionRuntime.makeLayer({ runner: EvolutionDevelopment.shellRunner, confine }).pipe(
    Layer.provideMerge(EvolutionDevelopment.makeLayer({ developer: () => developer, runner: EvolutionDevelopment.shellRunner })),
    Layer.provideMerge(missionsLayer),
    Layer.provideMerge(Layer.succeed(Session.Service, Session.Service.of({} as Session.Interface))),
    Layer.provideMerge(Layer.succeed(PersistentPty.Service, PersistentPty.Service.of(ptyStub))),
    Layer.provideMerge(
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Global.node, RuntimeScheduler.node]), [
        Database.node.replace(Database.configured({ path: ":memory:" })),
        Global.node.replace(tempGlobalLayer),
      ]),
    ),
  ),
)

const reason = (error: { readonly reason?: string; readonly id?: string }) => error.reason ?? `not found: ${error.id}`

const until = (missions: EvolutionMissions.Interface, id: string, statuses: ReadonlyArray<Evolution.MissionStatus>, ms = 30_000) =>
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
    const opened = yield* missions.open({ projectID: "prj", request })
    yield* missions.authorize({ id: opened.id, confirmation: opened.branch, revision: 0, origin: "trusted_ui" })
    return yield* until(missions, opened.id, ["candidate_ready", "failed"])
  })

describe("candidate runtime and workspace", () => {
  it.live("launches the candidate's own CLI in a persistent terminal with only the candidate environment, and reports its state", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const runtime = yield* EvolutionRuntime.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a worker times out. It must keep runs resumable.")
      expect(mission.status).toBe("candidate_ready")
      expect((yield* runtime.launch({ id: mission.id, sessionID: "ses_stable", origin: "codemode" }).pipe(Effect.flip, Effect.map(reason)))).toContain("only the person")
      expect((yield* runtime.launch({ id: mission.id, sessionID: "ses_stable", credentials: ["OPENCODE_SERVER_PASSWORD"], origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("cannot be shared")
      expect((yield* runtime.status(mission.id)).state).toBe("not_launched")

      const launched = yield* runtime.launch({ id: mission.id, sessionID: "ses_stable", credentials: ["TEST_PROVIDER_KEY"], cols: 120, rows: 40, origin: "trusted_ui" })
      expect(launched.runtime).toMatchObject({ ptyID: "pty_1", sessionID: "ses_stable", credentials: ["TEST_PROVIDER_KEY"] })
      const terminal = created[0]!
      expect(terminal.sessionID).toBe("ses_stable")
      expect(terminal.command).toBe("bwrap")
      expect(terminal.args.slice(-EvolutionRuntime.START.length)).toEqual(EvolutionRuntime.START)
      expect(terminal.cwd).toBe(mission.candidate!.source)
      // The terminal daemon starts the candidate with exactly the candidate environment: its own database, the shared
      // key, no production secret; and no value ever appears on the command line, which terminal listings show.
      expect(terminal.env.OPENCODE_DB).toBe(mission.candidate!.database)
      expect(terminal.env.TEST_PROVIDER_KEY).toBe("test-key")
      expect(terminal.env.SECRET_TOKEN).toBeUndefined()
      expect(terminal.args.join(" ")).not.toContain("test-key")
      expect(terminal.args).not.toContain("--setenv")
      // It keeps its controlling terminal (resize and job control reach it).
      expect(terminal.args).not.toContain("--new-session")
      const shared = confined.at(-1)!
      expect(shared.terminal).toBe(true)
      expect(shared.roots).toContain(mission.candidate!.source)
      expect(shared.roots).not.toContain(mission.candidate!.root)
      expect((yield* runtime.launch({ id: mission.id, sessionID: "ses_stable", origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("already running")
      expect((yield* runtime.status(mission.id)).state).toBe("running")
      terminals.set("pty_1", "exited")
      expect(yield* runtime.status(mission.id)).toMatchObject({ state: "exited", exitCode: 3 })
      // The person stops it: recorded as stopped, not as a crash.
      yield* runtime.stop({ id: mission.id, origin: "trusted_ui" })
      expect(removed).toContain("pty_1")
      expect((yield* runtime.status(mission.id)).state).toBe("stopped")
      expect((yield* runtime.diagnose(mission.id)).find((item) => item.check === "runtime")).toMatchObject({ ok: true, detail: "stopped by the person" })

      // A second launch whose terminal exits while attached (and is removed): the exit is recorded from the terminal's event.
      const bus = yield* Bus.Service
      const watcher = yield* Effect.forkChild(runtime.watch)
      yield* Effect.sleep("50 millis")
      yield* runtime.launch({ id: mission.id, sessionID: "ses_stable", origin: "trusted_ui" })
      yield* bus.publish(PersistentPtySchema.Updated, { sessionID: "ses_stable", terminal: { id: "pty_2", status: "exited", exitCode: 7 } } as never)
      terminals.delete("pty_2")
      const deadline = Date.now() + 5000
      while ((yield* runtime.status(mission.id)).state !== "exited" && Date.now() < deadline) yield* Effect.sleep("20 millis")
      expect(yield* runtime.status(mission.id)).toMatchObject({ state: "exited", exitCode: 7 })
      yield* Fiber.interrupt(watcher)

      // A terminal that vanished without an exit (a restart, a crash): diagnostics say so, with a remedy.
      yield* missions.setRuntime(mission.id, { ptyID: "pty_lost", sessionID: "ses_stable", startedAt: 1, credentials: [] })
      expect((yield* runtime.status(mission.id)).state).toBe("gone")
      const diagnostics = yield* runtime.diagnose(mission.id)
      expect(diagnostics.find((item) => item.check === "runtime")).toMatchObject({ ok: false, remedy: "launch the candidate again" })
      expect(diagnostics.find((item) => item.check === "worktree")?.ok).toBe(true)
      expect(diagnostics.find((item) => item.check === "branch")?.ok).toBe(true)

      // The accessible alternative: one candidate command, its output as text, from the candidate environment.
      const ran = yield* runtime.run({ id: mission.id, args: ["--version"], credentials: [], origin: "trusted_ui" })
      expect(ran.exit).toBe(0)
      expect(ran.output).toContain("candidate --version")
      expect(ran.output).toContain(`db=${mission.candidate!.database}`)
      expect(ran.output).toContain("secret=none")
      yield* missions.cancel({ id: mission.id })
    }),
  )

  it.live("checkpoints, changes, Reset & Pull Latest with preview, conflicts that change nothing, restore, pause and re-authorization", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const runtime = yield* EvolutionRuntime.Service
      const development = yield* EvolutionDevelopment.Service
      const mission = yield* ready(missions, "Fix the orchestration spine crash when a worker stalls. It must keep runs resumable.")
      const source = mission.candidate!.source
      const spine = path.join(source, "packages", "core", "src", "orchestration", "spine.ts")
      // Candidate work: one commit, one uncommitted change, one untracked file.
      fs.writeFileSync(spine, "export const spine = 2\n")
      sh(source, "git", "commit", "-qam", "candidate work")
      fs.writeFileSync(path.join(source, "notes.md"), "candidate notes\n")
      fs.writeFileSync(path.join(source, "scratch.txt"), "untracked idea\n")

      const changes = yield* runtime.changes(mission.id)
      expect(changes.files.map((item) => `${item.status} ${item.file}`).sort()).toEqual(["? scratch.txt", "M notes.md", "M packages/core/src/orchestration/spine.ts"])
      expect(changes.diff).toContain("+export const spine = 2")

      // The stable branch moves on.
      fs.writeFileSync(path.join(fixture.repo, "packages", "core", "src", "orchestration", "other.ts"), "export const other = 1\n")
      sh(fixture.repo, "git", "add", "-A")
      sh(fixture.repo, "git", "commit", "-qm", "stable moves on")
      const latest = sh(fixture.repo, "git", "rev-parse", "HEAD")

      const preview = yield* runtime.syncPreview(mission.id)
      expect(preview).toMatchObject({ branch: mission.branch, source: "dev-merge", proposed: latest, upToDate: false, ahead: 1, behind: 1, modified: ["notes.md"], untracked: ["scratch.txt"], conflicting: [] })
      expect(preview.incoming).toContain("packages/core/src/orchestration/other.ts")
      expect(preview.effects.reset).toContain("Discards 1 candidate commit")

      // A reset needs the branch typed; a stale preview is refused; a model cannot sync.
      expect((yield* runtime.sync({ id: mission.id, strategy: "reset", proposed: latest, origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain(`type ${mission.branch}`)
      expect((yield* runtime.sync({ id: mission.id, strategy: "merge", proposed: "0".repeat(40), origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("preview again")
      expect((yield* runtime.sync({ id: mission.id, strategy: "merge", proposed: latest, origin: "tool" }).pipe(Effect.flip, Effect.map(reason)))).toContain("only the person")

      // Merge: candidate work is kept (committed first), the stable commit arrives, evidence is invalidated and development restarts.
      const merged = yield* runtime.sync({ id: mission.id, strategy: "merge", proposed: latest, origin: "trusted_ui" })
      expect(merged.ok).toBe(true)
      expect(fs.existsSync(path.join(source, "packages", "core", "src", "orchestration", "other.ts"))).toBe(true)
      expect(fs.readFileSync(path.join(source, "notes.md"), "utf8")).toBe("candidate notes\n")
      expect(fs.existsSync(path.join(source, "scratch.txt"))).toBe(true)
      expect((yield* missions.get(mission.id)).base).toBe(latest)
      expect((yield* missions.get(mission.id)).status).toBe("developing")
      const first = (yield* runtime.checkpoints(mission.id))
      expect(first.length).toBe(1)
      // The checkpoint taken before the merge holds the untracked file and the uncommitted diff outside the worktree.
      expect(first[0]!.untracked).toEqual(["scratch.txt"])
      expect(fs.readFileSync(path.join(mission.candidate!.root, "checkpoints", first[0]!.id, "untracked", "scratch.txt"), "utf8")).toBe("untracked idea\n")
      expect(fs.readFileSync(path.join(mission.candidate!.root, "checkpoints", first[0]!.id, "changes.patch"), "utf8")).toContain("+candidate notes")
      // The stable checkout was never touched.
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD")).toBe(latest)
      expect(fs.readFileSync(path.join(fixture.repo, "notes.md"), "utf8")).toBe("stable notes\n")

      // Sync is refused while developing; pause stops the run and keeps progress.
      expect((yield* runtime.sync({ id: mission.id, strategy: "merge", proposed: latest, origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("developing")
      expect((yield* development.pause({ id: mission.id, origin: "trusted_ui" })).status).toBe("paused")

      // A conflicting stable change: the merge stops, is undone and nothing changes.
      fs.writeFileSync(path.join(fixture.repo, "packages", "core", "src", "orchestration", "spine.ts"), "export const spine = 99\n")
      sh(fixture.repo, "git", "commit", "-qam", "stable conflicts")
      const conflicting = sh(fixture.repo, "git", "rev-parse", "HEAD")
      const before = sh(source, "git", "rev-parse", "HEAD")
      const failed = yield* runtime.sync({ id: mission.id, strategy: "merge", proposed: conflicting, origin: "trusted_ui" })
      expect(failed.ok).toBe(false)
      expect(failed.conflicts).toEqual(["packages/core/src/orchestration/spine.ts"])
      expect(sh(source, "git", "rev-parse", "HEAD")).toBe(before)
      expect(sh(source, "git", "status", "--porcelain")).toBe("")

      // A checkpoint, then a reset onto stable (typed), then restoring the checkpoint brings the candidate work back.
      fs.writeFileSync(path.join(source, "scratch.txt"), "a later idea\n")
      const saved = yield* runtime.checkpoint({ id: mission.id, label: "before reset", origin: "trusted_ui" })
      // The merge committed the earlier work in progress, so the idea file is now a tracked, modified file.
      expect(saved.modified).toContain("scratch.txt")
      const reset = yield* runtime.sync({ id: mission.id, strategy: "reset", proposed: conflicting, confirmation: mission.branch, origin: "trusted_ui" })
      expect(reset.ok).toBe(true)
      expect(fs.readFileSync(spine, "utf8")).toBe("export const spine = 99\n")
      expect(fs.existsSync(path.join(source, "scratch.txt"))).toBe(false)
      expect((yield* missions.get(mission.id)).status).toBe("paused")
      expect((yield* development.steps(mission.id)).every((step) => step.status !== "passed")).toBe(true)
      expect((yield* runtime.restore({ id: mission.id, checkpoint: saved.id, confirmation: "yes", origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain(`type ${mission.branch}`)
      yield* runtime.restore({ id: mission.id, checkpoint: saved.id, confirmation: mission.branch, origin: "trusted_ui" })
      expect(fs.readFileSync(spine, "utf8")).toBe("export const spine = 2\n")
      expect(fs.readFileSync(path.join(source, "scratch.txt"), "utf8")).toBe("a later idea\n")
      expect((yield* runtime.checkpoints(mission.id)).length).toBeGreaterThanOrEqual(4)

      // Rebase onto stable with uncommitted work: a conflict undoes everything, including the work-in-progress commit.
      sh(source, "git", "commit", "-qam", "candidate after restore")
      fs.writeFileSync(spine, "export const spine = 3\n")
      fs.writeFileSync(path.join(source, "fresh.txt"), "fresh\n")
      const headBefore = sh(source, "git", "rev-parse", "HEAD")
      const statusBefore = sh(source, "git", "status", "--porcelain")
      const stable = sh(fixture.repo, "git", "rev-parse", "HEAD")
      const rebaseFailed = yield* runtime.sync({ id: mission.id, strategy: "rebase", proposed: stable, origin: "trusted_ui" })
      expect(rebaseFailed.ok).toBe(false)
      expect(rebaseFailed.conflicts).toEqual(["packages/core/src/orchestration/spine.ts"])
      expect(sh(source, "git", "rev-parse", "HEAD")).toBe(headBefore)
      expect(sh(source, "git", "status", "--porcelain")).toBe(statusBefore)
      expect(sh(source, "git", "symbolic-ref", "HEAD")).toBe(`refs/heads/${mission.branch}`)
      expect(fs.readFileSync(spine, "utf8")).toBe("export const spine = 3\n")

      // A clean rebase: reset onto stable, add a candidate commit, stable moves on, the commit is replayed on top.
      fs.rmSync(path.join(source, "fresh.txt"))
      sh(source, "git", "checkout", "-q", "--", ".")
      expect((yield* runtime.sync({ id: mission.id, strategy: "reset", proposed: stable, confirmation: mission.branch, origin: "trusted_ui" })).ok).toBe(true)
      fs.writeFileSync(path.join(source, "packages", "core", "src", "orchestration", "feature.ts"), "export const feature = true\n")
      sh(source, "git", "add", "-A")
      sh(source, "git", "commit", "-qm", "candidate feature")
      fs.writeFileSync(path.join(fixture.repo, "packages", "core", "src", "orchestration", "later.ts"), "export const later = 1\n")
      sh(fixture.repo, "git", "add", "-A")
      sh(fixture.repo, "git", "commit", "-qm", "stable later")
      const newest = sh(fixture.repo, "git", "rev-parse", "HEAD")
      const rebased = yield* runtime.sync({ id: mission.id, strategy: "rebase", proposed: newest, origin: "trusted_ui" })
      expect(rebased.message).toContain("rebase")
      expect(rebased.ok).toBe(true)
      expect(sh(source, "git", "merge-base", "--is-ancestor", newest, "HEAD") === "").toBe(true)
      expect(sh(source, "git", "log", "-1", "--format=%s")).toBe("candidate feature")
      expect(fs.existsSync(path.join(source, "packages", "core", "src", "orchestration", "later.ts"))).toBe(true)
      expect((yield* missions.get(mission.id)).base).toBe(newest)

      // A checkpoint whose saved changes no longer apply: the restore fails and the candidate returns to where it was.
      fs.writeFileSync(path.join(source, "notes.md"), "edited for a checkpoint\n")
      const broken = yield* runtime.checkpoint({ id: mission.id, label: "to corrupt", origin: "trusted_ui" })
      fs.writeFileSync(path.join(mission.candidate!.root, "checkpoints", broken.id, "changes.patch"), "diff --git a/nope b/nope\nnot a patch\n")
      fs.writeFileSync(path.join(source, "notes.md"), "current work\n")
      expect((yield* runtime.restore({ id: mission.id, checkpoint: broken.id, confirmation: mission.branch, origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("returned to its earlier state")
      expect(fs.readFileSync(path.join(source, "notes.md"), "utf8")).toBe("current work\n")
      // Saved commits stay reachable under private refs, not branches.
      expect(sh(source, "git", "for-each-ref", "--format=%(refname)", "refs/evolution/").split("\n").length).toBeGreaterThanOrEqual(5)
      expect(sh(source, "git", "branch", "--format=%(refname:short)").split("\n").every((name) => name === "dev-merge" || name.startsWith("evolve-"))).toBe(true)

      // An interrupted rebase (the engine stopped mid-way): diagnostics find it and repair returns to the branch.
      sh(source, "git", "checkout", "-q", "--detach", "HEAD")
      expect((yield* runtime.diagnose(mission.id)).find((item) => item.check === "branch")?.ok).toBe(false)
      expect((yield* runtime.syncPreview(mission.id).pipe(Effect.flip, Effect.map(reason)))).toContain("not on")
      expect((yield* runtime.repair({ id: mission.id, origin: "codemode" }).pipe(Effect.flip, Effect.map(reason)))).toContain("only the person")
      yield* runtime.repair({ id: mission.id, origin: "trusted_ui" })
      expect(sh(source, "git", "symbolic-ref", "HEAD")).toBe(`refs/heads/${mission.branch}`)
      expect((yield* runtime.diagnose(mission.id)).find((item) => item.check === "interrupted Git operation")?.ok).toBe(true)

      // Re-authorization after authority ends: the person types the branch again; a model cannot.
      expect((yield* missions.reauthorize({ id: mission.id, confirmation: mission.branch, origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("already authorized")
      expect((yield* missions.reauthorize({ id: mission.id, confirmation: mission.branch, origin: "codemode" }).pipe(Effect.flip, Effect.map(reason)))).toContain("trusted interface")
      yield* missions.cancel({ id: mission.id })
      expect((yield* missions.reauthorize({ id: mission.id, confirmation: mission.branch, origin: "trusted_ui" }).pipe(Effect.flip, Effect.map(reason)))).toContain("cancelled")
    }),
  )
})
