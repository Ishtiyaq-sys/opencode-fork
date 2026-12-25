export * as LaptopSnapshot from "./snapshot.js"

import { createHash } from "crypto"
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs"
import path from "path"
import { Effect, Option, Schema } from "effect"
import { LaptopMacro } from "./macro.js"
import { LaptopVision } from "./vision.js"

/**
 * Undoable task snapshots and rollback (`G3`, aligned with harness `H5`/`S6` change records).
 * Uses `snapper` when a snapper config covers the target subvolume, and falls back to an instant `btrfs`
 * reflink copy (`cp -a --reflink=auto`) + SHA-256 manifest otherwise. Always computes and shows the diff
 * before rolling back, and refuses to overwrite files changed by the owner without explicit confirmation.
 */

export class SnapshotError extends Schema.TaggedError<SnapshotError>()("LaptopSnapshot.Error", { message: Schema.String }) {}

export const FileDigest = Schema.Struct({
  size: Schema.Number,
  mtimeMs: Schema.Number,
  sha256: Schema.String,
})
export type FileDigest = typeof FileDigest.Type

export const SnapshotRecord = Schema.Struct({
  id: Schema.String,
  taskID: Schema.String,
  targetDir: Schema.String,
  backend: Schema.Literals(["snapper", "reflink"]),
  createdAt: Schema.String,
  snapshotDir: Schema.String,
  treeDir: Schema.optionalKey(Schema.String),
  snapperConfig: Schema.optionalKey(Schema.String),
  snapperNumber: Schema.optionalKey(Schema.Int),
  manifest: Schema.Record(Schema.String, FileDigest),
}).annotate({ identifier: "LaptopSnapshot.SnapshotRecord" })
export type SnapshotRecord = typeof SnapshotRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(SnapshotRecord))

export interface SnapperConfigEntry {
  readonly config: string
  readonly subvolume: string
}

export interface SnapshotDiff {
  readonly snapshotId: string
  readonly taskID: string
  readonly targetDir: string
  readonly added: ReadonlyArray<string>
  readonly modified: ReadonlyArray<string>
  readonly deleted: ReadonlyArray<string>
  /** Paths changed outside `agentTouchedPaths` (files the owner edited themselves). */
  readonly ownerChanged: ReadonlyArray<string>
  readonly hasChanges: boolean
  readonly summary: string
}

export interface RollbackResult {
  readonly snapshotId: string
  readonly taskID: string
  readonly applied: boolean
  readonly needsOwnerConfirmation: boolean
  readonly diff: SnapshotDiff
  readonly restored: ReadonlyArray<string>
  readonly removed: ReadonlyArray<string>
  readonly skippedOwnerChanges: ReadonlyArray<string>
}

export const defaultRoot = () => path.join(LaptopMacro.home(), "snapshots")

/** Parses `snapper list-configs` table output into `{ config, subvolume }` entries (`G3`). */
export const parseSnapperConfigs = (output: string): ReadonlyArray<SnapperConfigEntry> =>
  output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("Config") && !line.startsWith("─") && !line.startsWith("-"))
    .flatMap((line) => {
      const parts = line.split(/[│|]/).map((part) => part.trim())
      if (parts.length < 2 || !parts[0] || !parts[1]) return []
      return [{ config: parts[0], subvolume: path.resolve(parts[1]) }]
    })

/** Finds the snapper config whose subvolume is the deepest prefix of `targetDir`, or undefined if uncovered. */
export const matchSnapperConfig = (
  targetDir: string,
  configs: ReadonlyArray<SnapperConfigEntry>,
): SnapperConfigEntry | undefined => {
  const resolved = path.resolve(targetDir)
  // Avoid matching `/` when targetDir lives on a separate mountpoint (such as `/home` on `@home` btrfs subvolume).
  return configs
    .filter((entry) => resolved === entry.subvolume || resolved.startsWith(entry.subvolume === "/" ? "/" : `${entry.subvolume}${path.sep}`))
    .toSorted((a, b) => b.subvolume.length - a.subvolume.length)[0]
}

/** Queries live `snapper list-configs` and checks mountpoint match so `/home` doesn't falsely match `/` (`G3`). */
export const detectSnapperConfig = (targetDir: string): Effect.Effect<SnapperConfigEntry | undefined> =>
  Effect.gen(function* () {
    if (!LaptopVision.which("snapper")) return undefined
    const listed = yield* LaptopVision.exec("snapper", ["list-configs"]).pipe(Effect.orElseSucceed(() => ""))
    const configs = parseSnapperConfigs(listed)
    if (configs.length === 0) return undefined
    const targetMount = LaptopVision.which("findmnt")
      ? yield* LaptopVision.exec("findmnt", ["-n", "-o", "TARGET", "-T", path.resolve(targetDir)]).pipe(
          Effect.map((out) => out.trim()),
          Effect.orElseSucceed(() => ""),
        )
      : ""
    const filtered = targetMount ? configs.filter((cfg) => cfg.subvolume === targetMount || path.resolve(targetDir).startsWith(`${cfg.subvolume}${path.sep}`) && cfg.subvolume !== "/") : configs
    return matchSnapperConfig(targetDir, filtered)
  })

