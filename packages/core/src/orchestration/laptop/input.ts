export * as LaptopInput from "./input.js"

import { spawn } from "child_process"
import { Effect } from "effect"
import { LaptopEis } from "./eis.js"
import { LaptopPanic } from "./panic.js"
import { LaptopSystem } from "./system.js"
import { LaptopUinput } from "./uinput.js"
import { LaptopVision } from "./vision.js"

/**
 * The native input engine (`H4.1`, feature #3, `B4`): click, double click, right click, middle click, hover, press and
 * hold (`mouse_down`/`mouse_up`), drag, scroll, type (with Unicode clipboard-paste + restore), hotkey, and `key_down` /
 * `key_up`. `plan` is pure, so every driver's command lines are testable without a display.
 */

export type Button = "left" | "right" | "middle"

export type Action =
  | { readonly kind: "move"; readonly x: number; readonly y: number }
  | { readonly kind: "hover"; readonly x: number; readonly y: number }
  | { readonly kind: "mouse_down"; readonly x: number; readonly y: number; readonly button?: Button }
  | { readonly kind: "mouse_up"; readonly x: number; readonly y: number; readonly button?: Button }
  | {
      readonly kind: "click"
      readonly x: number
      readonly y: number
      readonly button?: Button
      readonly count?: number
    }
  | {
      readonly kind: "drag"
      readonly x: number
      readonly y: number
      readonly toX: number
      readonly toY: number
    }
  | { readonly kind: "scroll"; readonly dx?: number; readonly dy: number }
  | { readonly kind: "type"; readonly text: string }
  | { readonly kind: "hotkey"; readonly keys: string }
  | { readonly kind: "key_down"; readonly key: string }
  | { readonly kind: "key_up"; readonly key: string }

export interface Command {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly stdin?: string
}

export type Driver = "eis" | "portal" | "uinput" | "xdotool" | "ydotool" | "dotool" | "wtype"
export type DriverTarget = "virtual" | "real"

const POINTER: ReadonlySet<string> = new Set(["move", "hover", "mouse_down", "mouse_up", "click", "drag", "scroll"])
const POINTER_DRIVERS: ReadonlySet<Driver> = new Set(["eis", "portal", "uinput", "xdotool", "ydotool"])

/**
 * Where a driver's events land (`B3`). `real` drivers write to the kernel or the host compositor whatever the
 * environment says, so they must never serve the agent's own desktop; `display` drivers follow `DISPLAY` /
 * `WAYLAND_DISPLAY`; `eis` exists only for a nested KWin.
 */
const SEAT: Readonly<Record<Driver, "real" | "display" | "virtual">> = {
  eis: "virtual",
  portal: "real",
  uinput: "real",
  ydotool: "real",
  dotool: "real",
  xdotool: "display",
  wtype: "display",
}

export const DRIVERS: ReadonlyArray<Driver> = ["eis", "portal", "uinput", "xdotool", "ydotool", "dotool", "wtype"]

export interface ProbeOptions {
  readonly virtual?: boolean
  readonly portalReady?: boolean
  readonly eisReady?: boolean
}

export interface ProbeRow {
  readonly driver: Driver
  readonly target: DriverTarget
  readonly pointer: boolean
  readonly ok: boolean
  readonly reason: string
}

/** Rejects pointer actions with negative or out-of-bounds coordinates before sending to a driver (`B4`). */
export const validateBounds = (
  action: Action,
  bounds?: { readonly width: number; readonly height: number },
): string | undefined => {
  const check = (label: string, x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return `${label} (${x}, ${y}) is not a finite coordinate`
    if (x < 0 || y < 0) return `${label} (${x}, ${y}) is out of bounds (negative)`
    if (bounds && !LaptopVision.withinBounds({ x, y }, bounds)) {
      return `${label} (${x}, ${y}) is outside workspace bounds ${bounds.width}x${bounds.height}`
    }
    return undefined
  }
  if (action.kind === "move" || action.kind === "hover" || action.kind === "mouse_down" || action.kind === "mouse_up" || action.kind === "click") {
    return check("point", action.x, action.y)
  }
  if (action.kind === "drag") {
    return check("drag start", action.x, action.y) ?? check("drag target", action.toX, action.toY)
  }
  return undefined
}

