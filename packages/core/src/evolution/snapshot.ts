export * as EvolutionSnapshot from "./snapshot.js"

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Database as Sqlite } from "bun:sqlite"

/**
 * `§8.2`: an independently verifiable snapshot of the stable installation, taken before any candidate exists. It keeps
 * the exact commit and branch, the relevant refs, uncommitted tracked changes (as a binary patch), relevant untracked
 * files, the stable executable and runtime assets with their hashes, lockfiles, tool versions, config and flags, protocol
 * and schema versions, a consistent SQLite backup and the session checkpoints. Config files and the database backup are
 * encrypted at rest (AES-256-GCM, key kept in the release controller's protected folder). Nothing in the working tree is
 * changed, cleaned or committed. `verify` re-hashes everything, decrypts and integrity-checks the database, and confirms
 * the commit still exists: the snapshot is restorable only when that passes.
 */

export interface Manifest {
  readonly version: 1
  readonly id: string
  readonly at: number
  readonly repo: string
  readonly commit: string
  readonly branch?: string
  readonly refs: Readonly<Record<string, string>>
  readonly dirty: ReadonlyArray<string>
  readonly untracked: ReadonlyArray<string>
  readonly skippedUntracked: ReadonlyArray<string>
  readonly executable: { readonly path: string; readonly hash: string; readonly size: number; readonly stored?: string }
  readonly assets: Readonly<Record<string, string>>
  readonly lockfiles: ReadonlyArray<string>
  readonly tools: Readonly<Record<string, string>>
  readonly config: Readonly<Record<string, string>>
  readonly flags: Readonly<Record<string, boolean>>
  readonly schemaVersion: string
  readonly protocolVersion: string
  readonly database?: { readonly stored: string; readonly hash: string; readonly integrity: string }
  readonly sessions: ReadonlyArray<{ readonly id: string; readonly updated: number }>
  /** Every stored file, relative to the snapshot folder, with the SHA-256 of its stored bytes. */
  readonly files: Readonly<Record<string, string>>
}

export interface Input {
  readonly id: string
  readonly folder: string
  readonly repo: string
  readonly executable: string
  /** Copy the executable into the snapshot (it may be large); its hash is always recorded. */
  readonly copyExecutable?: boolean
  readonly assets?: ReadonlyArray<string>
  readonly configFiles: ReadonlyArray<string>
  readonly flags: Readonly<Record<string, boolean>>
  readonly schemaVersion: string
  readonly protocolVersion: string
  readonly sessions: ReadonlyArray<{ readonly id: string; readonly updated: number }>
  /** Writes a consistent copy of the live database to `target` without holding a lock for long (VACUUM INTO). */
  readonly backupDatabase?: (target: string) => Promise<void>
  readonly key: Uint8Array
  readonly maxUntrackedBytes?: number
}

const MANIFEST = "snapshot.json"
const LOCKFILES = ["bun.lock", "bun.lockb", "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "flake.lock"]
const MAX_UNTRACKED_FILE = 5 * 1024 * 1024

export const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const run = async (cwd: string, command: ReadonlyArray<string>) => {
  const child = Bun.spawn([...command], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
  const [out, code] = await Promise.all([new Response(child.stdout).arrayBuffer(), child.exited])
  return { ok: code === 0, bytes: new Uint8Array(out), text: new TextDecoder().decode(out).trim() }
}

const git = (repo: string, ...args: string[]) => run(repo, ["git", ...args])

/** AES-256-GCM: 12-byte IV, ciphertext, 16-byte tag. */
export const encrypt = (key: Uint8Array, plain: Uint8Array) => {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return new Uint8Array(Buffer.concat([iv, body, cipher.getAuthTag()]))
}

export const decrypt = (key: Uint8Array, sealed: Uint8Array) => {
  const buffer = Buffer.from(sealed)
  const decipher = createDecipheriv("aes-256-gcm", key, buffer.subarray(0, 12))
  decipher.setAuthTag(buffer.subarray(buffer.length - 16))
  return new Uint8Array(Buffer.concat([decipher.update(buffer.subarray(12, buffer.length - 16)), decipher.final()]))
}

/** The snapshot key, created once (0600) in the given protected folder. */
export const keyAt = async (folder: string) => {
  const file = path.join(folder, "snapshot.key")
  const existing = await fs.readFile(file).catch(() => undefined)
  if (existing && existing.length !== 32) throw new Error(`${file} is not a 32-byte snapshot key; move it aside to create a new one (older snapshots then cannot be decrypted)`)
  if (existing) return new Uint8Array(existing)
  await fs.mkdir(folder, { recursive: true, mode: 0o700 })
  // `wx`: of two processes creating the key at once, one writes it and both read the same bytes back.
  await fs.writeFile(file, randomBytes(32), { mode: 0o600, flag: "wx" }).catch(() => undefined)
  const key = new Uint8Array(await fs.readFile(file))
  if (key.length !== 32) throw new Error(`${file} is not a 32-byte snapshot key`)
  return key
}

const store = async (folder: string, relative: string, bytes: Uint8Array) => {
  const target = path.join(folder, relative)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, bytes)
}

const walk = async (root: string, dir = ""): Promise<string[]> => {
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const relative = path.join(dir, entry.name)
      if (entry.isDirectory()) return walk(root, relative)
      return Promise.resolve(entry.isFile() ? [relative] : [])
    }),
  )
  return nested.flat()
}

