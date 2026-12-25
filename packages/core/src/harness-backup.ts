export * as HarnessBackup from "./harness-backup.js"

import { createHash } from "crypto"
import fs from "fs/promises"
import path from "path"

/**
 * Backup and restore of the harness home (`CH-100`). A backup is a directory holding the copied files and
 * `backup.json`, a manifest of each file's SHA-256. Restore checks every hash before it touches the home, then writes
 * each file write-then-rename, so a damaged backup restores nothing and a kill leaves each file whole.
 * Symlinks (the `current` slot link), the sealed vault and the installed supervisor copy are not backed up: the first is
 * rebuilt by install, the others are reseeded and resealed.
 */
const SKIP = new Set(["current", "eval-vault", "revive.ts", "versions"])
const MANIFEST = "backup.json"

type Manifest = { readonly version: 1; readonly at: number; readonly files: Record<string, string> }

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

const walk = async (root: string, dir = "", skip: ReadonlySet<string> = SKIP): Promise<string[]> =>
  (await fs.readdir(path.join(root, dir), { withFileTypes: true })).flatMap((entry) => {
    const relative = path.join(dir, entry.name)
    if (dir === "" && skip.has(entry.name)) return []
    if (entry.isSymbolicLink()) return []
    return entry.isDirectory() ? [walk(root, relative, skip)] : entry.isFile() ? [Promise.resolve([relative])] : []
  }).reduce(async (all, next) => [...(await all), ...(await next)], Promise.resolve([] as string[]))

const place = async (target: string, bytes: Uint8Array) => {
  await fs.mkdir(path.dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  await fs.writeFile(temp, bytes)
  await fs.rename(temp, target)
}

/** `more` names extra top-level entries to leave out; a version capture leaves out `slots`, whose code is held by its git ref. */
export const backup = async (home: string, destination: string, more: ReadonlyArray<string> = []) => {
  const files = await walk(home, "", new Set([...SKIP, ...more]))
  const hashes: Record<string, string> = {}
  for (const file of files) {
    const bytes = await fs.readFile(path.join(home, file))
    hashes[file] = sha(bytes)
    await place(path.join(destination, file), bytes)
  }
  const manifest: Manifest = { version: 1, at: Date.now(), files: hashes }
  await place(path.join(destination, MANIFEST), new TextEncoder().encode(JSON.stringify(manifest, null, 2)))
  return { files: files.length }
}

export type Restored = { readonly restored: number } | { readonly restored: 0; readonly problems: ReadonlyArray<string> }

export const restore = async (source: string, home: string, keep: ReadonlyArray<string> = []): Promise<Restored> => {
  const manifest = JSON.parse(await fs.readFile(path.join(source, MANIFEST), "utf8")) as Manifest
  const problems: string[] = []
  const contents = new Map<string, Uint8Array>()
  for (const [file, expected] of Object.entries(manifest.files)) {
    // A manifest naming a path outside the backup is refused whole, never partly applied.
    const resolved = path.resolve(home, file)
    if (resolved !== home && !resolved.startsWith(`${path.resolve(home)}${path.sep}`)) {
      problems.push(`${file}: path leaves the harness home`)
      continue
    }
    const bytes = await fs.readFile(path.join(source, file)).catch(() => undefined)
    if (!bytes) problems.push(`${file}: missing from the backup`)
    else if (sha(bytes) !== expected) problems.push(`${file}: does not match its recorded hash`)
    else contents.set(file, bytes)
  }
  if (problems.length > 0) return { restored: 0, problems }
  // `keep` names top-level files and folders whose current contents stay.
  for (const file of [...contents.keys()]) if (keep.includes(file.split(/[\\/]/)[0]!)) contents.delete(file)
  // Everything is written beside its target before anything is replaced, so a full disk or a blocked path changes nothing.
  const staged: Array<{ readonly temp: string; readonly target: string }> = []
  try {
    for (const [file, bytes] of contents) {
      const target = path.join(home, file)
      if ((await fs.stat(target).catch(() => undefined))?.isDirectory()) throw new Error(`${file}: a folder is in its place`)
      await fs.mkdir(path.dirname(target), { recursive: true })
      const temp = `${target}.${process.pid}.tmp`
      staged.push({ temp, target })
      await fs.writeFile(temp, bytes)
    }
  } catch (cause) {
    await Promise.all(staged.map((item) => fs.rm(item.temp, { force: true })))
    throw cause
  }
  for (const item of staged) await fs.rename(item.temp, item.target)
  return { restored: contents.size }
}