const hashFile = (filePath: string): string => createHash("sha256").update(readFileSync(filePath)).digest("hex")

/** Walks `rootDir` and returns a relative-path -> SHA-256 manifest of regular files. */
export const buildManifest = (rootDir: string): Record<string, FileDigest> => {
  const manifest: Record<string, FileDigest> = {}
  const resolvedRoot = path.resolve(rootDir)
  if (!existsSync(resolvedRoot)) return manifest
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!entry.isFile()) continue
      const rel = path.relative(resolvedRoot, full)
      const st = statSync(full)
      manifest[rel] = { size: st.size, mtimeMs: st.mtimeMs, sha256: hashFile(full) }
    }
  }
  walk(resolvedRoot)
  return manifest
}

const safeRelative = (root: string, rel: string): string | undefined => {
  const resolvedRoot = path.resolve(root)
  const target = path.resolve(resolvedRoot, rel)
  if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${path.sep}`)) return undefined
  return target
}

/** Creates a pre-task snapshot tagged with `taskID` (using snapper if covered, else btrfs reflink copy) (`G3`). */
export const create = (options: {
  readonly taskID: string
  readonly targetDir: string
  readonly rootDir?: string
  readonly preferReflink?: boolean
}): Effect.Effect<SnapshotRecord, SnapshotError> =>
  Effect.gen(function* () {
    const targetDir = path.resolve(options.targetDir)
    if (!existsSync(targetDir)) return yield* new SnapshotError({ message: `Target directory does not exist: ${targetDir}` })
    const rootDir = options.rootDir ?? defaultRoot()
    const safeTask = options.taskID.replace(/[^A-Za-z0-9._-]+/g, "_")
    const id = `snap_${safeTask}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const snapshotDir = path.join(rootDir, id)
    const treeDir = path.join(snapshotDir, "tree")
    mkdirSync(snapshotDir, { recursive: true, mode: 0o700 })

    const manifest = yield* Effect.try({
      try: () => buildManifest(targetDir),
      catch: (error) => new SnapshotError({ message: `Failed to build pre-task manifest: ${String(error)}` }),
    })

    let backend: "snapper" | "reflink" = "reflink"
    let snapperConfig: string | undefined
    let snapperNumber: number | undefined

    if (!options.preferReflink) {
      const cfg = yield* detectSnapperConfig(targetDir)
      if (cfg) {
        const createdNum = yield* LaptopVision.exec("snapper", [
          "-c",
          cfg.config,
          "create",
          "--description",
          `opencode-task:${options.taskID}`,
          "--print-number",
        ]).pipe(
          Effect.map((out) => Number(out.trim())),
          Effect.orElseSucceed(() => Number.NaN),
        )
        if (Number.isInteger(createdNum) && createdNum > 0) {
          backend = "snapper"
          snapperConfig = cfg.config
          snapperNumber = createdNum
        }
      }
    }

    // Always keep a fast reflink tree copy of the workspace folder so diff & selective owner-safe rollback work uniformly.
    const reflinkCopied = LaptopVision.which("cp")
      ? yield* LaptopVision.exec("cp", ["-a", "--reflink=auto", `${targetDir}/.`, treeDir]).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
      : false

    if (!reflinkCopied) {
      yield* Effect.try({
        try: () => {
          mkdirSync(treeDir, { recursive: true })
          cpSync(targetDir, treeDir, { recursive: true })
        },
        catch: (error) => new SnapshotError({ message: `Failed to copy snapshot tree: ${String(error)}` }),
      })
    }

    const record: SnapshotRecord = {
      id,
      taskID: options.taskID,
      targetDir,
      backend,
      createdAt: new Date().toISOString(),
      snapshotDir,
      treeDir,
      ...(snapperConfig ? { snapperConfig } : {}),
      ...(snapperNumber !== undefined ? { snapperNumber } : {}),
      manifest,
    }
    writeFileSync(path.join(snapshotDir, "record.json"), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
    return record
  })

/** Lists all stored task snapshots under `rootDir` (newest first). */
export const list = (rootDir = defaultRoot()): ReadonlyArray<SnapshotRecord> => {
  if (!existsSync(rootDir)) return []
  return readdirSync(rootDir, { withFileTypes: true })
    .flatMap((entry) => {
      if (!entry.isDirectory()) return []
      const file = path.join(rootDir, entry.name, "record.json")
      if (!existsSync(file)) return []
      const decoded = decodeRecord(readFileSync(file, "utf8"))
      return Option.isSome(decoded) ? [decoded.value] : []
    })
    .toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
}

/** Finds the latest snapshot tagged with `taskID` (`G3`). */
export const findByTaskId = (taskID: string, rootDir = defaultRoot()): SnapshotRecord | undefined =>
  list(rootDir).find((record) => record.taskID === taskID)