/** True when `text` contains non-ASCII / accented / non-Latin characters that keycode maps cannot type directly (`B4`). */
export const needsClipboardPaste = (text: string) => /[^\x09\x0a\x20-\x7e]/.test(text)

/** Types Unicode text via clipboard paste and always restores the previous clipboard contents (`B4`). */
export const typeUnicodeViaClipboard = <E>(
  text: string,
  paste: () => Effect.Effect<void, E>,
  clipboard: {
    readonly read: () => Effect.Effect<string, LaptopVision.VisionError>
    readonly write: (value: string) => Effect.Effect<void, LaptopVision.VisionError>
  } = { read: LaptopSystem.clipboardRead, write: LaptopSystem.clipboardWrite },
) =>
  Effect.gen(function* () {
    const previous = yield* clipboard.read().pipe(Effect.orElseSucceed(() => undefined))
    yield* clipboard.write(text)
    return yield* paste().pipe(
      Effect.ensuring(previous !== undefined ? clipboard.write(previous).pipe(Effect.ignore) : Effect.void),
    )
  })

/** Every driver with its target, whether it can serve this session, and why not (`B3`). Pure apart from PATH and uinput checks. */
export const probe = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: ProbeOptions = {},
): ReadonlyArray<ProbeRow> => {
  const wayland = env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY !== undefined
  const row = (driver: Driver, ok: boolean, reason: string): ProbeRow => ({
    driver,
    target: driverTarget(driver, options),
    pointer: POINTER_DRIVERS.has(driver),
    ok,
    reason,
  })
  const installed = (driver: Driver) => LaptopVision.which(driver) !== undefined
  // Real-seat drivers would move the owner's pointer, so a nested desktop refuses them before anything else.
  const realSeat = (driver: Driver) =>
    options.virtual ? row(driver, false, `${driver} drives the real seat, never the agent's nested desktop`) : undefined
  return DRIVERS.map((driver) => {
    if (driver === "eis") {
      if (!options.virtual) return row(driver, false, "eis serves only the agent's nested KWin desktop")
      return options.eisReady
        ? row(driver, true, "KWin EIS RemoteDesktop on the nested session bus")
        : row(driver, false, "nested desktop has no KWin EIS endpoint (needs the kwin backend, its private bus and libei)")
    }
    if (driver === "portal") {
      if (LaptopPanic.engaged()) return realSeat(driver) ?? row(driver, false, "kill switch is engaged")
      if (!wayland) return realSeat(driver) ?? row(driver, false, "RemoteDesktop portal needs a Wayland session")
      return (
        realSeat(driver) ??
        (options.portalReady
          ? row(driver, true, "RemoteDesktop portal session granted")
          : row(driver, false, "no consented RemoteDesktop portal session (open one with LaptopPortal.openSession)"))
      )
    }
    if (driver === "uinput")
      return (
        realSeat(driver) ??
        (LaptopUinput.usable() ? row(driver, true, "/dev/uinput writable") : row(driver, false, "/dev/uinput missing or not writable (see laptop doctor)"))
      )
    if (driver === "ydotool" || driver === "dotool")
      return realSeat(driver) ?? (installed(driver) ? row(driver, true, `${driver} on PATH`) : row(driver, false, `${driver} is not installed`))
    if (driver === "xdotool") {
      // A nested KWin clears DISPLAY; an inherited one would be the host's Xwayland, i.e. the real session.
      if (options.virtual && env.DISPLAY === undefined) return row(driver, false, "the nested desktop has no X display")
      if (wayland) return row(driver, false, "xdotool cannot reach Wayland windows")
      return installed(driver) ? row(driver, true, `xdotool on ${env.DISPLAY}`) : row(driver, false, "xdotool is not installed")
    }
    if (!wayland) return row(driver, false, "wtype needs a Wayland display")
    return installed(driver) ? row(driver, true, `wtype on ${env.WAYLAND_DISPLAY ?? "the Wayland display"}`) : row(driver, false, "wtype is not installed")
  })
}

