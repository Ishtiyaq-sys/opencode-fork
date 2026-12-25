export * as LaptopSystem from "./system.js"

import { spawn } from "child_process"
import { createHash } from "crypto"
import { existsSync } from "fs"
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { OrchestrationGuard } from "../guard.js"
import { LaptopAtspi } from "./atspi.js"
import { LaptopAudit } from "./audit.js"
import { LaptopKwin } from "./kwin.js"
import { LaptopVision } from "./vision.js"

/** Layer-1 system control (`H4.1`, features #1 and #2): clipboard, volume, Wi-Fi, notifications, apps and windows. */

const fail = (message: string) => new LaptopVision.VisionError({ message })
const wayland = Effect.map(LaptopVision.DisplayEnv, (extra) => {
  const env = LaptopVision.mergedEnv(extra)
  return env.XDG_SESSION_TYPE !== "x11" && (env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY !== undefined)
})

/** Runs `stdin` through a command (clipboard writers read their payload from it). */
const pipe = (command: string, args: ReadonlyArray<string>, stdin: string) =>
  Effect.flatMap(LaptopVision.DisplayEnv, (extra) => Effect.tryPromise({
    try: () =>
      new Promise<void>((resolve, reject) => {
        const child = spawn(command, [...args], { stdio: ["pipe", "ignore", "pipe"], env: LaptopVision.mergedEnv(extra) })
        const err: string[] = []
        child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
        child.on("error", reject)
        // `exit`, not `close`: wl-copy forks a server that keeps the clipboard and inherits the pipes, so they never close.
        child.on("exit", (code) =>
          code === 0 ? resolve() : reject(new Error(`${command} exited ${code}: ${err.join("").trim()}`)),
        )
        child.stdin?.on("error", () => {})
        child.stdin?.end(stdin)
      }),
    catch: (error) => fail(String(error)),
  }))

// ---- clipboard -------------------------------------------------------------------------------------------------------

export const clipboardRead = () =>
  Effect.gen(function* () {
    if ((yield* wayland) && LaptopVision.which("wl-paste")) return yield* LaptopVision.exec("wl-paste", ["--no-newline"])
    if (LaptopVision.which("xclip")) return yield* LaptopVision.exec("xclip", ["-selection", "clipboard", "-o"])
    if (LaptopVision.which("xsel")) return yield* LaptopVision.exec("xsel", ["--clipboard", "--output"])
    return yield* fail("No clipboard tool (wl-paste, xclip or xsel)")
  })

export const clipboardWrite = (text: string) =>
  Effect.gen(function* () {
    if ((yield* wayland) && LaptopVision.which("wl-copy")) return yield* pipe("wl-copy", [], text)
    if (LaptopVision.which("xclip")) return yield* pipe("xclip", ["-selection", "clipboard"], text)
    if (LaptopVision.which("xsel")) return yield* pipe("xsel", ["--clipboard", "--input"], text)
    return yield* fail("No clipboard tool (wl-copy, xclip or xsel)")
  })

// ---- volume, Wi-Fi, notifications ------------------------------------------------------------------------------------

/** Volume as a 0..100 integer (`wpctl`, then `pactl`, then `amixer`). */
export const parseVolume = (output: string) => {
  const fraction = /Volume:\s*([0-9.]+)/.exec(output)
  if (fraction?.[1]) return Math.round(Number(fraction[1]) * 100)
  const percent = /(\d+)%/.exec(output)
  return percent?.[1] ? Number(percent[1]) : undefined
}

