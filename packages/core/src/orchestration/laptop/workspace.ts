export * as LaptopWorkspace from "./workspace.js"

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { Context, Effect, Option, Ref, Schema, Scope } from "effect"
import { LaptopAtspi } from "./atspi.js"
import { LaptopEis } from "./eis.js"
import { LaptopInput } from "./input.js"
import { LaptopMacro } from "./macro.js"
import { LaptopSandbox } from "./sandbox.js"
import { LaptopVirtual } from "./virtual.js"
import { LaptopVision } from "./vision.js"

/**
 * Unified isolation workspace interface (`A2`) and capability manifest (`J1`). Every isolation backend (nested KWin,
 * Xvfb, sandboxed process, VM, remote, or in-memory test backend) implements `Workspace` so tools and plugin logic
 * never depend on a specific isolation mechanism.
 */

export type BackendKind = "nested-kwin" | "nested-xvfb" | "sandbox" | "vm" | "remote" | "memory"
export type AccessProfile = "workspace" | "home-ro" | "full"
export type NetworkPolicy = "none" | "allowlist" | "open"

export interface Geometry {
  readonly width: number
  readonly height: number
  readonly scale: number
}

export interface Limits {
  readonly maxMemoryMb?: number
  readonly maxCpuPercent?: number
  readonly maxSteps?: number
  readonly maxDurationMs?: number
}

/** Advertises what a workspace can actually perform so the agent plans from facts (`J1`). */
export interface Manifest {
  readonly workspaceId: string
  readonly backend: BackendKind
  readonly inputDrivers: ReadonlyArray<string>
  readonly captureMethods: ReadonlyArray<string>
  readonly apps: ReadonlyArray<string>
  readonly profile: AccessProfile
  readonly networkPolicy: NetworkPolicy
  readonly limits: Limits
  readonly geometry: Geometry
  readonly supportsSnapshots: boolean
}

export type Capability = "input.pointer" | "input.keyboard" | "capture" | "observe.tree" | "snapshot" | "network"

const POINTER_DRIVERS = new Set(["eis", "xdotool", "ydotool", "uinput", "portal", "qmp", "adb", "memory"])
const KEYBOARD_DRIVERS = new Set(["eis", "xdotool", "ydotool", "dotool", "wtype", "uinput", "portal", "qmp", "adb", "memory"])

/** Checks whether a workspace's manifest permits a planned capability (`J1`). */
export const canPerform = (
  manifest: Manifest,
  capability: Capability,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  if (capability === "input.pointer") {
    return manifest.inputDrivers.some((driver) => POINTER_DRIVERS.has(driver))
      ? { ok: true }
      : { ok: false, reason: `Workspace ${manifest.workspaceId} (${manifest.backend}) has no pointer input driver` }
  }
  if (capability === "input.keyboard") {
    return manifest.inputDrivers.some((driver) => KEYBOARD_DRIVERS.has(driver))
      ? { ok: true }
      : { ok: false, reason: `Workspace ${manifest.workspaceId} (${manifest.backend}) has no keyboard input driver` }
  }
  if (capability === "capture") {
    return manifest.captureMethods.length > 0
      ? { ok: true }
      : { ok: false, reason: `Workspace ${manifest.workspaceId} (${manifest.backend}) has no screen capture method` }
  }
  if (capability === "observe.tree") {
    return { ok: true }
  }
  if (capability === "snapshot") {
    return manifest.supportsSnapshots
      ? { ok: true }
      : { ok: false, reason: `Workspace ${manifest.workspaceId} (${manifest.backend}) does not support snapshots` }
  }
  return manifest.networkPolicy !== "none"
    ? { ok: true }
    : { ok: false, reason: `Workspace ${manifest.workspaceId} forbids network access (policy=none)` }
}

/** Compact manifest block included in a workspace's first observation (`J1`). */
export const formatManifest = (manifest: Manifest): string =>
  [
    `workspace=${manifest.workspaceId} backend=${manifest.backend} profile=${manifest.profile} network=${manifest.networkPolicy}`,
    `geometry=${manifest.geometry.width}x${manifest.geometry.height}@${manifest.geometry.scale}x`,
    `input=[${manifest.inputDrivers.join(",") || "none"}] capture=[${manifest.captureMethods.join(",") || "none"}] snapshots=${manifest.supportsSnapshots}`,
  ].join("\n")

export interface SnapshotRecord {
  readonly id: string
  readonly label?: string
  readonly createdAt: string
  readonly path: string
}

