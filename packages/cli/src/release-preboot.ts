// The trusted release controller's pre-boot step (`§8.13`). When OpenCode runs from its own stable checkout, a release
// cannot replace those files under the running process, so the controller leaves one pending change in the harness home
// (a fast-forward to the release, or the return to the last good commit after a failed health check) and this step
// applies it at the next start, before the rest of the CLI loads, then starts the CLI again on the new code.
//
// Self-contained on purpose (Node built-ins and Bun only): it must work whatever the checkout's other code looks like.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

interface Pending {
  readonly releaseID: string
  readonly action: "activate" | "restore"
  readonly repo: string
  readonly branch: string
  readonly from: string
  readonly to: string
}

const harnessHome = () => {
  const configured = process.env.OPENCODE_HARNESS_HOME
  return configured && path.isAbsolute(configured) ? configured : path.join(os.homedir(), ".opencode-harness")
}

const real = (place: string) => {
  try {
    return realpathSync(place)
  } catch {
    return path.resolve(place)
  }
}

/** The checkout this file runs from: the nearest folder above it holding `.git`, when the file sits under its `packages/`. */
const checkout = () => {
  const file = import.meta.path
  if (!path.isAbsolute(file) || file.startsWith("/$bunfs")) return undefined
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir))
    if (existsSync(path.join(dir, ".git"))) return file.startsWith(`${path.join(dir, "packages")}${path.sep}`) ? dir : undefined
  return undefined
}

const git = (repo: string, ...args: string[]) => {
  const result = Bun.spawnSync(["git", "-C", repo, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "merge.autoStash=false", ...args], {
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: os.homedir(), LANG: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    stdout: "pipe",
    stderr: "pipe",
  })
  return { ok: result.exitCode === 0, out: result.stdout.toString().trim(), err: result.stderr.toString().trim() }
}

/** Applies the pending change to `repo`; returns whether the checkout now holds the target commit, and why not. */
export const apply = (pending: Pending) => {
  const branch = git(pending.repo, "symbolic-ref", "-q", "HEAD")
  if (branch.out !== `refs/heads/${pending.branch}`) return { ok: false, detail: `the checkout is on ${branch.out || "a detached HEAD"}, not ${pending.branch}` }
  const head = git(pending.repo, "rev-parse", "HEAD")
  if (head.out === pending.to) return { ok: true, detail: "already at the target commit" }
  if (head.out !== pending.from) return { ok: false, detail: `the checkout is at ${head.out.slice(0, 12)}, not the expected ${pending.from.slice(0, 12)}` }
  if (git(pending.repo, "status", "--porcelain", "--untracked-files=no").out !== "") return { ok: false, detail: "the checkout has uncommitted changes to tracked files" }
  const moved = pending.action === "activate" ? git(pending.repo, "merge", "--ff-only", "--no-edit", pending.to) : git(pending.repo, "reset", "--keep", pending.to)
  if (!moved.ok) return { ok: false, detail: moved.err.split("\n").at(-1) ?? "git failed" }
  const after = git(pending.repo, "rev-parse", "HEAD")
  if (after.out !== pending.to) return { ok: false, detail: "the checkout did not reach the target commit" }
  // New locked dependencies are installed before the new code runs; if they cannot be, the checkout goes back.
  if (!git(pending.repo, "diff", "--quiet", pending.from, pending.to, "--", "bun.lock").ok && existsSync(path.join(pending.repo, "bun.lock"))) {
    const installed = Bun.spawnSync(["bun", "install", "--frozen-lockfile"], { env: process.env, cwd: pending.repo, stdout: "ignore", stderr: "pipe" })
    if (installed.exitCode !== 0) {
      git(pending.repo, "reset", "--keep", pending.from)
      return { ok: false, detail: "the release's dependencies did not install; the checkout is back where it was" }
    }
  }
  return { ok: true, detail: pending.action === "activate" ? "fast-forwarded to the release" : "returned to the last good commit" }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Every CLI process from a checkout registers itself, so a change is never applied while another one runs from it. */
export const register = (home: string, root: string) => {
  const live = path.join(home, "live")
  mkdirSync(live, { recursive: true, mode: 0o700 })
  const mine = path.join(live, `${process.pid}.json`)
  writeFileSync(mine, JSON.stringify({ pid: process.pid, root: real(root) }), { mode: 0o600 })
  process.on("exit", () => rmSync(mine, { force: true }))
}
export const othersRunning = (home: string, root: string) => {
  const live = path.join(home, "live")
  const entries = existsSync(live) ? readdirSync(live) : []
  return entries.some((name) => {
    const entry = (() => {
      try {
        return JSON.parse(readFileSync(path.join(live, name), "utf8")) as { readonly pid: number; readonly root: string }
      } catch {
        return undefined
      }
    })()
    if (!entry || entry.pid === process.pid) return false
    if (!alive(entry.pid)) {
      rmSync(path.join(live, name), { force: true })
      return false
    }
    return entry.root === real(root)
  })
}

export const run = async (home = path.join(harnessHome(), "evolution", "releases"), root = checkout()) => {
  const file = path.join(home, "pending.json")
  if (!root || !existsSync(file)) return undefined
  const pending = (() => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Pending
    } catch {
      return undefined
    }
  })()
  // Only the checkout the change was made for applies it; another checkout leaves it alone.
  if (!pending || real(pending.repo) !== real(root)) return undefined
  // Another OpenCode process still runs from this checkout (a second window, the background service): wait for it.
  if (othersRunning(home, root)) return undefined
  const outcome = apply(pending)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const temp = path.join(home, `pending.result.json.${process.pid}`)
  writeFileSync(temp, JSON.stringify({ releaseID: pending.releaseID, action: pending.action, ...outcome, at: Date.now() }), { mode: 0o600 })
  renameSync(temp, path.join(home, "pending.result.json"))
  rmSync(file, { force: true })
  return outcome.ok ? pending : undefined
}

