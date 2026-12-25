export * as LaptopOpen from "./open.js"

import { spawn } from "child_process"
import { readdirSync, readFileSync, statSync } from "fs"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { LaptopSecrets } from "./secrets.js"
import { LaptopSystem } from "./system.js"
import { LaptopVision } from "./vision.js"
import { LaptopWait } from "./wait.js"

/**
 * Opens a folder, file, web page or app the way a double click does, and looks at the window list until the window is there.
 * What it reports is what was seen: a command that was sent and showed nothing is not an open folder.
 */

export interface Request {
  readonly target?: string
  readonly app?: string
}
export interface Outcome {
  /** `opened`: a window that was not there before. `shown`: one that was, now in front. `unseen`: sent, and nothing to show for it. */
  readonly state: "opened" | "shown" | "unseen"
  readonly window?: string
  readonly target?: string
  readonly app?: string
  readonly note?: string
  readonly elapsedMs: number
}

export interface Desk {
  readonly windows: () => Effect.Effect<ReadonlyArray<LaptopSystem.Window>, LaptopVision.VisionError>
  readonly focus: (id: string) => Effect.Effect<void, LaptopVision.VisionError>
  /** Starts a program and says, once it is known, that it failed. */
  readonly start: (command: string, args: ReadonlyArray<string>) => Effect.Effect<() => string | undefined, LaptopVision.VisionError>
}

const fail = (message: string) => new LaptopVision.VisionError({ message })
const WAIT_MS = 10_000
/** A page or program of the same family can change its title while something else opens, so an unknown title is given time to become the right one. */
const SETTLE_MS = 2_500

export const host: Desk = {
  windows: () => LaptopSystem.windows(""),
  focus: LaptopSystem.focus,
  start: (command, args) =>
    Effect.gen(function* () {
      const extra = yield* LaptopVision.DisplayEnv
      return yield* Effect.try({
        try: () => {
          if (!LaptopVision.which(command)) throw new Error(`${command} is not installed`)
          let failed: string | undefined
          const said: Array<string> = []
          const child = spawn(command, [...args], { stdio: ["ignore", "ignore", "pipe"], detached: true, env: LaptopVision.mergedEnv(extra) })
          child.stderr?.on("data", (chunk: Buffer) => said.length < 20 && said.push(chunk.toString("utf8")))
          child.on("error", (error) => (failed = error.message))
          child.on("exit", (code) => {
            if (code !== null && code !== 0) failed = `${command} ended with ${code}${said.length > 0 ? `: ${said.join("").trim().slice(0, 300)}` : ""}`
          })
          child.unref()
          return () => failed
        },
        catch: (error) => fail(error instanceof Error ? error.message : String(error)),
      })
    }),
}

export interface App {
  readonly id: string
  readonly file: string
  readonly name: string
  readonly about: string
}

const appFolders = () =>
  [process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local/share"), ...(process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share").split(":"), "/var/lib/flatpak/exports/share", path.join(os.homedir(), ".local/share/flatpak/exports/share")]
    .filter((dir) => dir !== "")
    .map((dir) => path.join(dir, "applications"))

/** Apps installed for the person, as the start menu lists them. */
export const apps = (folders: ReadonlyArray<string> = appFolders()): ReadonlyArray<App> => {
  const seen = new Set<string>()
  return folders.flatMap((dir) => {
    const files = (() => {
      try {
        return readdirSync(dir)
      } catch {
        return []
      }
    })()
    return files.flatMap((name) => {
      if (!name.endsWith(".desktop") || seen.has(name)) return []
      seen.add(name)
      const entry = (() => {
        try {
          return readFileSync(path.join(dir, name), "utf8").split(/^\[Desktop Action/m)[0]!
        } catch {
          return ""
        }
      })()
      const field = (key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(entry)?.[1]?.trim() ?? ""
      if (!field("Name") || field("NoDisplay") === "true" || field("Hidden") === "true" || field("Type") !== "Application") return []
      return [{ id: name.slice(0, -".desktop".length), file: path.join(dir, name), name: field("Name"), about: `${field("GenericName")} ${field("Keywords")}` }]
    })
  })
}

const FAMILIAR: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:the\s+)?(?:file\s*manager|files|explorer|finder)$/i, "inode/directory"],
  [/^(?:the\s+|my\s+)?(?:web\s*)?browser$/i, "x-scheme-handler/https"],
  [/^(?:the\s+|my\s+)?(?:text\s*)?editor$/i, "text/plain"],
]

