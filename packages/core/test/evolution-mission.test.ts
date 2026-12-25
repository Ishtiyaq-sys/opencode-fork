import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Database as Sqlite } from "bun:sqlite"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EvolutionCandidate } from "@opencode/core/evolution/candidate"
import { EvolutionContract } from "@opencode/core/evolution/contract"
import { EvolutionMissions } from "@opencode/core/evolution/mission"
import { EvolutionSnapshot } from "@opencode/core/evolution/snapshot"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  })
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}

/** A small stable "harness" repository with packages, a commit, a dirty tracked file and an untracked file. */
const stableRepo = () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-evolve-"))
  const repo = path.join(root, "stable")
  fs.mkdirSync(path.join(repo, "packages", "core", "src", "orchestration"), { recursive: true })
  fs.mkdirSync(path.join(repo, "packages", "tui", "src"), { recursive: true })
  fs.writeFileSync(path.join(repo, "packages", "core", "src", "orchestration", "spine.ts"), "export const spine = 1\n")
  fs.writeFileSync(path.join(repo, "packages", "tui", "src", "app.tsx"), "export const app = 1\n")
  fs.writeFileSync(path.join(repo, "bun.lock"), "lock\n")
  sh(repo, "git", "init", "-q", "-b", "dev-merge")
  sh(repo, "git", "add", "-A")
  sh(repo, "git", "commit", "-q", "-m", "stable")
  fs.writeFileSync(
    path.join(repo, "packages", "tui", "src", "app.tsx"),
    "export const app = 2 // the user's uncommitted work\n",
  )
  fs.writeFileSync(path.join(repo, "notes.md"), "untracked user notes\n")
  const executable = path.join(root, "opencode-bin")
  fs.writeFileSync(executable, "#!/bin/sh\necho stable\n", { mode: 0o755 })
  return { root, repo, executable }
}

describe("evolution contract", () => {
  test("a request reaches only the places it names", () => {
    const layout = {
      packages: ["packages/core", "packages/locale", "packages/gui-plugins"],
      folders: ["packages/core/src/instruction-discovery.ts", "packages/core/src/orchestration", "packages/core/src/homeMemory.ts"],
    }
    const scope = (request: string) => EvolutionContract.contractOf({ request, layout }).affectedComponents
    expect(scope("Cover the locale parser with one more case")).toEqual(["packages/locale"])
    expect(scope("Improve instruction discovery")).toEqual(["packages/core/src/instruction-discovery.ts"])
    expect(scope("Tidy the plugin list")).toEqual(["packages/gui-plugins"])
    expect(scope("Tidy the memory page")).toContain("packages/core/src/homeMemory.ts")
    // A path in the request is the scope: neither its words nor the kind of request add to it.
    expect(scope("In packages/locale/src/index.ts, fix the orchestration label")).toEqual(["packages/locale"])
    expect(scope("Fix packages/core/src/orchestration/run.ts.")).toEqual(["packages/core/src/orchestration"])
    expect(scope("Fix the discovery in packages/missing")).toEqual(["packages/core/src/instruction-discovery.ts"])
  })

  test("a request becomes a structured contract naming real components, and a branch that never collides", () => {
    const layout = {
      packages: ["packages/core", "packages/tui"],
      folders: ["packages/core/src/orchestration", "packages/tui/src/feature-plugins"],
    }
    const contract = EvolutionContract.contractOf({
      request: "Fix the orchestration spine crash when a worker times out. It must keep existing runs resumable.",
      constraints: ["no new dependencies"],
      layout,
    })
    expect(contract.kind).toBe("orchestration_accuracy")
    expect(contract.affectedComponents).toContain("packages/core/src/orchestration")
    expect(contract.requirements.join(" ")).toContain("must keep existing runs resumable")
    expect(contract.preserve.some((line) => line.includes("keep existing runs"))).toBe(true)
    expect(contract.constraints).toEqual(["no new dependencies"])
    expect(contract.clarifications).toEqual([])
    expect(contract.securityBoundaries.length).toBeGreaterThan(0)
    expect(EvolutionContract.contractOf({ request: "fix", layout }).clarifications.length).toBe(1)
    // A path is not a slash command; a slash command on its own is.
    expect(EvolutionContract.kindOf("Fix a bug in packages/locale: the wrong language is picked")).toBe("bug_fix")
    expect(EvolutionContract.kindOf("Fix /home/me/notes.md handling")).toBe("bug_fix")
    for (const place of ["/my-app/src/x.ts", "~/projects", "/tmp", "/tmp/a"]) expect(EvolutionContract.kindOf(`Fix a bug in ${place}`)).toBe("bug_fix")
    expect(EvolutionContract.kindOf("Improve /versions.")).toBe("command_improvement")
    expect(EvolutionContract.kindOf("Make /versions list the newest release first")).toBe("command_improvement")
    // Only components that exist are named.
    expect(
      EvolutionContract.contractOf({ request: "Add a new model provider", layout }).affectedComponents.every((place) =>
        place.startsWith("packages/"),
      ),
    ).toBe(true)

    const first = EvolutionContract.branchName("Improve terminal session switching", new Set())
    expect(first).toBe("evolve-improve-terminal-session")
    const second = EvolutionContract.branchName("Improve terminal session switching", new Set([first]))
    expect(second).toBe("evolve-improve-terminal-switching")
    const third = EvolutionContract.branchName(
      "Improve terminal session",
      new Set([
        first,
        "evolve-improve-terminal-steady",
        "evolve-improve-terminal-bright",
        "evolve-improve-terminal-change",
      ]),
    )
    expect(third).toBe("evolve-improve-terminal-session2")
  })
})

