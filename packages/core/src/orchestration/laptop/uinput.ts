export * as LaptopUinput from "./uinput.js"

import { accessSync, constants, existsSync, readFileSync } from "fs"
import { Effect } from "effect"
import { LaptopVision } from "./vision.js"

/**
 * Native input without ydotool or root (`H4.3.3`): a short-lived virtual absolute pointer and keyboard on `/dev/uinput`,
 * which logind grants the seat's user. The compositor treats it like a USB tablet plus keyboard, so it works on Wayland
 * and X11 alike. It always acts on the user's real seat, never on a nested virtual display.
 */

export type UinputStatus = "ready" | "disabled" | "no_python" | "missing_device" | "no_permission"

export interface Diagnosis {
  readonly ok: boolean
  readonly status: UinputStatus
  readonly reason: string
  readonly moduleLoaded: boolean
  readonly devicePresent: boolean
  readonly writable: boolean
  readonly fixCommands: ReadonlyArray<string>
}

export interface DiagnoseProbe {
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly deviceExists?: () => boolean
  readonly deviceWritable?: () => boolean
  readonly moduleLoaded?: () => boolean
  readonly hasPython?: () => boolean
}

const UDEV_RULE_CMD =
  'echo \'KERNEL=="uinput", GROUP="input", MODE="0660", OPTIONS+="static_node=uinput"\' | sudo tee /etc/udev/rules.d/99-uinput.rules'
const UDEV_RELOAD_CMD = "sudo udevadm control --reload-rules && sudo udevadm trigger /dev/uinput"
const GROUP_CMD = 'sudo usermod -aG input "$USER"  # then log out and back in'

const defaultModuleLoaded = () => {
  try {
    return /^uinput\s/m.test(readFileSync("/proc/modules", "utf8"))
  } catch {
    return false
  }
}

