import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { sql } from "drizzle-orm"
import { Effect, Layer, Stream } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EvolutionDevelopment } from "@opencode/core/evolution/development"
import { EvolutionMissions } from "@opencode/core/evolution/mission"
import { EvolutionRelease } from "@opencode/core/evolution/release"
import { EvolutionVerification } from "@opencode/core/evolution/verification"
import { EvolutionInventory } from "@opencode/core/evolution/inventory"
import { migrations as realMigrations } from "@opencode/core/database/migration.gen"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { Session } from "@opencode/core/session"
import { SessionSchema } from "@opencode/core/session/schema"
import { SessionEvent } from "@opencode/schema/session-event"
import { Evolution } from "@opencode/schema/evolution"
import { EvolutionReleaseTable } from "@opencode/core/evolution/sql"
import { eq } from "drizzle-orm"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }
const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, { cwd, env })
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/**
 * The fixture's migration index: the live test database already ran the harness's own migrations, so the index lists
 * them (with nothing left to do) before the fixture's own, exactly as a real stable checkout's index would.
 */
const migrationIndex = (extra: ReadonlyArray<string>) =>
  `export const migrations = [${[
    ...realMigrations.map((item) => `{ id: "${item.id}", statements: [] }`),
    `{ id: "20990101000000_existing", statements: ["CREATE TABLE IF NOT EXISTS evolve_fixture (id TEXT PRIMARY KEY)"] }`,
    ...extra,
  ].join(", ")}]\n`

/** A stable checkout with real package scripts, migrations and an OpenAPI document; a second worktree stands for "the running harness". */
const fixture = (() => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-release-"))
  const repo = path.join(root, "stable")
  const core = path.join(repo, "packages", "core")
  write(path.join(core, "package.json"), JSON.stringify({ name: "core", scripts: { typecheck: "true", test: "grep -q 'resumable = true' src/orchestration/spine.ts" } }))
  write(path.join(core, "src", "orchestration", "spine.ts"), "export const spine = 1\n")
  write(path.join(core, "src", "database", "migration.gen.ts"), migrationIndex([]))
  // Like the real CLI, it starts only with the preload its own folder's bunfig.toml names.
  write(path.join(repo, "packages", "cli", "bunfig.toml"), 'preload = ["./preload.ts"]\n')
  write(path.join(repo, "packages", "cli", "preload.ts"), "globalThis.preloaded = true\n")
  write(path.join(repo, "packages", "cli", "src", "index.ts"), "if (!globalThis.preloaded) process.exit(3); console.log('1.0.0')\n")
  write(path.join(repo, "packages", "protocol", "openapi.json"), `${JSON.stringify({ paths: { "/a": { get: {} } } })}\n`)
  write(path.join(repo, "README.md"), "stable\n")
  sh(repo, "git", "init", "-q", "-b", "dev-merge")
  sh(repo, "git", "add", "-A")
  sh(repo, "git", "commit", "-q", "-m", "stable")
  const executable = path.join(root, "opencode-bin")
  fs.writeFileSync(executable, "#!/bin/sh\necho stable\n", { mode: 0o755 })
  const running = path.join(root, "running")
  sh(repo, "git", "worktree", "add", "-q", "--detach", running, "HEAD")
  const config = path.join(root, "config", "opencode.json")
  write(config, JSON.stringify({ theme: "original" }))
  return { root, repo, executable, running, config }
})()

const reports = new Map<string, Evolution.VerificationReport>()
const verificationStub = Layer.succeed(
  EvolutionVerification.Service,
  EvolutionVerification.Service.of({
    verify: () => Effect.die("not used"),
    compare: () => Effect.die("not used"),
    report: (id) => Effect.succeed(reports.get(id)),
    run: Effect.void,
  }),
)