describe("stable snapshot", () => {
  test("captures commit, dirty and untracked work, executable, lockfiles, encrypted config and a consistent database, without touching the tree", async () => {
    const { root, repo, executable } = stableRepo()
    const status = sh(repo, "git", "status", "--porcelain")
    const live = path.join(root, "live.db")
    const db = new Sqlite(live)
    db.run("create table t(x)")
    db.run("insert into t values (42)")
    const config = path.join(root, "opencode.json")
    fs.writeFileSync(config, JSON.stringify({ provider: { secret: "sk-test" } }))
    const key = await EvolutionSnapshot.keyAt(path.join(root, "keys"))
    const folder = path.join(root, "snapshots", "snap_1")
    const manifest = await EvolutionSnapshot.capture({
      id: "snap_1",
      folder,
      repo,
      executable,
      configFiles: [config],
      flags: { injection_firewall: true },
      schemaVersion: "20261221",
      protocolVersion: "2.5.1",
      sessions: [{ id: "ses_a", updated: 1 }],
      backupDatabase: async (target) => void db.run(`VACUUM INTO '${target}'`),
      key,
    })
    db.close()
    expect(manifest.commit).toBe(sh(repo, "git", "rev-parse", "HEAD"))
    expect(manifest.branch).toBe("dev-merge")
    expect(manifest.dirty).toEqual(["packages/tui/src/app.tsx"])
    // The user's uncommitted and untracked work is encrypted at rest too.
    expect(fs.existsSync(path.join(folder, "dirty.patch.enc"))).toBe(true)
    expect(fs.readFileSync(path.join(folder, "untracked", "notes.md.enc")).toString()).not.toContain(
      "untracked user notes",
    )
    expect(manifest.untracked).toEqual(["notes.md"])
    expect(manifest.lockfiles).toEqual(["bun.lock"])
    expect(manifest.database?.integrity).toBe("ok")
    expect(manifest.executable.hash).toBe(EvolutionSnapshot.sha(new Uint8Array(fs.readFileSync(executable))))
    // Config is encrypted at rest: the secret is not readable in the snapshot.
    const stored = Object.keys(manifest.config)[0]!
    expect(fs.readFileSync(path.join(folder, stored)).toString()).not.toContain("sk-test")
    // The working tree is exactly as it was.
    expect(sh(repo, "git", "status", "--porcelain")).toBe(status)
    expect((await EvolutionSnapshot.verify(folder, key)).restorable).toBe(true)
    // Never overwritten.
    await expect(
      EvolutionSnapshot.capture({
        id: "snap_1",
        folder,
        repo,
        executable,
        configFiles: [],
        flags: {},
        schemaVersion: "x",
        protocolVersion: "x",
        sessions: [],
        key,
      }),
    ).rejects.toThrow("never overwritten")
    // A changed file, or the wrong key, makes it not restorable.
    fs.chmodSync(path.join(folder, "lockfiles", "bun.lock"), 0o600)
    fs.writeFileSync(path.join(folder, "lockfiles", "bun.lock"), "tampered")
    const tampered = await EvolutionSnapshot.verify(folder, key)
    expect(tampered.restorable).toBe(false)
    const wrong = await EvolutionSnapshot.verify(folder, new Uint8Array(32))
    expect(wrong.restorable).toBe(false)
    fs.rmSync(root, { recursive: true, force: true })
  })
})