export interface WorkspaceStatus {
  readonly id: string
  readonly backend: BackendKind
  readonly alive: boolean
  readonly pid: number
  readonly size: string
  readonly scale: number
  readonly apps: number
  readonly env: Readonly<Record<string, string | undefined>>
  readonly manifest: Manifest
}

export interface Workspace {
  readonly id: string
  readonly backend: BackendKind
  readonly manifest: Manifest
  readonly env: Readonly<Record<string, string | undefined>>
  readonly stateDir: string
  readonly filesDir: string
  readonly browserProfileDir: string
  readonly snapshot: (label?: string) => Effect.Effect<SnapshotRecord, LaptopVision.VisionError>
  readonly revert: (snapshotId: string) => Effect.Effect<void, LaptopVision.VisionError>
  readonly input: (action: LaptopInput.Action) => Effect.Effect<string, LaptopVision.VisionError>
  readonly capture: (file: string, options?: LaptopVision.CaptureOptions) => Effect.Effect<string, LaptopVision.VisionError>
  readonly observeTree: (app?: string, depth?: number) => Effect.Effect<ReadonlyArray<LaptopAtspi.Node>, LaptopVision.VisionError>
  readonly launch: (command: string, args?: ReadonlyArray<string>) => Effect.Effect<number, LaptopVision.VisionError>
  readonly exchangeFile: (
    direction: "in" | "out",
    source: string,
    relativeDest: string,
  ) => Effect.Effect<string, LaptopVision.VisionError>
  readonly status: () => Effect.Effect<WorkspaceStatus>
  readonly destroy: () => Effect.Effect<void>
}

export interface CreateOptions {
  readonly id?: string
  readonly backend?: LaptopVirtual.Backend
  /** Hidden virtual output (`--virtual`, default) or visible watch window (`--wayland-display`, `A3`). */
  readonly mode?: LaptopVirtual.WatchMode
  readonly size?: string
  readonly scale?: number
  readonly profile?: AccessProfile
  /** Folders the `workspace` profile may write besides the workspace folder (`G2`). */
  readonly folders?: ReadonlyArray<string>
  readonly networkPolicy?: NetworkPolicy
  readonly limits?: Limits
  /** When true (`A4`), persist workspace metadata and keep the compositor alive across detach for later reattachment. */
  readonly persistent?: boolean
  /** Override root directory for persistent workspace state (defaults to `<harness home>/workspaces`). */
  readonly rootDir?: string
}

/** Persisted workspace metadata (`A4`): records compositor PID, sockets, display env, app PIDs, and optional snapshot ID. */
export const WorkspaceRecord = Schema.Struct({
  id: Schema.String,
  backend: Schema.Literals(["nested-kwin", "nested-xvfb"]),
  virtualBackend: Schema.Literals(["kwin", "xvfb"]),
  pid: Schema.Int,
  busPids: Schema.Array(Schema.Int),
  socket: Schema.optionalKey(Schema.String),
  socketPath: Schema.optionalKey(Schema.String),
  runtimeDir: Schema.optionalKey(Schema.String),
  stateDir: Schema.String,
  size: Schema.String,
  scale: Schema.Number,
  displayEnv: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Undefined])),
  appPids: Schema.Array(Schema.Int),
  /** Snapshot ID recorded on snapshot; left empty until a snapshot exists (or `G3` lands in Phase 3). */
  snapshotId: Schema.optionalKey(Schema.String),
  profile: Schema.Literals(["workspace", "home-ro", "full"]),
  folders: Schema.optionalKey(Schema.Array(Schema.String)),
  networkPolicy: Schema.Literals(["none", "allowlist", "open"]),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}).annotate({ identifier: "LaptopWorkspace.WorkspaceRecord" })
export type WorkspaceRecord = typeof WorkspaceRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(WorkspaceRecord))

export const workspacesRoot = () => path.join(LaptopMacro.home(), "workspaces")

const recordPath = (rootDir: string, id: string) => path.join(rootDir, id, "workspace.json")

/** Persists a workspace record to `<rootDir>/<id>/workspace.json` with `0o600` permissions (`A4`). */
export const saveRecord = (rootDir: string, record: WorkspaceRecord): void => {
  const file = recordPath(rootDir, record.id)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(record, null, 2), { mode: 0o600 })
}

/** Reads a persisted workspace record, or undefined if missing/corrupt (`A4`). */
export const readRecord = (rootDir: string, id: string): WorkspaceRecord | undefined => {
  const file = recordPath(rootDir, id)
  if (!existsSync(file)) return undefined
  const text = readFileSync(file, "utf8")
  const decoded = decodeRecord(text)
  return Option.isSome(decoded) ? decoded.value : undefined
}

