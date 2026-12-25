export * as HarnessVersion from "./harness-version.js"

import { createHash } from "crypto"
import fs from "fs/promises"
import path from "path"
import { HarnessBackup } from "./harness-backup.js"

/**
 * A recorded state of the harness (`V3`): the code commit, a backup of the harness home, the config files, the registry
 * (skill hashes, MCP entries, plugins), the flags and the database schema version, each with a SHA-256 in `version.json`.
 * A version is written once and made read-only; capturing an id that exists is refused, and only `gc` (V17) removes one, never
 * the factory or known-good version. `verify` re-hashes everything, and is what a restore must pass before it changes anything.
 */
export interface State {
  readonly registry: {
    readonly skills: ReadonlyArray<{ readonly name: string; readonly hash: string }>
    readonly mcp: ReadonlyArray<string>
    readonly plugins: ReadonlyArray<string>
  }
  readonly flags: Readonly<Record<string, boolean>>
  readonly schemaVersion: string
}

export interface Manifest {
  readonly version: 1
  readonly id: string
  readonly at: number
  readonly commit: string
  /** Where each stored config file came from; the stored name is the key. */
  readonly config: Readonly<Record<string, string>>
  /** Every stored file, relative to the version folder, with its SHA-256. */
  readonly files: Readonly<Record<string, string>>
}

const MANIFEST = "version.json"
export const REF = (id: string) => `refs/opencode/versions/${id}`
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const walk = async (root: string, dir = ""): Promise<string[]> =>
  (
    await Promise.all(
      (await fs.readdir(path.join(root, dir), { withFileTypes: true })).map(async (entry) => {
        const relative = path.join(dir, entry.name)
        return entry.isDirectory() ? walk(root, relative) : entry.isFile() && relative !== MANIFEST ? [relative] : []
      }),
    )
  ).flat()

const git = async (repo: string, ...args: string[]) => {
  const proc = Bun.spawn(["git", "-C", repo, ...args], { env: process.env, stdout: "pipe", stderr: "pipe" })
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
  return { ok: code === 0, out: out.trim() }
}

export const capture = async (input: {
  readonly id: string
  /** The folder that holds every version, one folder each. */
  readonly root: string
  readonly repo: string
  readonly commit: string
  readonly home: string
  readonly configFiles: ReadonlyArray<string>
  readonly state: State
}) => {
  if (!/^hv_\d{4,}$/.test(input.id)) throw new Error(`a version id looks like hv_0001, not ${input.id}`)
  const folder = path.join(input.root, input.id)
  if (await fs.stat(folder).then(() => true, () => false)) throw new Error(`${input.id} already exists and is never overwritten`)
  const commit = await git(input.repo, "rev-parse", "--verify", `${input.commit}^{commit}`)
  if (!commit.ok) throw new Error(`${input.commit} is not a commit in ${input.repo}`)

  await fs.mkdir(folder, { recursive: true })
  await HarnessBackup.backup(input.home, path.join(folder, "home"), ["slots"])
  const config: Record<string, string> = {}
  for (const original of input.configFiles) {
    const bytes = await fs.readFile(original).catch(() => undefined)
    if (bytes === undefined) continue
    const stored = encodeURIComponent(original)
    config[stored] = original
    await Bun.write(path.join(folder, "config", stored), bytes)
  }
  await Bun.write(path.join(folder, "state.json"), JSON.stringify(input.state, null, 2))

  const files = Object.fromEntries(await Promise.all((await walk(folder)).map(async (file) => [file, sha(await fs.readFile(path.join(folder, file)))] as const)))
  const manifest: Manifest = { version: 1, id: input.id, at: Date.now(), commit: commit.out, config, files }
  await Bun.write(path.join(folder, MANIFEST), JSON.stringify(manifest, null, 2))
  // The ref keeps the commit alive for git even after its branch moves or is deleted.
  await git(input.repo, "update-ref", REF(input.id), commit.out)
  await Promise.all([...(await walk(folder)), MANIFEST].map((file) => fs.chmod(path.join(folder, file), 0o444)))
  return manifest
}

