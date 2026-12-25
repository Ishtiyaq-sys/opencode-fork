export * as LaptopDesk from "./desk.js"

import { Effect, Schema } from "effect"
import { LaptopKwin } from "./kwin.js"
import { LaptopVision } from "./vision.js"

const Window = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  title: Schema.String,
  active: Schema.Boolean,
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
})
export type Window = typeof Window.Type
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Window)))

export interface Input {
  readonly action?: string
  readonly window?: string
  readonly keys?: string
  readonly text?: string
  readonly x?: number
  readonly y?: number
  readonly toX?: number
  readonly toY?: number
}

const TERMINAL = /konsole|yakuake|terminal|terminator|tilix|kitty|alacritty|wezterm|ghostty|xterm|rxvt|guake|termite|ptyxis|\b(?:foot|footclient|warp|rio|kgx|st)\b/i
const EDITOR = /^(?:.*[./-])?(?:code|code-oss|vscode|vscodium|codium|cursor|windsurf|antigravity|zed|zeditor|kate|kdevelop|emacs|n?vim|gvim|neovide|sublime_text|jetbrains.*|idea|pycharm|webstorm|goland|clion|rider|rustrover|android-studio|gnome-builder)$|^jetbrains-/i
const SECRET = /polkit|kwallet|ksecret|pinentry|keepass|bitwarden|1password|seahorse|gcr-prompter|ksshaskpass|kdesu|lockscreen|kscreenlocker|sddm/i
const LAUNCHER = /krunner|plasmashell|ulauncher|albert|rofi|wofi|xdg-desktop-portal/i

/** Why the agent may not act in this window of the person's own desktop. */
export const barred = (window: Pick<Window, "app" | "title">): string | undefined => {
  if (/opencode/i.test(window.app) || /\bopen ?code\b/i.test(window.title)) return "it is OpenCode, where the agent could answer its own permission questions"
  if (TERMINAL.test(window.app)) return "it is a terminal; use the shell tool"
  if (EDITOR.test(window.app)) return "it is an editor with a terminal in it; change files with the file tools"
  if (SECRET.test(window.app)) return "it asks for or holds passwords; only the person may use it"
  if (LAUNCHER.test(window.app)) return "it starts programs; use laptop_open"
  return undefined
}

const HOLDS = new Set(["mouse_down", "mouse_up", "key_down", "key_up"])
const KEYS = new Set(["type", "hotkey"])
/** Combinations the desktop itself answers, whatever window has the focus, and Dolphin's key for its terminal. */
const GLOBAL = /(?:^|\+)(?:meta|super|win|cmd|logo)(?:\+|$)|ctrl\+alt\+|alt\+ctrl\+|alt\+(?:f\d+|space|tab)$|^(?:shift\+)?f4$/i

/** What can be judged before anything is asked or moved. */
export const refusal = (input: Input): string | undefined => {
  if (!input.window?.trim()) return "On the person's own desktop name the window this is meant for: `window`, a part of its title (laptop_system windows lists them)."
  if (HOLDS.has(input.action ?? "click")) return "Holding a key or button down is not allowed on the person's own desktop; use click, drag or hotkey."
  if (input.keys && GLOBAL.test(input.keys.replace(/\s+/g, ""))) return `${input.keys} acts on the whole desktop, not on one window, so it is refused here.`
  return undefined
}

/** The named window, or why there is not exactly one that may be used. */
export const choose = (windows: ReadonlyArray<Window>, name: string): Window | string => {
  const wanted = name.trim().toLowerCase()
  const matching = windows.filter((window) => window.title.toLowerCase().includes(wanted))
  const exact = matching.filter((window) => window.title.toLowerCase() === wanted)
  const found = exact.length === 1 ? exact : matching
  if (found.length === 0) return `No open window has "${name}" in its title. Open: ${windows.map((window) => `"${window.title}"`).slice(0, 12).join(", ") || "none"}.`
  if (found.length > 1) return `${found.length} windows have "${name}" in their title: ${found.map((window) => `"${window.title}"`).slice(0, 6).join(", ")}. Name one of them fully.`
  const why = barred(found[0]!)
  return why ? `Refused in "${found[0]!.title}": ${why}.` : found[0]!
}

