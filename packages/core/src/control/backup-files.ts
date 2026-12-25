export * as BackupFiles from "./backup-files.js"

/**
 * The file side of backups (`§9.4`), with no Effect and no harness services, so the pre-boot restore can use it before
 * anything else loads. A backup is a folder holding `manifest.json` (each file's plain and stored hashes, sealed with an
 * HMAC) and `data/`, each file encrypted on its own with AES-256-GCM under a key kept owner-only in the harness home.
 * Restore verifies the seal and every hash before it changes anything, takes a safety copy of what it replaces, and
 * removes again the rows of projects forgotten since the backup was made.
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { ForgetPlan } from "./forget-plan.js"

export interface FileEntry {
  readonly size: number
  /** SHA-256 of the plain bytes. */
  readonly sha256: string
  /** SHA-256 of the stored (encrypted) bytes. */
  readonly stored: string
}

export interface Manifest {
  readonly version: 1
  readonly id: string
  readonly kind: "manual" | "nightly" | "pre_restore"
  readonly at: number
  readonly encrypted: true
  readonly parts: ReadonlyArray<string>
  /** Paths are `<part>/<relative path>`. */
  readonly files: Readonly<Record<string, FileEntry>>
  readonly seal: string
}

export interface Source {
  /** The part name: database, config, knowledge, artifacts, skills, learned, manifests, inventory. */
  readonly part: string
  /** A folder whose files go in, or a single file. */
  readonly path: string
  /** Names left out anywhere below (caches, dependencies). */
  readonly skip?: ReadonlySet<string>
}

const IV = 12
const TAG = 16
const MAX_FILE = 512 * 1024 * 1024

export const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")

export const keyFile = (home: string) => path.join(home, "control", "backup.key")

export const loadKey = async (home: string) => {
  const file = keyFile(home)
  const existing = await fs.readFile(file).catch(() => undefined)
  if (existing && existing.length === 32) return existing
  // A key of the wrong size is never replaced: every backup made with the real one would become unreadable.
  if (existing)
    throw new Error(
      `the backup key at ${file} is damaged (${existing.length} bytes, not 32); restore it from your own copy`,
    )
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await fs.writeFile(file, randomBytes(32), { mode: 0o600, flag: "wx" }).catch(() => undefined)
  const created = await fs.readFile(file)
  if (created.length !== 32) throw new Error(`the backup key at ${file} is damaged`)
  return created
}

export const encrypt = (key: Buffer, plain: Uint8Array) => {
  const iv = randomBytes(IV)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  return Buffer.concat([iv, body, cipher.getAuthTag()])
}

/** The plain bytes, or undefined when the stored bytes were changed or the key is not the one they were made with. */
export const decrypt = (key: Buffer, stored: Uint8Array) => {
  if (stored.length < IV + TAG) return undefined
  const bytes = Buffer.from(stored)
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, IV))
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG))
  // GCM refuses a changed byte at `final`: that is the corruption check, turned into "unreadable".
  try {
    return Buffer.concat([decipher.update(bytes.subarray(IV, bytes.length - TAG)), decipher.final()])
  } catch {
    return undefined
  }
}

const body = (manifest: Omit<Manifest, "seal">) =>
  JSON.stringify([
    manifest.version,
    manifest.id,
    manifest.kind,
    manifest.at,
    manifest.parts,
    Object.entries(manifest.files).sort(([a], [b]) => (a < b ? -1 : 1)),
  ])

export const seal = (key: Buffer, manifest: Omit<Manifest, "seal">) =>
  createHmac("sha256", key).update(body(manifest)).digest("hex")