describe("candidate environment", () => {
  test("a branch and worktree with separate folders, an environment without production secrets, and a broker for candidate-only Git", async () => {
    const { root, repo } = stableRepo()
    const paths = EvolutionCandidate.pathsOf(path.join(root, "candidates", "evolve-quiet-river-lamp"))
    await EvolutionCandidate.prepare({ repo, branch: "evolve-quiet-river-lamp", base: "HEAD", paths })
    expect(fs.existsSync(path.join(paths.source, "packages", "core"))).toBe(true)
    // The stable tree keeps the user's uncommitted work; the candidate starts from the commit.
    expect(fs.readFileSync(path.join(repo, "packages", "tui", "src", "app.tsx"), "utf8")).toContain("uncommitted")
    expect(fs.readFileSync(path.join(paths.source, "packages", "tui", "src", "app.tsx"), "utf8")).toBe(
      "export const app = 1\n",
    )
    for (const place of [
      paths.build,
      paths.bin,
      paths.logs,
      paths.cache,
      paths.tmp,
      paths.ipc,
      paths.browser,
      paths.home,
      path.dirname(paths.database),
    ])
      expect(fs.statSync(place).isDirectory()).toBe(true)
    await expect(
      EvolutionCandidate.prepare({ repo, branch: "evolve-quiet-river-lamp", base: "HEAD", paths }),
    ).rejects.toThrow("already exists")
    await expect(
      EvolutionCandidate.prepare({
        repo,
        branch: "main",
        base: "HEAD",
        paths: EvolutionCandidate.pathsOf(path.join(root, "x")),
      }),
    ).rejects.toThrow("evolve-three-words")

    const env: Readonly<Record<string, string | undefined>> = EvolutionCandidate.environment(paths, {
      missionID: "evm_1",
      base: { PATH: "/bin", OPENAI_API_KEY: "sk-prod", GITHUB_TOKEN: "ghp", HOME: "/home/me" },
    })
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.GITHUB_TOKEN).toBeUndefined()
    expect(env.HOME).toBe(paths.home)
    expect(env.OPENCODE_DB).toBe(paths.database)
    expect(EvolutionCandidate.isCandidate(env)).toBe(true)
    expect(EvolutionCandidate.isCandidate({})).toBe(false)
    expect(
      EvolutionCandidate.isolationProblems(paths, {
        productionDatabase: path.join(root, "live.db"),
        protectedPaths: [repo],
      }),
    ).toEqual([])
    expect(
      EvolutionCandidate.isolationProblems(
        { ...paths, database: path.join(root, "live.db-wal") },
        { productionDatabase: path.join(root, "live.db"), protectedPaths: [] },
      ).length,
    ).toBeGreaterThan(0)
    expect(EvolutionCandidate.isolationProblems(paths, { protectedPaths: [paths.root] }).length).toBeGreaterThan(0)

    fs.writeFileSync(path.join(paths.source, "new.ts"), "x\n")
    const gitDir = await EvolutionCandidate.gitDirOf(paths.source)
    const brokered = (args: ReadonlyArray<string>) =>
      EvolutionCandidate.broker({
        source: paths.source,
        gitDir,
        branch: "evolve-quiet-river-lamp",
        home: paths.home,
        args,
      })
    // A hook the candidate planted (the repo may point hooksPath into the worktree) never runs in the trusted process.
    fs.mkdirSync(path.join(paths.source, ".husky", "_"), { recursive: true })
    const marker = path.join(root, "hook-ran")
    fs.writeFileSync(path.join(paths.source, ".husky", "_", "pre-commit"), `#!/bin/sh\nenv > ${marker}\n`, {
      mode: 0o755,
    })
    sh(paths.source, "git", "config", "core.hooksPath", ".husky/_")
    expect((await brokered(["add", "new.ts"])).ok).toBe(true)
    expect((await brokered(["commit", "-q", "-m", "candidate change"])).ok).toBe(true)
    expect(fs.existsSync(marker)).toBe(false)
    expect(await brokered(["log", "--oneline", "-n1"])).toMatchObject({ ok: true })
    const secret = path.join(root, "secret.txt")
    fs.writeFileSync(secret, "top secret")
    for (const args of [
      ["push", "origin"],
      ["checkout", "dev-merge"],
      ["branch", "-D", "dev-merge"],
      ["update-ref", "refs/heads/dev-merge", "HEAD"],
      ["-c", "core.hooksPath=/x", "commit"],
      ["commit", "--no-verify"],
      ["config", "user.name", "x"],
      ["diff", `--output=${path.join(root, "out")}`],
      ["diff", "--no-index", secret, "/dev/null"],
      ["commit", "-F", secret],
      ["add", `--pathspec-from-file=${secret}`],
      ["add", "../secret.txt"],
      ["restore", "-s", "dev-merge", "new.ts"],
      ["commit", "-t", secret],
      ["log", `--output=${path.join(root, "out")}`],
      ["stash", "list", "--format=%H"],
      ["show", "dev-merge:../secret.txt"],
    ])
      expect((await brokered(args)).ok).toBe(false)
    expect(fs.existsSync(path.join(root, "out"))).toBe(false)
    // The stable branch never moved.
    expect(sh(repo, "git", "log", "--format=%s", "-1", "dev-merge")).toBe("stable")
    fs.rmSync(root, { recursive: true, force: true })
  })
})

