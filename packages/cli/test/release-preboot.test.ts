import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

process.env.OPENCODE_RELEASE_PREBOOT_DONE = "1"
const { apply, run, watch, othersRunning, register, stepAsideForRelease } = await import("../src/release-preboot")

const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }
const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, { cwd, env })
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")}: ${result.stderr.toString()}`)
  return result.stdout.toString().trim()
}

test("a pending release fast-forwards its own checkout at start, refuses a dirty or moved one, and a restore returns to the last good commit", async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-preboot-"))
  const repo = path.join(root, "repo")
  fs.mkdirSync(repo)
  sh(repo, "git", "init", "-q", "-b", "dev-merge")
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n")
  sh(repo, "git", "add", "-A")
  sh(repo, "git", "commit", "-q", "-m", "one")
  const base = sh(repo, "git", "rev-parse", "HEAD")
  fs.writeFileSync(path.join(repo, "a.txt"), "two\n")
  sh(repo, "git", "commit", "-q", "-am", "two")
  const release = sh(repo, "git", "rev-parse", "HEAD")
  sh(repo, "git", "reset", "-q", "--hard", base)

  // A dirty checkout is refused and left as it is.
  fs.writeFileSync(path.join(repo, "a.txt"), "local edit\n")
  expect(apply({ releaseID: "rel_1", action: "activate", repo, branch: "dev-merge", from: base, to: release })).toEqual({ ok: false, detail: "the checkout has uncommitted changes to tracked files" })
  sh(repo, "git", "checkout", "-q", "--", "a.txt")

  // Through the pending file: only the checkout it names applies it; the outcome is recorded for the controller.
  const home = path.join(root, "releases")
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, "pending.json"), JSON.stringify({ releaseID: "rel_1", action: "activate", repo, branch: "dev-merge", from: base, to: release }))
  expect(await run(home, path.join(root, "elsewhere"))).toBeUndefined()
  expect(fs.existsSync(path.join(home, "pending.json"))).toBe(true)
  // Another live OpenCode process running from the same checkout holds the change back.
  const other = Bun.spawn(["sleep", "30"])
  fs.mkdirSync(path.join(home, "live"), { recursive: true })
  fs.writeFileSync(path.join(home, "live", `${other.pid}.json`), JSON.stringify({ pid: other.pid, root: fs.realpathSync(repo) }))
  expect(othersRunning(home, repo)).toBe(true)
  expect(await run(home, repo)).toBeUndefined()
  other.kill()
  await other.exited
  // A command that only waits steps aside, but only when a change waits.
  const mine = path.join(home, "live", `${process.pid}.json`)
  register(home, repo)
  expect(stepAsideForRelease(path.join(root, "nothing"), repo)).toBe(false)
  expect(fs.existsSync(mine)).toBe(true)
  expect(stepAsideForRelease(home, repo)).toBe(true)
  expect(fs.existsSync(mine)).toBe(false)
  // A gone process's entry is cleared, and the change applies.
  expect(othersRunning(home, repo)).toBe(false)
  const applied = await run(home, repo)
  expect(applied?.releaseID).toBe("rel_1")
  expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(release)
  expect(fs.existsSync(path.join(home, "pending.json"))).toBe(false)
  expect(JSON.parse(fs.readFileSync(path.join(home, "pending.result.json"), "utf8"))).toMatchObject({ releaseID: "rel_1", action: "activate", ok: true })

  // The new code crashing at start before its health check passed returns the checkout to the last good commit.
  expect(watch(home, applied!, 1, 500)).toBe(true)
  expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(base)
  expect(JSON.parse(fs.readFileSync(path.join(home, "pending.result.json"), "utf8"))).toMatchObject({ releaseID: "rel_1", action: "restore", ok: true })
  // A clean exit, or a crash after the health check marked the release started, leaves it.
  expect(apply(applied!).ok).toBe(true)
  expect(watch(home, applied!, 0, 500)).toBe(false)
  fs.writeFileSync(path.join(home, "started.json"), JSON.stringify({ releaseID: "rel_1" }))
  expect(watch(home, applied!, 1, 500)).toBe(false)
  expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(release)
  // A checkout that is not where the change expects is refused.
  expect(apply({ releaseID: "rel_2", action: "activate", repo, branch: "dev-merge", from: base, to: "0".repeat(40) }).ok).toBe(false)
  // A restore returns to the last good commit, keeping untracked work.
  fs.writeFileSync(path.join(repo, "notes.txt"), "mine\n")
  expect(apply({ releaseID: "rel_1", action: "restore", repo, branch: "dev-merge", from: release, to: base })).toMatchObject({ ok: true })
  expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(base)
  expect(fs.readFileSync(path.join(repo, "notes.txt"), "utf8")).toBe("mine\n")
})
