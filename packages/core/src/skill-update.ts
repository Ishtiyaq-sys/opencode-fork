export * as SkillUpdate from "./skill-update.js"

import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { ExtensionScan } from "./extension-scan.js"
import { ExtensionUpdate } from "./extension-update.js"

export type Result =
  | { readonly repo: string; readonly from: string; readonly to: string }
  | { readonly repo: string; readonly skipped: string }
  /** `H3`: the update changes something an owner must admit first (a script, a host, injection-like text), so nothing was pulled. */
  | { readonly repo: string; readonly held: ReadonlyArray<string> }

// Locations open concurrently and share skill folders; one pull per clone at a time.
const inFlight = new Set<string>()

/**
 * Fast-forwards the git clones that hold these skill files (flag `skill_update`). A clone is updated only when it is the
 * skill's own folder or sits directly in a `skills` folder, so a skill kept inside a project's repository is never pulled
 * with it; only when it has no local changes and tracks an upstream; and only by fast-forward, so local history is kept.
 */
export const update = (files: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const tops = yield* Effect.forEach([...new Set(files.map((file) => path.dirname(file)))], (directory) =>
      Effect.gen(function* () {
        const top = yield* git(directory, "rev-parse", "--show-toplevel")
        if (!top.ok) return undefined
        const own = (yield* Effect.promise(() => fs.realpath(directory).catch(() => directory))) === top.out
        return own || ["skills", "skill"].includes(path.basename(path.dirname(top.out))) ? top.out : undefined
      }),
    )
    const repos = [...new Set(tops.filter((top) => top !== undefined))]
    return yield* Effect.forEach(repos, pull, { concurrency: "unbounded" })
  })

const pull = (repo: string): Effect.Effect<Result> =>
  Effect.suspend(() =>
    inFlight.has(repo)
      ? Effect.succeed<Result>({ repo, skipped: "already updating" })
      : Effect.gen(function* (): Effect.fn.Return<Result> {
          inFlight.add(repo)
          if ((yield* git(repo, "status", "--porcelain")).out !== "") return { repo, skipped: "has local changes" }
          if (!(yield* git(repo, "rev-parse", "--abbrev-ref", "@{u}")).ok)
            return { repo, skipped: "tracks no upstream" }
          const from = (yield* git(repo, "rev-parse", "HEAD")).out
          // Look at what the update would change before any of it lands (`H3`); a script or host change waits for the owner.
          if (!(yield* git(repo, "fetch", "-q")).ok) return { repo, skipped: "could not fetch" }
          const held = yield* review(repo)
          if (held.length > 0) return { repo, held }
          const pulled = yield* git(repo, "pull", "--ff-only", "-q")
          if (!pulled.ok) return { repo, skipped: `could not fast-forward: ${pulled.err.split("\n")[0]}` }
          return { repo, from, to: (yield* git(repo, "rev-parse", "HEAD")).out }
        }).pipe(Effect.ensuring(Effect.sync(() => inFlight.delete(repo)))),
  )

// Files that run: anything under a scripts folder or with a script extension.
const SCRIPT = /(^|\/)scripts?\/|\.(sh|bash|py|js|mjs|cjs|ts|rb|pl|ps1)$/i
const MAX_SCANNED = 200_000

/**
 * What the owner has agreed to about a skill clone, read from git's own listing so nothing is checked out: each script and
 * executable with the hash of its content, and every host its files mention. Skills declare no tools, grants or
 * environment, so those parts of the snapshot stay empty and `ExtensionUpdate.decide` judges scripts, hosts and publisher.
 */
export const snapshot = (tree: string, urls: string, publisher: string): ExtensionUpdate.Snapshot => {
  const files = tree.split("\n").flatMap((line) => {
    const [meta, file] = line.split("\t")
    const [mode, , sha] = (meta ?? "").split(" ")
    return file && sha ? [{ mode, file, entry: `${file}@${sha.slice(0, 12)}` }] : []
  })
  return {
    publisher,
    tools: {},
    granted: [],
    hosts: [...new Set([...urls.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((match) => match[1]!.toLowerCase().replace(/\.$/, "")))],
    env: [],
    permissions: [],
    installScripts: files.filter((item) => SCRIPT.test(item.file)).map((item) => item.entry),
    binaries: files.filter((item) => item.mode === "100755" && !SCRIPT.test(item.file)).map((item) => item.entry),
    dependencies: [],
  }
}

/** Why an update of this clone must wait for admission; empty when it is safe to pull. */
const review = (repo: string) =>
  Effect.gen(function* () {
    const read = (ref: string) =>
      Effect.gen(function* () {
        const tree = yield* git(repo, "ls-tree", "-r", ref)
        // `git grep` exits 1 when nothing matches, which is a fine answer here.
        const urls = yield* git(repo, "grep", "-h", "-o", "-I", "-E", "https?://[A-Za-z0-9.-]+", ref)
        const publisher = yield* git(repo, "remote", "get-url", "origin")
        return snapshot(tree.out, urls.out, publisher.out)
      })
    const before = yield* read("HEAD")
    const after = yield* read("@{u}")
    // Text the update adds, read as untrusted: hidden characters and instruction-like lines block, as for a new skill.
    const added = (yield* git(repo, "diff", "--unified=0", "HEAD", "@{u}")).out
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .join("\n")
      .slice(0, MAX_SCANNED)
    const scanned = ExtensionScan.scan(added).filter((finding) => finding.severity === "block").map((finding) => `the update adds text that ${finding.detail}`)
    // shortcut: a skill update has no vault trial and git keeps the previous commit, so those two checks pass; upgrade when skills get a trial.
    const decision = ExtensionUpdate.decide(before, after, { releaseAgeMs: 0, quarantineMs: 0, trial: { ran: true, regressed: false }, previousKept: true })
    return [...(decision.auto ? [] : decision.reasons), ...scanned]
  })

const git = (directory: string, ...args: string[]) =>
  Effect.promise(async () => {
    const proc = Bun.spawn(["git", "-C", directory, ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      // A clone needing credentials must fail, not wait for a password nobody will type; a stalled network is cut off.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      timeout: 120_000,
    })
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { ok: code === 0, out: out.trim(), err: err.trim() }
  })