const fixture = stableRepo()
const it = testEffect(
  EvolutionMissions.makeLayer(() => ({
    repo: fixture.repo,
    executable: fixture.executable,
    candidates: path.join(fixture.root, "candidates"),
    home: path.join(fixture.root, "evolution-home"),
    configFiles: [],
    protectedPaths: [fixture.repo],
    copyExecutable: true,
  })).pipe(
    Layer.provideMerge(
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Global.node, RuntimeScheduler.node]), [
        Database.node.replace(Database.configured({ path: ":memory:" })),
        Global.node.replace(tempGlobalLayer),
      ]),
    ),
  ),
)

describe("evolution missions", () => {
  it.live(
    "opening grants nothing; only the person's confirmed authorization through the trusted interface prepares a candidate",
    () =>
      Effect.gen(function* () {
        const missions = yield* EvolutionMissions.Service
        const mission = yield* missions.open({
          projectID: "prj",
          request: "Improve the terminal screen for session switching so it never freezes.",
        })
        expect(mission.status).toBe("draft")
        expect(mission.branch).toMatch(/^evolve-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/)
        expect(yield* missions.authorization(mission.id)).toBeUndefined()

        const refused = (input: Parameters<EvolutionMissions.Interface["authorize"]>[0]) =>
          missions.authorize(input).pipe(
            Effect.flip,
            Effect.map((error) =>
              error instanceof EvolutionMissions.RefusedError ? error : { reason: `not found: ${error.id}` },
            ),
          )
        expect(
          (yield* refused({ id: mission.id, confirmation: mission.branch, revision: 0, origin: "codemode" })).reason,
        ).toContain("through the trusted interface")
        expect(
          (yield* refused({ id: mission.id, confirmation: mission.branch, revision: 0, origin: "tool" })).reason,
        ).toContain("trusted interface")
        expect(
          (yield* refused({ id: mission.id, confirmation: "yes", revision: 0, origin: "trusted_ui" })).reason,
        ).toContain("type the branch name")
        expect(
          (yield* refused({ id: mission.id, confirmation: mission.branch, revision: 7, origin: "trusted_ui" })).reason,
        ).toContain("changed since you saw it")

        const authorized = yield* missions.authorize({
          id: mission.id,
          confirmation: mission.branch,
          revision: 0,
          origin: "trusted_ui",
        })
        expect(["authorized", "snapshotting", "preparing", "candidate_ready"]).toContain(authorized.status)
        expect(authorized.operationID).toStartWith("rop_")
        expect(yield* missions.authorization(mission.id)).toBeDefined()
        // A second authorization of the same mission is refused (it is no longer a draft).
        expect(
          (yield* refused({
            id: mission.id,
            confirmation: mission.branch,
            revision: authorized.revision,
            origin: "trusted_ui",
          })).reason,
        ).toContain("not a draft")

        const deadline = Date.now() + 20_000
        let current = yield* missions.get(mission.id)
        while (current.status !== "candidate_ready" && current.status !== "failed" && Date.now() < deadline) {
          yield* Effect.sleep("50 millis")
          current = yield* missions.get(mission.id)
        }
        expect(current.reason ?? "").toBe("")
        expect(current.status).toBe("candidate_ready")
        expect(current.snapshot?.restorable).toBe(true)
        expect(current.snapshot?.dirtyFiles).toBe(1)
        expect(current.pins?.commit).toBe(sh(fixture.repo, "git", "rev-parse", "HEAD"))
        expect(current.pins?.subsystems.orchestration).toBeDefined()
        expect(fs.existsSync(path.join(current.candidate!.source, "packages", "core"))).toBe(true)
        const env = JSON.parse(
          fs.readFileSync(path.join(current.candidate!.root, "candidate.env.json"), "utf8"),
        ) as Record<string, string>
        expect(env[EvolutionCandidate.CANDIDATE_ENV]).toBe(mission.id)

        // Cancelling revokes the authority at once; the worktree is kept.
        const cancelled = yield* missions.cancel({ id: mission.id })
        expect(cancelled.status).toBe("cancelled")
        expect(yield* missions.authorization(mission.id)).toBeUndefined()
        expect(fs.existsSync(current.candidate!.source)).toBe(true)

        // A second mission gets a different branch.
        const other = yield* missions.open({
          projectID: "prj",
          request: "Improve the terminal screen for session switching so it never freezes.",
        })
        expect(other.branch).not.toBe(mission.branch)
        expect((yield* missions.list({ projectID: "prj" })).length).toBe(2)
      }),
  )

  it.live("a plain cancel never revokes the authority of a mission whose release is under way", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const draft = yield* missions.open({ projectID: "prj", request: "Add a new verification step for recovery." })
      yield* missions.move(draft.id, ["draft"], "promoting")
      const refusal = yield* missions.cancel({ id: draft.id }).pipe(Effect.flip)
      expect(refusal._tag).toBe("EvolutionMissions.RefusedError")
      expect((refusal as EvolutionMissions.RefusedError).reason).toContain("abandon its release instead")
      expect((yield* missions.get(draft.id)).status).toBe("promoting")
      // Quarantine is still the emergency stop: it revokes the authority, and the release controller then blocks.
      expect((yield* missions.cancel({ id: draft.id, quarantine: true })).status).toBe("promoting")
      expect(yield* missions.authorization(draft.id)).toBeUndefined()
    }),
  )

  it.live("a candidate runtime can never start or authorize an evolution", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const draft = yield* missions.open({ projectID: "prj", request: "Add a new verification step for recovery." })
      process.env[EvolutionCandidate.CANDIDATE_ENV] = "evm_parent"
      const opened = yield* missions.open({ projectID: "prj", request: "Recursive evolution" }).pipe(Effect.flip)
      const authorized = yield* missions
        .authorize({ id: draft.id, confirmation: draft.branch, revision: 0, origin: "trusted_ui" })
        .pipe(Effect.flip)
      delete process.env[EvolutionCandidate.CANDIDATE_ENV]
      expect(opened.reason).toContain("cannot start an evolution")
      expect((authorized as EvolutionMissions.RefusedError).reason).toContain("no recursive evolution")
    }),
  )
})
