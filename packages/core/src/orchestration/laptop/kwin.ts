export * as LaptopKwin from "./kwin.js"

import { mkdtemp, rm } from "fs/promises"
import os from "os"
import path from "path"
import { Duration, Effect, Option, Schedule, Schema } from "effect"
import { LaptopVision } from "./vision.js"

/**
 * KWin D-Bus helpers:
 * - `activeTitle`: reads the focused window's title via `org.kde.KWin /Scripting`.
 * - `screenshot`: fast workspace / active-window / window-id capture via `org.kde.KWin.ScreenShot2` (~5–50 ms per frame,
 *   Plasma 6+), working against both the nested KWin (via its private `DBUS_SESSION_BUS_ADDRESS`) and the host KWin.
 */
const POLL = 50
const WAIT = 2000

const ScreenshotMeta = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
  scale: Schema.Number,
  format: Schema.Number,
  method: Schema.String,
})
const decodeScreenshotMeta = Schema.decodeUnknownOption(Schema.fromJsonString(ScreenshotMeta))

export interface ScreenshotResult {
  readonly file: string
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly format: number
  readonly method: string
}

export interface ScreenshotOptions {
  readonly mode?: "screen" | "window"
  readonly windowId?: string
  readonly includeCursor?: boolean
  readonly timeoutMs?: number
}

/**
 * Invokes `org.kde.KWin.ScreenShot2` over the session D-Bus (honoring `DBUS_SESSION_BUS_ADDRESS`), drains the raw pixel
 * pipe on a reader thread to avoid 64 KiB pipe deadlocks, converts the Qt `QImage::Format` buffer to RGBA, and encodes a
 * PNG using Python stdlib (`zlib` + `struct`) with zero third-party image dependencies.
 */
export const SCREENSHOT2_SCRIPT = `
import json, os, struct, sys, threading, zlib
import gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib

method = sys.argv[1]
out_file = sys.argv[2]
include_cursor = sys.argv[3] == "1"
timeout_ms = int(sys.argv[4])
window_id = sys.argv[5] if len(sys.argv) > 5 else ""

bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
r_fd, w_fd = os.pipe()
chunks = []
read_error = []

def reader():
    try:
        while True:
            data = os.read(r_fd, 65536)
            if not data:
                break
            chunks.append(data)
    except Exception as exc:
        read_error.append(exc)
    finally:
        os.close(r_fd)

thread = threading.Thread(target=reader, daemon=True)
thread.start()

fd_list = Gio.UnixFDList.new()
idx = fd_list.append(w_fd)
os.close(w_fd)

opts = {
    "include-cursor": GLib.Variant("b", include_cursor),
    "native-resolution": GLib.Variant("b", True),
}

if method == "CaptureWindow":
    params = GLib.Variant("(sa{sv}h)", (window_id, opts, idx))
else:
    params = GLib.Variant("(a{sv}h)", (opts, idx))

res, _ = bus.call_with_unix_fd_list_sync(
    "org.kde.KWin",
    "/org/kde/KWin/ScreenShot2",
    "org.kde.KWin.ScreenShot2",
    method,
    params,
    GLib.VariantType("(a{sv})"),
    Gio.DBusCallFlags.NONE,
    timeout_ms,
    fd_list,
    None,
)
del fd_list
meta = res.unpack()[0]
thread.join(timeout=max(2.0, timeout_ms / 1000.0))
if read_error:
    raise read_error[0]

raw = b"".join(chunks)
w = int(meta["width"])
h = int(meta["height"])
stride = int(meta["stride"])
fmt = int(meta["format"])
scale = float(meta.get("scale", 1.0))

def unpremul(ba):
    for i in range(0, len(ba), 4):
        a = ba[i + 3]
        if 0 < a < 255:
            ba[i] = min(255, (ba[i] * 255) // a)
            ba[i + 1] = min(255, (ba[i + 1] * 255) // a)
            ba[i + 2] = min(255, (ba[i + 2] * 255) // a)

rows = bytearray()
for y in range(h):
    rows.append(0)
    if fmt in (16, 17, 18):
        ba = bytearray(raw[y * stride : y * stride + w * 4])
        if fmt == 16:
            ba[3::4] = b"\\xff" * w
        elif fmt == 18:
            unpremul(ba)
        rows.extend(ba)
    elif fmt in (4, 5, 6):
        row = raw[y * stride : y * stride + w * 4]
        ba = bytearray(row)
        ba[0::4], ba[2::4] = row[2::4], row[0::4]
        if fmt == 4:
            ba[3::4] = b"\\xff" * w
        elif fmt == 6:
            unpremul(ba)
        rows.extend(ba)
    elif fmt == 13:
        row = raw[y * stride : y * stride + w * 3]
        out = bytearray(w * 4)
        out[0::4] = row[0::3]
        out[1::4] = row[1::3]
        out[2::4] = row[2::3]
        out[3::4] = b"\\xff" * w
        rows.extend(out)
    else:
        raise SystemExit(f"Unsupported QImage format {fmt}")

def png_chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

png = (
    b"\\x89PNG\\r\\n\\x1a\\n"
    + png_chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    + png_chunk(b"IDAT", zlib.compress(bytes(rows), 1))
    + png_chunk(b"IEND", b"")
)
with open(out_file, "wb") as handle:
    handle.write(png)

print(json.dumps({"width": w, "height": h, "scale": scale, "format": fmt, "method": method}))
`