/** Whether a change waits for the next start; if so, this process no longer holds it back. For a command that only waits. */
export const stepAsideForRelease = (at = home, from = root) => {
  if (!from || !existsSync(path.join(at, "pending.json"))) return false
  rmSync(path.join(at, "live", `${process.pid}.json`), { force: true })
  return true
}

/**
 * After a switch, a crash of the new code before its health check passed returns the checkout to the last good commit:
 * the release's own health check writes `started.json` once it passes.
 */
export const watch = (home: string, pending: Pending, exitCode: number, ranMs: number) => {
  if (pending.action !== "activate" || exitCode === 0 || ranMs > 120_000) return false
  const started = (() => {
    try {
      return JSON.parse(readFileSync(path.join(home, "started.json"), "utf8")) as { readonly releaseID?: string }
    } catch {
      return undefined
    }
  })()
  if (started?.releaseID === pending.releaseID) return false
  const outcome = apply({ ...pending, action: "restore", from: pending.to, to: pending.from })
  writeFileSync(
    path.join(home, "pending.result.json"),
    JSON.stringify({ releaseID: pending.releaseID, action: "restore", ok: outcome.ok, detail: outcome.ok ? `the release exited with ${exitCode} at start; the checkout is back on the last good commit` : outcome.detail, at: Date.now() }),
    { mode: 0o600 },
  )
  return outcome.ok
}

const home = path.join(harnessHome(), "evolution", "releases")
const root = checkout()
const resumed = process.env.OPENCODE_RELEASE_PREBOOT_DONE === "1"
// Children (shells, the service) must run the step themselves when they start.
delete process.env.OPENCODE_RELEASE_PREBOOT_DONE
const applied = resumed ? undefined : await run(home, root).catch(() => undefined)
if (root) register(home, root)
if (applied) {
  // The modules this process already parsed are the old code: start the CLI again on the release, with the same Bun
  // options and working directory.
  const started = Date.now()
  const child = Bun.spawn([process.execPath, ...process.execArgv, ...process.argv.slice(1)], {
    cwd: process.cwd(),
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, OPENCODE_RELEASE_PREBOOT_DONE: "1" },
  })
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal))
  const code = await child.exited
  watch(home, applied, code, Date.now() - started)
  process.exit(code)
}