/** Drivers that can run an action on this session, best first (`B2`, `B3`, `B4`). */
export const available = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: ProbeOptions = {},
): ReadonlyArray<Driver> => {
  const ok = new Set(probe(env, options).filter((row) => row.ok).map((row) => row.driver))
  return DRIVERS.filter((driver) => ok.has(driver))
}

/** Which driver can carry this action: wtype and dotool are keyboard only, so a pointer action skips them. */
export const pick = (action: Action, drivers: ReadonlyArray<Driver> = available()) =>
  drivers.find((driver) => !POINTER.has(action.kind) || POINTER_DRIVERS.has(driver))

/** Reports the seat target (`real` vs `virtual`) for a driver (`B2`, `B3`). */
export const driverTarget = (driver: Driver, options: { readonly virtual?: boolean } = {}): DriverTarget => {
  const seat = SEAT[driver]
  if (seat === "display") return options.virtual ? "virtual" : "real"
  return seat
}

/** Why no driver exists, said the way the agent should relay it (`B3`). */
export const unavailable = (
  action: Action,
  env: Readonly<Record<string, string | undefined>> = process.env,
  options: ProbeOptions = {},
) => {
  const pointer = POINTER.has(action.kind)
  const why = probe(env, options)
    .filter((row) => !pointer || row.pointer)
    .map((row) => `${row.driver}: ${row.reason}`)
    .join("; ")
  if (options.virtual)
    return `The agent's nested desktop has no ${pointer ? "pointer" : "keyboard"} driver for ${action.kind} (${why}); use L1 or L2 instead`
  const wayland = env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY !== undefined
  if (!wayland) return `No xdotool on this X11 session; cannot ${action.kind} (${why})`
  return pointer
    ? `Wayland session without a pointer driver: pointer injection is not possible; use L1 or L2 instead (${why})`
    : `Wayland session without ydotool, dotool or wtype: keyboard injection is not possible; use L1 or L2 instead (${why})`
}

// Linux input-event codes (`linux/input-event-codes.h`), the vocabulary ydotool's `key` speaks.
const CODES: Readonly<Record<string, number>> = {
  esc: 1,
  escape: 1,
  "1": 2,
  "2": 3,
  "3": 4,
  "4": 5,
  "5": 6,
  "6": 7,
  "7": 8,
  "8": 9,
  "9": 10,
  "0": 11,
  minus: 12,
  equal: 13,
  backspace: 14,
  tab: 15,
  q: 16,
  w: 17,
  e: 18,
  r: 19,
  t: 20,
  y: 21,
  u: 22,
  i: 23,
  o: 24,
  p: 25,
  enter: 28,
  return: 28,
  ctrl: 29,
  control: 29,
  a: 30,
  s: 31,
  d: 32,
  f: 33,
  g: 34,
  h: 35,
  j: 36,
  k: 37,
  l: 38,
  shift: 42,
  z: 44,
  x: 45,
  c: 46,
  v: 47,
  b: 48,
  n: 49,
  m: 50,
  alt: 56,
  space: 57,
  f1: 59,
  f2: 60,
  f3: 61,
  f4: 62,
  f5: 63,
  f6: 64,
  f7: 65,
  f8: 66,
  f9: 67,
  f10: 68,
  f11: 87,
  f12: 88,
  home: 102,
  up: 103,
  pageup: 104,
  left: 105,
  right: 106,
  end: 107,
  down: 108,
  pagedown: 109,
  insert: 110,
  delete: 111,
  super: 125,
  meta: 125,
}

