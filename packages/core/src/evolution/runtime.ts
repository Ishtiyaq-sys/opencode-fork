export * as EvolutionRuntime from "./runtime.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { Context, Effect, Layer, Schema, Semaphore, Stream } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import type { Evolution } from "@opencode/schema/evolution"
import { PersistentPty as PersistentPtySchema } from "@opencode/schema/persistent-pty"
import { Bus } from "../bus.js"
import { HarnessFirewall } from "../harness/firewall.js"
import { PersistentPty } from "../persistent-pty.js"
import type { Pty } from "../pty.js"
import type { Session } from "../session.js"
import { EvolutionCandidate } from "./candidate.js"
import { EvolutionDevelopment } from "./development.js"
import { EvolutionMissions } from "./mission.js"

/**
 * `§8.6`–`§8.9`: the candidate's runtime and workspace actions, for the person through the trusted interface.
 *
 * - Launch runs the candidate's own CLI from its worktree in a persistent terminal of the person's session (so it can be
 *   detached, reattached and survives the TUI closing), confined by bubblewrap to the candidate's folders and started from
 *   exactly the candidate environment (`--clearenv`): no production secret, its own database, config, logs and runtime
 *   folders. Credentials reach it only when the person names them. Without bubblewrap it refuses (fail closed); `run` is
 *   the accessible alternative: one candidate command, its output returned as text.
 * - Reset & Pull Latest previews first (current and proposed commit, modified, untracked and conflicting files, incoming
 *   changes, what each strategy keeps or discards), checkpoints the candidate's work, then resets, merges or rebases the
 *   candidate branch only, onto the stable branch the mission was pinned from. A reset needs the branch name typed. Evidence
 *   is invalidated and development restarts to rebuild and retest.
 * - Checkpoints save the candidate HEAD, its uncommitted changes and untracked files outside the worktree; restoring one
 *   checkpoints the current state first.
 * - Diagnostics report missing worktrees, broken Git state, missing folders, stuck steps, a gone runtime, missing tools and
 *   partly prepared releases, each with a remedy.
 *
 * Every Git command is the engine's own, pinned to the candidate's Git directory and worktree with hooks and fsmonitor off,
 * and runs only while the worktree's HEAD is the mission's candidate branch: stable source and other branches are never
 * touched.
 */

export class RefusedError extends Schema.TaggedError<RefusedError>()("EvolutionRuntime.RefusedError", { reason: Schema.String }) {}

