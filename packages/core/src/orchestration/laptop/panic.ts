export * as LaptopPanic from "./panic.js"

import { spawn } from "child_process"
import { existsSync, mkdirSync, renameSync, writeFileSync } from "fs"
import { access, mkdir, readFile, readdir, rm, writeFile } from "fs/promises"
import path from "path"
import { Duration, Effect, Schedule } from "effect"
import { LaptopMacro } from "./macro.js"
import { LaptopVision } from "./vision.js"

/**
 * The hardware kill switch (`H5.5.1`, feature #5). One sentinel file, `<harness home>/KILL`, is the whole mechanism: the
 * supervisor's `revive.ts kill` writes it, every trigger below writes it, and every laptop and orchestration tool refuses to
 * run while it exists. Triggers watch the hardware; none of them needs the model.
 */

export const sentinel = () => path.join(LaptopMacro.home(), "KILL")
export const engaged = () => existsSync(sentinel())

export const engage = (reason: string) =>
  Effect.promise(async () => {
    await mkdir(path.dirname(sentinel()), { recursive: true })
    await writeFile(sentinel(), `${Date.now()} ${reason}\n`)
  })

export const clear = () => Effect.promise(() => rm(sentinel(), { force: true }))

// Only a person resumes: the agent is told how the person does it, never to do it itself.
export const REFUSAL =
  "Kill switch engaged: every agent action is stopped. A person resumes it: /ultimate then \"Resume after a stop\" in the TUI, or `bun ~/.opencode-harness/revive.ts unkill` in a terminal. Do not try to resume it yourself; tell the person and stop."

/** The top-left corner trigger: the pointer inside a small square at (0, 0). */
export const inCorner = (point: { readonly x: number; readonly y: number }, size = 3) =>
  point.x >= 0 && point.y >= 0 && point.x <= size && point.y <= size

/** `xdotool getmouselocation --shell` prints `X=…\nY=…`; undefined when the output is not a position. */
export const parsePointer = (output: string) => {
  const x = /X=(-?\d+)/.exec(output)?.[1]
  const y = /Y=(-?\d+)/.exec(output)?.[1]
  return x !== undefined && y !== undefined ? { x: Number(x), y: Number(y) } : undefined
}

// ---- evdev: Ctrl+Alt+Esc straight from the keyboard devices (works on X11 and Wayland, needs read access) --------------

/**
 * Reads raw `input_event` records (`struct timeval, u16 type, u16 code, s32 value`) from keyboard devices and writes the
 * sentinel when the key combo is held. Stdlib only, no evdev package. Exit 0 means it fired.
 */
export const EVDEV_SCRIPT = `
import sys, struct, select
sentinel, combo = sys.argv[1], set(int(c) for c in sys.argv[2].split(","))
groups = [{29, 97}, {56, 100}, {1}]
files = [open(p, "rb", buffering=0) for p in sys.argv[3:]]
down = set()
size = struct.calcsize("llHHi")
while files:
    ready, _, _ = select.select(files, [], [])
    for f in ready:
        data = f.read(size)
        if len(data) < size:
            files.remove(f)
            continue
        _, _, kind, code, value = struct.unpack("llHHi", data)
        if kind != 1:
            continue
        (down.add if value else down.discard)(code)
        if all(down & group for group in groups):
            open(sentinel, "w").write("hotkey\\n")
            sys.exit(0)
sys.exit(1)
`

/** Keyboard-ish event devices this user can read; empty with a reason when none (not in the \`input\` group, say). */
export const readableDevices = () =>
  Effect.promise(async () => {
    const names = await readdir("/dev/input").catch(() => [] as string[])
    const events = names.filter((name) => name.startsWith("event")).map((name) => path.join("/dev/input", name))
    const readable = await Promise.all(events.map((file) => access(file, 4).then(() => file, () => undefined)))
    return readable.flatMap((file) => (file ? [file] : []))
  })