const serviceStarting = (error: LaptopVision.VisionError) =>
  error.message.includes("ServiceUnknown") || error.message.includes("NameHasNoOwner")

/** Captures a PNG through KWin's `ScreenShot2` D-Bus interface (workspace, active window, or window UUID). */
export const screenshot = (
  file: string,
  options: ScreenshotOptions = {},
): Effect.Effect<ScreenshotResult, LaptopVision.VisionError> =>
  Effect.gen(function* () {
    if (!LaptopVision.which("python3"))
      return yield* new LaptopVision.VisionError({ message: "python3 is not installed for ScreenShot2" })
    const method = options.windowId
      ? "CaptureWindow"
      : options.mode === "window"
        ? "CaptureActiveWindow"
        : "CaptureWorkspace"
    const args = [
      "-c",
      SCREENSHOT2_SCRIPT,
      method,
      file,
      options.includeCursor ? "1" : "0",
      String(options.timeoutMs ?? 5000),
      ...(options.windowId ? [options.windowId] : []),
    ]
    const output = yield* LaptopVision.exec("python3", args).pipe(
      Effect.retry({
        schedule: Schedule.spaced(Duration.millis(50)),
        times: 20,
        while: serviceStarting,
      }),
    )
    const parsed = decodeScreenshotMeta(output.trim())
    if (Option.isNone(parsed))
      return yield* new LaptopVision.VisionError({ message: `Unexpected ScreenShot2 response: ${output.trim()}` })
    return { file, ...parsed.value }
  })

/** Checks whether `org.kde.KWin.ScreenShot2` is reachable on the current session bus. */
export const probeScreenShot2 = (): Effect.Effect<
  { readonly available: boolean; readonly version?: number; readonly reason?: string }
> =>
  Effect.gen(function* () {
    if (!LaptopVision.which("python3"))
      return { available: false, reason: "python3 is not on PATH" }
    const check = `
import json, gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
res = bus.call_sync(
    "org.kde.KWin",
    "/org/kde/KWin/ScreenShot2",
    "org.freedesktop.DBus.Properties",
    "Get",
    GLib.Variant("(ss)", ("org.kde.KWin.ScreenShot2", "Version")),
    GLib.VariantType("(v)"),
    Gio.DBusCallFlags.NONE,
    2000,
    None,
)
print(json.dumps({"version": int(res.unpack()[0])}))
`
    const VersionReply = Schema.Struct({ version: Schema.Number })
    const decodeVersion = Schema.decodeUnknownOption(Schema.fromJsonString(VersionReply))
    return yield* LaptopVision.exec("python3", ["-c", check]).pipe(
      Effect.map((out) => {
        const parsed = decodeVersion(out.trim())
        return Option.isSome(parsed)
          ? { available: true, version: parsed.value.version }
          : { available: false, reason: "Unexpected ScreenShot2 version output" }
      }),
      Effect.catch((error) => Effect.succeed({ available: false, reason: error.message })),
    )
  })