export interface Interface {
  readonly launch: (input: Evolution.LaunchRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  readonly stop: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  readonly status: (id: string) => Effect.Effect<Evolution.RuntimeStatus, EvolutionMissions.NotFoundError>
  readonly run: (input: Evolution.RunRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.CommandEvidence, EvolutionMissions.NotFoundError | RefusedError>
  readonly build: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<ReadonlyArray<Evolution.CommandEvidence>, EvolutionMissions.NotFoundError | RefusedError>
  readonly changes: (id: string) => Effect.Effect<Evolution.Changes, EvolutionMissions.NotFoundError | RefusedError>
  readonly syncPreview: (id: string) => Effect.Effect<Evolution.SyncPreview, EvolutionMissions.NotFoundError | RefusedError>
  readonly sync: (input: Evolution.SyncRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.SyncResult, EvolutionMissions.NotFoundError | RefusedError>
  readonly checkpoints: (id: string) => Effect.Effect<ReadonlyArray<Evolution.Checkpoint>, EvolutionMissions.NotFoundError>
  readonly checkpoint: (input: Evolution.CheckpointRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Checkpoint, EvolutionMissions.NotFoundError | RefusedError>
  readonly restore: (input: Evolution.RestoreRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  readonly diagnose: (id: string) => Effect.Effect<ReadonlyArray<Evolution.Diagnostic>, EvolutionMissions.NotFoundError>
  /** Recovers a worktree an interrupted sync left mid-merge, mid-rebase or off its branch. */
  readonly repair: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  /** Records the exit of launched candidates as their terminals report it. */
  readonly watch: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/EvolutionRuntime") {}

/** The candidate CLI entry, run from source by bun: the candidate's own code, not the stable harness. */
export const ENTRY = path.join("packages", "cli", "src", "index.ts")
/** `bun` arguments that start ENTRY from the source root. In a clean checkout only the CLI's own bunfig.toml finds the JSX preload. */
export const START = ["run", "--cwd", path.join("packages", "cli"), path.join("src", "index.ts")]
const CREDENTIAL_NAME = /^[A-Z][A-Z0-9_]{1,63}$/
/** Names a shared credential may never take: they would undo the candidate's isolation. */
const RESERVED = /^(OPENCODE_|XDG_|BUN_|NODE_|LD_|DYLD_|GIT_|npm_config_|NPM_CONFIG_)|^(HOME|PATH|TMPDIR|SHELL|USER|LOGNAME|TERM|LANG|PWD)$/
const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"])
const MAX_DIFF = 200_000

const gitEnv = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "OpenCode evolution",
  GIT_AUTHOR_EMAIL: "evolution@opencode.local",
  GIT_COMMITTER_NAME: "OpenCode evolution",
  GIT_COMMITTER_EMAIL: "evolution@opencode.local",
}

/** The engine's Git, pinned to one candidate. Never through a shell; never on another worktree. */
export const gitFor = (candidate: Evolution.CandidatePaths, gitDir: string, extraEnv: Readonly<Record<string, string>> = {}) => (...args: string[]) =>
  Effect.promise(async () => {
    const child = Bun.spawn(
      [
        "git",
        "--git-dir",
        gitDir,
        "--work-tree",
        candidate.source,
        // The repository's own settings must not reach other branches, submodules a model wrote, or the object store.
        ...["core.hooksPath=/dev/null", "core.fsmonitor=false", "core.quotepath=off", "commit.gpgsign=false", "rebase.updateRefs=false", "rebase.autoStash=false", "merge.autoStash=false"]
          .concat(["submodule.recurse=false", "diff.ignoreSubmodules=all", "status.submoduleSummary=false", "gc.auto=0", "maintenance.auto=false", "core.symlinks=true"])
          .flatMap((setting) => ["-c", setting]),
        ...args,
      ],
      { cwd: candidate.source, stdout: "pipe", stderr: "pipe", env: { ...gitEnv, ...extraEnv } },
    )
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { ok: code === 0, out: out.replace(/\s+$/, ""), err: err.trim() }
  })

/** Credentials the person chose to share: named, present, and never the stable server's own. */
export const credentialsOf = (names: ReadonlyArray<string>, env: Readonly<Record<string, string | undefined>> = process.env) => {
  const refused = names.filter((name) => !CREDENTIAL_NAME.test(name) || RESERVED.test(name) || name === EvolutionCandidate.CANDIDATE_ENV)
  const missing = names.filter((name) => !refused.includes(name) && !env[name])
  return {
    refused,
    missing,
    values: Object.fromEntries(names.filter((name) => !refused.includes(name) && env[name]).map((name) => [name, env[name]!])),
  }
}

const bunPath = () => Bun.which("bun") ?? (path.basename(process.execPath).startsWith("bun") ? process.execPath : undefined)

const tailOf = async (folder: string) => {
  const entries = await fs.readdir(folder).catch(() => [] as string[])
  const stats = await Promise.all(entries.map(async (name) => ({ name, stat: await fs.stat(path.join(folder, name)).catch(() => undefined) })))
  const newest = stats.filter((item) => item.stat?.isFile()).sort((a, b) => (b.stat!.mtimeMs ?? 0) - (a.stat!.mtimeMs ?? 0))[0]
  if (!newest) return ""
  const text = await fs.readFile(path.join(folder, newest.name), "utf8").catch(() => "")
  return text.length > 4000 ? `…${text.slice(-4000)}` : text
}

export const makeLayer = (input: { readonly runner?: EvolutionDevelopment.Runner; readonly confine?: typeof HarnessFirewall.confineToFolders } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const terminals = yield* PersistentPty.Service
      const bus = yield* Bus.Service
      const runner = input.runner ?? EvolutionDevelopment.confinedRunner
      const launching = yield* Semaphore.make(1)
      const confine = input.confine ?? HarnessFirewall.confineToFolders

      const trusted = (origin: EvolutionMissions.Origin, what: string) =>
        origin === "trusted_ui" ? Effect.void : Effect.fail(new RefusedError({ reason: `only the person can ${what}, through the trusted interface` }))
      const prepared = (id: string, statuses: ReadonlyArray<Evolution.MissionStatus> = ["candidate_ready", "developing", "paused", "blocked", "awaiting_approval"]) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(id)
          if (!statuses.includes(mission.status)) return yield* new RefusedError({ reason: `the mission is ${mission.status}` })
          const candidate = mission.candidate
          if (!candidate) return yield* new RefusedError({ reason: "the mission has no candidate" })
          if (!existsSync(candidate.source)) return yield* new RefusedError({ reason: "the candidate worktree is missing; run diagnostics" })
          const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
          const git = gitFor(candidate, gitDir)
          // Every Git action is refused unless the worktree is on the mission's own branch.
          const head = yield* git("symbolic-ref", "-q", "HEAD")
          if (head.out !== `refs/heads/${mission.branch}`) return yield* new RefusedError({ reason: `the candidate worktree is not on ${mission.branch} (${head.out || "detached"}); run diagnostics` })
          return { mission, candidate, gitDir, git }
        })
      const environmentOf = (mission: Evolution.Mission, candidate: Evolution.CandidatePaths, names: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const shared = credentialsOf(names)
          if (shared.refused.length > 0) return yield* new RefusedError({ reason: `these cannot be shared with a candidate: ${shared.refused.join(", ")}` })
          if (shared.missing.length > 0) return yield* new RefusedError({ reason: `not set in the stable environment: ${shared.missing.join(", ")}` })
          return Object.fromEntries(Object.entries(EvolutionCandidate.environment(candidate, { missionID: mission.id, scoped: shared.values })).flatMap((entry) => (typeof entry[1] === "string" ? [[entry[0], entry[1]]] : []))) as Record<string, string>
        })

      /** Uncommitted and untracked work as the engine sees it (NUL-separated, so no path is misread). */
      const workState = (git: ReturnType<typeof gitFor>) =>
        Effect.gen(function* () {
          const status = yield* git("status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=all")
          const fields = status.out.split("\0")
          const entries: Array<{ readonly code: string; readonly file: string }> = []
          for (let index = 0; index < fields.length; index++) {
            const field = fields[index]!
            if (field.length < 4) continue
            const code = field.slice(0, 2)
            entries.push({ code, file: field.slice(3) })
            // A rename or copy is followed by its original path.
            if (code[0] === "R" || code[0] === "C") index++
          }
          return {
            modified: entries.filter((entry) => entry.code !== "??" && !UNMERGED.has(entry.code)).map((entry) => entry.file),
            untracked: entries.filter((entry) => entry.code === "??").map((entry) => entry.file),
            conflicting: entries.filter((entry) => UNMERGED.has(entry.code)).map((entry) => entry.file),
          }
        })

      const checkpointsOf = (candidate: Evolution.CandidatePaths) =>
        Effect.promise(async () => {
          const folder = path.join(candidate.root, "checkpoints")
          const names = await fs.readdir(folder).catch(() => [] as string[])
          const all = await Promise.all(names.map((name) => fs.readFile(path.join(folder, name, "meta.json"), "utf8").then((text) => JSON.parse(text) as Evolution.Checkpoint, () => undefined)))
          return all.filter((item): item is Evolution.Checkpoint => item !== undefined).sort((a, b) => b.timeCreated - a.timeCreated)
        })

      /** Saves HEAD, the uncommitted diff and copies of untracked files outside the worktree (where no session can write). */
      const save = (candidate: Evolution.CandidatePaths, git: ReturnType<typeof gitFor>, label: string) =>
        Effect.gen(function* () {
          const head = (yield* git("rev-parse", "HEAD")).out
          const state = yield* workState(git)
          const patch = yield* git("diff", "--binary", "HEAD")
          const id = `cp_${Date.now()}_${randomUUID().slice(0, 6)}`
          const folder = path.join(candidate.root, "checkpoints", id)
          const checkpoint: Evolution.Checkpoint = { id, label: label.slice(0, 120), head, modified: state.modified, untracked: state.untracked, timeCreated: Date.now() }
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(folder, "untracked"), { recursive: true })
            await fs.writeFile(path.join(folder, "changes.patch"), patch.out ? `${patch.out}\n` : "")
            for (const file of state.untracked) {
              const from = path.join(candidate.source, file)
              const to = path.join(folder, "untracked", file)
              await fs.mkdir(path.dirname(to), { recursive: true })
              const info = await fs.lstat(from).catch(() => undefined)
              // A link is saved as a link; a file is read without following a link swapped in meanwhile.
              if (info?.isSymbolicLink()) await fs.symlink(await fs.readlink(from), to).catch(() => undefined)
              if (info?.isFile()) {
                const handle = await fs.open(from, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => undefined)
                if (!handle) continue
                const bytes = await handle.readFile().finally(() => handle.close())
                await fs.writeFile(to, bytes)
              }
            }
            await fs.writeFile(path.join(folder, "meta.json"), JSON.stringify(checkpoint, null, 2))
          })
          // The saved commit stays reachable (never garbage-collected) under a private ref, not a branch.
          yield* git("update-ref", `refs/evolution/${path.basename(candidate.root)}/${id}`, head)
          return checkpoint
        })

      const preview = (mission: Evolution.Mission, git: ReturnType<typeof gitFor>) =>
        Effect.gen(function* () {
          const source = mission.pins?.branch
          if (!source) return yield* new RefusedError({ reason: "the mission does not record the stable branch it was pinned from" })
          const proposed = yield* git("rev-parse", "--verify", `refs/heads/${source}^{commit}`)
          if (!proposed.ok) return yield* new RefusedError({ reason: `the stable branch ${source} cannot be read` })
          const current = (yield* git("rev-parse", "HEAD")).out
          const counts = (yield* git("rev-list", "--left-right", "--count", `HEAD...${proposed.out}`)).out.split(/\s+/).map(Number)
          const ahead = counts[0] ?? 0
          const behind = counts[1] ?? 0
          const incoming = (yield* git("diff", "--name-only", `HEAD...${proposed.out}`)).out.split("\n").filter(Boolean)
          const state = yield* workState(git)
          const local = state.modified.length + state.untracked.length
          const preview: Evolution.SyncPreview = {
            branch: mission.branch,
            source,
            current,
            proposed: proposed.out,
            upToDate: behind === 0,
            ahead,
            behind,
            ...state,
            incoming,
            effects: {
              reset: `Discards ${ahead} candidate commit(s) and ${local} uncommitted or untracked change(s) (all saved to a checkpoint first) and moves ${mission.branch} to ${source} ${proposed.out.slice(0, 10)}.`,
              merge: `Keeps the candidate's ${ahead} commit(s), commits ${local} uncommitted change(s) first, and merges ${behind} new commit(s) from ${source}. Conflicts abort the merge and change nothing.`,
              rebase: `Replays the candidate's ${ahead} commit(s) on top of ${source} ${proposed.out.slice(0, 10)}, committing ${local} uncommitted change(s) first. Conflicts abort the rebase and change nothing.`,
            },
          }
          return preview
        })

      /** Returns the worktree to a checkpoint: its commit, its uncommitted changes and its untracked files and links. */
      const restoreFrom = (candidate: Evolution.CandidatePaths, git: ReturnType<typeof gitFor>, checkpoint: Evolution.Checkpoint) =>
        Effect.gen(function* () {
          const folder = path.join(candidate.root, "checkpoints", checkpoint.id)
          const reset = yield* git("reset", "--hard", checkpoint.head)
          if (!reset.ok) return `could not return to ${checkpoint.head.slice(0, 10)}: ${reset.err}`
          yield* git("clean", "-fd")
          const patch = path.join(folder, "changes.patch")
          if ((yield* Effect.promise(() => fs.stat(patch).then((info) => info.size, () => 0))) > 0) {
            const applied = yield* git("apply", "--binary", "--whitespace=nowarn", patch)
            if (!applied.ok) return `the saved changes did not apply: ${applied.err}`
          }
          const source = yield* Effect.promise(() => fs.realpath(candidate.source))
          return yield* Effect.promise(async () => {
            for (const file of checkpoint.untracked) {
              const from = path.join(folder, "untracked", file)
              const to = path.join(candidate.source, file)
              const saved = await fs.lstat(from).catch(() => undefined)
              if (!saved || !to.startsWith(`${candidate.source}${path.sep}`)) continue
              await fs.mkdir(path.dirname(to), { recursive: true })
              // Never write through a link in the worktree: the parent must resolve inside the worktree.
              const parent = await fs.realpath(path.dirname(to))
              if (parent !== source && !parent.startsWith(`${source}${path.sep}`)) continue
              await fs.rm(to, { force: true })
              if (saved.isSymbolicLink()) await fs.symlink(await fs.readlink(from), to)
              if (saved.isFile()) await fs.copyFile(from, to)
            }
            return undefined
          })
        })

      /** A sync step that needs the candidate to itself: development cannot start meanwhile and no candidate may run. */
      const quiet = (mission: Evolution.Mission) =>
        Effect.gen(function* () {
          if (!mission.runtime || mission.runtime.endedAt) return
          const live = yield* terminals.get(mission.runtime.ptyID as Pty.ID).pipe(Effect.option)
          if (live._tag === "Some" && live.value.status === "running") return yield* new RefusedError({ reason: "the candidate is running and writes its worktree; stop it first" })
        })

      /** After the candidate's code changed under it: evidence is stale, so development rebuilds and retests. */
      const afterChange = (id: string, origin: EvolutionMissions.Origin, reason: string) =>
        Effect.gen(function* () {
          yield* development.invalidate(id, "baseline")
          yield* missions.move(id, ["awaiting_approval", "candidate_ready"], "blocked", { reason })
          const current = yield* missions.get(id)
          if (current.status === "paused") return current
          return yield* development.start({ id, origin }).pipe(
            Effect.catchTag("EvolutionDevelopment.RefusedError", (error) =>
              missions.move(id, ["blocked"], "blocked", { reason: `${reason}; development did not restart: ${error.reason}` }).pipe(Effect.andThen(missions.get(id))),
            ),
          )
        })

      const service: Interface = {
        launch: (request) =>
          launching.withPermit(Effect.gen(function* () {
            yield* trusted(request.origin, "launch a candidate")
            const { mission, candidate } = yield* prepared(request.id)
            if (!existsSync(path.join(candidate.source, ENTRY))) return yield* new RefusedError({ reason: `the candidate has no ${ENTRY} to launch` })
            const bun = bunPath()
            if (!bun) return yield* new RefusedError({ reason: "bun is not available to run the candidate" })
            if (mission.runtime && !mission.runtime.endedAt) {
              const live = yield* terminals.get(mission.runtime.ptyID as Pty.ID).pipe(Effect.option)
              if (live._tag === "Some" && live.value.status === "running") return yield* new RefusedError({ reason: "the candidate is already running; attach to its terminal or stop it first" })
            }
            const credentials = request.credentials ?? []
            const env = yield* environmentOf(mission, candidate, credentials)
            const confined = yield* confine(EvolutionDevelopment.workFolders(candidate), [bun, ...START], { chdir: candidate.source, terminal: true })
            if ("refused" in confined) return yield* new RefusedError({ reason: confined.refused })
            // The environment goes to the terminal daemon, which starts the process with exactly it: never on the
            // command line, where terminal listings and process tables would show shared credentials.
            const terminal = yield* terminals
              .create(request.sessionID as Session.ID, {
                command: confined.argv[0]!,
                args: confined.argv.slice(1),
                cwd: candidate.source,
                title: `Candidate ${mission.branch}`,
                env: { ...env, TERM: "xterm-256color" },
                ...(request.cols ? { cols: request.cols } : {}),
                ...(request.rows ? { rows: request.rows } : {}),
              })
              .pipe(Effect.mapError((error) => new RefusedError({ reason: `the candidate terminal could not start: ${String((error as { message?: string }).message ?? error)}` })))
            yield* missions.setRuntime(mission.id, { ptyID: terminal.id, sessionID: request.sessionID, startedAt: Date.now(), credentials: [...credentials] })
            return yield* missions.get(mission.id)
          })),
        stop: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "stop a candidate")
            const mission = yield* missions.get(request.id)
            if (!mission.runtime || mission.runtime.endedAt) return yield* new RefusedError({ reason: "the candidate is not running" })
            yield* terminals.remove(mission.runtime.ptyID as Pty.ID).pipe(Effect.ignore)
            yield* missions.setRuntime(request.id, { ...mission.runtime, endedAt: Date.now(), stopped: true })
            return yield* missions.get(request.id)
          }),
        status: (id) =>
          Effect.gen(function* () {
            const mission = yield* missions.get(id)
            const log = mission.candidate ? yield* Effect.promise(() => tailOf(mission.candidate!.logs)) : ""
            if (!mission.runtime) return { state: "not_launched" as const, log }
            if (mission.runtime.stopped) return { state: "stopped" as const, runtime: mission.runtime, log }
            const recorded = mission.runtime.exitCode
            if (mission.runtime.endedAt) return { state: "exited" as const, runtime: mission.runtime, ...(typeof recorded === "number" ? { exitCode: recorded } : {}), log }
            const live = yield* terminals.get(mission.runtime.ptyID as Pty.ID).pipe(Effect.option)
            if (live._tag === "None") return { state: "gone" as const, runtime: mission.runtime, log }
            return {
              state: live.value.status === "running" ? ("running" as const) : ("exited" as const),
              runtime: mission.runtime,
              ...(typeof live.value.exitCode === "number" ? { exitCode: live.value.exitCode } : {}),
              log,
            }
          }),
        run: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "run the candidate")
            const { mission, candidate } = yield* prepared(request.id)
            if (!existsSync(path.join(candidate.source, ENTRY))) return yield* new RefusedError({ reason: `the candidate has no ${ENTRY} to run` })
            const env = yield* environmentOf(mission, candidate, request.credentials ?? [])
            const quoted = request.args.map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ")
            return yield* runner.run({ cwd: candidate.source, command: `bun ${START.join(" ")} ${quoted}`, env, timeoutMs: 10 * 60 * 1000, writable: EvolutionDevelopment.workFolders(candidate) })
          }),
        build: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "build a candidate")
            const { mission, candidate } = yield* prepared(request.id)
            const env = yield* environmentOf(mission, candidate, [])
            const checks = (yield* Effect.promise(() => EvolutionDevelopment.checksOf(candidate.source, mission.contract))).filter((check) => check.kind === "install" || check.kind === "typecheck")
            const evidence = yield* Effect.forEach(checks, (check) => runner.run({ cwd: check.cwd, command: check.command, env, timeoutMs: 30 * 60 * 1000, writable: EvolutionDevelopment.workFolders(candidate) }), { concurrency: 1 })
            yield* Effect.promise(async () => {
              await fs.mkdir(candidate.logs, { recursive: true })
              await fs.writeFile(path.join(candidate.logs, "build.log"), evidence.map((item) => `$ ${item.command} (exit ${item.exit}, ${item.durationMs} ms)\n${item.output}`).join("\n\n"))
            })
            return evidence
          }),
        changes: (id) =>
          Effect.gen(function* () {
            const { mission, git } = yield* prepared(id, ["candidate_ready", "developing", "paused", "blocked", "awaiting_approval", "cancelled", "quarantined", "failed"])
            const base = mission.base ?? mission.pins?.commit ?? "HEAD"
            const head = (yield* git("rev-parse", "HEAD")).out
            const names = (yield* git("diff", "--name-status", "--no-renames", base)).out.split("\n").filter(Boolean)
            const untracked = (yield* git("ls-files", "--others", "--exclude-standard")).out.split("\n").filter(Boolean)
            const stat = (yield* git("diff", "--stat", base)).out
            const diff = (yield* git("diff", base)).out
            return {
              base,
              head,
              files: [...names.map((line) => ({ status: line[0] ?? "M", file: line.slice(line.indexOf("\t") + 1) })), ...untracked.map((file) => ({ status: "?", file }))],
              stat,
              diff: diff.slice(0, MAX_DIFF),
              truncated: diff.length > MAX_DIFF,
            }
          }),
        syncPreview: (id) =>
          Effect.gen(function* () {
            const { mission, git } = yield* prepared(id)
            return yield* preview(mission, git)
          }),
        sync: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "reset or pull a candidate")
            // The Git work runs with development locked out; development restarts afterwards, outside the lock.
            const outcome = yield* development.exclusive(
              Effect.gen(function* () {
                const { mission, candidate, git } = yield* prepared(request.id, ["candidate_ready", "paused", "blocked", "awaiting_approval"])
                yield* quiet(mission)
                const seen = yield* preview(mission, git)
                if (seen.proposed !== request.proposed) return yield* new RefusedError({ reason: `${seen.source} moved since the preview (now ${seen.proposed.slice(0, 10)}); preview again` })
                if (request.strategy === "reset" && request.confirmation?.trim() !== mission.branch)
                  return yield* new RefusedError({ reason: `a reset discards candidate work: type ${mission.branch} to confirm` })
                if (seen.conflicting.length > 0) return yield* new RefusedError({ reason: `resolve or reset the conflicting files first: ${seen.conflicting.join(", ")}` })
                const saved = yield* save(candidate, git, `before ${request.strategy} onto ${seen.source} ${seen.proposed.slice(0, 10)}`)
                const done = (ok: boolean, message: string, conflicts: ReadonlyArray<string> = []) => ({ mission, seen, saved, ok, message, conflicts: [...conflicts] })
                if (request.strategy === "reset") {
                  const reset = yield* git("reset", "--hard", seen.proposed)
                  if (!reset.ok) return done(false, `reset failed: ${reset.err}`)
                  yield* git("clean", "-fd")
                  return done(true, "")
                }
                const before = (yield* git("rev-parse", "HEAD")).out
                if (seen.modified.length + seen.untracked.length > 0) {
                  yield* git("add", "-A")
                  const wip = yield* git("commit", "-q", "--no-verify", "-m", "evolve: work in progress before sync")
                  if (!wip.ok) {
                    yield* git("reset", "-q")
                    return done(false, `could not commit the work in progress: ${wip.err}`)
                  }
                }
                const moved = request.strategy === "merge" ? yield* git("merge", "--no-edit", "--no-ff", seen.proposed) : yield* git("rebase", seen.proposed)
                if (moved.ok) return done(true, "")
                const conflicts = (yield* git("diff", "--name-only", "--diff-filter=U")).out.split("\n").filter(Boolean)
                // Undo everything: the merge or rebase, then the work-in-progress commit, back to the exact earlier state.
                const aborted = yield* git(request.strategy, "--abort")
                if (!aborted.ok) {
                  yield* git("checkout", "-q", "-f", mission.branch)
                  yield* git("reset", "-q", "--hard", before)
                }
                yield* git("reset", "-q", "--soft", before)
                yield* git("reset", "-q")
                return done(false, `the ${request.strategy} stopped on conflicts and was undone; the candidate is as it was (checkpoint ${saved.id})`, conflicts)
              }),
            )
            const head = (yield* gitFor(outcome.mission.candidate!, outcome.mission.candidate!.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(outcome.mission.candidate!.source))))("rev-parse", "HEAD")).out
            if (!outcome.ok) return { mission: yield* missions.get(request.id), ok: false, head, checkpoint: outcome.saved.id, message: outcome.message, conflicts: outcome.conflicts }
            yield* missions.rebase(request.id, outcome.seen.proposed)
            const verb = request.strategy === "reset" ? "reset" : request.strategy === "merge" ? "merged" : "rebased"
            const mission = yield* afterChange(request.id, request.origin, `candidate ${verb} onto ${outcome.seen.source} ${outcome.seen.proposed.slice(0, 10)}: rebuilding and retesting`)
            return { mission, ok: true, head, checkpoint: outcome.saved.id, message: `${request.strategy} onto ${outcome.seen.source} ${outcome.seen.proposed.slice(0, 10)} done; evidence invalidated, development rebuilds and retests`, conflicts: [] }
          }),
        checkpoints: (id) =>
          Effect.gen(function* () {
            const mission = yield* missions.get(id)
            return mission.candidate ? yield* checkpointsOf(mission.candidate) : []
          }),
        checkpoint: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "save a candidate checkpoint")
            const { candidate, git } = yield* prepared(request.id)
            return yield* save(candidate, git, request.label ?? "saved by the person")
          }),
        restore: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "restore a candidate checkpoint")
            const outcome = yield* development.exclusive(
              Effect.gen(function* () {
                const { mission, candidate, git } = yield* prepared(request.id, ["candidate_ready", "paused", "blocked", "awaiting_approval"])
                yield* quiet(mission)
                if (request.confirmation.trim() !== mission.branch) return yield* new RefusedError({ reason: `restoring replaces the candidate's current work: type ${mission.branch} to confirm` })
                const found = (yield* checkpointsOf(candidate)).find((item) => item.id === request.checkpoint)
                if (!found || !/^cp_[\w-]+$/.test(found.id)) return yield* new RefusedError({ reason: `no checkpoint ${request.checkpoint}` })
                const current = yield* save(candidate, git, `before restoring ${found.id}`)
                const problem = yield* restoreFrom(candidate, git, found)
                if (!problem) return { found, problem: undefined }
                // A failed restore goes back to the state just saved, so the candidate never sits half restored.
                const rollback = yield* restoreFrom(candidate, git, current)
                return { found, problem: rollback ? `${problem}; returning to the earlier state also failed (${rollback}), see diagnostics` : `${problem}; the candidate was returned to its earlier state` }
              }),
            )
            if (outcome.problem) {
              yield* afterChange(request.id, request.origin, `restoring ${outcome.found.id} failed: re-verifying the candidate`)
              return yield* new RefusedError({ reason: outcome.problem })
            }
            return yield* afterChange(request.id, request.origin, `checkpoint ${outcome.found.id} restored: rebuilding and retesting`)
          }),
        diagnose: (id) =>
          Effect.gen(function* () {
            const mission = yield* missions.get(id)
            const out: Evolution.Diagnostic[] = []
            const add = (check: string, ok: boolean, detail: string, remedy?: string) => out.push({ check, ok, detail, ...(remedy && !ok ? { remedy } : {}) })
            const live = yield* missions.authorization(id)
            add("authority", live !== undefined, live ? `authorized until ${new Date(live.expiresAt).toISOString()}` : "no live authorization (expired, revoked or ended by a restart)", "authorize the mission again from /evolve by typing its branch")
            const candidate = mission.candidate
            if (!candidate) {
              add("candidate", false, "no candidate was prepared", "open a new mission")
              return out
            }
            const worktree = existsSync(candidate.source)
            add("worktree", worktree, worktree ? candidate.source : `missing: ${candidate.source}`, "the worktree was removed; open a new mission (its branch and checkpoints are kept)")
            const gitDir = candidate.gitDir ?? (worktree ? yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source).catch(() => "")) : "")
            const gitOk = gitDir !== "" && existsSync(gitDir)
            add("git directory", gitOk, gitOk ? gitDir : "the candidate's Git directory is missing", "run `git worktree prune` in the stable checkout and open a new mission")
            if (worktree && gitOk) {
              const git = gitFor(candidate, gitDir)
              const head = yield* git("symbolic-ref", "-q", "HEAD")
              add("branch", head.out === `refs/heads/${mission.branch}`, head.out || "detached HEAD", "repair the candidate from /evolve (it returns the worktree to its branch)")
              const interrupted = ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD"].filter((name) => existsSync(path.join(gitDir, name)))
              add("interrupted Git operation", interrupted.length === 0, interrupted.length === 0 ? "none" : `left in progress: ${interrupted.join(", ")}`, "repair the candidate from /evolve (it aborts the operation and returns to the branch)")
              const status = yield* git("status", "--porcelain=v1")
              add("git state", status.ok, status.ok ? `${status.out.split("\n").filter(Boolean).length} uncommitted change(s)` : status.err, "the worktree's Git state is corrupted; restore a checkpoint or open a new mission")
              const base = mission.base ?? mission.pins?.commit
              if (base) {
                const exists = yield* git("cat-file", "-e", `${base}^{commit}`)
                add("base commit", exists.ok, exists.ok ? base.slice(0, 12) : `${base.slice(0, 12)} is missing`, "Reset & Pull Latest to move the candidate onto the current stable branch")
              }
            }
            const missing = EvolutionDevelopment.workFolders(candidate).filter((place) => !existsSync(place))
            add("candidate folders", missing.length === 0, missing.length === 0 ? "all present" : `missing: ${missing.join(", ")}`, "the folders are recreated when the candidate is prepared again; open a new mission")
            const steps = yield* development.steps(id)
            const stuck = steps.filter((step) => step.status === "running" && mission.status !== "developing")
            add("steps", stuck.length === 0, stuck.length === 0 ? `${steps.filter((step) => step.status === "passed").length} of ${steps.length} passed` : `left running: ${stuck.map((step) => step.name).join(", ")}`, "start development again; unfinished steps are redone")
            if (mission.runtime) {
              const terminal = yield* terminals.get(mission.runtime.ptyID as Pty.ID).pipe(Effect.option)
              const runtime = mission.runtime
              add(
                "runtime",
                terminal._tag === "Some" || runtime.endedAt !== undefined,
                terminal._tag === "Some"
                  ? `terminal ${runtime.ptyID} ${terminal.value.status}`
                  : runtime.stopped
                    ? "stopped by the person"
                    : runtime.endedAt
                      ? `exited${typeof runtime.exitCode === "number" ? ` with code ${runtime.exitCode}` : ""}`
                      : "the candidate's terminal is gone (a restart or a crash)",
                "launch the candidate again",
              )
            }
            add("bun", bunPath() !== undefined, bunPath() ?? "not found", "install bun")
            const confinement = yield* confine([candidate.tmp], ["true"])
            add("confinement", !("refused" in confinement), "refused" in confinement ? confinement.refused : "bubblewrap can confine candidate processes", "install bubblewrap")
            if (mission.status === "awaiting_approval") {
              const release = steps.find((step) => step.name === "release_evidence")
              const commit = release?.evidence[0]?.commit
              const evidence = commit ? existsSync(path.join(candidate.root, "evidence", `${commit}.json`)) : false
              add("release evidence", evidence, evidence ? `evidence for ${commit!.slice(0, 12)}` : "the mission waits for approval without its evidence file", "steer or start development again to re-verify")
            }
            return out
          }),
        repair: (request) =>
          Effect.gen(function* () {
            yield* trusted(request.origin, "repair a candidate")
            return yield* development.exclusive(
              Effect.gen(function* () {
                const mission = yield* missions.get(request.id)
                const candidate = mission.candidate
                if (!candidate || !existsSync(candidate.source)) return yield* new RefusedError({ reason: "the candidate worktree is missing; open a new mission" })
                const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
                const git = gitFor(candidate, gitDir)
                if (existsSync(path.join(gitDir, "rebase-merge")) || existsSync(path.join(gitDir, "rebase-apply"))) yield* git("rebase", "--abort")
                if (existsSync(path.join(gitDir, "MERGE_HEAD"))) yield* git("merge", "--abort")
                if (existsSync(path.join(gitDir, "CHERRY_PICK_HEAD"))) yield* git("cherry-pick", "--abort")
                const head = yield* git("symbolic-ref", "-q", "HEAD")
                if (head.out !== `refs/heads/${mission.branch}`) {
                  // Only the mission's own branch is ever checked out; the worktree's changes are checkpointed by the
                  // next sync or restore, and a forced checkout keeps untracked files.
                  const branch = yield* git("rev-parse", "--verify", `refs/heads/${mission.branch}`)
                  if (!branch.ok) return yield* new RefusedError({ reason: `the branch ${mission.branch} is missing; open a new mission` })
                  const checkout = yield* git("checkout", "-q", "-f", mission.branch)
                  if (!checkout.ok) return yield* new RefusedError({ reason: `could not return to ${mission.branch}: ${checkout.err}` })
                }
                return yield* missions.get(request.id)
              }),
            )
          }),
        watch: bus.subscribe(PersistentPtySchema.Updated).pipe(
          Stream.filter((event) => event.data.terminal.status === "exited"),
          Stream.runForEach((event) =>
            Effect.gen(function* () {
              for (const mission of yield* missions.list())
                if (mission.runtime?.ptyID === event.data.terminal.id && !mission.runtime.endedAt)
                  yield* missions.setRuntime(mission.id, {
                    ...mission.runtime,
                    endedAt: Date.now(),
                    ...(typeof event.data.terminal.exitCode === "number" ? { exitCode: event.data.terminal.exitCode } : {}),
                  })
            }),
          ),
        ),
      }
      return Service.of(service)
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({ service: Service, layer, deps: [EvolutionMissions.node, EvolutionDevelopment.node, PersistentPty.node, Bus.node] })
