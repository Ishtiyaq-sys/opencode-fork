export * as LaptopFilesAdapter from "./files.js"

import crypto from "crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "fs"
import path from "path"
import { Effect, Schema } from "effect"
import { LaptopSecrets } from "../secrets.js"
import { LaptopVision } from "../vision.js"

/**
 * Typed File Manager App Adapter (`D3`, `L1.5`):
 * Performs deterministic file listing, search, organization by extension, SHA-256 deduplication, and safe trash
 * (via `gio trash`) without opening a GUI file manager or burning vision tokens. Always refuses credential paths (`G8`).
 */

export class FilesAdapterError extends Schema.TaggedError<FilesAdapterError>()("LaptopFilesAdapter.Error", {
  message: Schema.String,
}) {}

export interface FileEntry {
  readonly name: string
  readonly fullPath: string
  readonly sizeBytes: number
  readonly isDirectory: boolean
  readonly ext: string
  readonly mtimeMs: number
}

export interface FilesAdapterOptions {
  readonly gioBin?: string
}

const guardPath = (target: string): Effect.Effect<void, FilesAdapterError> =>
  LaptopSecrets.isCredentialPath(target)
    ? Effect.fail(new FilesAdapterError({ message: `Refused: "${target}" is a credential path (G8)` }))
    : Effect.void

/** Lists files in `dir` with optional extension filter. */
export const list = (
  dir: string,
  options: { readonly ext?: string; readonly recursive?: boolean } = {},
): Effect.Effect<ReadonlyArray<FileEntry>, FilesAdapterError> =>
  Effect.gen(function* () {
    yield* guardPath(dir)
    if (!existsSync(dir)) return yield* new FilesAdapterError({ message: `Directory does not exist: ${dir}` })
    const out: FileEntry[] = []
    const extFilter = options.ext ? (options.ext.startsWith(".") ? options.ext.toLowerCase() : `.${options.ext.toLowerCase()}`) : undefined
    const walk = (current: string) => {
      for (const item of readdirSync(current, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(current, item.name)
        if (LaptopSecrets.isCredentialPath(full)) continue
        if (item.isDirectory()) {
          if (options.recursive) walk(full)
          if (!extFilter) {
            const st = statSync(full)
            out.push({ name: item.name, fullPath: full, sizeBytes: st.size, isDirectory: true, ext: "", mtimeMs: st.mtimeMs })
          }
          continue
        }
        const ext = path.extname(item.name).toLowerCase()
        if (extFilter && ext !== extFilter) continue
        const st = statSync(full)
        out.push({ name: item.name, fullPath: full, sizeBytes: st.size, isDirectory: false, ext, mtimeMs: st.mtimeMs })
      }
    }
    walk(dir)
    return out
  })

/** Organizes files inside `dir` into category subdirectories according to `categories` map (`.pdf -> invoices`). */
export const organizeByExtension = (
  dir: string,
  categories: Readonly<Record<string, string>>,
  options: { readonly fallbackFolder?: string; readonly dryRun?: boolean } = {},
): Effect.Effect<
  {
    readonly moved: ReadonlyArray<{ readonly from: string; readonly to: string; readonly category: string }>
    readonly skipped: ReadonlyArray<string>
  },
  FilesAdapterError
> =>
  Effect.gen(function* () {
    yield* guardPath(dir)
    const entries = yield* list(dir)
    const moved: Array<{ readonly from: string; readonly to: string; readonly category: string }> = []
    const skipped: string[] = []
    for (const entry of entries) {
      if (entry.isDirectory) continue
      const category = categories[entry.ext] ?? options.fallbackFolder
      if (!category) {
        skipped.push(entry.fullPath)
        continue
      }
      const destDir = path.join(dir, category)
      const dest = path.join(destDir, entry.name)
      if (existsSync(dest)) {
        skipped.push(entry.fullPath)
        continue
      }
      if (!options.dryRun) {
        mkdirSync(destDir, { recursive: true })
        renameSync(entry.fullPath, dest)
      }
      moved.push({ from: entry.fullPath, to: dest, category })
    }
    return { moved, skipped }
  })

/** Finds duplicate files by SHA-256 hash inside `dir` and optionally moves duplicates into a `_duplicates` quarantine dir. */
export const deduplicate = (
  dir: string,
  options: { readonly quarantineDir?: string; readonly dryRun?: boolean } = {},
): Effect.Effect<
  {
    readonly kept: ReadonlyArray<string>
    readonly duplicates: ReadonlyArray<{ readonly original: string; readonly duplicate: string; readonly sha256: string }>
  },
  FilesAdapterError
> =>
  Effect.gen(function* () {
    yield* guardPath(dir)
    const entries = (yield* list(dir)).filter((e) => !e.isDirectory)
    const byHash = new Map<string, string>()
    const kept: string[] = []
    const duplicates: Array<{ readonly original: string; readonly duplicate: string; readonly sha256: string }> = []
    for (const entry of entries) {
      const sha256 = crypto.createHash("sha256").update(readFileSync(entry.fullPath)).digest("hex")
      const original = byHash.get(sha256)
      if (!original) {
        byHash.set(sha256, entry.fullPath)
        kept.push(entry.fullPath)
        continue
      }
      duplicates.push({ original, duplicate: entry.fullPath, sha256 })
      if (!options.dryRun && options.quarantineDir) {
        yield* guardPath(options.quarantineDir)
        mkdirSync(options.quarantineDir, { recursive: true })
        const taken = path.join(options.quarantineDir, path.basename(entry.fullPath))
        renameSync(entry.fullPath, existsSync(taken) ? path.join(options.quarantineDir, `${sha256.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}-${path.basename(entry.fullPath)}`) : taken)
      }
    }
    return { kept, duplicates }
  })

/** Sends a non-credential file to the desktop trash using `gio trash` (recoverable, unlike `rm`). */
export const trash = (
  target: string,
  options: FilesAdapterOptions = {},
): Effect.Effect<{ readonly trashed: string; readonly binary: string }, FilesAdapterError> =>
  Effect.gen(function* () {
    yield* guardPath(target)
    if (!existsSync(target)) return yield* new FilesAdapterError({ message: `File not found: ${target}` })
    const gio = options.gioBin ?? LaptopVision.which("gio")
    if (!gio) return yield* new FilesAdapterError({ message: "gio is not installed" })
    yield* LaptopVision.exec(gio, ["trash", target]).pipe(
      Effect.mapError((error) => new FilesAdapterError({ message: error.message })),
    )
    return { trashed: target, binary: gio }
  })