/**
 * The version `/rollback factory` means: the oldest one with a captured folder. Ids are shared with every other kind of
 * change, so the first capture is not always `hv_0000`; skills recorded before it take the low numbers.
 */
export const factoryID = async (root: string) => {
  const names = (await fs.readdir(root).catch(() => [] as string[])).filter((name) => /^hv_\d{4,}$/.test(name)).toSorted()
  for (const name of names) if (await fs.stat(path.join(root, name, MANIFEST)).then(() => true, () => false)) return name
  return undefined
}

export type Verified = { readonly ok: true; readonly manifest: Manifest } | { readonly ok: false; readonly problems: ReadonlyArray<string> }

/** Re-hashes every stored file; a missing, changed or extra file is a problem, and so is a commit the ref no longer holds. */
export const verify = async (root: string, id: string, repo: string): Promise<Verified> => {
  const folder = path.join(root, id)
  const manifest = await fs.readFile(path.join(folder, MANIFEST), "utf8").then((text) => JSON.parse(text) as Manifest, () => undefined)
  if (!manifest) return { ok: false, problems: [`${id} has no ${MANIFEST}`] }
  const found = await walk(folder)
  const problems = [
    ...Object.keys(manifest.files).filter((file) => !found.includes(file)).map((file) => `${file}: missing`),
    ...found.filter((file) => manifest.files[file] === undefined).map((file) => `${file}: not in the manifest`),
    ...(await Promise.all(
      found
        .filter((file) => manifest.files[file] !== undefined)
        .map(async (file) => ((sha(await fs.readFile(path.join(folder, file))) === manifest.files[file]) ? [] : [`${file}: changed`])),
    )).flat(),
    ...((await git(repo, "rev-parse", "--verify", REF(id))).out === manifest.commit ? [] : [`${REF(id)}: no longer points at ${manifest.commit.slice(0, 10)}`]),
  ]
  return problems.length === 0 ? { ok: true, manifest } : { ok: false, problems }
}

export type RolledBack =
  | { readonly ok: true; readonly commit: string; readonly restored: number }
  | { readonly ok: false; readonly problems: ReadonlyArray<string> }

/**
 * What a rollback leaves alone, because it records what is true now: which slot is live and what is quarantined (with an old
 * copy, activation would rebuild the live slot), the stop state and audit log, releases, denials, and the kill switch.
 */
const LIVE = ["evolution.json", "control", "evolution", "firewall", "KILL"]

/**
 * `V5` and `V7`: returns the harness to a recorded version. It refuses, changing nothing, when the version fails `verify`
 * or when the database has migrated past the version's schema (the older code could not read it). It backs up the current
 * home first and refuses when that fails, so the rollback can itself be undone. Config files and the home are restored
 * before `activate` puts the commit in the idle slot and swaps to it; if `activate` fails they are put back.
 * Sessions, memory and chain folders live outside the harness home and are never touched.
 */