/** Runs a KWin script and returns what it hands to `emit`, or undefined where KWin or its journal cannot be reached. */
export const evaluate = (body: string) => {
  const qdbus = ["qdbus6", "qdbus-qt6", "qdbus"].find((name) => LaptopVision.which(name))
  if (!qdbus || !LaptopVision.which("journalctl")) return Effect.succeed(undefined)
  const token = `opencode-recall-${crypto.randomUUID()}`
  return Effect.gen(function* () {
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-kwin-")))
    return yield* Effect.gen(function* () {
      const script = path.join(dir, "active.js")
      yield* Effect.promise(() => Bun.write(script, `const emit = (text) => print("${token}:" + text);\n${body}`))
      const id = (yield* LaptopVision.exec(qdbus, ["org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", script, token])).trim()
      yield* LaptopVision.exec(qdbus, ["org.kde.KWin", `/Scripting/Script${id}`, "org.kde.kwin.Script.run"])
      // The script prints asynchronously: poll the journal until its line shows up instead of guessing how long KWin needs.
      return yield* LaptopVision.exec("journalctl", ["--user", "--since", "-30s", "--no-pager", "-o", "cat"]).pipe(
        Effect.flatMap((log) => {
          const line = log.split("\n").findLast((item) => item.includes(`${token}:`))
          return line ? Effect.succeed(line.slice(line.indexOf(`${token}:`) + token.length + 1).trim()) : Effect.fail(new LaptopVision.VisionError({ message: "script has not printed yet" }))
        }),
        Effect.retry({ schedule: Schedule.spaced(POLL), times: Math.ceil(WAIT / POLL) }),
      )
    }).pipe(
      Effect.ensuring(
        Effect.all([
          LaptopVision.exec(qdbus, ["org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", token]).pipe(Effect.ignore),
          Effect.promise(() => rm(dir, { recursive: true, force: true })),
        ]),
      ),
    )
  }).pipe(Effect.orElseSucceed(() => undefined))
}

export const activeTitle = () =>
  evaluate("emit((workspace.activeWindow ?? workspace.activeClient)?.caption)").pipe(
    Effect.map((title) => (title && title !== "undefined" ? title : undefined)),
  )

// ---- KWin VirtualDesktopManager D-Bus helpers (A3: windowed watch mode) ----------------------------------------------

export interface VirtualDesktop {
  readonly position: number
  readonly id: string
  readonly name: string
}

/** Parses `busctl --user get-property org.kde.KWin /VirtualDesktopManager org.kde.KWin.VirtualDesktopManager desktops` (`a(iss)`). */
export const parseVirtualDesktops = (output: string): ReadonlyArray<VirtualDesktop> => {
  const results: VirtualDesktop[] = []
  const re = /(\d+)\s+"([^"]+)"\s+"([^"]*)"/g
  let match = re.exec(output)
  while (match !== null) {
    results.push({ position: Number(match[1]), id: match[2]!, name: match[3]! })
    match = re.exec(output)
  }
  return results
}

/** Lists host KDE virtual desktops via `org.kde.KWin /VirtualDesktopManager` (`A3`). */
export const listVirtualDesktops = (): Effect.Effect<ReadonlyArray<VirtualDesktop>> =>
  !LaptopVision.which("busctl")
    ? Effect.succeed([])
    : LaptopVision.exec("busctl", [
        "--user",
        "get-property",
        "org.kde.KWin",
        "/VirtualDesktopManager",
        "org.kde.KWin.VirtualDesktopManager",
        "desktops",
      ]).pipe(
        Effect.map(parseVirtualDesktops),
        Effect.orElseSucceed(() => [] as ReadonlyArray<VirtualDesktop>),
      )

/** Builds a KWin 6 script snippet that moves a window whose caption matches `captionMatch` onto `desktopId` (`A3`). */
export const moveWindowToDesktopScript = (captionMatch: string, desktopId: string): string =>
  [
    `const target = workspace.desktops.find((d) => d.id === ${JSON.stringify(desktopId)});`,
    `if (target) {`,
    `  for (const win of workspace.windowList()) {`,
    `    if ((win.caption || "").includes(${JSON.stringify(captionMatch)})) {`,
    `      win.desktops = [target];`,
    `    }`,
    `  }`,
    `}`,
  ].join("\n")