const version = async (command: ReadonlyArray<string>) => {
  const result = await run(os.tmpdir(), command).catch(() => undefined)
  return result?.ok ? result.text.split("\n")[0]! : "unavailable"
}

/**
 * Captures into a private staging folder and renames it into place only when complete, so a failure leaves nothing
 * behind (no partial snapshot, no plaintext copy) and a finished snapshot appears whole.
 */
export const capture = async (input: Input): Promise<Manifest> => {
  if (existsSync(input.folder)) throw new Error(`snapshot ${input.id} already exists and is never overwritten`)
  const commit = await git(input.repo, "rev-parse", "--verify", "HEAD^{commit}")
  if (!commit.ok) throw new Error(`${input.repo} has no commit to snapshot`)
  const staging = `${input.folder}.partial-${randomBytes(6).toString("hex")}`
  await fs.mkdir(path.dirname(input.folder), { recursive: true, mode: 0o700 })
  await fs.mkdir(staging, { mode: 0o700 })
  const result = await captureInto({ ...input, folder: staging }, commit.text).catch(async (error: unknown) => {
    await fs.rm(staging, { recursive: true, force: true })
    throw error
  })
  await fs.rename(staging, input.folder)
  return result
}

const captureInto = async (input: Input, commitHash: string): Promise<Manifest> => {
  const commit = { text: commitHash }
  const branch = await git(input.repo, "symbolic-ref", "--quiet", "--short", "HEAD")
  const refs = await git(input.repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads", "refs/remotes", "refs/tags", "refs/opencode")
  const refMap = Object.fromEntries(refs.text.split("\n").filter(Boolean).map((line) => line.split(" ") as [string, string]))

  // Uncommitted tracked changes, as a binary patch against the commit; the working tree is left as it is.
  const dirtyList = (await git(input.repo, "diff", "--name-only", "HEAD")).text.split("\n").filter(Boolean)
  // Uncommitted work can hold secrets that were never ignored, so it is encrypted like config.
  if (dirtyList.length > 0) await store(input.folder, "dirty.patch.enc", encrypt(input.key, (await git(input.repo, "diff", "--binary", "HEAD")).bytes))

  // Relevant untracked files (not ignored), each and in total bounded so a stray build output cannot fill the disk.
  const untracked = (await git(input.repo, "ls-files", "--others", "--exclude-standard", "-z")).text.split("\0").filter(Boolean)
  const kept: string[] = []
  const skipped: string[] = []
  let total = 0
  for (const file of untracked) {
    // lstat: a symlink (to ~/.ssh, say) is never followed and copied.
    const stat = await fs.lstat(path.join(input.repo, file)).catch(() => undefined)
    if (!stat?.isFile() || stat.size > MAX_UNTRACKED_FILE || total + stat.size > (input.maxUntrackedBytes ?? 200 * 1024 * 1024)) {
      skipped.push(file)
      continue
    }
    total += stat.size
    await store(input.folder, path.join("untracked", `${file}.enc`), encrypt(input.key, new Uint8Array(await fs.readFile(path.join(input.repo, file)))))
    kept.push(file)
  }

  const executableBytes = new Uint8Array(await fs.readFile(input.executable))
  const executable = {
    path: input.executable,
    hash: sha(executableBytes),
    size: executableBytes.length,
    ...(input.copyExecutable === false ? {} : { stored: "bin/opencode" }),
  }
  if (input.copyExecutable !== false) {
    await store(input.folder, "bin/opencode", executableBytes)
    await fs.chmod(path.join(input.folder, "bin/opencode"), 0o500)
  }
  const assets = Object.fromEntries(
    await Promise.all((input.assets ?? []).map(async (file) => [file, sha(new Uint8Array(await fs.readFile(file).catch(() => Buffer.alloc(0))))] as const)),
  )

  const lockfiles: string[] = []
  for (const name of LOCKFILES) {
    const bytes = await fs.readFile(path.join(input.repo, name)).catch(() => undefined)
    if (!bytes) continue
    await store(input.folder, path.join("lockfiles", name), new Uint8Array(bytes))
    lockfiles.push(name)
  }

  const config: Record<string, string> = {}
  for (const original of input.configFiles) {
    const bytes = await fs.readFile(original).catch(() => undefined)
    if (!bytes) continue
    const stored = path.join("config", `${encodeURIComponent(original)}.enc`)
    await store(input.folder, stored, encrypt(input.key, new Uint8Array(bytes)))
    config[stored] = original
  }

  const database = input.backupDatabase
    ? await (async () => {
        const plain = path.join(input.folder, ".db-plain.tmp")
        const sealed = await (async () => {
          await input.backupDatabase!(plain)
          const bytes = new Uint8Array(await fs.readFile(plain))
          return { bytes, integrity: checkDatabase(plain) }
        })().finally(() => fs.rm(plain, { force: true }))
        if (sealed.integrity !== "ok") throw new Error(`the database backup failed its integrity check: ${sealed.integrity}`)
        await store(input.folder, "db/opencode.db.enc", encrypt(input.key, sealed.bytes))
        return { stored: "db/opencode.db.enc", hash: sha(sealed.bytes), integrity: sealed.integrity }
      })()
    : undefined

  const tools = {
    bun: Bun.version,
    git: await version(["git", "--version"]),
    node: await version(["node", "--version"]),
    platform: `${process.platform}-${process.arch}`,
  }
  const files = Object.fromEntries(
    await Promise.all((await walk(input.folder)).map(async (file) => [file, sha(new Uint8Array(await fs.readFile(path.join(input.folder, file))))] as const)),
  )
  const manifest: Manifest = {
    version: 1,
    id: input.id,
    at: Date.now(),
    repo: input.repo,
    commit: commit.text,
    ...(branch.ok ? { branch: branch.text } : {}),
    refs: refMap,
    dirty: dirtyList,
    untracked: kept,
    skippedUntracked: skipped,
    executable,
    assets,
    lockfiles,
    tools,
    config,
    flags: input.flags,
    schemaVersion: input.schemaVersion,
    protocolVersion: input.protocolVersion,
    ...(database ? { database } : {}),
    sessions: input.sessions,
    files,
  }
  await fs.writeFile(path.join(input.folder, MANIFEST), JSON.stringify(manifest, null, 2), { mode: 0o400 })
  for (const file of Object.keys(files)) await fs.chmod(path.join(input.folder, file), file === "bin/opencode" ? 0o500 : 0o400)
  return manifest
}

/** `PRAGMA integrity_check` on a database file, opened read-only. */
export const checkDatabase = (file: string) => {
  const db = new Sqlite(file, { readonly: true })
  const rows = db.query("PRAGMA integrity_check").all() as ReadonlyArray<Record<string, string>>
  db.close()
  return rows.map((row) => Object.values(row)[0]).join("; ")
}

export const read = async (folder: string) =>
  fs.readFile(path.join(folder, MANIFEST), "utf8").then((text) => JSON.parse(text) as Manifest, () => undefined)

export type Verified = { readonly restorable: true; readonly manifest: Manifest } | { readonly restorable: false; readonly problems: ReadonlyArray<string> }

/** Whether the snapshot can be restored: every file intact, the database decrypts and passes its integrity check, the commit exists. */
export const verify = async (folder: string, key: Uint8Array): Promise<Verified> => {
  const manifest = await read(folder)
  if (!manifest) return { restorable: false, problems: [`no ${MANIFEST}`] }
  const found = new Set(await walk(folder))
  found.delete(MANIFEST)
  const problems: string[] = []
  for (const [file, hash] of Object.entries(manifest.files)) {
    if (!found.has(file)) {
      problems.push(`${file}: missing`)
      continue
    }
    if (sha(new Uint8Array(await fs.readFile(path.join(folder, file)))) !== hash) problems.push(`${file}: changed`)
  }
  for (const file of found) if (manifest.files[file] === undefined) problems.push(`${file}: not in the manifest`)
  if (manifest.database) {
    // Decrypted only inside the snapshot's own private (0700) folder, and removed whatever happens.
    const plain = path.join(folder, `.verify-${randomBytes(6).toString("hex")}.db`)
    const checked = await (async () => {
      const bytes = decrypt(key, new Uint8Array(await fs.readFile(path.join(folder, manifest.database!.stored))))
      if (sha(bytes) !== manifest.database!.hash) return "database backup does not match its recorded hash"
      await fs.writeFile(plain, bytes, { mode: 0o600 })
      const integrity = checkDatabase(plain)
      return integrity === "ok" ? undefined : `database integrity: ${integrity}`
    })().catch((error: unknown) => `database backup cannot be decrypted or opened: ${String(error)}`)
    await fs.rm(plain, { force: true })
    if (checked) problems.push(checked)
  }
  for (const stored of Object.keys(manifest.config)) {
    const ok = await fs
      .readFile(path.join(folder, stored))
      .then((bytes) => (decrypt(key, new Uint8Array(bytes)), true))
      .catch(() => false)
    if (!ok) problems.push(`${stored}: cannot be decrypted`)
  }
  if (!(await git(manifest.repo, "cat-file", "-e", `${manifest.commit}^{commit}`)).ok) problems.push(`commit ${manifest.commit.slice(0, 10)} is no longer in ${manifest.repo}`)
  return problems.length === 0 ? { restorable: true, manifest } : { restorable: false, problems }
}