export const sealed = (key: Buffer, manifest: Manifest) => {
  const expected = Buffer.from(seal(key, manifest))
  const actual = Buffer.from(manifest.seal ?? "")
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** Every regular file under a source, as `{ file, relative }`; symbolic links are left out so nothing outside is read. */
export const walk = async (
  source: Source,
): Promise<ReadonlyArray<{ readonly file: string; readonly relative: string }>> => {
  const stat = await fs.lstat(source.path).catch(() => undefined)
  if (!stat) return []
  if (stat.isFile()) return [{ file: source.path, relative: path.basename(source.path) }]
  if (!stat.isDirectory()) return []
  const out: Array<{ readonly file: string; readonly relative: string }> = []
  const visit = async (dir: string) => {
    const entries = await fs.readdir(path.join(source.path, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (source.skip?.has(entry.name)) continue
      const relative = path.join(dir, entry.name)
      if (entry.isDirectory()) await visit(relative)
      if (entry.isFile()) out.push({ file: path.join(source.path, relative), relative })
    }
  }
  await visit("")
  return out
}

/** A stored path never leaves the backup's `data/` folder or the place it restores to. */
export const safeRelative = (relative: string) =>
  relative.length > 0 &&
  !path.isAbsolute(relative) &&
  !relative.split(/[\\/]/).some((part) => part === ".." || part === "")

export interface WriteResult {
  readonly manifest: Manifest
  readonly bytes: number
  readonly skipped: ReadonlyArray<string>
}

/**
 * Writes one backup folder from its sources. `cancelled` is asked between files, so a long backup stops promptly; the
 * caller removes the partial folder. The manifest is written last, so a folder without one never counts as a backup.
 */
export const write = async (input: {
  readonly folder: string
  readonly id: string
  readonly kind: Manifest["kind"]
  readonly key: Buffer
  readonly sources: ReadonlyArray<Source>
  readonly cancelled?: () => boolean
  readonly at?: number
}): Promise<WriteResult | "cancelled"> => {
  const files: Record<string, FileEntry> = {}
  const skipped: string[] = []
  const state = { bytes: 0 }
  await fs.mkdir(path.join(input.folder, "data"), { recursive: true, mode: 0o700 })
  for (const source of input.sources) {
    for (const item of await walk(source)) {
      if (input.cancelled?.()) return "cancelled"
      const stat = await fs.stat(item.file).catch(() => undefined)
      if (!stat || stat.size > MAX_FILE) {
        skipped.push(`${source.part}/${item.relative}${stat ? " (over 512 MB)" : " (vanished while backing up)"}`)
        continue
      }
      const plain = await fs.readFile(item.file)
      const stored = encrypt(input.key, plain)
      const name = `${source.part}/${item.relative}`
      const target = path.join(input.folder, "data", name)
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
      await fs.writeFile(target, stored, { mode: 0o600 })
      files[name] = { size: plain.length, sha256: sha(plain), stored: sha(stored) }
      state.bytes += stored.length
    }
  }
  const draft = {
    version: 1 as const,
    id: input.id,
    kind: input.kind,
    at: input.at ?? Date.now(),
    encrypted: true as const,
    parts: [...new Set(input.sources.map((item) => item.part))],
    files,
  }
  const manifest: Manifest = { ...draft, seal: seal(input.key, draft) }
  await fs.writeFile(path.join(input.folder, "manifest.json.tmp"), JSON.stringify(manifest, null, 1), { mode: 0o600 })
  await fs.rename(path.join(input.folder, "manifest.json.tmp"), path.join(input.folder, "manifest.json"))
  return { manifest, bytes: state.bytes, skipped }
}

export const readManifest = async (folder: string) => {
  const text = await fs.readFile(path.join(folder, "manifest.json"), "utf8").catch(() => undefined)
  if (!text) return undefined
  // A damaged manifest is reported as a corrupt backup by the caller.
  try {
    return JSON.parse(text) as Manifest
  } catch {
    return undefined
  }
}

/** Every problem with a backup: a broken seal, a missing, changed or unreadable file. Empty means it restores. */
export const verify = async (
  folder: string,
  key: Buffer,
  options: { readonly read?: (name: string, plain: Buffer) => Promise<void> } = {},
) => {
  const manifest = await readManifest(folder)
  if (!manifest) return { manifest: undefined, problems: ["the manifest is missing or unreadable"] }
  if (!sealed(key, manifest))
    return {
      manifest,
      problems: [
        "the manifest's seal does not hold: it was changed, or the backup key is not the one it was made with",
      ],
    }
  const problems: string[] = []
  for (const [name, entry] of Object.entries(manifest.files)) {
    if (!safeRelative(name)) {
      problems.push(`${name}: the path leaves the backup`)
      continue
    }
    const stored = await fs.readFile(path.join(folder, "data", name)).catch(() => undefined)
    if (!stored) {
      problems.push(`${name}: missing`)
      continue
    }
    if (sha(stored) !== entry.stored) {
      problems.push(`${name}: changed since the backup was made`)
      continue
    }
    const plain = decrypt(key, stored)
    if (!plain || sha(plain) !== entry.sha256) {
      problems.push(`${name}: cannot be decrypted to its recorded content`)
      continue
    }
    await options.read?.(name, plain)
  }
  return { manifest, problems }
}

/** Decrypts a verified backup into a folder (part by part), for a rehearsal or a restore. */
export const extract = async (folder: string, key: Buffer, target: string) => {
  const result = await verify(folder, key, {
    read: async (name, plain) => {
      const out = path.join(target, name)
      await fs.mkdir(path.dirname(out), { recursive: true, mode: 0o700 })
      await fs.writeFile(out, plain, { mode: 0o600 })
    },
  })
  return result
}

/** A plain SQLite database's own consistency check, in a copy: never the live file. */
export const checkDatabase = async (file: string) => {
  const { Database } = await import("bun:sqlite")
  const db = new Database(file, { readonly: true })
  const integrity = (db.query("PRAGMA integrity_check").all() as ReadonlyArray<Record<string, unknown>>).map((row) =>
    String(Object.values(row)[0]),
  )
  const keys = db.query("PRAGMA foreign_key_check").all() as ReadonlyArray<Record<string, unknown>>
  const tables = (
    db.query("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { readonly n: number }
  ).n
  const count = (table: string) => {
    const exists = db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
    return exists ? (db.query(`SELECT count(*) AS n FROM "${table}"`).get() as { readonly n: number }).n : undefined
  }
  const summary = {
    integrity,
    foreignKeyProblems: keys.length,
    tables,
    projects: count("project"),
    sessions: count("session_v2"),
  }
  db.close()
  return summary
}

export interface Tombstone {
  readonly projectID: string
  readonly at: number
  readonly rows: number
}

export const tombstoneFile = (home: string) => path.join(home, "control", "tombstones.json")

/** The projects forgotten so far. A damaged file keeps none rather than stopping a restore; the audit log still has each forget. */
export const readTombstones = async (file: string): Promise<ReadonlyArray<Tombstone>> => {
  const text = await fs.readFile(file, "utf8").catch(() => undefined)
  if (!text) return []
  const parsed = (() => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return []
    }
  })()
  return Array.isArray(parsed)
    ? parsed.filter((item): item is Tombstone => typeof item?.projectID === "string" && typeof item?.at === "number")
    : []
}

/**
 * Removes the rows of forgotten projects from a restored database, with the same plan the live forget uses: every table
 * with a `project_id`, the tables keyed by its sessions, every table reaching those rows by foreign key, and its folders
 * under the restored data directory.
 */
export const applyTombstones = async (file: string, tombstones: ReadonlyArray<Tombstone>, data?: string) => {
  if (tombstones.length === 0) return 0
  const { Database } = await import("bun:sqlite")
  const db = new Database(file)
  const schema = ForgetPlan.schemaOf((text) => db.query(text).all() as ReadonlyArray<Record<string, unknown>>)
  const selectors = ForgetPlan.forgetting(schema)
  const folders = tombstones.flatMap((tombstone) =>
    ForgetPlan.folders(
      tombstone.projectID,
      schema.tables.includes("session_v2")
        ? db.query(`SELECT id FROM session_v2 WHERE project_id = ?`).all(tombstone.projectID).map((row) => String((row as { readonly id: string }).id))
        : [],
    ),
  )
  const removed = { rows: 0 }
  db.transaction(() => {
    for (const tombstone of tombstones)
      for (const selector of selectors) {
        const result = db
          .query(`DELETE FROM "${selector.table.replaceAll('"', '""')}" WHERE ${selector.where}`)
          .run(...Array.from({ length: selector.params }, () => tombstone.projectID))
        removed.rows += result.changes
      }
  })()
  const fts = db
    .query("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%fts5%'")
    .all() as ReadonlyArray<{ readonly name: string; readonly sql: string }>
  for (const item of fts)
    if (/content\s*=\s*'[^']+'/.test(item.sql))
      db.query(`INSERT INTO "${item.name}"("${item.name}") VALUES('rebuild')`).run()
  db.close()
  if (data) await Promise.all(folders.map((folder) => fs.rm(path.join(data, folder), { recursive: true, force: true })))
  return removed.rows
}

export interface Pending {
  readonly id: string
  readonly at: number
}

export const pendingFile = (home: string) => path.join(home, "control", "pending-restore.json")

export const readPending = async (home: string): Promise<Pending | undefined> => {
  const text = await fs.readFile(pendingFile(home), "utf8").catch(() => undefined)
  if (!text) return undefined
  // A damaged pending file is dropped by the caller rather than retried at every start.
  try {
    const parsed = JSON.parse(text) as Partial<Pending>
    return typeof parsed.id === "string" && typeof parsed.at === "number" ? { id: parsed.id, at: parsed.at } : undefined
  } catch {
    return undefined
  }
}

export const exists = (place: string) => existsSync(place)

export interface Places {
  /** The harness home. */
  readonly home: string
  /** The data directory. */
  readonly data: string
  /** The config directory. */
  readonly config: string
  /** The live database file (absent for an in-memory database). */
  readonly database?: string
}

export interface Placed extends Source {
  /** Where the source goes back on restore. */
  readonly target: string
}

const DEPENDENCIES = new Set(["node_modules", ".git", ".cache"])

/** The database copy's file name inside a backup (`database/database.db`). */
export const DATABASE_FILE = "database.db"

/**
 * What a backup holds and where each part goes back. A part made of several folders names each one (`artifacts:blobs`).
 * The database is copied consistently by the caller first (`database` is that copy); its target is the live file.
 * Tombstones and the audit log are never restored: the current ones always win.
 */
export const placesOf = (places: Places, databaseCopy?: string): ReadonlyArray<Placed> => [
  ...(places.database && databaseCopy ? [{ part: "database", path: databaseCopy, target: places.database }] : []),
  { part: "config", path: places.config, target: places.config, skip: DEPENDENCIES },
  {
    part: "knowledge:project-intel",
    path: path.join(places.data, "project-intel"),
    target: path.join(places.data, "project-intel"),
  },
  { part: "learned:memory", path: path.join(places.data, "memory"), target: path.join(places.data, "memory") },
  { part: "learned:chains", path: path.join(places.data, "chains"), target: path.join(places.data, "chains") },
  {
    part: "artifacts:artifacts",
    path: path.join(places.data, "artifacts"),
    target: path.join(places.data, "artifacts"),
  },
  { part: "artifacts:blobs", path: path.join(places.data, "blobs"), target: path.join(places.data, "blobs") },
  { part: "artifacts:files", path: path.join(places.data, "files"), target: path.join(places.data, "files") },
  {
    part: "skills:skills",
    path: path.join(places.data, "skills"),
    target: path.join(places.data, "skills"),
    skip: DEPENDENCIES,
  },
  {
    part: "manifests:releases",
    path: path.join(places.home, "evolution", "releases"),
    target: path.join(places.home, "evolution", "releases"),
    // Builds and checkpoints are large and rebuilt or retained by the controller; manifests and the index are kept.
    skip: new Set([...DEPENDENCIES, "stage", "pre-activation.db"]),
  },
  {
    part: "inventory:extensions",
    path: path.join(places.home, "extensions.json"),
    target: path.join(places.home, "extensions.json"),
  },
  {
    part: "inventory:ledger",
    path: path.join(places.home, "extensions.ledger.jsonl"),
    target: path.join(places.home, "extensions.ledger.jsonl"),
  },
]

/** The logical parts of a backup (`artifacts`, not `artifacts:blobs`). */
export const logicalParts = (parts: ReadonlyArray<string>) => [...new Set(parts.map((part) => part.split(":")[0]!))]

/** A consistent copy of a SQLite database (`VACUUM INTO`), safe while other connections read it. */
export const copyDatabase = async (file: string, target: string) => {
  const { Database } = await import("bun:sqlite")
  await fs.rm(target, { force: true })
  const db = new Database(file)
  db.run("PRAGMA busy_timeout = 5000")
  db.query("VACUUM INTO ?").run(target)
  db.close()
  await fs.chmod(target, 0o600).catch(() => undefined)
}

export interface Applied {
  readonly id: string
  readonly at: number
  readonly ok: boolean
  readonly problems: ReadonlyArray<string>
  readonly safetyBackup?: string
  readonly tombstoneRows: number
}

export const resultFile = (home: string) => path.join(home, "control", "restore-result.json")

export const progressFile = (home: string) => path.join(home, "control", "restore-progress.json")

interface Progress {
  readonly id: string
  readonly safetyBackup?: string
  readonly done: ReadonlyArray<string>
}

const readProgress = async (home: string): Promise<Progress | undefined> => {
  const text = await fs.readFile(progressFile(home), "utf8").catch(() => undefined)
  if (!text) return undefined
  // A damaged progress record restarts the swap from the parts, which is safe: each step can run twice.
  try {
    const parsed = JSON.parse(text) as Partial<Progress>
    return typeof parsed.id === "string" && Array.isArray(parsed.done)
      ? {
          id: parsed.id,
          done: parsed.done.map(String),
          ...(typeof parsed.safetyBackup === "string" ? { safetyBackup: parsed.safetyBackup } : {}),
        }
      : undefined
  } catch {
    return undefined
  }
}

const saveProgress = async (home: string, progress: Progress) => {
  await fs.writeFile(`${progressFile(home)}.tmp`, JSON.stringify(progress), { mode: 0o600 })
  await fs.rename(`${progressFile(home)}.tmp`, progressFile(home))
}

/** Moves entries the backup leaves out (dependencies, builds, checkpoints) from the old folder into the restored one, at any depth. */
const carryOver = async (
  from: string,
  to: string,
  skip: ReadonlySet<string>,
  problems: string[],
  relative = "",
): Promise<void> => {
  const entries = await fs.readdir(path.join(from, relative), { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const inner = path.join(relative, entry.name)
    if (skip.has(entry.name)) {
      if (existsSync(path.join(to, inner))) continue
      await fs.mkdir(path.dirname(path.join(to, inner)), { recursive: true })
      await fs
        .rename(path.join(from, inner), path.join(to, inner))
        .catch(() => problems.push(`${inner} could not be carried over`))
      continue
    }
    if (entry.isDirectory()) await carryOver(from, to, skip, problems, inner)
  }
}

/**
 * Applies a pending restore before anything else opens the database. Verifies the backup, decrypts it into staging,
 * takes a safety backup of what it replaces, swaps each part in, removes the rows of forgotten projects, and records the
 * outcome for the server to show and audit. Progress is recorded part by part: a start that dies mid-way resumes the
 * same restore next time, keeping the old folders set aside (never re-taking the safety backup over half-restored data).
 */
export const applyPending = async (
  places: Places,
  options: { readonly tombstones: ReadonlyArray<Tombstone> },
): Promise<Applied | undefined> => {
  const pending = await readPending(places.home)
  if (!pending) {
    await fs.rm(pendingFile(places.home), { force: true })
    return undefined
  }
  const folder = path.join(places.home, "backups", pending.id)
  const staging = path.join(places.home, "control", "restore-staging", pending.id)
  const previous = await readProgress(places.home)
  const progress: { id: string; safetyBackup?: string; done: string[] } =
    previous?.id === pending.id ? { ...previous, done: [...previous.done] } : { id: pending.id, done: [] }
  const finish = async (result: Applied) => {
    await fs.writeFile(resultFile(places.home), JSON.stringify(result, null, 2), { mode: 0o600 })
    await fs.rm(pendingFile(places.home), { force: true })
    await fs.rm(progressFile(places.home), { force: true })
    await fs.rm(staging, { recursive: true, force: true })
    return result
  }
  const key = await loadKey(places.home)
  await fs.rm(staging, { recursive: true, force: true })
  const extracted = await extract(folder, key, staging)
  if (!extracted.manifest || extracted.problems.length > 0) {
    // Nothing was swapped yet: drop the request. Part-way through, keep it, and the set-aside folders, for the person.
    if (progress.done.length === 0)
      return finish({ id: pending.id, at: Date.now(), ok: false, problems: extracted.problems, tombstoneRows: 0 })
    await fs.writeFile(
      resultFile(places.home),
      JSON.stringify({
        id: pending.id,
        at: Date.now(),
        ok: false,
        problems: [
          "the backup stopped verifying part-way through its restore; the old folders are kept beside the restored ones",
          ...extracted.problems,
        ],
        tombstoneRows: 0,
      }),
      { mode: 0o600 },
    )
    return { id: pending.id, at: Date.now(), ok: false, problems: extracted.problems, tombstoneRows: 0 }
  }
  if (extracted.manifest.parts.includes("database") && !places.database)
    return finish({
      id: pending.id,
      at: Date.now(),
      ok: false,
      problems: ["the backup holds a database but this harness has no database file to restore it to"],
      tombstoneRows: 0,
    })
  // The safety backup: what is about to be replaced, so the restore itself can be undone. Taken once per restore.
  if (!progress.safetyBackup) {
    const safetyID = `bkp_${Date.now().toString(36)}_pre_restore`
    const safetyCopy = path.join(places.home, "control", "restore-staging", safetyID, DATABASE_FILE)
    await fs.mkdir(path.dirname(safetyCopy), { recursive: true, mode: 0o700 })
    if (places.database && existsSync(places.database)) await copyDatabase(places.database, safetyCopy)
    const safety = await write({
      folder: path.join(places.home, "backups", safetyID),
      id: safetyID,
      kind: "pre_restore",
      key,
      sources: placesOf(places, existsSync(safetyCopy) ? safetyCopy : undefined),
    })
    await fs.rm(path.dirname(safetyCopy), { recursive: true, force: true })
    if (safety === "cancelled")
      return finish({
        id: pending.id,
        at: Date.now(),
        ok: false,
        problems: ["the safety backup did not finish"],
        tombstoneRows: 0,
      })
    await fs.writeFile(
      path.join(places.home, "backups", safetyID, "status.json"),
      JSON.stringify({ status: "complete", bytes: safety.bytes, problems: safety.skipped }),
      { mode: 0o600 },
    )
    progress.safetyBackup = safetyID
    await saveProgress(places.home, progress)
  }
  const problems: string[] = []
  const asides: string[] = []
  for (const place of placesOf(places, "database")) {
    if (!extracted.manifest.parts.includes(place.part)) continue
    const staged = path.join(staging, place.part)
    const aside = `${place.target}.pre-restore-${pending.id}`
    if (progress.done.includes(place.part)) {
      if (existsSync(aside)) asides.push(aside)
      continue
    }
    if (place.part === "database") {
      const file = path.join(staged, DATABASE_FILE)
      if (!existsSync(file)) {
        problems.push("the backup's database file is missing from the extracted copy")
        continue
      }
      await fs.copyFile(file, `${place.target}.restore`)
      await Promise.all([fs.rm(`${place.target}-wal`, { force: true }), fs.rm(`${place.target}-shm`, { force: true })])
      await fs.rename(`${place.target}.restore`, place.target)
    }
    const single =
      place.part !== "database" &&
      Object.keys(extracted.manifest.files).some((name) => name === `${place.part}/${path.basename(place.target)}`) &&
      !(await fs.lstat(place.path).then(
        (stat) => stat.isDirectory(),
        () => false,
      ))
    if (single) {
      await fs.mkdir(path.dirname(place.target), { recursive: true })
      await fs.copyFile(path.join(staged, path.basename(place.target)), place.target)
    }
    if (place.part !== "database" && !single) {
      // A folder is swapped whole. The old one is set aside first; after a crash the set-aside copy is the original,
      // and what sits in its place is the half-restored folder, which is replaced again.
      if (!existsSync(aside) && existsSync(place.target)) await fs.rename(place.target, aside)
      if (existsSync(aside)) await fs.rm(place.target, { recursive: true, force: true })
      await fs.mkdir(path.dirname(place.target), { recursive: true })
      if (existsSync(staged))
        await fs.rename(staged, place.target).catch(() => fs.cp(staged, place.target, { recursive: true }))
      if (existsSync(aside)) {
        await carryOver(aside, place.target, place.skip ?? new Set(), problems)
        asides.push(aside)
      }
    }
    progress.done.push(place.part)
    await saveProgress(places.home, progress)
  }
  const tombstoneRows =
    places.database && existsSync(places.database) ? await applyTombstones(places.database, options.tombstones, places.data) : 0
  // Only once every part is in place and the forgotten rows are gone are the old folders removed.
  await Promise.all(asides.map((aside) => fs.rm(aside, { recursive: true, force: true })))
  return finish({
    id: pending.id,
    at: Date.now(),
    ok: problems.length === 0,
    problems,
    ...(progress.safetyBackup ? { safetyBackup: progress.safetyBackup } : {}),
    tombstoneRows,
  })
}