/** Lists all persisted workspace records under `rootDir` (`A4`). */
export const listRecords = (rootDir = workspacesRoot()): ReadonlyArray<WorkspaceRecord> => {
  if (!existsSync(rootDir)) return []
  return readdirSync(rootDir, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory()) return []
    const record = readRecord(rootDir, entry.name)
    return record ? [record] : []
  })
}

/** Removes a workspace's metadata record file (`A4`). */
export const removeRecord = (rootDir: string, id: string): void => {
  rmSync(recordPath(rootDir, id), { force: true })
}

export interface BackendFactory {
  readonly create: (options?: CreateOptions) => Effect.Effect<Workspace, LaptopVision.VisionError, Scope.Scope>
}

const parseSize = (size: string) => {
  const [w, h] = size.split("x").map(Number)
  return { width: w && w > 0 ? w : 1280, height: h && h > 0 ? h : 800 }
}

const safeResolveUnder = (root: string, relativePath: string) => {
  const resolved = path.resolve(root, relativePath)
  const normalizedRoot = path.resolve(root)
  if (resolved !== normalizedRoot && !resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
    return undefined
  }
  return resolved
}

const detectCaptureMethods = (backend: LaptopVirtual.Backend): ReadonlyArray<string> => {
  if (backend === "xvfb") return LaptopVision.which("import") ? ["import"] : []
  return [
    ...(LaptopVision.which("python3") ? ["screenshot2"] : []),
    ...(LaptopVision.which("spectacle") ? ["spectacle"] : []),
    ...(LaptopVision.which("grim") ? ["grim"] : []),
    ...(LaptopVision.which("import") ? ["import"] : []),
  ]
}