export const evdev = (devices: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (devices.length === 0)
      return yield* new LaptopVision.VisionError({
        message: "No readable /dev/input device; add the user to the input group to arm the hotkey",
      })
    if (!LaptopVision.which("python3")) return yield* new LaptopVision.VisionError({ message: "python3 is not installed" })
    return yield* Effect.acquireRelease(
      Effect.sync(() =>
        spawn("python3", ["-c", EVDEV_SCRIPT, sentinel(), "29,56,1", ...devices], { stdio: "ignore", detached: false }),
      ),
      (child) => Effect.sync(() => child.kill("SIGTERM")),
    )
  })

// ---- KDE Wayland: a KWin global shortcut that calls a tiny D-Bus listener ---------------------------------------------

export const DBUS_NAME = "org.opencode.Panic"

/** Owns the session-bus name and writes the sentinel when `Trigger` is called. */
export const LISTENER_SCRIPT = `
import sys
from gi.repository import Gio, GLib
XML = '<node><interface name="org.opencode.Panic"><method name="Trigger"><arg type="s" direction="in"/></method></interface></node>'
loop = GLib.MainLoop()
def call(conn, sender, path, iface, method, params, invocation):
    open(sys.argv[1], "w").write(params.unpack()[0] + "\\n")
    invocation.return_value(None)
def acquired(conn, name):
    conn.register_object("/org/opencode/Panic", Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], call, None, None)
Gio.bus_own_name(Gio.BusType.SESSION, sys.argv[2] if len(sys.argv) > 2 else "org.opencode.Panic", Gio.BusNameOwnerFlags.NONE, acquired, None, None)
loop.run()
`

/** The KWin script: one global shortcut that calls the listener. KDE reserves Ctrl+Alt+Esc for "kill window". */
export const kwinScript = (keys = "Meta+Alt+Esc") =>
  `registerShortcut("OpencodePanic", "opencode: stop the agent", ${JSON.stringify(keys)}, function () {\n` +
  `  callDBus("${DBUS_NAME}", "/org/opencode/Panic", "${DBUS_NAME}", "Trigger", "kwin-shortcut");\n` +
  `});\n`

/** `busName` lets a test own a name of its own: on the shared session bus the real listener may already own `DBUS_NAME`. */
export const listener = (busName = DBUS_NAME) =>
  Effect.gen(function* () {
    if (!LaptopVision.which("python3")) return yield* new LaptopVision.VisionError({ message: "python3 is not installed" })
    return yield* Effect.acquireRelease(
      Effect.sync(() => spawn("python3", ["-c", LISTENER_SCRIPT, sentinel(), busName], { stdio: "ignore" })),
      (child) => Effect.sync(() => child.kill("SIGTERM")),
    )
  })

// ---- X11: poll the pointer for the (0, 0) corner ------------------------------------------------------------------------

export const pointerLocation = () =>
  LaptopVision.exec("xdotool", ["getmouselocation", "--shell"]).pipe(Effect.map(parsePointer))

/** Polls the pointer; slamming it into the top-left corner engages the switch. */
export const cornerWatch = (every = Duration.millis(100)) =>
  pointerLocation().pipe(
    Effect.flatMap((point) => (point && inCorner(point) ? engage("corner") : Effect.void)),
    Effect.ignore,
    Effect.repeat(Schedule.spaced(every)),
    Effect.asVoid,
  )

/** Runs `onEngage` once each time the sentinel appears. Polls every 250 ms, so a panic stops work within a quarter second. */
export const watch = (onEngage: () => Effect.Effect<void>, every = Duration.millis(250)) =>
  Effect.gen(function* () {
    const wasEngaged = { value: false }
    yield* Effect.suspend(() => {
      const now = engaged()
      const fire = now && !wasEngaged.value
      wasEngaged.value = now
      return fire ? onEngage() : Effect.void
    }).pipe(Effect.repeat(Schedule.spaced(every)))
  })

// ---- the stop chain (G11): a watchdog outside the server ----------------------------------------------------------------

/** Written by the server every couple of seconds while it runs; the watchdog's dead-man timer reads it. */
export const heartbeatFile = () => path.join(LaptopMacro.home(), "laptop-heartbeat.json")