export const rollback = async (input: {
  readonly id: string
  readonly root: string
  readonly repo: string
  readonly home: string
  /** The database schema version that is running now. */
  readonly schemaVersion: string
  /** Puts `commit` (fetched from `ref` in the repo) in the idle slot and swaps to it. Throwing must leave the old slot live. */
  readonly activate: (target: { readonly commit: string; readonly ref: string }) => Promise<void>
}): Promise<RolledBack> => {
  const verified = await verify(input.root, input.id, input.repo)
  if (!verified.ok) return verified
  const folder = path.join(input.root, input.id)
  const state = JSON.parse(await fs.readFile(path.join(folder, "state.json"), "utf8")) as State
  if (state.schemaVersion < input.schemaVersion)
    return { ok: false, problems: [`the database is at schema ${input.schemaVersion}, newer than ${input.id} (${state.schemaVersion}); that code cannot read it. With the copy made before the update: bun scripts/harness-version.ts rollback ${input.id} --with-database`] }

  // Without the slots: the live one is not touched, and copying every dependency of both took minutes.
  const undo = path.join(input.root, "pre-rollback", String(Date.now()))
  const failed = await HarnessBackup.backup(input.home, undo, ["slots"]).then(() => undefined, (error: unknown) => String(error))
  if (failed) return { ok: false, problems: [`could not back up the current state first (${failed}); nothing was changed`] }
  const configBefore = await Promise.all(Object.values(verified.manifest.config).map(async (file) => [file, await fs.readFile(file).catch(() => undefined)] as const))

  const home = await HarnessBackup.restore(path.join(folder, "home"), input.home, LIVE)
  if ("problems" in home) return { ok: false, problems: home.problems }
  await Promise.all(Object.entries(verified.manifest.config).map(async ([stored, original]) => Bun.write(original, await fs.readFile(path.join(folder, "config", stored)))))

  const activated = await input.activate({ commit: verified.manifest.commit, ref: REF(input.id) }).then(() => undefined, (error: unknown) => String(error))
  if (activated === undefined) return { ok: true, commit: verified.manifest.commit, restored: home.restored }
  await HarnessBackup.restore(undo, input.home, LIVE)
  await Promise.all(configBefore.flatMap(([file, bytes]) => (bytes === undefined ? [] : [Bun.write(file, bytes)])))
  return { ok: false, problems: [`switching code failed (${activated}); config and home were put back`] }
}

// ---- V17: disk use and clean-up ----------------------------------------------------------------------------------------

const sizeOf = async (dir: string): Promise<number> =>
  (await Promise.all((await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).map(async (entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sizeOf(full)
    return entry.isFile() ? (await fs.stat(full).catch(() => undefined))?.size ?? 0 : 0
  }))).reduce((sum, size) => sum + size, 0)

/** Every captured version folder with its size in bytes, oldest first. */
export const usage = async (root: string) =>
  Promise.all(
    (await fs.readdir(root).catch(() => [] as string[])).filter((name) => /^hv_\d{4,}$/.test(name)).toSorted().map(async (id) => ({ id, bytes: await sizeOf(path.join(root, id)) })),
  )

/** Bytes free on the disk holding `root`, and whether that is under `minFree`. */
export const disk = async (root: string, minFree = 5 * 1024 ** 3) => {
  const stats = await fs.statfs(root)
  const free = stats.bavail * stats.bsize
  return { free, low: free < minFree }
}

/**
 * What a clean-up would remove: every captured version except the factory version (the oldest, which `/rollback factory`
 * returns to), the one marked known-good, and the newest `keep`. Pure reading: nothing is removed here.
 */
export const gcPlan = async (input: { readonly root: string; readonly keep?: number }) => {
  const all = await usage(input.root)
  const factory = await factoryID(input.root)
  const good = await fs.readFile(path.join(input.root, "KNOWN_GOOD"), "utf8").then((text) => (JSON.parse(text) as { id?: string }).id, () => undefined)
  const newest = new Set(all.slice(Math.max(0, all.length - (input.keep ?? 10))).map((item) => item.id))
  const kept = (id: string) => id === factory || id === good || newest.has(id)
  return { keep: all.filter((item) => kept(item.id)), prune: all.filter((item) => !kept(item.id)) }
}

/**
 * Removes the versions `gcPlan` names, and their git refs; the database rows stay as history. Versions are read-only, so the
 * folder is made writable first. Returns the ids removed.
 */
export const gc = async (input: { readonly root: string; readonly repo: string; readonly keep?: number }) => {
  const plan = await gcPlan(input)
  for (const item of plan.prune) {
    const folder = path.join(input.root, item.id)
    await Bun.$`chmod -R u+w ${folder}`.quiet().nothrow()
    await fs.rm(folder, { recursive: true, force: true })
    await Bun.$`git -C ${input.repo} update-ref -d ${REF(item.id)}`.quiet().nothrow()
  }
  return plan.prune.map((item) => item.id)
}