const squash = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")

/** The installed app a person means by a name; undefined when none carries it. */
export const app = (wanted: string, installed: ReadonlyArray<App>, defaults: (mime: string) => string | undefined = () => undefined): App | undefined => {
  const mime = FAMILIAR.find(([pattern]) => pattern.test(wanted.trim()))?.[1]
  const usual = mime ? defaults(mime) : undefined
  if (usual) return installed.find((item) => `${item.id}.desktop` === usual)
  const want = wanted.trim().toLowerCase().replace(/\.desktop$/, "")
  const word = new RegExp(`(?<![\\p{L}\\p{N}])${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu")
  return (
    installed.find((item) => item.name.toLowerCase() === want || item.id.toLowerCase() === want) ??
    installed.find((item) => word.test(item.name)) ??
    installed.find((item) => word.test(item.id.replaceAll(".", " "))) ??
    installed.find((item) => word.test(item.about.replaceAll(";", " "))) ??
    installed.find((item) => [item.name, item.id, ...item.about.split(/[;\s]+/)].some((name) => squash(name) === squash(want)))
  )
}

/** Opening these would run them. */
const RUNS = /\.(?:desktop|sh|bash|zsh|fish|run|appimage|bin|exe|msi|bat|cmd|ps1|jar|deb|rpm|flatpakref|command)$/i

const titleOfPage = (file: string) => {
  if (!/\.html?$/i.test(file)) return []
  try {
    const title = /<title[^>]*>([^<]{2,200})<\/title>/i.exec(readFileSync(file, "utf8").slice(0, 100_000))?.[1]?.trim()
    return title ? [title] : []
  } catch {
    return []
  }
}

const resolveTarget = (target: string, cwd: string) => {
  const given = target.trim().replace(/^file:\/\//, "")
  if (/^https?:\/\//i.test(given)) return { ok: true as const, open: given, names: [new URL(given).hostname.replace(/^www\./, "")], note: undefined }
  if (/^[a-z][a-z0-9+.-]*:/i.test(given)) return { ok: false as const, message: `Refused: only a path or an http(s) address can be opened, not "${given.slice(0, 60)}"` }
  const file = path.resolve(cwd, given.replace(/^~(?=\/|$)/, os.homedir()))
  if (LaptopSecrets.isCredentialPath(file)) return { ok: false as const, message: `Refused: "${file}" holds credentials (G8)` }
  const found = statSync(file, { throwIfNoEntry: false })
  if (!found) return { ok: false as const, message: `${file} does not exist. Find it with laptop_find instead of guessing the path.` }
  if (found.isDirectory()) return { ok: true as const, open: file, names: [path.basename(file) || "/"], note: undefined }
  if (RUNS.test(file) || (found.mode & 0o111 && !path.extname(file)))
    return { ok: true as const, open: path.dirname(file), names: [path.basename(path.dirname(file))], note: `${path.basename(file)} would run when opened, so its folder is shown instead.` }
  return { ok: true as const, open: file, names: [path.basename(file), path.parse(file).name, ...titleOfPage(file)], note: undefined }
}

const defaultApp = (mime: string) =>
  LaptopVision.exec("xdg-mime", ["query", "default", mime]).pipe(
    Effect.map((id) => id.trim() || undefined),
    Effect.orElseSucceed(() => undefined),
  )

export const open = (request: Request, options: { readonly desk?: Desk; readonly cwd?: string; readonly installed?: ReadonlyArray<App>; readonly waitMs?: number; readonly settleMs?: number } = {}): Effect.Effect<Outcome, LaptopVision.VisionError> =>
  Effect.gen(function* () {
    const desk = options.desk ?? host
    if (!request.target?.trim() && !request.app?.trim()) return yield* fail("Give a target (a folder, file or web address), an app, or both")
    const target = request.target?.trim() ? resolveTarget(request.target, options.cwd ?? os.homedir()) : undefined
    if (target && !target.ok) return yield* fail(target.message)
    const installed = request.app?.trim() ? (options.installed ?? apps()) : []
    const usual = new Map<string, string | undefined>()
    if (request.app) for (const [pattern, mime] of FAMILIAR) if (pattern.test(request.app.trim())) usual.set(mime, yield* defaultApp(mime))
    const program = request.app?.trim() ? app(request.app, installed, (mime) => usual.get(mime)) : undefined
    if (request.app?.trim() && !program) {
      const near = installed.filter((item) => request.app!.toLowerCase().split(/\s+/).some((word) => word.length > 2 && `${item.name} ${item.about}`.toLowerCase().includes(word))).slice(0, 8)
      return yield* fail(`No installed app is called "${request.app}".${near.length > 0 ? ` Close: ${near.map((item) => item.name).join(", ")}.` : ""} Tell the person, or open the target without an app to use the usual one.`)
    }
    const names = (target ? target.names : [program!.name]).map((name) => name.toLowerCase())
    const fits = (title: string) => names.some((name) => title.toLowerCase().includes(name))
    const page = target !== undefined && /^https?:|\.html?$/i.test(target.open)
    const before = yield* desk.windows().pipe(Effect.option)
    const known = new Map(before._tag === "Some" ? before.value.map((item) => [item.id, item.title]) : [])
    const started = performance.now()
    const failure = yield* program ? desk.start("gio", ["launch", program.file, ...(target ? [target.open] : [])]) : desk.start("xdg-open", [target!.open])
    const about = {
      ...(target ? { target: target.open } : {}),
      ...(program ? { app: program.name } : {}),
      ...(target?.note ? { note: target.note } : {}),
    }
    const elapsed = () => Math.round(performance.now() - started)
    if (before._tag === "None") {
      yield* Effect.sleep("700 millis")
      const broke = failure()
      if (broke) return yield* fail(`Not opened: ${broke}`)
      return { state: "unseen", ...about, note: [target?.note, "This desktop does not list its windows."].filter(Boolean).join(" "), elapsedMs: elapsed() }
    }
    let changed: LaptopSystem.Window | undefined
    const seen = yield* LaptopWait.waitUntil(
      () =>
        Effect.gen(function* () {
          const broke = failure()
          if (broke) return yield* fail(`Not opened: ${broke}`)
          const now = yield* desk.windows().pipe(Effect.orElseSucceed((): ReadonlyArray<LaptopSystem.Window> => []))
          const fresh = now.filter((item) => known.get(item.id) !== item.title)
          const right = fresh.find((item) => fits(item.title))
          if (right) return { window: right, state: "opened" as const }
          // A browser that was open shows a new page in a window it had.
          changed = fresh.find((item) => !known.has(item.id)) ?? (page ? fresh[0] : undefined) ?? changed
          // Something new is there under another name (a viewer that shows no file name). An open one that already had the name counts sooner.
          if (elapsed() < (options.settleMs ?? SETTLE_MS)) return undefined
          if (changed) return { window: changed, state: "opened" as const }
          const already = now.find((item) => fits(item.title))
          return already ? { window: already, state: "shown" as const } : undefined
        }),
      { timeoutMs: options.waitMs ?? WAIT_MS, intervalMs: 100 },
    )
    if (!seen.met) return { state: "unseen", ...about, elapsedMs: seen.elapsedMs }
    yield* desk.focus(seen.value.window.id).pipe(Effect.ignore)
    const named = fits(seen.value.window.title)
    return {
      state: seen.value.state,
      window: seen.value.window.title,
      ...about,
      ...(named ? {} : { note: [target?.note, "Its title does not carry the name, so make sure it is the right one."].filter(Boolean).join(" ") }),
      elapsedMs: seen.elapsedMs,
    }
  })

export const describe = (outcome: Outcome) => {
  const what = [outcome.app, outcome.target].filter(Boolean).join(" with ")
  const note = outcome.note ? ` ${outcome.note}` : ""
  if (outcome.state === "opened") return `Open and seen on the screen: window "${outcome.window}" appeared after ${outcome.elapsedMs} ms and is in front (${what}).${note}`
  if (outcome.state === "shown") return `A window "${outcome.window}" was already there under that name and is now in front (${what}).${note}`
  return `NOT CONFIRMED: ${what} was sent to the desktop and no window for it was seen in ${outcome.elapsedMs} ms. Do not say it is open. Look with laptop_system windows, then try the other way (name an app, or its folder) or tell the person.${note}`
}