const buildNestedWorkspace = (params: {
  readonly id: string
  readonly display: LaptopVirtual.Display
  readonly stateDir: string
  readonly options: CreateOptions
  readonly rootDir?: string
  readonly initialRecord?: WorkspaceRecord
}): Effect.Effect<Workspace> =>
  Effect.gen(function* () {
    const { id, display, stateDir, options, rootDir } = params
    const filesDir = path.join(stateDir, "files")
    const snapshotsDir = path.join(stateDir, "snapshots")
    const browserProfileDir = path.join(stateDir, "browser-profile")
    const backendKind: BackendKind = display.backend === "kwin" ? "nested-kwin" : "nested-xvfb"
    const dims = parseSize(display.size)
    const mergedEnv = LaptopVision.mergedEnv(display.env)
    const inputDrivers = LaptopInput.available(mergedEnv, { virtual: true, eisReady: LaptopEis.ready(display.env) })
    const captureMethods = detectCaptureMethods(display.backend)
    const launchedRef = yield* Ref.make<ReadonlyArray<{ readonly command: string; readonly pid: number }>>(
      (params.initialRecord?.appPids ?? []).map((pid) => ({ command: "app", pid })),
    )
    const destroyedRef = yield* Ref.make(false)
    const snapshotIdRef = yield* Ref.make<string | undefined>(params.initialRecord?.snapshotId)
    const createdAt = params.initialRecord?.createdAt ?? Date.now()
    const profile = options.profile ?? params.initialRecord?.profile ?? "workspace"
    const folders = options.folders ?? params.initialRecord?.folders ?? []
    const networkPolicy = options.networkPolicy ?? params.initialRecord?.networkPolicy ?? "allowlist"
    // Every app the agent starts runs under bubblewrap (`G1`); without bwrap the launch is refused, never run bare.
    const sandboxFor = (command: string) =>
      Effect.gen(function* () {
        if (!(yield* LaptopSandbox.Enforce)) return undefined
        const bwrap = LaptopVision.which("bwrap")
        if (!bwrap)
          return yield* new LaptopVision.VisionError({
            message: "bwrap is not installed; the agent's apps only run sandboxed (install bubblewrap)",
          })
        const policy = LaptopSandbox.accessPolicy(profile, { home: os.homedir(), workspaceDir: filesDir, folders })
        const sockets = [display.socketPath, display.stateDir, display.env.XDG_RUNTIME_DIR].filter((item) => item !== undefined)
        const program = path.isAbsolute(command) ? command : LaptopVision.which(command)
        return [
          bwrap,
          ...LaptopSandbox.bwrapArgs(
            { ...policy, network: networkPolicy },
            { home: os.homedir(), extra: sockets, programs: program ? [program] : [] },
          ),
        ]
      })

    const persistCurrent = Effect.gen(function* () {
      if (!rootDir) return
      const launched = yield* Ref.get(launchedRef)
      const snapshotId = yield* Ref.get(snapshotIdRef)
      const record: WorkspaceRecord = {
        id,
        backend: backendKind === "nested-kwin" ? "nested-kwin" : "nested-xvfb",
        virtualBackend: display.backend,
        pid: display.pid,
        busPids: [...display.busPids],
        ...(display.socket ? { socket: display.socket } : {}),
        ...(display.socketPath ? { socketPath: display.socketPath } : {}),
        ...(display.stateDir ? { runtimeDir: display.stateDir } : {}),
        stateDir,
        size: display.size,
        scale: display.scale,
        displayEnv: display.env,
        appPids: launched.map((item) => item.pid).filter((pid) => pid > 0),
        ...(snapshotId ? { snapshotId } : {}),
        profile,
        ...(folders.length > 0 ? { folders } : {}),
        networkPolicy,
        createdAt,
        updatedAt: Date.now(),
      }
      saveRecord(rootDir, record)
    })

    if (rootDir) yield* persistCurrent

    const buildManifest = (apps: ReadonlyArray<string>): Manifest => ({
      workspaceId: id,
      backend: backendKind,
      inputDrivers,
      captureMethods,
      apps,
      profile,
      networkPolicy,
      limits: options.limits ?? {},
      geometry: { width: dims.width, height: dims.height, scale: display.scale },
      supportsSnapshots: true,
    })

    const manifest = buildManifest([])
    const inDisplay = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(LaptopVision.DisplayEnv, display.env))

    const workspace: Workspace = {
      id,
      backend: backendKind,
      manifest,
      env: display.env,
      stateDir,
      filesDir,
      browserProfileDir,
      snapshot: (label) =>
        Effect.try({
          try: () => {
            const snapId = `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
            const target = path.join(snapshotsDir, snapId)
            cpSync(filesDir, target, { recursive: true })
            return { id: snapId, ...(label ? { label } : {}), createdAt: new Date().toISOString(), path: target }
          },
          catch: (error) => new LaptopVision.VisionError({ message: `Snapshot failed: ${String(error)}` }),
        }).pipe(
          Effect.tap((snap) => Ref.set(snapshotIdRef, snap.id).pipe(Effect.andThen(persistCurrent))),
        ),
      revert: (snapshotId) =>
        Effect.try({
          try: () => {
            const snapPath = safeResolveUnder(snapshotsDir, snapshotId)
            if (!snapPath || !existsSync(snapPath)) throw new Error(`Unknown snapshot ${snapshotId}`)
            rmSync(filesDir, { recursive: true, force: true })
            cpSync(snapPath, filesDir, { recursive: true })
          },
          catch: (error) => new LaptopVision.VisionError({ message: `Revert failed: ${String(error)}` }),
        }),
      input: (action) => inDisplay(LaptopInput.perform(action)),
      capture: (file, captureOptions) => inDisplay(LaptopVision.capture(file, captureOptions)),
      observeTree: (app, depth) =>
        inDisplay(app ? LaptopAtspi.tree(app, depth ?? 6) : LaptopAtspi.apps()),
      launch: (command, args) =>
        sandboxFor(command).pipe(
          Effect.flatMap((sandbox) => LaptopVirtual.launchIn(display, command, args, sandbox)),
          Effect.tap((pid) => Ref.update(launchedRef, (list) => [...list, { command, pid }]).pipe(Effect.andThen(persistCurrent))),
        ),
      exchangeFile: (direction, source, relativeDest) =>
        Effect.try({
          try: () => {
            if (direction === "in") {
              const dest = safeResolveUnder(filesDir, relativeDest)
              if (!dest) throw new Error(`Destination escapes workspace files dir: ${relativeDest}`)
              mkdirSync(path.dirname(dest), { recursive: true })
              cpSync(source, dest, { recursive: true })
              return dest
            }
            const src = safeResolveUnder(filesDir, source)
            if (!src || !existsSync(src)) throw new Error(`Workspace file not found: ${source}`)
            mkdirSync(path.dirname(relativeDest), { recursive: true })
            cpSync(src, relativeDest, { recursive: true })
            return relativeDest
          },
          catch: (error) => new LaptopVision.VisionError({ message: `File exchange failed: ${String(error)}` }),
        }),
      status: () =>
        Effect.gen(function* () {
          const launched = yield* Ref.get(launchedRef)
          const destroyed = yield* Ref.get(destroyedRef)
          const compositorAlive = !destroyed && LaptopVirtual.isPidAlive(display.pid)
          return {
            id,
            backend: backendKind,
            alive: compositorAlive,
            pid: display.pid,
            size: display.size,
            scale: display.scale,
            apps: launched.length,
            env: display.env,
            manifest: buildManifest(launched.map((item) => item.command)),
          }
        }),
      destroy: () =>
        Effect.gen(function* () {
          yield* Ref.set(destroyedRef, true)
          if (rootDir) {
            const launched = yield* Ref.get(launchedRef)
            yield* LaptopVirtual.terminateByPids({
              pid: display.pid,
              busPids: display.busPids,
              appPids: launched.map((item) => item.pid),
              socketPath: display.socketPath,
              runtimeDir: display.stateDir,
            })
            removeRecord(rootDir, id)
          }
        }),
    }

    return workspace
  })

/** Creates a nested desktop workspace backed by `kwin_wayland --virtual` or `Xvfb` (`A2`, `A4`, `J1`). */
export const createNested = (
  options: CreateOptions = {},
): Effect.Effect<Workspace, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    const id = options.id ?? `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const persistent = options.persistent ?? false
    const rootDir = persistent ? (options.rootDir ?? workspacesRoot()) : undefined
    const display = yield* LaptopVirtual.start({
      backend: options.backend,
      mode: options.mode,
      size: options.size,
      scale: options.scale,
      keepAliveOnDetach: persistent,
    })
    const ownedDir = !persistent && !display.stateDir
    const stateDir = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const dir = rootDir
          ? path.join(rootDir, id)
          : display.stateDir ?? mkdtempSync(path.join(os.tmpdir(), `opencode-ws-${id}-`))
        mkdirSync(path.join(dir, "files"), { recursive: true })
        mkdirSync(path.join(dir, "snapshots"), { recursive: true })
        mkdirSync(path.join(dir, "browser-profile"), { recursive: true })
        return dir
      }),
      (dir) =>
        Effect.sync(() => {
          if (!ownedDir) return
          try {
            rmSync(dir, { recursive: true, force: true })
          } catch {
            // ignore cleanup errors
          }
        }),
    )
    return yield* buildNestedWorkspace({ id, display, stateDir, options, rootDir })
  })