const holds = (window: Window, x: number, y: number) => x >= window.x && y >= window.y && x < window.x + window.width && y < window.y + window.height

/** Where the picture of a window begins on the screen, and how many of its pixels make one screen point; the picture leaves out the frame. */
export const pictureOrigin = (window: Pick<Window, "x" | "y" | "width" | "height">, picture: { readonly width: number; readonly height: number }) => {
  const scale = Math.max(0.05, Math.round((picture.width / window.width) * 20) / 20)
  const side = Math.max(0, (window.width - picture.width / scale) / 2)
  return { x: Math.round(window.x + side), y: Math.round(window.y + Math.max(0, window.height - picture.height / scale - side)), scale }
}

/** Judged on the windows as they are right before the event is sent, lowest first: keys go to the active window, the pointer to the one on top. */
export const misses = (windows: ReadonlyArray<Window>, target: Window, input: Input): string | undefined => {
  const active = windows.find((window) => window.active)
  if (active?.id !== target.id) return `"${target.title}" did not come to the front ("${active?.title ?? "nothing"}" has the focus), so nothing was sent.`
  if (barred(active)) return `"${active.title}" may not be used, so nothing was sent.`
  if (KEYS.has(input.action ?? "click") && input.x === undefined) return undefined
  const points = [
    [input.x, input.y],
    [input.toX, input.toY],
  ].flatMap(([x, y]) => (x === undefined || y === undefined ? [] : [{ x, y }]))
  const wrong = points.find((point) => windows.findLast((window) => holds(window, point.x, point.y))?.id !== target.id)
  return wrong ? `${wrong.x},${wrong.y} is not in "${target.title}" (it covers ${target.x},${target.y} to ${target.x + target.width},${target.y + target.height}), so nothing was sent.` : undefined
}

const script = (activate?: string) => `
const shown = workspace.stackingOrder.filter((w) => !w.minimized && !w.deleted && !w.desktopWindow && (w.desktops.length === 0 || w.desktops.includes(workspace.currentDesktop)));
${activate ? `const wanted = workspace.stackingOrder.find((w) => String(w.internalId) === ${JSON.stringify(activate)}); if (wanted) { wanted.minimized = false; workspace.activeWindow = wanted; workspace.raiseWindow(wanted); }` : ""}
const now = ${activate ? "workspace.stackingOrder.filter((w) => shown.includes(w) || w === wanted)" : "shown"};
emit(JSON.stringify(now.map((w) => ({ id: String(w.internalId), app: String(w.resourceClass || w.resourceName || ""), title: String(w.caption), active: w === workspace.activeWindow, x: w.frameGeometry.x, y: w.frameGeometry.y, width: w.frameGeometry.width, height: w.frameGeometry.height }))));`

const read = (activate?: string) =>
  LaptopKwin.evaluate(script(activate)).pipe(
    Effect.flatMap((text) => {
      const windows = text === undefined ? undefined : decode(text)
      return windows?._tag === "Some" ? Effect.succeed(windows.value) : Effect.fail(new LaptopVision.VisionError({ message: "The windows of this desktop cannot be read (KDE Plasma 6 is needed), so nothing was sent." }))
    }),
    // KWin answers through the journal, which is late now and then on a busy computer.
    Effect.retry({ times: 1 }),
  )

export interface Seat {
  readonly read: (activate?: string) => Effect.Effect<ReadonlyArray<Window>, LaptopVision.VisionError>
}
export const seat: Seat = { read }

/** Brings the named window to the front and answers only when the event would really land in it. */
export const aim = (input: Input, from: Seat = seat) =>
  Effect.gen(function* () {
    const fail = (message: string) => new LaptopVision.VisionError({ message })
    const early = refusal(input)
    if (early) return yield* fail(early)
    const target = choose(yield* from.read(), input.window!)
    if (typeof target === "string") return yield* fail(target)
    const windows = yield* from.read(target.id)
    const now = windows.find((window) => window.id === target.id)
    const missed = now ? misses(windows, now, input) : `"${target.title}" is gone, so nothing was sent.`
    if (missed) return yield* fail(missed)
    return target
  })