/** `ctrl+shift+t` into ydotool's press/release sequence; undefined names the first key it cannot map. */
export const ydotoolKeys = (keys: string): { readonly sequence: ReadonlyArray<string> } | { readonly missing: string } => {
  const parts = keys.toLowerCase().split("+").map((part) => part.trim()).filter(Boolean)
  const codes = parts.map((part) => CODES[part])
  const missing = parts.find((_, index) => codes[index] === undefined)
  if (missing !== undefined || parts.length === 0) return { missing: missing ?? keys }
  const downs = codes.map((code) => `${code}:1`)
  const ups = codes.toReversed().map((code) => `${code}:0`)
  return { sequence: [...downs, ...ups] }
}

const YDOTOOL_BUTTON: Readonly<Record<Button, { readonly down: string; readonly up: string; readonly click: string }>> = {
  left: { down: "0x40", up: "0x80", click: "0xC0" },
  right: { down: "0x41", up: "0x81", click: "0xC1" },
  middle: { down: "0x42", up: "0x82", click: "0xC2" },
}
const XDOTOOL_BUTTON: Readonly<Record<Button, string>> = { left: "1", middle: "2", right: "3" }

/** The command lines one driver runs for an action, or the reason it cannot. */
export const plan = (
  driver: Exclude<Driver, "uinput">,
  action: Action,
): { readonly commands: ReadonlyArray<Command> } | { readonly error: string } => {
  if (driver === "portal") {
    return { error: "RemoteDesktop portal driver uses an active user-consented session, not shell commands" }
  }
  if (driver === "eis") return { error: "eis sends events over a KWin EIS connection, not shell commands" }
  if (driver === "xdotool") {
    const point = (x: number, y: number) => ["mousemove", String(Math.round(x)), String(Math.round(y))]
    if (action.kind === "move" || action.kind === "hover") return { commands: [{ command: "xdotool", args: point(action.x, action.y) }] }
    if (action.kind === "mouse_down")
      return { commands: [{ command: "xdotool", args: [...point(action.x, action.y), "mousedown", XDOTOOL_BUTTON[action.button ?? "left"]] }] }
    if (action.kind === "mouse_up")
      return { commands: [{ command: "xdotool", args: [...point(action.x, action.y), "mouseup", XDOTOOL_BUTTON[action.button ?? "left"]] }] }
    if (action.kind === "click")
      return {
        commands: [
          {
            command: "xdotool",
            args: [
              ...point(action.x, action.y),
              "click",
              ...(action.count && action.count > 1 ? ["--repeat", String(action.count), "--delay", "60"] : []),
              XDOTOOL_BUTTON[action.button ?? "left"],
            ],
          },
        ],
      }
    if (action.kind === "drag")
      return {
        commands: [
          {
            command: "xdotool",
            args: [...point(action.x, action.y), "mousedown", "1", ...point(action.toX, action.toY), "mouseup", "1"],
          },
        ],
      }
    if (action.kind === "scroll") {
      // X11 wheel buttons: 4 up, 5 down, 6 left, 7 right.
      const wheel = (amount: number, positive: string, negative: string) =>
        amount === 0
          ? []
          : [{ command: "xdotool", args: ["click", "--repeat", String(Math.abs(Math.round(amount))), amount > 0 ? positive : negative] }]
      return { commands: [...wheel(action.dy, "5", "4"), ...wheel(action.dx ?? 0, "7", "6")] }
    }
    if (action.kind === "type")
      return { commands: [{ command: "xdotool", args: ["type", "--delay", "20", "--", action.text] }] }
    if (action.kind === "key_down") return { commands: [{ command: "xdotool", args: ["keydown", action.key] }] }
    if (action.kind === "key_up") return { commands: [{ command: "xdotool", args: ["keyup", action.key] }] }
    return { commands: [{ command: "xdotool", args: ["key", action.keys] }] }
  }

  if (driver === "ydotool") {
    if (
      action.kind === "move" ||
      action.kind === "hover" ||
      action.kind === "mouse_down" ||
      action.kind === "mouse_up" ||
      action.kind === "click" ||
      action.kind === "drag"
    ) {
      const to = (x: number, y: number) => ({
        command: "ydotool",
        args: ["mousemove", "--absolute", "-x", String(Math.round(x)), "-y", String(Math.round(y))],
      })
      const btnName =
        action.kind === "click" || action.kind === "mouse_down" || action.kind === "mouse_up"
          ? (action.button ?? "left")
          : "left"
      const button = YDOTOOL_BUTTON[btnName]
      if (action.kind === "move" || action.kind === "hover") return { commands: [to(action.x, action.y)] }
      if (action.kind === "mouse_down") return { commands: [to(action.x, action.y), { command: "ydotool", args: ["click", button.down] }] }
      if (action.kind === "mouse_up") return { commands: [to(action.x, action.y), { command: "ydotool", args: ["click", button.up] }] }
      if (action.kind === "click")
        return {
          commands: [
            to(action.x, action.y),
            ...Array.from({ length: Math.max(1, action.count ?? 1) }, () => ({
              command: "ydotool",
              args: ["click", button.click],
            })),
          ],
        }
      return {
        commands: [
          to(action.x, action.y),
          { command: "ydotool", args: ["click", button.down] },
          to(action.toX, action.toY),
          { command: "ydotool", args: ["click", button.up] },
        ],
      }
    }
    if (action.kind === "scroll")
      return {
        commands: [
          {
            command: "ydotool",
            args: ["mousemove", "--wheel", "-x", String(Math.round(action.dx ?? 0)), "-y", String(-Math.round(action.dy))],
          },
        ],
      }
    if (action.kind === "type") return { commands: [{ command: "ydotool", args: ["type", "--", action.text] }] }
    if (action.kind === "key_down" || action.kind === "key_up") {
      const code = CODES[action.key.toLowerCase().trim()]
      if (code === undefined) return { error: `Unknown key "${action.key}" for ydotool` }
      return { commands: [{ command: "ydotool", args: ["key", `${code}:${action.kind === "key_down" ? 1 : 0}`] }] }
    }
    const keys = ydotoolKeys(action.keys)
    return "sequence" in keys
      ? { commands: [{ command: "ydotool", args: ["key", ...keys.sequence] }] }
      : { error: `Unknown key "${keys.missing}" for ydotool` }
  }

  if (driver === "dotool") {
    if (action.kind === "type") return { commands: [{ command: "dotool", args: [], stdin: `type ${action.text}\n` }] }
    if (action.kind === "hotkey") return { commands: [{ command: "dotool", args: [], stdin: `key ${action.keys}\n` }] }
    if (action.kind === "key_down") return { commands: [{ command: "dotool", args: [], stdin: `keydown ${action.key}\n` }] }
    if (action.kind === "key_up") return { commands: [{ command: "dotool", args: [], stdin: `keyup ${action.key}\n` }] }
    return { error: "dotool drives the keyboard only" }
  }

  if (action.kind === "type") return { commands: [{ command: "wtype", args: ["--", action.text] }] }
  if (action.kind === "key_down") return { commands: [{ command: "wtype", args: ["-P", action.key] }] }
  if (action.kind === "key_up") return { commands: [{ command: "wtype", args: ["-p", action.key] }] }
  if (action.kind === "hotkey") {
    const parts = action.keys.split("+").map((part) => part.trim()).filter(Boolean)
    const key = parts.at(-1)
    if (!key) return { error: "Give at least one key" }
    const mods = parts.slice(0, -1)
    return {
      commands: [
        {
          command: "wtype",
          args: [...mods.flatMap((mod) => ["-M", mod]), "-k", key, ...mods.toReversed().flatMap((mod) => ["-m", mod])],
        },
      ],
    }
  }
  return { error: "wtype drives the keyboard only" }
}