/**
 * Reattaches to a persisted workspace (`A4`): if its compositor PID is alive and its socket exists, reconnects to the
 * same running desktop without starting a new one; otherwise cleans up stale processes/sockets, rebuilds a fresh
 * compositor in the same state directory, and restores `files` from the last snapshot when present.
 */
export const reattach = (
  id: string,
  options: { readonly rootDir?: string; readonly limits?: Limits } = {},
): Effect.Effect<
  { readonly workspace: Workspace; readonly mode: "reattached" | "rebuilt"; readonly restoredSnapshot?: string },
  LaptopVision.VisionError,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const rootDir = options.rootDir ?? workspacesRoot()
    const record = readRecord(rootDir, id)
    if (!record) return yield* new LaptopVision.VisionError({ message: `No persisted workspace record found for ${id}` })

    const compositorAlive =
      LaptopVirtual.isPidAlive(record.pid) && (!record.socketPath || existsSync(record.socketPath))

    if (compositorAlive) {
      const display = yield* LaptopVirtual.attach({
        backend: record.virtualBackend,
        env: record.displayEnv,
        size: record.size,
        scale: record.scale,
        pid: record.pid,
        busPids: record.busPids,
        socket: record.socket,
        socketPath: record.socketPath,
        stateDir: record.runtimeDir,
        apps: record.appPids,
      })
      const workspace = yield* buildNestedWorkspace({
        id,
        display,
        stateDir: record.stateDir,
        options: {
          id,
          backend: record.virtualBackend,
          size: record.size,
          scale: record.scale,
          profile: record.profile,
          networkPolicy: record.networkPolicy,
          limits: options.limits,
          persistent: true,
          rootDir,
        },
        rootDir,
        initialRecord: record,
      })
      return { workspace, mode: "reattached" as const }
    }

    // Dead compositor or missing socket: reap leftovers, rebuild compositor, and restore last snapshot if present.
    yield* LaptopVirtual.terminateByPids({
      pid: record.pid,
      busPids: record.busPids,
      appPids: record.appPids,
      socketPath: record.socketPath,
      runtimeDir: record.runtimeDir,
    })

    mkdirSync(path.join(record.stateDir, "files"), { recursive: true })
    mkdirSync(path.join(record.stateDir, "snapshots"), { recursive: true })
    mkdirSync(path.join(record.stateDir, "browser-profile"), { recursive: true })

    let restoredSnapshot: string | undefined
    if (record.snapshotId) {
      const snapPath = safeResolveUnder(path.join(record.stateDir, "snapshots"), record.snapshotId)
      if (snapPath && existsSync(snapPath)) {
        rmSync(path.join(record.stateDir, "files"), { recursive: true, force: true })
        cpSync(snapPath, path.join(record.stateDir, "files"), { recursive: true })
        restoredSnapshot = record.snapshotId
      }
    }

    const display = yield* LaptopVirtual.start({
      backend: record.virtualBackend,
      size: record.size,
      scale: record.scale,
      keepAliveOnDetach: true,
    })
    const workspace = yield* buildNestedWorkspace({
      id,
      display,
      stateDir: record.stateDir,
      options: {
        id,
        backend: record.virtualBackend,
        size: record.size,
        scale: record.scale,
        profile: record.profile,
        networkPolicy: record.networkPolicy,
        limits: options.limits,
        persistent: true,
        rootDir,
      },
      rootDir,
      initialRecord: {
        ...record,
        appPids: [],
      },
    })
    return {
      workspace,
      mode: "rebuilt" as const,
      ...(restoredSnapshot ? { restoredSnapshot } : {}),
    }
  })

