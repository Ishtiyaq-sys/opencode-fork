export * as LaptopAndroid from "./android.js"

import crypto from "crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { Effect, Scope } from "effect"
import { LaptopAtspi } from "./atspi.js"
import { LaptopInput } from "./input.js"
import { LaptopVision } from "./vision.js"
import { LaptopWorkspace } from "./workspace.js"

/**
 * Android emulator / device workspace backend (`K3`):
 * Implements `LaptopWorkspace.Workspace` over ADB (`adb shell input`, `adb exec-out screencap -p`,
 * `adb shell uiautomator dump`, and `adb emu avd snapshot save/load`) for mobile app testing and automation.
 */

export interface AndroidHostCapabilities {
  readonly adbBinary?: string
  readonly emulatorBinary?: string
  readonly ready: boolean
}

export interface AdbDevice {
  readonly serial: string
  readonly state: string
}

const fail = (message: string) => new LaptopVision.VisionError({ message })

/** Probes `adb` and Android `emulator` binaries on this host (`K3`). */
export const probeAndroidHost = (): AndroidHostCapabilities => {
  const adbBinary = LaptopVision.which("adb")
  const emulatorBinary = LaptopVision.which("emulator")
  return {
    ...(adbBinary ? { adbBinary } : {}),
    ...(emulatorBinary ? { emulatorBinary } : {}),
    ready: Boolean(adbBinary),
  }
}

/** Parses Android `uiautomator dump` XML into `LaptopAtspi.Node[]` with element bounds (`K3`). */
export const parseUiAutomatorXml = (xml: string): ReadonlyArray<LaptopAtspi.Node> => {
  const nodes: LaptopAtspi.Node[] = []
  const tagRe = /<node\s+([^>]+?)\/?>/g
  const attr = (attrs: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1] ?? ""
  let idx = 0
  for (const match of xml.matchAll(tagRe)) {
    const attrs = match[1] ?? ""
    const text = attr(attrs, "text") || attr(attrs, "content-desc") || attr(attrs, "resource-id")
    const cls = attr(attrs, "class").split(".").at(-1)?.toLowerCase() || "widget"
    const boundsRaw = attr(attrs, "bounds")
    const bMatch = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(boundsRaw)
    const bounds = bMatch
      ? {
          x: Number(bMatch[1]),
          y: Number(bMatch[2]),
          width: Math.max(0, Number(bMatch[3]) - Number(bMatch[1])),
          height: Math.max(0, Number(bMatch[4]) - Number(bMatch[2])),
        }
      : undefined
    const secret = attr(attrs, "password") === "true"
    if (text || bounds) {
      nodes.push({
        role: secret ? "password text" : cls,
        name: text,
        path: [idx++],
        ...(secret ? { secret: true } : {}),
        ...(bounds ? { bounds } : {}),
        children: [],
      })
    }
  }
  return nodes
}

const ANDROID_KEYCODES: Readonly<Record<string, string>> = {
  enter: "KEYCODE_ENTER",
  return: "KEYCODE_ENTER",
  back: "KEYCODE_BACK",
  esc: "KEYCODE_BACK",
  home: "KEYCODE_HOME",
  tab: "KEYCODE_TAB",
  backspace: "KEYCODE_DEL",
  space: "KEYCODE_SPACE",
}

/** Translates a `LaptopInput.Action` into `adb shell input ...` argument arrays (`K3`). */
export const actionToAdbArgs = (action: LaptopInput.Action): ReadonlyArray<ReadonlyArray<string>> => {
  if (action.kind === "click") {
    const tap = ["shell", "input", "tap", String(Math.round(action.x)), String(Math.round(action.y))]
    return Array.from({ length: Math.max(1, action.count ?? 1) }, () => tap)
  }
  if (action.kind === "drag") {
    return [["shell", "input", "swipe", String(Math.round(action.x)), String(Math.round(action.y)), String(Math.round(action.toX)), String(Math.round(action.toY)), "250"]]
  }
  if (action.kind === "scroll") {
    const dy = Math.round(action.dy * 60)
    return [["shell", "input", "swipe", "540", "1000", "540", String(Math.max(100, Math.min(1800, 1000 - dy))), "200"]]
  }
  if (action.kind === "type") {
    // ADB `input text` treats `%s` as space.
    const encoded = action.text.replace(/ /g, "%s")
    return [["shell", "input", "text", encoded]]
  }
  if (action.kind === "hotkey") {
    const code = ANDROID_KEYCODES[action.keys.toLowerCase().trim()] ?? `KEYCODE_${action.keys.toUpperCase().trim()}`
    return [["shell", "input", "keyevent", code]]
  }
  return []
}