/** Computes added, modified, deleted, and owner-changed files since the snapshot (`G3`). */
export const diff = (
  record: SnapshotRecord,
  options: { readonly agentTouchedPaths?: ReadonlySet<string> } = {},
): SnapshotDiff => {
  const current = buildManifest(record.targetDir)
  const before = record.manifest
  const added = Object.keys(current)
    .filter((rel) => !(rel in before))
    .toSorted()
  const deleted = Object.keys(before)
    .filter((rel) => !(rel in current))
    .toSorted()
  const modified = Object.keys(before)
    .filter((rel) => rel in current && current[rel]!.sha256 !== before[rel]!.sha256)
    .toSorted()

  const normalizedTouched = options.agentTouchedPaths
    ? new Set(
        [...options.agentTouchedPaths].map((item) =>
          path.isAbsolute(item) ? path.relative(record.targetDir, item) : path.normalize(item),
        ),
      )
    : undefined

  const allChanged = [...added, ...modified, ...deleted]
  const ownerChanged = normalizedTouched
    ? allChanged.filter((rel) => !normalizedTouched.has(path.normalize(rel)))
    : []

  const lines = [
    ...deleted.map((rel) => `- deleted: ${rel}`),
    ...modified.map((rel) => `~ modified: ${rel}`),
    ...added.map((rel) => `+ added: ${rel}`),
  ]
  const summary =
    lines.length === 0
      ? `No changes since snapshot ${record.id} (task=${record.taskID}).`
      : [
          `Snapshot ${record.id} (task=${record.taskID}): ${deleted.length} deleted, ${modified.length} modified, ${added.length} added${ownerChanged.length > 0 ? `, ${ownerChanged.length} owner-changed` : ""}`,
          ...lines,
        ].join("\n")

  return {
    snapshotId: record.id,
    taskID: record.taskID,
    targetDir: record.targetDir,
    added,
    modified,
    deleted,
    ownerChanged,
    hasChanges: allChanged.length > 0,
    summary,
  }
}

/**
 * Rolls back `targetDir` to `record` (`G3`).
 * Always computes the diff first. If `agentTouchedPaths` reveals files changed by the owner themselves, refuses
 * to overwrite owner changes unless `allowOwnerOverwrite: true` (or `skipOwnerChanges: true` to roll back only
 * agent changes while preserving owner edits).
 */
export const rollback = (
  record: SnapshotRecord,
  options: {
    readonly dryRun?: boolean
    readonly agentTouchedPaths?: ReadonlySet<string>
    readonly allowOwnerOverwrite?: boolean
    readonly skipOwnerChanges?: boolean
  } = {},
): Effect.Effect<RollbackResult, SnapshotError> =>
  Effect.gen(function* () {
    const computed = diff(record, { agentTouchedPaths: options.agentTouchedPaths })
    if (options.dryRun || !computed.hasChanges) {
      return {
        snapshotId: record.id,
        taskID: record.taskID,
        applied: false,
        needsOwnerConfirmation: computed.ownerChanged.length > 0,
        diff: computed,
        restored: [],
        removed: [],
        skippedOwnerChanges: computed.ownerChanged,
      }
    }
    if (computed.ownerChanged.length > 0 && !options.allowOwnerOverwrite && !options.skipOwnerChanges) {
      return {
        snapshotId: record.id,
        taskID: record.taskID,
        applied: false,
        needsOwnerConfirmation: true,
        diff: computed,
        restored: [],
        removed: [],
        skippedOwnerChanges: computed.ownerChanged,
      }
    }
    if (!record.treeDir || !existsSync(record.treeDir)) {
      return yield* new SnapshotError({ message: `Snapshot tree directory is missing: ${record.treeDir ?? "(none)"}` })
    }

    const skipSet = new Set(options.allowOwnerOverwrite ? [] : computed.ownerChanged)
    const restored: string[] = []
    const removed: string[] = []

    yield* Effect.try({
      try: () => {
        for (const rel of [...computed.deleted, ...computed.modified]) {
          if (skipSet.has(rel)) continue
          const src = safeRelative(record.treeDir!, rel)
          const dst = safeRelative(record.targetDir, rel)
          if (!src || !dst || !existsSync(src)) continue
          mkdirSync(path.dirname(dst), { recursive: true })
          cpSync(src, dst)
          restored.push(rel)
        }
        for (const rel of computed.added) {
          if (skipSet.has(rel)) continue
          const dst = safeRelative(record.targetDir, rel)
          if (!dst) continue
          rmSync(dst, { force: true })
          removed.push(rel)
        }
      },
      catch: (error) => new SnapshotError({ message: `Rollback failed: ${String(error)}` }),
    })

    return {
      snapshotId: record.id,
      taskID: record.taskID,
      applied: true,
      needsOwnerConfirmation: false,
      diff: computed,
      restored,
      removed,
      skippedOwnerChanges: [...skipSet],
    }
  })

/** Convenience rollback by `taskID` (`G3`). */
export const rollbackByTaskId = (
  taskID: string,
  options: Parameters<typeof rollback>[1] & { readonly rootDir?: string } = {},
): Effect.Effect<RollbackResult, SnapshotError> =>
  Effect.gen(function* () {
    const found = findByTaskId(taskID, options.rootDir)
    if (!found) return yield* new SnapshotError({ message: `No snapshot found for task ${taskID}` })
    return yield* rollback(found, options)
  })