/** Scans persisted workspaces on startup and cleans up orphaned compositors, bus helpers, and stale sockets (`A4`). */
export const reapOrphans = (
  rootDir = workspacesRoot(),
  options: { readonly maxIdleMs?: number; readonly now?: number; readonly excludeIds?: ReadonlySet<string> } = {},
): Effect.Effect<{
  readonly reapedIds: ReadonlyArray<string>
  readonly liveIds: ReadonlyArray<string>
  readonly cleanedSockets: ReadonlyArray<string>
}> =>
  Effect.gen(function* () {
    const records = listRecords(rootDir)
    const now = options.now ?? Date.now()
    const reapedIds: string[] = []
    const liveIds: string[] = []
    const cleanedSockets: string[] = []

    for (const record of records) {
      if (options.excludeIds?.has(record.id)) continue
      const pidAlive = LaptopVirtual.isPidAlive(record.pid)
      const socketPresent = !record.socketPath || existsSync(record.socketPath)
      const expired = options.maxIdleMs !== undefined && now - record.updatedAt > options.maxIdleMs
      if (pidAlive && socketPresent && !expired) {
        liveIds.push(record.id)
        continue
      }
      if (record.socketPath && existsSync(record.socketPath)) cleanedSockets.push(record.socketPath)
      yield* LaptopVirtual.terminateByPids({
        pid: record.pid,
        busPids: record.busPids,
        appPids: record.appPids,
        socketPath: record.socketPath,
        runtimeDir: record.runtimeDir,
      })
      removeRecord(rootDir, record.id)
      reapedIds.push(record.id)
    }

    return { reapedIds, liveIds, cleanedSockets }
  })

export const nestedBackend: BackendFactory = {
  create: createNested,
}

/**
 * Active workspace backend factory (`A2`). Defaults to `nestedBackend`; tests may provide another backend (such as
 * `createMemory`) via `Effect.provideService(LaptopWorkspace.Backend, ...)` without changing any tool code.
 */
export class Backend extends Context.Reference<BackendFactory>("@opencode/LaptopWorkspace/Backend", {
  defaultValue: () => nestedBackend,
}) {}

export interface MemoryWorkspaceControls {
  readonly actions: Array<LaptopInput.Action>
  readonly captures: Array<{ readonly file: string; readonly options?: LaptopVision.CaptureOptions }>
  readonly launched: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }>
  readonly setTree: (nodes: ReadonlyArray<LaptopAtspi.Node>) => void
}

/**
 * Pure in-memory workspace backend (`A2`): lets tests swap isolation backends without touching any tool code or
 * spawning a compositor.
 */