export const volumeGet = () =>
  Effect.gen(function* () {
    if (LaptopVision.which("wpctl"))
      return parseVolume(yield* LaptopVision.exec("wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]))
    if (LaptopVision.which("pactl"))
      return parseVolume(yield* LaptopVision.exec("pactl", ["get-sink-volume", "@DEFAULT_SINK@"]))
    if (LaptopVision.which("amixer")) return parseVolume(yield* LaptopVision.exec("amixer", ["get", "Master"]))
    return yield* fail("No volume tool (wpctl, pactl or amixer)")
  })

export const volumeSet = (percent: number) =>
  Effect.gen(function* () {
    const level = Math.max(0, Math.min(100, Math.round(percent)))
    if (LaptopVision.which("wpctl"))
      return yield* LaptopVision.exec("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", `${level}%`]).pipe(Effect.as(level))
    if (LaptopVision.which("pactl"))
      return yield* LaptopVision.exec("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${level}%`]).pipe(Effect.as(level))
    if (LaptopVision.which("amixer"))
      return yield* LaptopVision.exec("amixer", ["set", "Master", `${level}%`]).pipe(Effect.as(level))
    return yield* fail("No volume tool (wpctl, pactl or amixer)")
  })

export const wifi = (state?: "on" | "off") =>
  Effect.gen(function* () {
    if (!LaptopVision.which("nmcli")) return yield* fail("nmcli is not installed")
    if (state) yield* LaptopVision.exec("nmcli", ["radio", "wifi", state])
    return (yield* LaptopVision.exec("nmcli", ["radio", "wifi"])).trim()
  })

/** Sends a desktop notification with all secrets scrubbed (`H9`, `G8`). */
export const notify = (title: string, body = "") =>
  Effect.gen(function* () {
    if (!LaptopVision.which("notify-send")) return yield* fail("notify-send is not installed")
    yield* LaptopVision.exec("notify-send", [LaptopAudit.redactText(title), LaptopAudit.redactText(body)])
  })

export type TaskNotificationKind = "finished" | "approval_needed" | "failed" | "takeover"

export interface TaskNotification {
  readonly kind: TaskNotificationKind
  readonly taskID: string
  readonly title: string
  readonly body: string
}

/**
 * Deduplicated, secret-scrubbed desktop + optional chat task notifier (`H9`).
 * Ensures terminal events (such as `"finished"` or `"failed"`) notify at most once per task and never leak secrets.
 */
export const createTaskNotifier = (options: {
  readonly desktop?: (title: string, body: string) => Effect.Effect<void, unknown>
  readonly chat?: (message: string) => Effect.Effect<void, unknown>
  readonly extraSecrets?: ReadonlyArray<string>
} = {}) => {
  const sentKeys = new Set<string>()
  const sendDesktop = options.desktop ?? ((title, body) => notify(title, body))

  return {
    send: (event: TaskNotification) =>
      Effect.gen(function* () {
        const dedupeKey = `${event.kind}:${event.taskID}`
        if ((event.kind === "finished" || event.kind === "failed") && sentKeys.has(dedupeKey)) {
          return { delivered: false, skipped: "duplicate" as const, title: "", body: "" }
        }
        const safeTitle = LaptopAudit.redactText(event.title, process.env, options.extraSecrets ?? [])
        const safeBody = LaptopAudit.redactText(event.body, process.env, options.extraSecrets ?? [])
        sentKeys.add(dedupeKey)
        const desktopOk = yield* sendDesktop(safeTitle, safeBody).pipe(Effect.as(true), Effect.orElseSucceed(() => false))
        const chatOk = options.chat
          ? yield* options.chat(`${safeTitle}\n${safeBody}`).pipe(Effect.as(true), Effect.orElseSucceed(() => false))
          : false
        return { delivered: desktopOk || chatOk, desktopOk, chatOk, title: safeTitle, body: safeBody }
      }),
    sentCount: () => sentKeys.size,
  }
}

// ---- applications ----------------------------------------------------------------------------------------------------

/**
 * Starts an application detached from the agent, so closing the session never kills it. `sandbox` is a bubblewrap
 * command line (binary first) that confines it (`G1`).
 */
export const launch = (command: string, args: ReadonlyArray<string> = [], sandbox?: ReadonlyArray<string>) =>
  Effect.try({
    try: () => {
      if (!(path.isAbsolute(command) ? existsSync(command) : LaptopVision.which(command))) throw new Error(`${command} is not on PATH`)
      // Apps the agent starts publish their accessibility tree, so the L2 layer can drive them by name.
      const argv = sandbox && sandbox.length > 0 ? [...sandbox, "--", command, ...args] : [command, ...args]
      const child = spawn(argv[0]!, argv.slice(1), {
        stdio: "ignore",
        detached: true,
        env: LaptopVision.mergedEnv({ QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1", QT_ACCESSIBILITY: "1", NO_AT_BRIDGE: "0" }),
      })
      child.on("error", () => {})
      child.unref()
      return child.pid ?? 0
    },
    catch: (error) => fail(String(error)),
  })

// ---- windows ---------------------------------------------------------------------------------------------------------

export interface Window {
  readonly id: string
  readonly title: string
  readonly app?: string
  readonly active?: boolean
  readonly modal?: boolean
  readonly bounds?: Rect
}

export interface WorldState {
  readonly windows: ReadonlyArray<Window>
  readonly focused?: Window
  readonly activeApp?: string
  readonly workspace: string
  readonly clipboardSummary?: string
  readonly notifications: ReadonlyArray<string>
  readonly hash: string
  readonly capturedAt: string
}

export interface WorldStateOptions {
  readonly workspace?: string
  readonly includeClipboard?: boolean
  readonly notifications?: ReadonlyArray<string>
}

/** Deterministic hash of a world state's observable facts (windows, focus, active app, workspace, clipboard). */
export const hashWorldState = (state: Omit<WorldState, "hash" | "capturedAt">): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        windows: state.windows.map((w) => ({ id: w.id, title: w.title, app: w.app ?? "", active: Boolean(w.active), modal: Boolean(w.modal) })),
        focused: state.focused ? { id: state.focused.id, title: state.focused.title, app: state.focused.app ?? "" } : null,
        activeApp: state.activeApp ?? null,
        workspace: state.workspace,
        clipboardSummary: state.clipboardSummary ?? null,
        notifications: state.notifications,
      }),
    )
    .digest("hex")
    .slice(0, 16)

const windowsFromAtspi = () =>
  Effect.gen(function* () {
    const appNodes = yield* LaptopAtspi.apps().pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<LaptopAtspi.Node>))
    const seen = new Set<string>()
    const collected: Window[] = []
    for (const app of appNodes) {
      if (!app.name) continue
      const trees = yield* LaptopAtspi.tree(app.name, 2).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<LaptopAtspi.Node>))
      for (const root of trees) {
        for (const child of root.children ?? []) {
          if (child.role !== "frame" && child.role !== "dialog" && child.role !== "window" && child.role !== "alert") continue
          const id = `atspi:${child.path.join(".")}`
          const dedupeKey = `${app.name}|${child.name || app.name}`
          if (seen.has(id) || seen.has(dedupeKey)) continue
          seen.add(id)
          seen.add(dedupeKey)
          collected.push({
            id,
            title: child.name || app.name,
            app: app.name,
            active: child.states?.includes("active") ?? false,
            modal: child.role === "dialog" || child.role === "alert" || (child.states?.includes("modal") ?? false),
            ...(child.bounds ? { bounds: child.bounds } : {}),
          })
        }
      }
    }
    return collected
  })