const run = (item: Command) =>
  item.stdin === undefined
    ? LaptopVision.exec(item.command, item.args)
    : Effect.flatMap(LaptopVision.DisplayEnv, (extra) => Effect.tryPromise({
        try: () =>
          new Promise<string>((resolve, reject) => {
            const child = spawn(item.command, [...item.args], { stdio: ["pipe", "pipe", "pipe"], env: LaptopVision.mergedEnv(extra) })
            const err: string[] = []
            child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
            child.on("error", reject)
            child.on("close", (code) =>
              code === 0 ? resolve("") : reject(new Error(`${item.command} exited ${code}: ${err.join("").trim()}`)),
            )
            child.stdin?.end(item.stdin)
          }),
        catch: (error) => new LaptopVision.VisionError({ message: String(error) }),
      }))

/** Performs one action and reports the driver that carried it. */
export const perform = (
  action: Action,
  options: { readonly bounds?: { readonly width: number; readonly height: number } } = {},
): Effect.Effect<Driver, LaptopVision.VisionError> =>
  Effect.gen(function* () {
    const boundsError = validateBounds(action, options.bounds)
    if (boundsError) return yield* new LaptopVision.VisionError({ message: boundsError })
    // The display the action targets decides the driver: a virtual X display needs xdotool even on a Wayland host.
    const extra = yield* LaptopVision.DisplayEnv
    const env = LaptopVision.mergedEnv(extra)
    const probeOptions = { virtual: Object.keys(extra).length > 0, eisReady: LaptopEis.ready(extra) }
    const driver = pick(action, available(env, probeOptions))
    if (!driver) return yield* new LaptopVision.VisionError({ message: unavailable(action, env, probeOptions) })
    if (action.kind === "type" && needsClipboardPaste(action.text) && driver !== "wtype") {
      yield* typeUnicodeViaClipboard(action.text, () => perform({ kind: "hotkey", keys: "ctrl+v" }, options).pipe(Effect.asVoid))
      return driver
    }
    if (driver === "eis") {
      const sequence = LaptopUinput.steps(action)
      if ("error" in sequence) return yield* new LaptopVision.VisionError({ message: sequence.error })
      yield* run(LaptopEis.command(extra.DBUS_SESSION_BUS_ADDRESS ?? "", sequence))
      return driver
    }
    if (driver === "uinput") {
      if (action.kind === "hotkey" && "missing" in ydotoolKeys(action.keys))
        return yield* new LaptopVision.VisionError({ message: `Unknown key in "${action.keys}"` })
      if ((action.kind === "key_down" || action.kind === "key_up") && CODES[action.key.toLowerCase().trim()] === undefined)
        return yield* new LaptopVision.VisionError({ message: `Unknown key "${action.key}"` })
      const size = yield* LaptopUinput.screenSize()
      if (!size) return yield* new LaptopVision.VisionError({ message: "Cannot tell the screen size; set OPENCODE_SCREEN_SIZE=WIDTHxHEIGHT" })
      const sequence = LaptopUinput.steps(action)
      if ("error" in sequence) return yield* new LaptopVision.VisionError({ message: sequence.error })
      yield* run({ command: "python3", args: ["-c", LaptopUinput.SCRIPT, String(size.width), String(size.height)], stdin: JSON.stringify(sequence) })
      return driver
    }
    if (driver === "portal") {
      return yield* new LaptopVision.VisionError({
        message: "RemoteDesktop portal driver requires an explicit user-consented session from LaptopPortal.openSession()",
      })
    }
    const built = plan(driver, action)
    if ("error" in built) return yield* new LaptopVision.VisionError({ message: built.error })
    yield* Effect.forEach(built.commands, run, { discard: true })
    return driver
  })