export interface Pulse {
  /** The server process that wrote this beat; the watchdog ignores beats left behind by an earlier server. */
  readonly pid: number
  /** Wall-clock milliseconds of this beat. */
  readonly at: number
  /** True while the agent is working: a workspace is open or a laptop tool ran recently. */
  readonly active: boolean
  /** When the current stretch of activity began; the hard maximum run time counts from here. */
  readonly activeSince?: number
}

/** Writes the heartbeat atomically, so the watchdog never reads half a file. */
export const beat = (pulse: Pulse) =>
  Effect.sync(() => {
    const file = heartbeatFile()
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify(pulse))
    renameSync(`${file}.${process.pid}.tmp`, file)
  })

/**
 * The watchdog (`G11`). A separate Python process in its own session, so a hung or crashed server cannot stop it and
 * the agent's sandboxed processes cannot reach it. It engages the stop when:
 * - Ctrl+Alt+Esc is held on any readable keyboard (read without grabbing, so SysRq and the desktop keep working);
 * - the KWin shortcut calls `org.opencode.Panic.Trigger` (it runs `LISTENER_SCRIPT` itself when PyGObject exists);
 * - the server's heartbeat stops for `deadman` seconds while the agent is active (dead-man timer);
 * - the agent has been active for longer than `maxrun` seconds (hard maximum run time);
 * - the sentinel appears for any other reason (`revive.ts kill`, a tool).
 * Engaging writes the sentinel and ends every process marked with this server's pid: nested compositors, their buses,
 * the agent's apps and shells, and the input helpers (closing a uinput or EIS helper releases its devices). It exits
 * when the server is gone or the harness home is removed.
 * argv: home, server pid, deadman seconds, maxrun seconds (0 = none), listener script, devices...
 */
export const WATCHDOG_SCRIPT = `
import json, os, select, signal, struct, subprocess, sys, time
home, server, deadman, maxrun, listener = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), sys.argv[5]
devices = sys.argv[6:]
KILL = os.path.join(home, "KILL")
BEAT = os.path.join(home, "laptop-heartbeat.json")
MARK = ("${LaptopVision.AGENT_MARKER}=%d" % server).encode()
def alive(pid):
    try:
        os.kill(pid, 0); return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
def marked():
    found = []
    for name in os.listdir("/proc"):
        if not name.isdigit() or int(name) in (os.getpid(), server): continue
        try:
            with open("/proc/%s/environ" % name, "rb") as f: env = f.read().split(b"\\0")
        except OSError:
            continue
        if MARK in env: found.append(int(name))
    return found
def end_all():
    pids = marked()
    for pid in pids:
        try: os.kill(pid, signal.SIGTERM)
        except OSError: pass
    if pids:
        time.sleep(1)
        for pid in marked():
            try: os.kill(pid, signal.SIGKILL)
            except OSError: pass
def engage(reason):
    if not os.path.exists(KILL):
        with open(KILL, "w") as f: f.write("%d %s\\n" % (int(time.time() * 1000), reason))
listener_proc = None
try:
    import gi  # noqa: F401
    listener_proc = subprocess.Popen([sys.executable, "-c", listener, KILL], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
except Exception:
    pass
# The KWin global shortcut (Meta+Alt+Esc) that calls the listener: loaded now, unloaded when the watchdog ends.
KWIN_JS = ${JSON.stringify(kwinScript())}
shortcut_id = None
def gdbus(*args):
    return subprocess.run(["gdbus", "call", "--session", "--dest", "org.kde.KWin", *args], capture_output=True, text=True, timeout=5)
if listener_proc is not None:
    try:
        script = os.path.join(home, "panic-shortcut.js")
        with open(script, "w") as f: f.write(KWIN_JS)
        gdbus("--object-path", "/Scripting", "--method", "org.kde.kwin.Scripting.unloadScript", "opencode-panic")
        loaded = gdbus("--object-path", "/Scripting", "--method", "org.kde.kwin.Scripting.loadScript", script, "opencode-panic")
        digits = "".join(c for c in loaded.stdout if c.isdigit())
        if loaded.returncode == 0 and digits:
            shortcut_id = int(digits)
            gdbus("--object-path", "/Scripting/Script%d" % shortcut_id, "--method", "org.kde.kwin.Script.run")
    except Exception:
        shortcut_id = None
files = []
for dev in devices:
    try: files.append(open(dev, "rb", buffering=0))
    except OSError: pass
# Says what this watchdog can actually see, so a chord that does nothing can be diagnosed without guessing.
try:
    with open(os.path.join(home, "watchdog-%d.json" % server), "w") as f:
        json.dump({"pid": os.getpid(), "devices": [d.name for d in files], "requested": len(devices), "listener": listener_proc is not None, "shortcut": shortcut_id is not None}, f)
except OSError:
    pass
GROUPS = [{29, 97}, {56, 100}, {1}]
SIZE = struct.calcsize("llHHi")
down, handled, last_sweep, last_loop, grace_until = set(), False, 0.0, time.time(), 0.0
try:
    while alive(server) and os.path.isdir(home):
        ready, _, _ = select.select(files, [], [], 0.25)
        for f in ready:
            data = f.read(SIZE)
            if len(data) < SIZE:
                files.remove(f); continue
            _, _, kind, code, value = struct.unpack("llHHi", data)
            if kind != 1: continue
            (down.add if value else down.discard)(code)
            if all(down & group for group in GROUPS): engage("hotkey")
        now = time.time()
        # A suspended laptop stops every clock-driven beat; give the server one window to beat again after resume.
        if now - last_loop > 5: grace_until = now + deadman
        last_loop = now
        try:
            with open(BEAT) as f: pulse = json.load(f)
        except (OSError, ValueError):
            pulse = None
        # A beat from an earlier server (a restart leaves its file behind) says nothing about this one.
        if pulse and pulse.get("pid") == server and pulse.get("active") and now > grace_until:
            if now - pulse.get("at", 0) / 1000 > deadman: engage("dead-man: the agent process stopped responding")
            since = pulse.get("activeSince")
            if maxrun > 0 and since and now - since / 1000 > maxrun: engage("hard maximum run time reached")
        if os.path.exists(KILL):
            if not handled or now - last_sweep > 2:
                end_all(); handled, last_sweep = True, now
        else:
            handled = False
finally:
    if shortcut_id is not None:
        try: gdbus("--object-path", "/Scripting", "--method", "org.kde.kwin.Scripting.unloadScript", "opencode-panic")
        except Exception: pass
    if listener_proc: listener_proc.terminate()
    for suffix in ("pid", "json"):
        try: os.remove(os.path.join(home, "watchdog-%d.%s" % (server, suffix)))
        except OSError: pass
`