/**
 * Collects a compact world-state snapshot (`C8`): open windows, focused window, active app, workspace id, redacted
 * clipboard summary, recent notifications, and a deterministic hash for change and loop checks (`C7`, `E4`).
 */
export const worldState = (options: WorldStateOptions = {}): Effect.Effect<WorldState> =>
  Effect.gen(function* () {
    const extra = yield* LaptopVision.DisplayEnv
    const kwinWindows = yield* windows("").pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Window>))
    const atspiWindows = yield* windowsFromAtspi()

    // Prefer AT-SPI rich window list inside an isolated nested display (where KRunner is absent), else merge both.
    const merged: ReadonlyArray<Window> =
      kwinWindows.length > 0
        ? kwinWindows.map((win) => {
            const match = atspiWindows.find((item) => item.title === win.title)
            return match ? { ...win, app: match.app, active: match.active, modal: match.modal, bounds: match.bounds } : win
          })
        : atspiWindows

    const focusedTitle =
      merged.find((w) => w.active)?.title ??
      (yield* LaptopAtspi.activeTitle().pipe(Effect.orElseSucceed(() => undefined))) ??
      (LaptopVision.borrowsBus(extra) ? undefined : yield* LaptopKwin.activeTitle().pipe(Effect.orElseSucceed(() => undefined)))

    const focused =
      merged.find((w) => w.active) ??
      (focusedTitle ? merged.find((w) => w.title === focusedTitle) ?? { id: "focused", title: focusedTitle, active: true } : undefined)

    const rawClip =
      options.includeClipboard === false
        ? undefined
        : yield* clipboardRead().pipe(
            Effect.map((text) => OrchestrationGuard.redactor(process.env).redact(text).replace(/\s+/g, " ").trim().slice(0, 160)),
            Effect.orElseSucceed(() => undefined),
          )
    const clipboardSummary = rawClip && rawClip.length > 0 ? rawClip : undefined
    const workspace = options.workspace ?? extra.WAYLAND_DISPLAY ?? extra.DISPLAY ?? "host"
    const notifications = options.notifications ?? []
    const base = {
      windows: merged,
      ...(focused ? { focused } : {}),
      ...(focused?.app ? { activeApp: focused.app } : {}),
      workspace,
      ...(clipboardSummary ? { clipboardSummary } : {}),
      notifications,
    }
    return {
      ...base,
      hash: hashWorldState(base),
      capturedAt: new Date().toISOString(),
    }
  })