let hook: ((step: Evolution.ReleaseStatus, release: Evolution.Release) => void) | undefined
/** Where "this process" runs from: the stable checkout itself (checkout mode) or elsewhere (direct mode). */
let runningFrom = fixture.repo
const live = path.join(fixture.root, "live.db")
const it = testEffect(
  EvolutionRelease.makeLayer({
    runner: EvolutionDevelopment.shellRunner,
    moduleRoot: () => runningFrom,
    harnessHome: path.join(fixture.root, "harness"),
    beforeStep: (step, release) => Effect.sync(() => hook?.(step, release)),
    safePointPollMs: 50,
  }).pipe(
    Layer.provideMerge(verificationStub),
    Layer.provideMerge(
      EvolutionMissions.makeLayer(() => ({
        repo: fixture.repo,
        executable: fixture.executable,
        candidates: path.join(fixture.root, "candidates"),
        home: path.join(fixture.root, "evolution-home"),
        configFiles: [fixture.config],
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
      yield* Effect.sleep("50 millis")
      value = yield* read
    }
    return value
  })

/** A mission whose candidate committed a change and passed verification: awaiting the person's approval. */
const readyMission = (request: string, change: (source: string) => void) =>
  Effect.gen(function* () {
    const missions = yield* EvolutionMissions.Service
    const opened = yield* missions.open({ projectID: "prj", request })
    yield* missions.authorize({ id: opened.id, confirmation: opened.branch, revision: 0, origin: "trusted_ui" })
    const mission = yield* until(missions.get(opened.id).pipe(Effect.orDie), (value) => value.status === "candidate_ready" || value.status === "failed")
    expect(mission.status).toBe("candidate_ready")
    const source = mission.candidate!.source
    change(source)
    sh(source, "git", "add", "-A")
    sh(source, "git", "commit", "-q", "-m", "candidate change")
    const tree = sh(source, "git", "rev-parse", "HEAD^{tree}")
    reports.set(mission.id, { missionID: mission.id, commit: sh(source, "git", "rev-parse", "HEAD"), tree, base: "", contractRevision: 0, buildHash: "build", environment: {}, status: "passed", checks: [], startedAt: 0, fresh: true })
    yield* missions.move(mission.id, ["candidate_ready"], "awaiting_approval")
    return { mission, source }
  })

const feature = (source: string) => {
  write(path.join(source, "packages", "core", "src", "orchestration", "spine.ts"), "export const spine = 1\nexport const resumable = true\n")
  write(path.join(source, "packages", "core", "src", "database", "migration.gen.ts"), migrationIndex([`{ id: "20990102000000_note", statements: ["ALTER TABLE session_v2 ADD COLUMN evolve_note text"] }`]))
}

describe("release inventory rules", () => {
  test("migrations are classified by what older code can still read", () => {
    const file = (statements: ReadonlyArray<string>) => `const migration = { id: "x", statements: [${statements.map((item) => `\`${item.replaceAll("`", "\\`")}\``).join(", ")}] }\nexport default migration\n`
    expect(EvolutionInventory.classify("a", file(["CREATE TABLE `t` (`id` text)", "CREATE INDEX `i` ON `t` (`id`)", "ALTER TABLE `t` ADD `n` text"])).kind).toBe("expand")
    expect(EvolutionInventory.classify("b", file(["ALTER TABLE `t` ADD `n` text NOT NULL DEFAULT ''"])).kind).toBe("expand")
    expect(EvolutionInventory.classify("c", file(["ALTER TABLE `t` ADD `n` text NOT NULL"])).kind).toBe("contract")
    expect(EvolutionInventory.classify("d", file(["CREATE TABLE `__new_t` (`id` text)", "INSERT INTO `__new_t` SELECT * FROM `t`", "DROP TABLE `t`"])).kind).toBe("contract")
    expect(EvolutionInventory.classify("u", file(["CREATE UNIQUE INDEX `u` ON `t` (`id`)"])).kind).toBe("contract")
    expect(EvolutionInventory.classify("x", file(["DROP INDEX `i`"])).kind).toBe("contract")
    expect(EvolutionInventory.classify("y", file(["CREATE TABLE `a` (`id` text); DROP TABLE `b`"])).kind).toBe("contract")
    expect(EvolutionInventory.classify("z", file(["ALTER TABLE `t` ADD `r` text REFERENCES `o`(`id`)"])).kind).toBe("contract")
    expect(EvolutionInventory.splitStatements("CREATE TABLE a (x text default ';'); DROP TABLE b;")).toEqual(["CREATE TABLE a (x text default ';')", "DROP TABLE b"])
    expect(EvolutionInventory.classify("e", "const migration = { id: \"e\", up: () => Effect.void }").kind).toBe("imperative")
    expect(EvolutionInventory.classify("f", undefined).kind).toBe("unknown")
    const compat = EvolutionInventory.compatibility({ journal: ["1", "2", "3"], release: ["1"], classify: (id) => ({ id, kind: id === "2" ? "expand" : "contract", reason: "r" }) })
    expect(compat.newer.map((item) => item.id)).toEqual(["2", "3"])
    expect(compat.problems).toEqual(["the database has migration 3, which this release predates and cannot safely read past: r"])
    expect(EvolutionInventory.configConflicts({ a: "1", b: "2" }, { a: "1", b: "3", c: "4" })).toEqual(["b", "c"])
  })

  test("a manifest's seal breaks when any field changes", () => {
    const key = new Uint8Array(32).fill(7)
    const sealed = EvolutionInventory.seal(key, { id: "rel_1", status: "current", migrations: ["a"] } as unknown as Omit<Evolution.ReleaseManifest, "signature">)
    expect(EvolutionInventory.intact(key, sealed)).toBe(true)
    expect(EvolutionInventory.intact(key, { ...sealed, migrations: [] })).toBe(false)
    expect(EvolutionInventory.intact(new Uint8Array(32), sealed)).toBe(false)
  })
})

describe("release analysis", () => {
  test("an approval digest changes with any bound field", () => {
    const bound = { candidateCommit: "a", candidateTree: "t", targetBranch: "dev-merge", expectedBase: "b", buildHash: "h", migrationPlan: ["m"], operation: "merge_and_activate" as const }
    expect(EvolutionRelease.digestOf(bound)).toBe(EvolutionRelease.digestOf({ ...bound }))
    expect(EvolutionRelease.digestOf({ ...bound, expectedBase: "c" })).not.toBe(EvolutionRelease.digestOf(bound))
    expect(EvolutionRelease.digestOf({ ...bound, migrationPlan: [] })).not.toBe(EvolutionRelease.digestOf(bound))
  })

  test("activation goes through the supervisor's slots, the next start of the checkout, or directly", () => {
    const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-mode-"))
    fs.mkdirSync(path.join(home, "slots", "green"), { recursive: true })
    expect(EvolutionRelease.modeOf({ repo: fixture.repo, moduleRoot: path.join(home, "slots", "green"), harnessHome: home, cwd: home })).toBe("direct")
    fs.writeFileSync(path.join(home, "revive.ts"), "")
    expect(EvolutionRelease.modeOf({ repo: fixture.repo, moduleRoot: path.join(home, "slots", "green"), harnessHome: home, cwd: home })).toBe("supervisor")
    expect(EvolutionRelease.modeOf({ repo: fixture.repo, moduleRoot: fixture.repo, harnessHome: home, cwd: home })).toBe("checkout")
    expect(EvolutionRelease.modeOf({ repo: fixture.repo, moduleRoot: fixture.running, harnessHome: home, cwd: home })).toBe("direct")
  })
})

const home = path.join(fixture.root, "evolution-home")
/** What the CLI's pre-boot step does at the next start (it is tested in the CLI package): apply the pending change. */
const startAgain = () => {
  const pending = EvolutionRelease.readPending(home)!
  if (pending.action === "activate") sh(fixture.repo, "git", "merge", "-q", "--ff-only", pending.to)
  if (pending.action === "restore") sh(fixture.repo, "git", "reset", "-q", "--keep", pending.to)
  fs.writeFileSync(EvolutionRelease.pendingResultFile(home), JSON.stringify({ releaseID: pending.releaseID, action: pending.action, ok: true, detail: "applied" }))
  fs.rmSync(EvolutionRelease.pendingFile(home))
  return pending
}

describe("the trusted release controller", () => {
  it.live("a new draft is reported as not authorized yet, not as having lost its authority", () =>
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const opened = yield* missions.open({ projectID: "prj_draft", request: "Explain a blocked merge." })
      const releases = yield* EvolutionRelease.Service
      expect((yield* releases.preview(opened.id)).refusals).toEqual([
        "the mission is draft; approval needs a candidate awaiting approval",
        "the mission is not authorized yet",
        "no candidate has been created yet",
      ])
    }),
  )

  it.live("binds the approval to the exact commit and base, merges under trusted control, reconciles a moved branch, re-verifies the merged commit, switches the running checkout only at its next start, and restores the last good release when health checks fail", () =>
    Effect.gen(function* () {
      runningFrom = fixture.repo
      const releases = yield* EvolutionRelease.Service
      const missions = yield* EvolutionMissions.Service
      const { mission } = yield* readyMission("Keep orchestration runs resumable after a worker times out.", feature)
      const preview = yield* releases.preview(mission.id)
      expect(preview.refusals).toEqual([])
      expect(preview.targetBranch).toBe("dev-merge")
      expect(preview.migrationPlan).toEqual(["20990102000000_note"])
      expect(preview.changedFiles).toContain("packages/core/src/orchestration/spine.ts")
      const reason = (effect: Effect.Effect<unknown, { readonly _tag: string }>) => effect.pipe(Effect.flip, Effect.map((error) => ("reason" in error ? String(error.reason) : error._tag)))
      expect(yield* reason(releases.approve({ id: mission.id, confirmation: mission.branch, candidateCommit: preview.candidateCommit, expectedBase: preview.expectedBase, origin: "codemode" }))).toContain("only the person")
      expect(yield* reason(releases.approve({ id: mission.id, confirmation: "wrong", candidateCommit: preview.candidateCommit, expectedBase: preview.expectedBase, origin: "trusted_ui" }))).toContain("type the branch name")
      expect(yield* reason(releases.approve({ id: mission.id, confirmation: mission.branch, candidateCommit: preview.candidateCommit, expectedBase: "0".repeat(40), origin: "trusted_ui" }))).toContain("changed since you reviewed")

      // The stable branch advances once while the release prepares: it is merged again on the new head.
      let moved = false
      hook = (step) => {
        if (step !== "building" || moved) return
        moved = true
        write(path.join(fixture.repo, "README.md"), "stable, moved on\n")
        sh(fixture.repo, "git", "commit", "-q", "-am", "stable moved")
      }
      // Two sessions the person deletes while the release is under way: one during activation, one before the restart.
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      yield* db.run(sql`INSERT INTO project (id, worktree, sandboxes, time_created, time_updated) VALUES ('prj', '/', '[]', 0, 0)`).pipe(Effect.orDie)
      const add = (id: string) => db.run(sql`INSERT INTO session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated) VALUES (${id}, 'prj', ${id}, '/', ${id}, '1', 1, 1)`).pipe(Effect.orDie)
      const remove = (id: string) =>
        bus.publish(SessionEvent.Deleted, { sessionID: SessionSchema.ID.make(id) }).pipe(Effect.andThen(db.run(sql`DELETE FROM session_v2 WHERE id = ${id}`)), Effect.orDie)
      yield* Effect.forEach(["ses_early", "ses_late", "ses_kept"], add)
      const services = yield* Effect.context<never>()
      const moving = hook
      hook = (step, release) => {
        moving?.(step, release)
        if (step === "activating") void Effect.runPromiseWith(services)(remove("ses_early"))
      }
      const approved = yield* releases.approve({ id: mission.id, confirmation: mission.branch, candidateCommit: preview.candidateCommit, expectedBase: preview.expectedBase, origin: "trusted_ui" })
      expect(approved.approval.digest).toMatch(/^[0-9a-f]{64}$/)
      expect((yield* missions.get(mission.id)).status).toBe("promoting")
      const done = yield* until(releases.get(approved.id).pipe(Effect.orDie), (value) => !["approved", "merging", "building", "verifying", "reconciling", "waiting_safe_point", "activating"].includes(value.status))
      hook = undefined
      expect(done.status, JSON.stringify(done.progress.at(-1)) + JSON.stringify(done.gates)).toBe("pending_restart")
      expect(done.reconciliations).toBe(1)
      expect(done.mode).toBe("checkout")
      const newBase = sh(fixture.repo, "git", "rev-parse", "HEAD")
      expect(done.base).toBe(newBase)
      // The merge commit has the moved stable head and the approved candidate as parents, under a private ref.
      expect(sh(fixture.repo, "git", "rev-parse", `${done.mergedCommit}^1`)).toBe(newBase)
      expect(sh(fixture.repo, "git", "rev-parse", `${done.mergedCommit}^2`)).toBe(preview.candidateCommit)
      expect(sh(fixture.repo, "git", "rev-parse", `refs/opencode/releases/${done.id}`)).toBe(done.mergedCommit!)
      // The gates ran on the merged commit, with the stable base's own test script.
      const gate = new Map(done.gates.map((check) => [check.category, check]))
      expect(gate.get("tests")).toMatchObject({ status: "passed" })
      expect(gate.get("tests")!.evidence[0]).toMatchObject({ commit: done.mergedCommit!, command: "grep -q 'resumable = true' src/orchestration/spine.ts" })
      expect(gate.get("typecheck")?.status).toBe("passed")
      expect(gate.get("protocol")?.status).toBe("passed")
      expect(gate.get("test_integrity")?.status).toBe("passed")
      expect(gate.get("migration"), JSON.stringify(gate.get("migration"))).toMatchObject({ status: "passed" })
      expect(gate.get("migration")!.details).toContain("applied 20990102000000_note")
      // The running checkout is untouched until it starts again; the change waits for the pre-boot step.
      expect(fs.readFileSync(path.join(fixture.repo, "packages", "core", "src", "orchestration", "spine.ts"), "utf8")).not.toContain("resumable")
      expect(EvolutionRelease.readPending(home)).toMatchObject({ releaseID: done.id, action: "activate", from: newBase, to: done.mergedCommit })
      expect(fs.statSync(done.checkpoint!).mode & 0o777).toBe(0o600)
      expect(done.progress.map((item) => item.step)).toEqual(expect.arrayContaining(["approved", "reconciling", "merging", "building", "verifying", "waiting_safe_point", "activating", "pending_restart"]))

      // Another approval while this release waits is refused.
      const { mission: second } = yield* readyMission("Add a short note to orchestration sessions.", (source) => write(path.join(source, "NOTE.md"), "note\n"))
      const secondPreview = yield* releases.preview(second.id)
      expect(yield* reason(releases.approve({ id: second.id, confirmation: second.branch, candidateCommit: secondPreview.candidateCommit, expectedBase: secondPreview.expectedBase, origin: "trusted_ui" }))).toContain("another release")

      // Before the restart, nothing to check; after it, the release runs, but a required capability is missing.
      expect(yield* releases.watchdog()).toBeUndefined()
      yield* remove("ses_late")
      expect((yield* releases.get(done.id)).sessionRevisions?.map((item) => item.id)).toEqual(["ses_kept"])
      startAgain()
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD")).toBe(done.mergedCommit!)
      yield* db.run(sql`INSERT OR IGNORE INTO migration (id, time_completed) VALUES ('20990101000000_existing', 0), ('20990102000000_note', 0)`).pipe(Effect.orDie)
      const restoring = yield* releases.watchdog({ server: Effect.succeed(true), keel: Effect.succeed(false) })
      expect(restoring?.status, JSON.stringify(restoring?.progress.at(-1))).toBe("restoring")
      expect(restoring!.health.find((check) => check.summary.startsWith("keel"))?.status).toBe("failed")
      expect(restoring!.health.find((check) => check.category === "migration")?.status).toBe("passed")
      expect(restoring!.health.find((check) => check.category === "sessions")?.status).toBe("passed")
      expect(restoring!.health.find((check) => check.category === "connectivity")?.status).toBe("passed")
      // The return to the last good commit also waits for the next start, then is recorded.
      expect(EvolutionRelease.readPending(home)).toMatchObject({ action: "restore", from: done.mergedCommit, to: newBase })
      startAgain()
      const restored = yield* releases.watchdog()
      expect(restored?.status).toBe("restored")
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD")).toBe(newBase)
      expect(sh(fixture.repo, "git", "rev-parse", `refs/opencode/releases/${done.id}`)).toBe(done.mergedCommit!)
      // The mission returns to the person; no development starts by itself.
      expect((yield* missions.get(mission.id)).status).toBe("blocked")
    }),
  )

  it.live("an approval goes stale when the candidate changes; run directly, an activation is checked at once and promotes the mission", () =>
    Effect.gen(function* () {
      runningFrom = fixture.running
      const releases = yield* EvolutionRelease.Service
      const missions = yield* EvolutionMissions.Service
      const { mission: second, source } = yield* readyMission("Write a short note for orchestration operators.", (folder) => {
        feature(folder)
        write(path.join(folder, "OPERATORS.md"), "note\n")
      })
      const preview = yield* releases.preview(second.id)
      expect(preview.refusals).toEqual([])
      // The candidate gets another commit after approval: the controller stops before activation.
      hook = (step) => {
        if (step !== "verifying") return
        write(path.join(source, "LATE.md"), "late change\n")
        sh(source, "git", "add", "-A")
        sh(source, "git", "commit", "-q", "-m", "late")
      }
      const approved = yield* releases.approve({ id: second.id, confirmation: second.branch, candidateCommit: preview.candidateCommit, expectedBase: preview.expectedBase, origin: "trusted_ui" })
      const stale = yield* until(releases.get(approved.id).pipe(Effect.orDie), (value) => ["invalidated", "failed", "activated", "healthy", "blocked"].includes(value.status))
      hook = undefined
      expect(stale.status, JSON.stringify(stale.progress.at(-1))).toBe("invalidated")
      expect(stale.reason).toContain("changed after approval")
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD")).toBe(stale.base)

      // Approved again at its new commit (verified again), it activates and passes its checks at once.
      const tree = sh(source, "git", "rev-parse", "HEAD^{tree}")
      reports.set(second.id, { ...reports.get(second.id)!, commit: sh(source, "git", "rev-parse", "HEAD"), tree })
      yield* missions.move(second.id, ["blocked"], "awaiting_approval")
      const again = yield* releases.preview(second.id)
      expect(again.refusals).toEqual([])
      const approvedAgain = yield* releases.approve({ id: second.id, confirmation: second.branch, candidateCommit: again.candidateCommit, expectedBase: again.expectedBase, origin: "trusted_ui" })
      const healthy = yield* until(releases.get(approvedAgain.id).pipe(Effect.orDie), (value) => ["invalidated", "failed", "healthy", "blocked", "restored"].includes(value.status))
      expect(healthy.status, JSON.stringify(healthy.progress.at(-1)) + JSON.stringify(healthy.health)).toBe("healthy")
      expect(healthy.mode).toBe("direct")
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD")).toBe(healthy.mergedCommit!)
      expect((yield* missions.get(second.id)).status).toBe("promoted")
      expect((yield* releases.list({ missionID: second.id })).map((item) => item.status)).toEqual(["healthy", "invalidated"])

      // The healthy release joins the inventory: a sealed manifest, its configuration and build retained, the recovery
      // launcher's index and the launcher itself installed; the mission's candidate authority ends.
      const first = (yield* releases.history())[0]!
      expect(first).toMatchObject({ intact: true, manifest: { id: healthy.id, status: "current", sourceCommit: healthy.mergedCommit, missionID: second.id } })
      expect(first.manifest.migrations).toContain("20990102000000_note")
      expect(first.manifest.executable.kind).toBe("source")
      expect(first.manifest.provenance.candidateCommit).toBe(again.candidateCommit)
      expect(first.manifest.activations[0]!.action).toBe("activated")
      const index = JSON.parse(fs.readFileSync(path.join(home, "releases", "inventory.json"), "utf8")) as { readonly releases: ReadonlyArray<{ readonly id: string }>; readonly database?: string }
      // The version it replaced is retained as well, so even the first release can be rolled back.
      const replaced = (yield* releases.history()).find((entry) => entry.manifest.id !== healthy.id)!
      expect(replaced).toMatchObject({ intact: true, manifest: { status: "retained", sourceCommit: healthy.base, executable: { kind: "source" } } })
      expect(replaced.manifest.id).toMatch(/^rel_\d{14}_[0-9a-f]{6}$/)
      expect((yield* releases.rollbackPreview(replaced.manifest.id)).problems).toEqual([])
      expect(index.releases.map((item) => item.id)).toEqual([healthy.id, replaced.manifest.id])
      expect(index.database).toBe(live)
      expect(fs.statSync(path.join(fixture.root, "harness", "recover.ts")).mode & 0o777).toBe(0o555)
      expect(yield* missions.authorization(second.id)).toBeUndefined()

      // A second release (adding a column: an expansion), then a rollback to the first: a new commit on the stable branch
      // with the first release's tree (history kept), through the same safe activation and checks; the database stays.
      const { mission: third } = yield* readyMission("Record how long orchestration workers ran.", (folder) => {
        feature(folder)
        write(path.join(folder, "OPERATORS.md"), "note\n")
        write(
          path.join(folder, "packages", "core", "src", "database", "migration.gen.ts"),
          migrationIndex([`{ id: "20990102000000_note", statements: ["ALTER TABLE session_v2 ADD COLUMN evolve_note text"] }`, `{ id: "20990103000000_duration", statements: ["ALTER TABLE session_v2 ADD COLUMN evolve_duration integer"] }`]),
        )
      })
      const thirdPreview = yield* releases.preview(third.id)
      const thirdRelease = yield* releases.approve({ id: third.id, confirmation: third.branch, candidateCommit: thirdPreview.candidateCommit, expectedBase: thirdPreview.expectedBase, origin: "trusted_ui" })
      const thirdHealthy = yield* until(releases.get(thirdRelease.id).pipe(Effect.orDie), (value) => ["invalidated", "failed", "healthy", "blocked", "restored"].includes(value.status))
      expect(thirdHealthy.status, JSON.stringify(thirdHealthy.progress.at(-1))).toBe("healthy")
      // The release ran its migration when it started.
      const db = (yield* Database.Service).db
      yield* db.run(sql`INSERT OR IGNORE INTO migration (id, time_completed) VALUES ('20990103000000_duration', 0)`).pipe(Effect.orDie)
      const history = yield* releases.history()
      expect(history.map((entry) => [entry.manifest.id, entry.manifest.status])).toEqual([
        [thirdHealthy.id, "current"],
        [healthy.id, "retained"],
        [replaced.manifest.id, "retained"],
      ])
      const preview2 = yield* releases.rollbackPreview(healthy.id)
      expect(preview2.problems).toEqual([])
      expect(preview2.newerMigrations).toEqual([{ id: "20990103000000_duration", kind: "expand", reason: "it only adds tables, columns or indexes" }])
      expect((yield* releases.rollbackPreview(thirdHealthy.id)).problems).toContain("it is already the current release")
      const reason = (effect: Effect.Effect<unknown, { readonly _tag: string }>) => effect.pipe(Effect.flip, Effect.map((error) => ("reason" in error ? String(error.reason) : error._tag)))
      expect(yield* reason(releases.rollback({ releaseID: healthy.id, confirmation: "wrong", origin: "trusted_ui" }))).toContain("type the release id")
      expect(yield* reason(releases.rollback({ releaseID: healthy.id, confirmation: healthy.id, origin: "codemode" }))).toContain("only the person")
      // The person changed a setting since the first release; they choose that release's configuration explicitly.
      fs.writeFileSync(fixture.config, JSON.stringify({ theme: "newer" }))
      expect((yield* releases.rollbackPreview(healthy.id)).configConflicts).toEqual([fixture.config])
      const before = sh(fixture.repo, "git", "rev-parse", "HEAD")
      const rolling = yield* releases.rollback({ releaseID: healthy.id, confirmation: healthy.id, restoreConfig: true, origin: "trusted_ui" })
      const rolled = yield* until(releases.get(rolling.id).pipe(Effect.orDie), (value) => ["invalidated", "failed", "healthy", "blocked", "restored"].includes(value.status))
      expect(rolled.status, JSON.stringify(rolled.progress.at(-1)) + JSON.stringify(rolled.gates)).toBe("healthy")
      expect(rolled.gates.find((check) => check.category === "build")?.status).toBe("passed")
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD^{tree}")).toBe(healthy.mergedTree!)
      // The release's configuration is back, and the newer one is kept beside it.
      expect(JSON.parse(fs.readFileSync(fixture.config, "utf8"))).toEqual({ theme: "original" })
      expect(fs.readFileSync(path.join(home, "releases", rolling.id, "config-before", encodeURIComponent(fixture.config)), "utf8")).toContain("newer")
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD^")).toBe(before)
      const after = yield* releases.history()
      expect(after.find((entry) => entry.manifest.id === healthy.id)?.manifest).toMatchObject({ status: "current" })
      expect(after.find((entry) => entry.manifest.id === healthy.id)!.manifest.activations.at(-1)!.action).toBe("rolled_back_to")
      expect(after.find((entry) => entry.manifest.id === thirdHealthy.id)!.manifest.activations.at(-1)!.action).toBe("rolled_back_from")
      // The newer migration's column and data stay: nothing replaced the database.
      expect((yield* db.all<{ readonly id: string }>(sql`SELECT id FROM migration WHERE id = '20990103000000_duration'`).pipe(Effect.orDie)).length).toBe(1)
      expect(after.every((entry) => entry.intact)).toBe(true)
      // From the first release, the person can go back to what ran before it.
      const undoing = yield* releases.rollback({ releaseID: replaced.manifest.id, confirmation: replaced.manifest.id, origin: "trusted_ui" })
      const undone = yield* until(releases.get(undoing.id).pipe(Effect.orDie), (value) => ["invalidated", "failed", "healthy", "blocked", "restored"].includes(value.status))
      expect(undone.status, JSON.stringify(undone.progress.at(-1)) + JSON.stringify(undone.gates)).toBe("healthy")
      expect(sh(fixture.repo, "git", "rev-parse", "HEAD^{tree}")).toBe(replaced.manifest.sourceTree)
      expect((yield* releases.history()).find((entry) => entry.manifest.id === replaced.manifest.id)?.manifest.status).toBe("current")
      // And forward again to the release; the next test starts from it.
      const redoing = yield* releases.rollback({ releaseID: healthy.id, confirmation: healthy.id, origin: "trusted_ui" })
      const redone = yield* until(releases.get(redoing.id).pipe(Effect.orDie), (value) => ["invalidated", "failed", "healthy", "blocked", "restored"].includes(value.status))
      expect(redone.status, JSON.stringify(redone.progress.at(-1))).toBe("healthy")
      // A manifest changed on disk is no longer trusted.
      const file = path.join(home, "releases", thirdHealthy.id, "manifest.json")
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(thirdHealthy.mergedCommit!, "0".repeat(40)))
      expect((yield* releases.history()).find((entry) => entry.manifest.id === thirdHealthy.id)?.intact).toBe(false)
      expect((yield* releases.rollbackPreview(thirdHealthy.id)).problems.join(" ")).toContain("not trusted")
    }),
  )
  it.live("a fault mid-release fails it with its progress kept, and a release a crash left mid-way resumes to the same merge and completes", () =>
    Effect.gen(function* () {
      runningFrom = fixture.running
      const releases = yield* EvolutionRelease.Service
      const missions = yield* EvolutionMissions.Service
      const bus = yield* Bus.Service
      const seen: string[] = []
      yield* bus.subscribe(Evolution.Event.ReleaseChanged).pipe(
        Stream.runForEach((event) => Effect.sync(() => seen.push(`${event.data.status}`))),
        Effect.forkChild({ startImmediately: true }),
      )
      const { mission } = yield* readyMission("Document how orchestration recovers after a crash.", (folder) => write(path.join(folder, "RECOVERY.md"), "how runs recover\n"))
      const preview = yield* releases.preview(mission.id)
      // Fault injection: the process dies between building and verifying.
      hook = (step) => {
        if (step === "verifying") throw new Error("injected fault")
      }
      const approved = yield* releases.approve({ id: mission.id, confirmation: mission.branch, candidateCommit: preview.candidateCommit, expectedBase: preview.expectedBase, origin: "trusted_ui" })
      const faulted = yield* until(releases.get(approved.id).pipe(Effect.orDie), (value) => ["failed", "healthy", "blocked", "invalidated"].includes(value.status))
      hook = undefined
      expect(faulted.status).toBe("failed")
      expect(faulted.reason).toBe("the release stopped unexpectedly; its progress is kept")
      expect(faulted.progress.map((item) => item.step)).toEqual(expect.arrayContaining(["approved", "merging", "building", "verifying", "failed"]))
      expect((yield* missions.get(mission.id)).status).toBe("blocked")
      // The typed release events followed every step.
      expect(seen).toEqual(expect.arrayContaining(["approved", "merging", "building", "verifying", "failed"]))

      // A crash instead (nothing recorded the failure): the durable row says "building". The next start resumes it from
      // the top; the merge is recomputed to the same commit, and the release completes.
      const db = (yield* Database.Service).db
      const crashed = { ...faulted, status: "building" as const, reason: undefined, progress: faulted.progress.filter((item) => item.step !== "failed") }
      yield* db.update(EvolutionReleaseTable).set({ status: "building", release: crashed }).where(eq(EvolutionReleaseTable.id, faulted.id)).run().pipe(Effect.orDie)
      yield* missions.move(mission.id, ["blocked"], "promoting")
      yield* releases.run
      const resumed = yield* until(releases.get(faulted.id).pipe(Effect.orDie), (value) => ["failed", "healthy", "blocked", "invalidated", "restored"].includes(value.status))
      expect(resumed.status, JSON.stringify(resumed.progress.at(-1))).toBe("healthy")
      expect(resumed.mergedCommit).toBe(faulted.mergedCommit)
      expect((yield* missions.get(mission.id)).status).toBe("promoted")
      // Its supply chain was inspected on the merged commit (the fixture has no lockfile change).
      expect(resumed.gates.find((check) => check.category === "supply_chain")).toMatchObject({ status: "passed", summary: "no dependency change" })
      // Leave the inventory as the next test expects: roll this release's mission out of the way.
      expect((yield* releases.history())[0]?.manifest.id).toBe(resumed.id)
    }),
  )
})