/** Starts the watchdog for this server unless one already runs for it; returns its pid (`G11`). */
export const armWatchdog = (options: { readonly deadmanSeconds: number; readonly maxRunSeconds: number }) =>
  Effect.gen(function* () {
    if (!LaptopVision.which("python3")) return yield* new LaptopVision.VisionError({ message: "python3 is not installed" })
    const home = LaptopMacro.home()
    // Files left by watchdogs of servers that no longer exist.
    yield* Effect.promise(async () => {
      for (const name of await readdir(home).catch(() => [] as string[])) {
        const server = /^watchdog-(\d+)\.(pid|json)$/.exec(name)?.[1]
        if (server && Number(server) !== process.pid && !alive(Number(server))) await rm(path.join(home, name), { force: true })
      }
    })
    const pidFile = path.join(home, `watchdog-${process.pid}.pid`)
    const existing = Number(yield* Effect.promise(() => readFile(pidFile, "utf8").catch(() => "")))
    if (existing > 0 && alive(existing)) return existing
    const devices = yield* readableDevices()
    yield* Effect.promise(() => mkdir(home, { recursive: true }))
    const child = spawn(
      "python3",
      ["-c", WATCHDOG_SCRIPT, home, String(process.pid), String(options.deadmanSeconds), String(options.maxRunSeconds), LISTENER_SCRIPT, ...devices],
      // Its own session and no marker: a stop must never end the watchdog itself.
      { stdio: "ignore", detached: true },
    )
    child.on("error", () => {})
    child.unref()
    const pid = child.pid ?? 0
    yield* Effect.promise(() => writeFile(pidFile, String(pid)))
    return pid
  })

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