const KWIN = ["--session", "-d", "org.kde.KWin"] as const

/** KRunner's WindowsRunner answers `Match` with `(id, title, …)` tuples; ids look like `0_{uuid}`. Deduplicated by id. */
export const parseRunnerMatches = (output: string): ReadonlyArray<Window> => {
  const seen = new Set<string>()
  return [...output.matchAll(/\('(\d+_\{[0-9a-f-]+\})',\s*'((?:[^'\\]|\\.)*)'/g)].flatMap((match) => {
    if (!match[1] || match[2] === undefined || seen.has(match[1])) return []
    seen.add(match[1])
    return [{ id: match[1], title: match[2].replace(/\\'/g, "'") }]
  })
}

/** `wmctrl -l` rows: `0x04000007  0 host Title`. */
export const parseWmctrl = (output: string): ReadonlyArray<Window> =>
  output.split("\n").flatMap((line) => {
    const match = /^(0x[0-9a-f]+)\s+\S+\s+\S+\s+(.*)$/.exec(line)
    return match?.[1] && match[2] !== undefined ? [{ id: match[1], title: match[2] }] : []
  })

const kde = () => LaptopVision.which("gdbus") !== undefined && (process.env.XDG_CURRENT_DESKTOP ?? "").includes("KDE")

/** Windows of a bare X display, which has no window manager to ask. */
const xWindows = () =>
  Effect.gen(function* () {
    if (!LaptopVision.which("xdotool")) return yield* fail("No window lister for this display (xdotool)")
    const ids = (yield* LaptopVision.exec("xdotool", ["search", "--onlyvisible", "--name", "."]).pipe(Effect.orElseSucceed(() => ""))).split("\n").filter((id) => /^\d+$/.test(id))
    const windows = yield* Effect.forEach(ids, (id) => LaptopVision.exec("xdotool", ["getwindowname", id]).pipe(Effect.map((title): Window => ({ id, title: title.trim() })), Effect.option), { concurrency: 4 })
    return windows.flatMap((window) => (window._tag === "Some" && window.value.title ? [window.value] : []))
  })

/** Open windows. `query` filters by title (KRunner needs a non-empty needle on some versions, so it matches broadly). */
export const windows = (query = "") =>
  Effect.gen(function* () {
    if (LaptopVision.borrowsBus(yield* LaptopVision.DisplayEnv)) return (yield* xWindows()).filter((item) => item.title.toLowerCase().includes(query.toLowerCase()))
    if (kde()) {
      const output = yield* LaptopVision.exec("gdbus", [
        "call",
        ...KWIN,
        "-o",
        "/WindowsRunner",
        "-m",
        "org.kde.krunner1.Match",
        query,
      ])
      return parseRunnerMatches(output)
    }
    if (LaptopVision.which("wmctrl"))
      return parseWmctrl(yield* LaptopVision.exec("wmctrl", ["-l"])).filter((item) =>
        item.title.toLowerCase().includes(query.toLowerCase()),
      )
    return yield* fail("No window lister (KWin through gdbus, or wmctrl)")
  })

export const focus = (id: string) =>
  Effect.gen(function* () {
    if (LaptopVision.borrowsBus(yield* LaptopVision.DisplayEnv)) return yield* LaptopVision.exec("xdotool", ["windowfocus", id]).pipe(Effect.asVoid)
    if (kde())
      return yield* LaptopVision.exec("gdbus", [
        "call",
        ...KWIN,
        "-o",
        "/WindowsRunner",
        "-m",
        "org.kde.krunner1.Run",
        id,
        "",
      ]).pipe(Effect.asVoid)
    if (LaptopVision.which("wmctrl")) return yield* LaptopVision.exec("wmctrl", ["-i", "-a", id]).pipe(Effect.asVoid)
    return yield* fail("No window focuser (KWin through gdbus, or wmctrl)")
  })

export type Snap = "left" | "right" | "maximize" | "restore"

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The KWin script that places one window; the uuid is validated before it is interpolated. */
export const placeScript = (uuid: string, target: Rect | Snap) => {
  const body =
    typeof target === "string"
      ? target === "maximize"
        ? "w.setMaximize(true, true)"
        : target === "restore"
          ? "w.setMaximize(false, false)"
          : `w.setMaximize(false, false); const a = workspace.clientArea(KWin.MaximizeArea, w); w.frameGeometry = { x: a.x + ${target === "left" ? "0" : "a.width / 2"}, y: a.y, width: a.width / 2, height: a.height }`
      : `w.setMaximize(false, false); w.frameGeometry = { x: ${Math.round(target.x)}, y: ${Math.round(target.y)}, width: ${Math.round(target.width)}, height: ${Math.round(target.height)} }`
  return `for (const w of workspace.windowList()) { if (String(w.internalId) === "{${uuid}}") { ${body} } }\n`
}

const UUID = /^\d+_\{([0-9a-f-]{36})\}$/

/** Moves, resizes or snaps a window on KDE through a one-shot KWin script; on X11 `wmctrl` does the same. */
export const place = (id: string, target: Rect | Snap) =>
  Effect.gen(function* () {
    if (LaptopVision.borrowsBus(yield* LaptopVision.DisplayEnv)) return yield* fail("This virtual display has no window manager, so windows cannot be placed. Start the default backend (kwin) for that.")
    if (kde()) {
      const uuid = UUID.exec(id)?.[1]
      if (!uuid) return yield* fail(`Not a KWin window id: ${id}`)
      const dir = yield* Effect.tryPromise({
        try: () => mkdtemp(path.join(os.tmpdir(), "opencode-kwin-")),
        catch: (error) => fail(String(error)),
      })
      const file = path.join(dir, "place.js")
      const name = `opencode-place-${Date.now().toString(36)}`
      yield* Effect.tryPromise({ try: () => writeFile(file, placeScript(uuid, target)), catch: (error) => fail(String(error)) })
      const run = Effect.gen(function* () {
        const loaded = yield* LaptopVision.exec("gdbus", [
          "call",
          ...KWIN,
          "-o",
          "/Scripting",
          "-m",
          "org.kde.kwin.Scripting.loadScript",
          file,
          name,
        ])
        const scriptID = /(\d+)/.exec(loaded)?.[1]
        if (!scriptID) return yield* fail(`KWin refused the placement script: ${loaded.trim()}`)
        yield* LaptopVision.exec("gdbus", [
          "call",
          ...KWIN,
          "-o",
          `/Scripting/Script${scriptID}`,
          "-m",
          "org.kde.kwin.Script.run",
        ])
        yield* LaptopVision.exec("gdbus", ["call", ...KWIN, "-o", "/Scripting", "-m", "org.kde.kwin.Scripting.unloadScript", name])
      })
      return yield* run.pipe(
        Effect.ensuring(Effect.promise(() => rm(dir, { recursive: true, force: true }))),
        Effect.asVoid,
      )
    }
    if (LaptopVision.which("wmctrl")) {
      if (typeof target === "string") {
        const flag = target === "maximize" ? "add" : "remove"
        return yield* LaptopVision.exec("wmctrl", [
          "-i",
          "-r",
          id,
          "-b",
          `${flag},maximized_vert,maximized_horz`,
        ]).pipe(Effect.asVoid)
      }
      return yield* LaptopVision.exec("wmctrl", [
        "-i",
        "-r",
        id,
        "-e",
        `0,${target.x},${target.y},${target.width},${target.height}`,
      ]).pipe(Effect.asVoid)
    }
    return yield* fail("No window placer (KWin through gdbus, or wmctrl)")
  })