export const createMemory = (
  options: CreateOptions & {
    readonly inputDrivers?: ReadonlyArray<string>
    readonly captureMethods?: ReadonlyArray<string>
    readonly initialTree?: ReadonlyArray<LaptopAtspi.Node>
    readonly onCapture?: (file: string) => void
  } = {},
): Effect.Effect<{ readonly workspace: Workspace; readonly controls: MemoryWorkspaceControls }, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    const id = options.id ?? `mem_${Date.now().toString(36)}`
    const dims = parseSize(options.size ?? "1280x800")
    const scale = options.scale ?? 1
    const stateDir = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const dir = mkdtempSync(path.join(os.tmpdir(), `opencode-memws-${id}-`))
        mkdirSync(path.join(dir, "files"), { recursive: true })
        mkdirSync(path.join(dir, "snapshots"), { recursive: true })
        mkdirSync(path.join(dir, "browser-profile"), { recursive: true })
        return dir
      }),
      (dir) =>
        Effect.sync(() => {
          try {
            rmSync(dir, { recursive: true, force: true })
          } catch {
            // ignore
          }
        }),
    )
    const filesDir = path.join(stateDir, "files")
    const snapshotsDir = path.join(stateDir, "snapshots")
    const browserProfileDir = path.join(stateDir, "browser-profile")
    const actions: Array<LaptopInput.Action> = []
    const captures: Array<{ readonly file: string; readonly options?: LaptopVision.CaptureOptions }> = []
    const launched: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> = []
    let currentTree: ReadonlyArray<LaptopAtspi.Node> = options.initialTree ?? []
    let aliveState = true

    const manifest: Manifest = {
      workspaceId: id,
      backend: "memory",
      inputDrivers: options.inputDrivers ?? ["memory"],
      captureMethods: options.captureMethods ?? ["memory"],
      apps: [],
      profile: options.profile ?? "workspace",
      networkPolicy: options.networkPolicy ?? "none",
      limits: options.limits ?? {},
      geometry: { width: dims.width, height: dims.height, scale },
      supportsSnapshots: true,
    }

    const workspace: Workspace = {
      id,
      backend: "memory",
      manifest,
      env: { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: `mem-${id}` },
      stateDir,
      filesDir,
      browserProfileDir,
      snapshot: (label) =>
        Effect.try({
          try: () => {
            const snapId = `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
            const target = path.join(snapshotsDir, snapId)
            cpSync(filesDir, target, { recursive: true })
            return { id: snapId, ...(label ? { label } : {}), createdAt: new Date().toISOString(), path: target }
          },
          catch: (error) => new LaptopVision.VisionError({ message: String(error) }),
        }),
      revert: (snapshotId) =>
        Effect.try({
          try: () => {
            const snapPath = safeResolveUnder(snapshotsDir, snapshotId)
            if (!snapPath || !existsSync(snapPath)) throw new Error(`Unknown snapshot ${snapshotId}`)
            rmSync(filesDir, { recursive: true, force: true })
            cpSync(snapPath, filesDir, { recursive: true })
          },
          catch: (error) => new LaptopVision.VisionError({ message: String(error) }),
        }),
      input: (action) =>
        Effect.sync(() => {
          actions.push(action)
          return "memory"
        }),
      capture: (file, captureOptions) =>
        Effect.sync(() => {
          captures.push({ file, options: captureOptions })
          options.onCapture?.(file)
          return file
        }),
      observeTree: () => Effect.sync(() => currentTree),
      launch: (command, args = []) =>
        Effect.sync(() => {
          launched.push({ command, args })
          return 10000 + launched.length
        }),
      exchangeFile: (direction, source, relativeDest) =>
        Effect.try({
          try: () => {
            if (direction === "in") {
              const dest = safeResolveUnder(filesDir, relativeDest)
              if (!dest) throw new Error(`Destination escapes workspace files dir: ${relativeDest}`)
              mkdirSync(path.dirname(dest), { recursive: true })
              cpSync(source, dest, { recursive: true })
              return dest
            }
            const src = safeResolveUnder(filesDir, source)
            if (!src || !existsSync(src)) throw new Error(`Workspace file not found: ${source}`)
            mkdirSync(path.dirname(relativeDest), { recursive: true })
            cpSync(src, relativeDest, { recursive: true })
            return relativeDest
          },
          catch: (error) => new LaptopVision.VisionError({ message: String(error) }),
        }),
      status: () =>
        Effect.sync(() => ({
          id,
          backend: "memory",
          alive: aliveState,
          pid: 0,
          size: `${dims.width}x${dims.height}`,
          scale,
          apps: launched.length,
          env: { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: `mem-${id}` },
          manifest: { ...manifest, apps: launched.map((item) => item.command) },
        })),
      destroy: () =>
        Effect.sync(() => {
          aliveState = false
        }),
    }

    return {
      workspace,
      controls: {
        actions,
        captures,
        launched,
        setTree: (nodes) => {
          currentTree = nodes
        },
      },
    }
  })

// ---- parallel workspaces & measured memory sizing (`A8`) -------------------------------------------------------------

/** Reads real RSS memory (in MiB) of one or more Linux PIDs via `/proc/<pid>/status` (`A8`). */
export const measureProcessRssMb = (pids: ReadonlyArray<number>): number => {
  let totalKb = 0
  for (const pid of pids) {
    if (pid <= 0) continue
    const file = `/proc/${pid}/status`
    if (!existsSync(file)) continue
    try {
      const content = readFileSync(file, "utf8")
      const match = /^VmRSS:\s+(\d+)\s+kB/m.exec(content)
      if (match?.[1]) totalKb += Number(match[1])
    } catch {
      // process may have exited during measurement
    }
  }
  return Math.round((totalKb / 1024) * 10) / 10
}

/**
 * Computes the safe maximum number of concurrent workspaces from **measured** memory per workspace rather than
 * guessing (`A8`). Reserves `reserveRamMb` (default 4096 MiB) for the host desktop and OS.
 */
export const recommendedMaxParallel = (input: {
  readonly availableRamMb: number
  readonly measuredPerWorkspaceMb: number
  readonly reserveRamMb?: number
  readonly safetyFactor?: number
}): number => {
  const usable = Math.max(0, input.availableRamMb - (input.reserveRamMb ?? 4096))
  const perWs = Math.max(64, input.measuredPerWorkspaceMb * (input.safetyFactor ?? 1.35))
  return Math.max(1, Math.floor(usable / perWs))
}

export interface PoolOptions {
  /** Maximum concurrent workspaces allowed in this pool (`A8`). Defaults to 3 (override from measured memory). */
  readonly maxConcurrent?: number
  /** Default per-workspace resource caps (`F7`). */
  readonly defaultLimits?: Limits
  /** Base TCP port range for assigning unique CDP debug ports per workspace. */
  readonly cdpBasePort?: number
}

export interface PoolEntry {
  readonly id: string
  readonly workspace: Workspace
  readonly cdpPort: number
  readonly limits: Limits
  readonly createdAt: number
}

/**
 * Manages multiple concurrent isolated workspaces (`A8`) with unique IDs, unique Wayland/X11 sockets, unique CDP
 * ports, unique state directories, per-workspace resource caps (`F7`), and zero cross-talk.
 */
export const createPool = (options: PoolOptions = {}) => {
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? 3)
  const defaultLimits: Limits = options.defaultLimits ?? { maxMemoryMb: 2048, maxCpuPercent: 200 }
  const cdpBasePort = options.cdpBasePort ?? 9330
  const active = new Map<string, { readonly entry: PoolEntry; readonly scope: Scope.Closeable }>()
  let nextPortOffset = 0

  const allocatePort = () => {
    const used = new Set([...active.values()].map((item) => item.entry.cdpPort))
    while (used.has(cdpBasePort + nextPortOffset)) nextPortOffset += 1
    const port = cdpBasePort + nextPortOffset
    nextPortOffset += 1
    return port
  }

  return {
    capacity: () => maxConcurrent,
    size: () => active.size,
    list: (): ReadonlyArray<PoolEntry> => [...active.values()].map((item) => item.entry),
    get: (id: string): PoolEntry | undefined => active.get(id)?.entry,
    spawn: (
      factory: (opts: CreateOptions) => Effect.Effect<Workspace, LaptopVision.VisionError, Scope.Scope>,
      createOptions: CreateOptions = {},
    ): Effect.Effect<PoolEntry, LaptopVision.VisionError> =>
      Effect.gen(function* () {
        if (active.size >= maxConcurrent) {
          return yield* new LaptopVision.VisionError({
            message: `Workspace pool at capacity (${active.size}/${maxConcurrent}); destroy an existing workspace before starting another`,
          })
        }
        const id =
          createOptions.id ??
          `ws_pool_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
        if (active.has(id)) {
          return yield* new LaptopVision.VisionError({ message: `Workspace "${id}" already exists in pool` })
        }
        const limits: Limits = { ...defaultLimits, ...createOptions.limits }
        const cdpPort = allocatePort()
        const scope = yield* Scope.make()
        const workspace = yield* factory({ ...createOptions, id, limits }).pipe(
          Scope.provide(scope),
          Effect.onError(() => Scope.close(scope, { _tag: "Success", value: undefined } as never)),
        )
        const entry: PoolEntry = { id, workspace, cdpPort, limits, createdAt: Date.now() }
        active.set(id, { entry, scope })
        return entry
      }),
    destroy: (id: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const found = active.get(id)
        if (!found) return false
        active.delete(id)
        yield* found.entry.workspace.destroy().pipe(Effect.ignore)
        yield* Scope.close(found.scope, { _tag: "Success", value: undefined } as never)
        return true
      }),
    destroyAll: (): Effect.Effect<void> =>
      Effect.gen(function* () {
        const ids = [...active.keys()]
        for (const id of ids) {
          const found = active.get(id)
          if (!found) continue
          active.delete(id)
          yield* found.entry.workspace.destroy().pipe(Effect.ignore)
          yield* Scope.close(found.scope, { _tag: "Success", value: undefined } as never)
        }
      }),
  }
}