const defaultWritable = () => {
  try {
    accessSync("/dev/uinput", constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Diagnoses why `/dev/uinput` is or isn't usable (`B5`) and returns exact owner commands to fix missing kernel module,
 * device node, or permissions. Never modifies system files.
 */
export const diagnose = (probe: DiagnoseProbe = {}): Diagnosis => {
  const env = probe.env ?? process.env
  const devicePresent = (probe.deviceExists ?? (() => existsSync("/dev/uinput")))()
  const writable = devicePresent && (probe.deviceWritable ?? defaultWritable)()
  const moduleLoaded = (probe.moduleLoaded ?? defaultModuleLoaded)() || devicePresent
  const hasPython = (probe.hasPython ?? (() => LaptopVision.which("python3") !== undefined))()

  if (env.OPENCODE_LAPTOP_UINPUT === "0") {
    return {
      ok: false,
      status: "disabled",
      reason: "Disabled by OPENCODE_LAPTOP_UINPUT=0",
      moduleLoaded,
      devicePresent,
      writable,
      fixCommands: ["unset OPENCODE_LAPTOP_UINPUT"],
    }
  }
  if (!devicePresent) {
    return {
      ok: false,
      status: "missing_device",
      reason: moduleLoaded
        ? "/dev/uinput device node is missing"
        : "uinput kernel module is not loaded and /dev/uinput is missing",
      moduleLoaded,
      devicePresent,
      writable: false,
      fixCommands: [
        ...(moduleLoaded ? [] : ["sudo modprobe uinput", "echo uinput | sudo tee /etc/modules-load.d/uinput.conf"]),
        UDEV_RULE_CMD,
        UDEV_RELOAD_CMD,
        GROUP_CMD,
      ],
    }
  }
  if (!writable) {
    return {
      ok: false,
      status: "no_permission",
      reason: "/dev/uinput exists but is not writable by this user",
      moduleLoaded,
      devicePresent,
      writable: false,
      fixCommands: [UDEV_RULE_CMD, UDEV_RELOAD_CMD, GROUP_CMD],
    }
  }
  if (!hasPython) {
    return {
      ok: false,
      status: "no_python",
      reason: "/dev/uinput is writable but python3 is not on PATH",
      moduleLoaded,
      devicePresent,
      writable: true,
      fixCommands: ["Install python3 (e.g. sudo pacman -S python)"],
    }
  }
  return {
    ok: true,
    status: "ready",
    reason: "/dev/uinput is writable and python3 is available (real seat only)",
    moduleLoaded,
    devicePresent,
    writable: true,
    fixCommands: [],
  }
}

export const usable = () => {
  if (process.env.OPENCODE_LAPTOP_UINPUT === "0") return false
  try {
    accessSync("/dev/uinput", constants.W_OK)
    return LaptopVision.which("python3") !== undefined
  } catch {
    return false
  }
}

export interface Monitor {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly primary: boolean
}

/** All enabled outputs from `kscreen-doctor -j` with logical position, size and fractional scale (`A5`, `B6`). */
export const parseKscreenMonitors = (json: string): ReadonlyArray<Monitor> => {
  const parsed = JSON.parse(json) as {
    outputs?: Array<{
      id?: string | number
      name?: string
      enabled?: boolean
      primary?: boolean
      pos?: { x: number; y: number }
      size?: { width: number; height: number }
      scale?: number
    }>
  }
  return (parsed.outputs ?? [])
    .filter((output) => output.enabled && output.pos && output.size)
    .map((output, index) => {
      const scale = output.scale && output.scale > 0 ? output.scale : 1
      return {
        id: String(output.name ?? output.id ?? `output-${index}`),
        x: Math.round(output.pos!.x),
        y: Math.round(output.pos!.y),
        width: Math.round(output.size!.width / scale),
        height: Math.round(output.size!.height / scale),
        scale,
        primary: Boolean(output.primary),
      }
    })
}

/** The logical size of the whole desktop (the bounding box of enabled outputs, after scaling). */
export const parseKscreen = (json: string) => {
  const monitors = parseKscreenMonitors(json)
  if (monitors.length === 0) return undefined
  return {
    width: Math.round(Math.max(...monitors.map((m) => m.x + m.width))),
    height: Math.round(Math.max(...monitors.map((m) => m.y + m.height))),
  }
}

export const screenSize = () =>
  Effect.gen(function* () {
    const configured = /^(\d+)x(\d+)$/.exec(process.env.OPENCODE_SCREEN_SIZE ?? "")
    if (configured) return { width: Number(configured[1]), height: Number(configured[2]) }
    if (!LaptopVision.which("kscreen-doctor")) return undefined
    return yield* LaptopVision.exec("kscreen-doctor", ["-j"]).pipe(
      Effect.map(parseKscreen),
      Effect.orElseSucceed(() => undefined),
    )
  })

export type Step =
  | { readonly move: readonly [number, number] }
  | { readonly button: "left" | "right" | "middle"; readonly down: boolean }
  | { readonly wheel: number; readonly horizontal?: boolean }
  | { readonly key: string; readonly down: boolean }
  | { readonly text: string }
  | { readonly pause: number }

/** evdev key codes for the names steps use (`linux/input-event-codes.h`); shared with the EIS helper. */
export const KEYCODES: Readonly<Record<string, number>> = {"esc":1,"escape":1,"1":2,"2":3,"3":4,"4":5,"5":6,"6":7,"7":8,"8":9,"9":10,"0":11,"minus":12,"equal":13,"backspace":14,"tab":15,
  "q":16,"w":17,"e":18,"r":19,"t":20,"y":21,"u":22,"i":23,"o":24,"p":25,"leftbrace":26,"rightbrace":27,"enter":28,"return":28,"ctrl":29,"control":29,
  "a":30,"s":31,"d":32,"f":33,"g":34,"h":35,"j":36,"k":37,"l":38,"semicolon":39,"apostrophe":40,"grave":41,"shift":42,"backslash":43,
  "z":44,"x":45,"c":46,"v":47,"b":48,"n":49,"m":50,"comma":51,"dot":52,"slash":53,"alt":56,"space":57,"capslock":58,
  "f1":59,"f2":60,"f3":61,"f4":62,"f5":63,"f6":64,"f7":65,"f8":66,"f9":67,"f10":68,"f11":87,"f12":88,
  "home":102,"up":103,"pageup":104,"left":105,"right":106,"end":107,"down":108,"pagedown":109,"insert":110,"delete":111,"super":125,"meta":125}

/**
 * The device script. Reads steps as JSON on stdin; creates the device, waits for the compositor to adopt it, plays the
 * steps, and destroys it. Characters are typed with a US layout (shift for upper case and symbols).
 */
export const SCRIPT = `
import fcntl, json, os, struct, sys, time
W, H = int(sys.argv[1]), int(sys.argv[2])
steps = json.loads(sys.stdin.read())
UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_RELBIT, UI_SET_ABSBIT = 0x40045564, 0x40045565, 0x40045566, 0x40045567
UI_DEV_SETUP, UI_ABS_SETUP, UI_DEV_CREATE, UI_DEV_DESTROY = 0x405C5503, 0x401C5504, 0x5501, 0x5502
EV_SYN, EV_KEY, EV_REL, EV_ABS = 0, 1, 2, 3
BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112}
KEYS = ${JSON.stringify(KEYCODES)}
PLAIN = {" ":"space","-":"minus","=":"equal","[":"leftbrace","]":"rightbrace",";":"semicolon","'":"apostrophe","\`":"grave","\\\\":"backslash",",":"comma",".":"dot","/":"slash","\\n":"enter","\\t":"tab"}
SHIFTED = {"!":"1","@":"2","#":"3","$":"4","%":"5","^":"6","&":"7","*":"8","(":"9",")":"0","_":"minus","+":"equal","{":"leftbrace","}":"rightbrace",":":"semicolon","\\"":"apostrophe","~":"grave","|":"backslash","<":"comma",">":"dot","?":"slash"}
def device(name, pointer):
    fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
    if pointer:
        # An absolute pointer like a VM tablet: buttons, X/Y axes in screen pixels, and wheels. Kept apart from the
        # keyboard, because a device with both is classified as a keyboard and its motion is ignored.
        for ev in (EV_KEY, EV_REL, EV_ABS, EV_SYN): fcntl.ioctl(fd, UI_SET_EVBIT, ev)
        for code in BUTTONS.values(): fcntl.ioctl(fd, UI_SET_KEYBIT, code)
        for rel in (6, 8): fcntl.ioctl(fd, UI_SET_RELBIT, rel)
        for axis, size in ((0, W), (1, H)):
            fcntl.ioctl(fd, UI_SET_ABSBIT, axis)
            # A zero resolution makes libinput drop the motion (seen live on KWin); any positive value is accepted.
            fcntl.ioctl(fd, UI_ABS_SETUP, struct.pack("Hxx6i", axis, 0, 0, size - 1, 0, 0, 10))
    else:
        for ev in (EV_KEY, EV_SYN): fcntl.ioctl(fd, UI_SET_EVBIT, ev)
        for code in sorted(set(KEYS.values())): fcntl.ioctl(fd, UI_SET_KEYBIT, code)
    fcntl.ioctl(fd, UI_DEV_SETUP, struct.pack("HHHH80sI", 0x03, 0x1209, 0x0c0d if pointer else 0x0c0e, 1, name, 0))
    fcntl.ioctl(fd, UI_DEV_CREATE)
    return fd
mouse = device(b"opencode laptop pointer", True)
keyboard = device(b"opencode laptop keyboard", False)
time.sleep(0.8)
def write(fd, kind, code, value): os.write(fd, struct.pack("llHHi", 0, 0, kind, code, value))
def sync(fd): write(fd, EV_SYN, 0, 0); time.sleep(0.012)
def key(name, down): write(keyboard, EV_KEY, KEYS[name], 1 if down else 0); sync(keyboard)
def tap(name, shift=False):
    if shift: key("shift", True)
    key(name, True); key(name, False)
    if shift: key("shift", False)
try:
    for step in steps:
        if "move" in step:
            write(mouse, EV_ABS, 0, max(0, min(W - 1, int(step["move"][0])))); write(mouse, EV_ABS, 1, max(0, min(H - 1, int(step["move"][1])))); sync(mouse)
        elif "button" in step:
            write(mouse, EV_KEY, BUTTONS[step["button"]], 1 if step["down"] else 0); sync(mouse)
        elif "wheel" in step:
            write(mouse, EV_REL, 6 if step.get("horizontal") else 8, int(step["wheel"])); sync(mouse)
        elif "key" in step:
            key(step["key"], step["down"])
        elif "text" in step:
            for ch in step["text"]:
                if ch.isalpha() and ch.isascii(): tap(ch.lower(), ch.isupper())
                elif ch.isdigit(): tap(ch)
                elif ch in PLAIN: tap(PLAIN[ch])
                elif ch in SHIFTED: tap(SHIFTED[ch], True)
                else: raise SystemExit("cannot type " + repr(ch))
        elif "pause" in step:
            time.sleep(step["pause"])
    time.sleep(0.2)
finally:
    for fd in (mouse, keyboard):
        fcntl.ioctl(fd, UI_DEV_DESTROY)
        os.close(fd)
`

/** The steps for an action. Pure, so every action's event sequence is testable without a device. */
export const steps = (
  action:
    | { readonly kind: "move"; readonly x: number; readonly y: number }
    | { readonly kind: "hover"; readonly x: number; readonly y: number }
    | { readonly kind: "mouse_down"; readonly x: number; readonly y: number; readonly button?: "left" | "right" | "middle" }
    | { readonly kind: "mouse_up"; readonly x: number; readonly y: number; readonly button?: "left" | "right" | "middle" }
    | { readonly kind: "click"; readonly x: number; readonly y: number; readonly button?: "left" | "right" | "middle"; readonly count?: number }
    | { readonly kind: "drag"; readonly x: number; readonly y: number; readonly toX: number; readonly toY: number }
    | { readonly kind: "scroll"; readonly dx?: number; readonly dy: number }
    | { readonly kind: "type"; readonly text: string }
    | { readonly kind: "hotkey"; readonly keys: string }
    | { readonly kind: "key_down"; readonly key: string }
    | { readonly kind: "key_up"; readonly key: string },
): ReadonlyArray<Step> | { readonly error: string } => {
  if (action.kind === "move" || action.kind === "hover") return [{ move: [action.x, action.y] }]
  if (action.kind === "mouse_down") return [{ move: [action.x, action.y] }, { button: action.button ?? "left", down: true }]
  if (action.kind === "mouse_up") return [{ move: [action.x, action.y] }, { button: action.button ?? "left", down: false }]
  if (action.kind === "click") {
    const button = action.button ?? "left"
    return [
      { move: [action.x, action.y] },
      ...Array.from({ length: Math.max(1, action.count ?? 1) }, () => [
        { button, down: true } as const,
        { button, down: false } as const,
        { pause: 0.06 } as const,
      ]).flat(),
    ]
  }
  if (action.kind === "drag")
    return [{ move: [action.x, action.y] }, { button: "left", down: true }, { pause: 0.1 }, { move: [action.toX, action.toY] }, { pause: 0.1 }, { button: "left", down: false }]
  // Linux wheel: positive is up/right, so "scroll down 3" is -3.
  if (action.kind === "scroll")
    return [...(action.dy ? [{ wheel: -Math.round(action.dy) }] : []), ...(action.dx ? [{ wheel: Math.round(action.dx), horizontal: true }] : [])]
  if (action.kind === "type") return [{ text: action.text }]
  if (action.kind === "key_down" || action.kind === "key_up") {
    const key = action.key.toLowerCase().trim()
    if (!key) return { error: "Give a key name" }
    return [{ key, down: action.kind === "key_down" }]
  }
  const keys = action.keys.toLowerCase().split("+").map((part) => part.trim()).filter(Boolean)
  if (keys.length === 0) return { error: "Give at least one key" }
  return [...keys.map((name) => ({ key: name, down: true })), ...keys.toReversed().map((name) => ({ key: name, down: false }))]
}