/** Creates an ADB-backed Android emulator `LaptopWorkspace.Workspace` (`K3`). */
export const createAndroidWorkspace = (options: {
  readonly id?: string
  readonly serial: string
  readonly adbBin?: string
  readonly geometry?: LaptopWorkspace.Geometry
}): Effect.Effect<LaptopWorkspace.Workspace, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    const adb = options.adbBin ?? LaptopVision.which("adb")
    if (!adb) return yield* fail("adb is not installed")
    const id = options.id ?? `android_${crypto.randomBytes(4).toString("hex")}`
    const geometry: LaptopWorkspace.Geometry = options.geometry ?? { width: 1080, height: 1920, scale: 1 }
    const adbArgs = (rest: ReadonlyArray<string>) => ["-s", options.serial, ...rest]
    const runAdb = (rest: ReadonlyArray<string>) => LaptopVision.exec(adb, adbArgs(rest))

    const stateDir = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const dir = mkdtempSync(path.join(os.tmpdir(), `opencode-android-${id}-`))
        mkdirSync(path.join(dir, "files"), { recursive: true })
        mkdirSync(path.join(dir, "snapshots"), { recursive: true })
        mkdirSync(path.join(dir, "browser-profile"), { recursive: true })
        return dir
      }),
      (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true })),
    )

    let alive = true
    const snapshots = new Map<string, LaptopWorkspace.SnapshotRecord>()
    const manifest: LaptopWorkspace.Manifest = {
      workspaceId: id,
      backend: "vm",
      inputDrivers: ["adb"],
      captureMethods: ["adb-screencap"],
      apps: ["android-emulator"],
      profile: "workspace",
      networkPolicy: "allowlist",
      limits: {},
      geometry,
      supportsSnapshots: true,
    }

    const workspace: LaptopWorkspace.Workspace = {
      id,
      backend: "vm",
      manifest,
      env: { ANDROID_SERIAL: options.serial },
      stateDir,
      filesDir: path.join(stateDir, "files"),
      browserProfileDir: path.join(stateDir, "browser-profile"),
      snapshot: (label) =>
        Effect.gen(function* () {
          const snapId = `avd_${Date.now().toString(36)}_${snapshots.size + 1}`
          yield* runAdb(["emu", "avd", "snapshot", "save", snapId])
          const record: LaptopWorkspace.SnapshotRecord = {
            id: snapId,
            ...(label ? { label } : {}),
            createdAt: new Date().toISOString(),
            path: `adb://${options.serial}/snapshot/${snapId}`,
          }
          snapshots.set(snapId, record)
          return record
        }),
      revert: (snapId) =>
        Effect.gen(function* () {
          if (!snapshots.has(snapId)) return yield* fail(`Unknown Android snapshot "${snapId}"`)
          yield* runAdb(["emu", "avd", "snapshot", "load", snapId])
        }),
      input: (action) =>
        Effect.gen(function* () {
          const boundsError = LaptopInput.validateBounds(action, geometry)
          if (boundsError) return yield* fail(boundsError)
          const cmds = actionToAdbArgs(action)
          for (const cmd of cmds) yield* runAdb(cmd)
          return "adb"
        }),
      capture: (file) =>
        Effect.gen(function* () {
          const raw = yield* runAdb(["exec-out", "screencap", "-p"])
          writeFileSync(file, raw, "binary")
          return file
        }),
      observeTree: () =>
        Effect.gen(function* () {
          yield* runAdb(["shell", "uiautomator", "dump", "/sdcard/window_dump.xml"])
          const xml = yield* runAdb(["shell", "cat", "/sdcard/window_dump.xml"])
          return parseUiAutomatorXml(xml)
        }),
      launch: (pkg) => runAdb(["shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"]).pipe(Effect.as(1)),
      exchangeFile: (direction, source, dest) =>
        direction === "in"
          ? runAdb(["push", source, dest]).pipe(Effect.as(dest))
          : runAdb(["pull", source, dest]).pipe(Effect.as(dest)),
      status: () =>
        Effect.succeed({
          id,
          backend: "vm",
          alive,
          pid: 0,
          size: `${geometry.width}x${geometry.height}`,
          scale: geometry.scale,
          apps: 0,
          env: { ANDROID_SERIAL: options.serial },
          manifest,
        }),
      destroy: () =>
        Effect.sync(() => {
          alive = false
        }),
    }

    return workspace
  })
