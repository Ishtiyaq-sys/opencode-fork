export * as EvolutionCandidate from "./candidate.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import type { Evolution } from "@opencode/schema/evolution"

/**
 * `§8.3`: the isolated candidate environment. A dedicated `evolve-three-words` branch and its own Git worktree, plus
 * separate build, executable, runtime, config, flags, database, fixtures, logs, cache, temp, IPC, browser profile and
 * home folders. The candidate's environment points every OpenCode and XDG location at those folders, carries no
 * production secret, and marks the process as a candidate so it can never start an evolution of its own.
 *
 * The worktree shares the stable repository's Git metadata, so candidate Git operations go through `broker`: an
 * allowlist of subcommands and flags, paths inside the worktree only, HEAD must be the candidate branch, and Git runs
 * from the trusted record's Git directory with hooks off and a minimal environment. No push, no other ref, no config.
 */

export const CANDIDATE_ENV = "OPENCODE_EVOLUTION_CANDIDATE"

const run = async (cwd: string, args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { ok: code === 0, out: out.trim(), err: err.trim() }
}

/** Branches and candidate folders already in use, so a new name never collides with either. */
export const taken = async (repo: string, candidatesRoot: string) => {
  const branches = (await run(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"])).out.split("\n").filter(Boolean)
  const folders = await fs.readdir(candidatesRoot).catch(() => [] as string[])
  return new Set([...branches, ...folders])
}

export const pathsOf = (root: string): Evolution.CandidatePaths => ({
  root,
  source: path.join(root, "source"),
  build: path.join(root, "build"),
  bin: path.join(root, "bin"),
  runtime: path.join(root, "runtime"),
  config: path.join(root, "config"),
  flags: path.join(root, "flags"),
  database: path.join(root, "db", "opencode.db"),
  fixtures: path.join(root, "fixtures"),
  logs: path.join(root, "logs"),
  cache: path.join(root, "cache"),
  tmp: path.join(root, "tmp"),
  ipc: path.join(root, "ipc"),
  browser: path.join(root, "browser"),
  home: path.join(root, "home"),
})

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|COOKIE|SESSION/i
/** Variables the candidate may keep: process basics and locale. Everything secret-named is dropped. */
const KEEP = new Set(["PATH", "LANG", "LC_ALL", "TERM", "COLORTERM", "SHELL", "USER", "LOGNAME", "TZ"])

/**
 * The candidate's environment: every OpenCode and XDG location inside its folders, no production secret, and only the
 * scoped credentials the trusted controller passes explicitly (for example a test-only model gateway key).
 */
export const environment = (paths: Evolution.CandidatePaths, input: { readonly missionID: string; readonly scoped?: Readonly<Record<string, string>>; readonly base?: Readonly<Record<string, string | undefined>> }) => {
  const base = input.base ?? process.env
  const kept = Object.fromEntries(
    Object.entries(base).filter((entry): entry is [string, string] => entry[1] !== undefined && KEEP.has(entry[0]) && !SECRET_NAME.test(entry[0])),
  )
  return {
    ...kept,
    HOME: paths.home,
    XDG_CONFIG_HOME: paths.config,
    XDG_DATA_HOME: paths.runtime,
    XDG_STATE_HOME: path.join(paths.runtime, "state"),
    XDG_CACHE_HOME: paths.cache,
    XDG_RUNTIME_DIR: paths.ipc,
    TMPDIR: paths.tmp,
    OPENCODE_HARNESS_HOME: path.join(paths.runtime, "harness"),
    OPENCODE_CONFIG_DIR: paths.config,
    OPENCODE_DB: paths.database,
    OPENCODE_FLAGS_FILE: path.join(paths.flags, "flags.json"),
    OPENCODE_LOG_DIR: paths.logs,
    OPENCODE_BROWSER_PROFILE: paths.browser,
    OPENCODE_TEST_FIXTURES: paths.fixtures,
    [CANDIDATE_ENV]: input.missionID,
    ...(input.scoped ?? {}),
  }
}

/** Whether this process is a candidate runtime; a candidate never starts an evolution (no recursive evolution). */
export const isCandidate = (env: Readonly<Record<string, string | undefined>> = process.env) => (env[CANDIDATE_ENV] ?? "") !== ""

/**
 * Problems that make the environment unsafe, or none. The candidate database must not be the production database or
 * share its WAL/SHM files, and no candidate folder may sit inside a protected path.
 */
export const isolationProblems = (paths: Evolution.CandidatePaths, input: { readonly productionDatabase?: string; readonly protectedPaths: ReadonlyArray<string> }) => {
  const problems: string[] = []
  if (input.productionDatabase) {
    const production = path.resolve(input.productionDatabase)
    const candidate = path.resolve(paths.database)
    if ([production, `${production}-wal`, `${production}-shm`].includes(candidate) || path.dirname(candidate) === path.dirname(production))
      problems.push("the candidate database would share the production database's folder or files")
  }
  const within = (target: string, root: string) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
  for (const [name, place] of Object.entries(paths)) {
    const hit = input.protectedPaths.find((root) => within(path.resolve(place), path.resolve(root)))
    if (hit) problems.push(`candidate ${name} folder is inside a protected path`)
  }
  return problems
}

/** Creates the branch, its worktree at `paths.source`, and the candidate folders. Fails closed on any collision. */
export const prepare = async (input: { readonly repo: string; readonly branch: string; readonly base: string; readonly paths: Evolution.CandidatePaths }) => {
  if (!/^evolve-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+$/.test(input.branch)) throw new Error(`${input.branch} is not an evolve-three-words branch name`)
  if (existsSync(input.paths.root)) throw new Error(`candidate folder ${input.paths.root} already exists`)
  if ((await run(input.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${input.branch}`])).ok) throw new Error(`branch ${input.branch} already exists`)
  await fs.mkdir(input.paths.root, { recursive: true, mode: 0o700 })
  const added = await run(input.repo, ["worktree", "add", "-b", input.branch, input.paths.source, input.base])
  if (!added.ok) {
    await fs.rm(input.paths.root, { recursive: true, force: true })
    throw new Error(`git worktree add failed: ${added.err}`)
  }
  for (const [name, place] of Object.entries(input.paths)) {
    if (name === "root" || name === "source") continue
    await fs.mkdir(name === "database" ? path.dirname(place) : place, { recursive: true, mode: 0o700 })
  }
  return input.paths
}

/** The candidate worktree's own Git directory, recorded by the trusted side right after `prepare`. */
export const gitDirOf = async (source: string) => {
  const found = await run(source, ["rev-parse", "--absolute-git-dir"])
  if (!found.ok) throw new Error(`cannot read the candidate worktree's Git directory: ${found.err}`)
  return found.out
}

type Spec = {
  /** Flags allowed exactly as written. */
  readonly flags?: ReadonlyArray<string>
  /** Flag prefixes allowed with an inline value (`--format=…`). */
  readonly prefixes?: ReadonlyArray<string>
  /** Flags that take the next argument as a free value (`-m <message>`). */
  readonly valued?: ReadonlyArray<string>
  /** What positional arguments are: revisions, paths inside the worktree, or a stash action. */
  readonly positional: "revs" | "paths" | "none" | "stash"
}

const REV = /^[A-Za-z0-9_./~^@{}-]+$/

const SPECS: Readonly<Record<string, Spec>> = {
  status: { flags: ["-s", "--short", "--porcelain", "-b", "--branch", "-uno", "-unormal", "-uall"], prefixes: ["--porcelain=", "--untracked-files="], positional: "paths" },
  diff: { flags: ["--stat", "--name-only", "--name-status", "--numstat", "--cached", "--staged", "--shortstat", "--no-color"], prefixes: ["-U", "--unified="], positional: "revs" },
  log: { flags: ["--oneline", "--stat", "--name-only", "--name-status", "--no-color", "--decorate"], prefixes: ["-n", "--max-count=", "--format=", "--pretty="], positional: "revs" },
  show: { flags: ["--stat", "--name-only", "--name-status", "--no-color", "--oneline"], prefixes: ["--format=", "--pretty="], positional: "revs" },
  "rev-parse": { flags: ["--abbrev-ref", "--short", "--verify", "--quiet"], positional: "revs" },
  add: { flags: ["-A", "--all", "-u", "--update", "-N", "--intent-to-add"], positional: "paths" },
  restore: { flags: ["--staged", "-S", "--worktree", "-W", "--source=HEAD"], positional: "paths" },
  commit: { flags: ["-q", "--quiet", "--allow-empty", "-a", "--all"], valued: ["-m", "--message"], positional: "none" },
  stash: { flags: ["-u", "--include-untracked", "-q", "--quiet"], valued: ["-m", "--message"], positional: "stash" },
}

const within = (target: string, root: string) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

/** Why the arguments are not a candidate-only command, or undefined. Every flag is allowlisted per subcommand. */
export const brokerRefusal = (source: string, args: ReadonlyArray<string>) => {
  const [sub, ...rest] = args
  if (!sub || sub.startsWith("-")) return "the broker runs a plain subcommand only"
  const spec = SPECS[sub]
  if (!spec) return `git ${sub} is not a candidate-only operation`
  let paths = false
  let stashAction = false
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]!
    if (!paths && arg === "--") {
      paths = true
      continue
    }
    if (!paths && arg.startsWith("-")) {
      if (spec.valued?.includes(arg)) {
        if (rest[index + 1] === undefined) return `${arg} needs a value`
        index++
        continue
      }
      if (spec.flags?.includes(arg) || spec.prefixes?.some((prefix) => arg.startsWith(prefix) && arg.length > prefix.length && !arg.includes("output"))) continue
      return `git ${sub} ${arg} is not allowed for a candidate`
    }
    if (spec.positional === "none") return `git ${sub} takes no ${arg}`
    if (spec.positional === "stash" && !paths) {
      if (stashAction || !["list", "show", "push", "pop", "apply"].includes(arg)) return `git stash ${arg} is not allowed for a candidate`
      stashAction = true
      continue
    }
    if (spec.positional === "revs" && !paths) {
      if (!REV.test(arg) || !within(path.resolve(source, arg), path.resolve(source))) return `${arg} is not a plain revision`
      continue
    }
    // A path: resolved against the worktree, and it must stay inside it.
    if (arg.includes(":") || !within(path.resolve(source, arg), path.resolve(source))) return `${arg} is outside the candidate worktree`
  }
  return undefined
}

/** The only environment broker Git sees: no secret, no system or global config, no hooks, no pager or editor. */
const brokerEnv = (home: string) => ({
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: home,
  LANG: "C.UTF-8",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
  GIT_PAGER: "cat",
  GIT_EDITOR: "true",
  GIT_AUTHOR_NAME: "OpenCode candidate",
  GIT_AUTHOR_EMAIL: "candidate@opencode.invalid",
  GIT_COMMITTER_NAME: "OpenCode candidate",
  GIT_COMMITTER_EMAIL: "candidate@opencode.invalid",
})

/**
 * Runs one candidate Git command for the candidate, from the trusted side. Flags are allowlisted per subcommand, paths
 * must stay in the worktree, and Git runs with the trusted record's own Git directory and worktree (never the
 * candidate-writable `.git` file), hooks and fsmonitor off, no system or global config and a minimal environment, so no
 * candidate file runs in the trusted process and no file outside the worktree is read or written.
 */
export const broker = async (input: { readonly source: string; readonly gitDir: string; readonly branch: string; readonly home: string; readonly args: ReadonlyArray<string> }) => {
  const refusal = brokerRefusal(input.source, input.args)
  if (refusal) return { ok: false as const, reason: refusal }
  const pinned = ["--git-dir", input.gitDir, "--work-tree", input.source, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.sshCommand=false", "-c", "credential.helper="]
  const exec = async (args: ReadonlyArray<string>) => {
    const child = Bun.spawn(["git", ...pinned, ...args], { cwd: input.source, stdout: "pipe", stderr: "pipe", env: brokerEnv(input.home) })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { ok: code === 0, out: out.trim(), err: err.trim() }
  }
  const head = await exec(["symbolic-ref", "--quiet", "--short", "HEAD"])
  if (!head.ok || head.out !== input.branch) return { ok: false as const, reason: `the worktree's HEAD is ${head.out || "detached"}, not ${input.branch}` }
  const result = await exec(input.args)
  return result.ok ? { ok: true as const, out: result.out } : { ok: false as const, reason: result.err || `git ${input.args[0]} failed` }
}
