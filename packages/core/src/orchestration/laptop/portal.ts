export * as LaptopPortal from "./portal.js"

import { spawn } from "child_process"
import { existsSync } from "fs"
import { Effect, Option, Schema } from "effect"
import { LaptopPanic } from "./panic.js"
import { LaptopVision } from "./vision.js"

/**
 * Sanctioned Wayland real-session input via `org.freedesktop.portal.RemoteDesktop` + `libei` (`B2`):
 * - Opens a RemoteDesktop portal session over D-Bus (`CreateSession` -> `SelectDevices` -> `Start`).
 * - **Never bypasses the desktop consent dialog.** Handles approval, denial, dismissal, and portal hang timeouts as
 *   normal typed outcomes.
 * - Probes whether this Plasma/portal version (`version >= 2`) supports persistent restore tokens and whether `libei` /
 *   `liboeffis` are installed.
 * - Always refuses immediately if emergency stop (`LaptopPanic.engaged()`) is active (`G11`).
 */

export class PortalError extends Schema.TaggedError<PortalError>()("LaptopPortal.Error", { message: Schema.String }) {}

export type PortalSessionOutcome =
  | {
      readonly status: "granted"
      readonly sessionHandle: string
      readonly devices: number
      readonly restoreToken?: string
      readonly eisSupported: boolean
    }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "dismissed"; readonly reason: string }
  | { readonly status: "timeout"; readonly reason: string }
  | { readonly status: "blocked_by_panic"; readonly reason: string }
  | { readonly status: "unavailable"; readonly reason: string }

export interface PortalCapabilities {
  readonly available: boolean
  readonly version?: number
  readonly availableDeviceTypes: number
  readonly supportsKeyboard: boolean
  readonly supportsPointer: boolean
  readonly supportsTouch: boolean
  readonly supportsRestoreTokens: boolean
  readonly connectToEisPresent: boolean
  readonly libeiAvailable: boolean
  readonly liboeffisAvailable: boolean
  readonly panicEngaged: boolean
}

const PORTAL_BUS = "org.freedesktop.portal.Desktop"
const PORTAL_PATH = "/org/freedesktop/portal/desktop"
const PORTAL_IFACE = "org.freedesktop.portal.RemoteDesktop"

const hasSharedLib = (candidates: ReadonlyArray<string>): boolean =>
  candidates.some((file) => existsSync(file))

/** Probes `org.freedesktop.portal.RemoteDesktop` D-Bus capabilities and `libei` libraries on this host (`B2`). */
export const probe = (): Effect.Effect<PortalCapabilities> =>
  Effect.gen(function* () {
    const panicEngaged = LaptopPanic.engaged()
    const libeiAvailable = hasSharedLib(["/usr/lib/libei.so.1", "/usr/lib64/libei.so.1", "/usr/lib/x86_64-linux-gnu/libei.so.1"])
    const liboeffisAvailable = hasSharedLib([
      "/usr/lib/liboeffis.so.1",
      "/usr/lib64/liboeffis.so.1",
      "/usr/lib/x86_64-linux-gnu/liboeffis.so.1",
    ])
    if (!LaptopVision.which("busctl")) {
      return {
        available: false,
        availableDeviceTypes: 0,
        supportsKeyboard: false,
        supportsPointer: false,
        supportsTouch: false,
        supportsRestoreTokens: false,
        connectToEisPresent: false,
        libeiAvailable,
        liboeffisAvailable,
        panicEngaged,
      }
    }
    const verOut = yield* LaptopVision.exec("busctl", ["--user", "get-property", PORTAL_BUS, PORTAL_PATH, PORTAL_IFACE, "version"]).pipe(
      Effect.orElseSucceed(() => ""),
    )
    const devOut = yield* LaptopVision.exec("busctl", [
      "--user",
      "get-property",
      PORTAL_BUS,
      PORTAL_PATH,
      PORTAL_IFACE,
      "AvailableDeviceTypes",
    ]).pipe(Effect.orElseSucceed(() => ""))
    const introspect = yield* LaptopVision.exec("busctl", ["--user", "introspect", PORTAL_BUS, PORTAL_PATH, PORTAL_IFACE]).pipe(
      Effect.orElseSucceed(() => ""),
    )
    const version = /^u\s+(\d+)/.exec(verOut.trim())?.[1]
    const versionNum = version ? Number(version) : undefined
    const deviceMask = Number(/^u\s+(\d+)/.exec(devOut.trim())?.[1] ?? "0")
    const available = versionNum !== undefined && deviceMask > 0
    return {
      available,
      ...(versionNum !== undefined ? { version: versionNum } : {}),
      availableDeviceTypes: deviceMask,
      supportsKeyboard: (deviceMask & 1) !== 0,
      supportsPointer: (deviceMask & 2) !== 0,
      supportsTouch: (deviceMask & 4) !== 0,
      // XDG RemoteDesktop portal v2 adds `persist_mode` and `restore_token`.
      supportsRestoreTokens: (versionNum ?? 0) >= 2,
      connectToEisPresent: introspect.includes(".ConnectToEIS"),
      libeiAvailable,
      liboeffisAvailable,
      panicEngaged,
    }
  })

/** Pure parser for the JSON result emitted by the D-Bus portal consent helper (`B2`). */
const HelperResult = Schema.Struct({
  status: Schema.Literals(["granted", "denied", "dismissed", "timeout", "unavailable"]),
  sessionHandle: Schema.optionalKey(Schema.String),
  devices: Schema.optionalKey(Schema.Int),
  restoreToken: Schema.optionalKey(Schema.String),
  eisSupported: Schema.optionalKey(Schema.Boolean),
  reason: Schema.optionalKey(Schema.String),
})
const decodeHelperResult = Schema.decodeUnknownOption(Schema.fromJsonString(HelperResult))

export const parsePortalResponse = (jsonText: string): PortalSessionOutcome => {
  const decoded = decodeHelperResult(jsonText.trim())
  if (Option.isNone(decoded)) return { status: "unavailable", reason: `Malformed portal helper output: ${jsonText.slice(0, 120)}` }
  const v = decoded.value
  if (v.status === "granted") {
    return {
      status: "granted",
      sessionHandle: v.sessionHandle ?? "",
      devices: v.devices ?? 3,
      ...(v.restoreToken ? { restoreToken: v.restoreToken } : {}),
      eisSupported: v.eisSupported ?? false,
    }
  }
  return { status: v.status, reason: v.reason ?? `Portal session ${v.status}` }
}

/**
 * Python GLib/Gio D-Bus client that drives `org.freedesktop.portal.RemoteDesktop` (`CreateSession` -> `SelectDevices`
 * -> `Start`) with a hard timeout so a stuck portal never hangs indefinitely. Never bypasses consent.
 */
const PORTAL_SESSION_SCRIPT = `
import json, os, sys, uuid, gi
from gi.repository import Gio, GLib

timeout_ms = int(sys.argv[1])
persist_mode = int(sys.argv[2])
restore_token = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else ""
devices_mask = int(sys.argv[4]) if len(sys.argv) > 4 else 3

bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
proxy = Gio.DBusProxy.new_sync(
    bus, Gio.DBusProxyFlags.NONE, None,
    "org.freedesktop.portal.Desktop",
    "/org/freedesktop/portal/desktop",
    "org.freedesktop.portal.RemoteDesktop",
    None,
)

loop = GLib.MainLoop()
result = {"status": "timeout", "reason": f"RemoteDesktop portal timed out after {timeout_ms}ms"}

def finish(payload):
    global result
    result = payload
    if loop.is_running():
        loop.quit()

def on_timeout():
    finish({"status": "timeout", "reason": f"RemoteDesktop portal consent timed out after {timeout_ms}ms"})
    return False

GLib.timeout_add(timeout_ms, on_timeout)

def portal_call(method, params, cb):
    req_path = proxy.call_sync(method, params, Gio.DBusCallFlags.NONE, timeout_ms, None).unpack()[0]
    sub_id = [0]
    def on_response(conn, sender, path, iface, sig, parameters):
        bus.signal_unsubscribe(sub_id[0])
        code, data = parameters.unpack()
        cb(code, data)
    sub_id[0] = bus.signal_subscribe(
        "org.freedesktop.portal.Desktop",
        "org.freedesktop.portal.Request",
        "Response",
        req_path,
        None,
        Gio.DBusSignalFlags.NO_MATCH_RULE,
        on_response,
    )

tok = uuid.uuid4().hex
sess_tok = f"opencode_{tok}"

def on_started(code, data):
    if code == 0:
        finish({
            "status": "granted",
            "sessionHandle": session_handle[0],
            "devices": int(data.get("devices", devices_mask)),
            **({"restoreToken": str(data["restore_token"])} if "restore_token" in data else {}),
            "eisSupported": True,
        })
    elif code == 1:
        finish({"status": "dismissed", "reason": "User cancelled the RemoteDesktop consent dialog"})
    else:
        finish({"status": "denied", "reason": f"RemoteDesktop portal denied session (response={code})"})

session_handle = [""]

def on_selected(code, data):
    if code != 0:
        finish({"status": "denied", "reason": f"SelectDevices rejected (response={code})"})
        return
    portal_call(
        "Start",
        GLib.Variant("(osa{sv})", (session_handle[0], "", {"handle_token": GLib.Variant("s", f"st_{tok}")})),
        on_started,
    )

def on_created(code, data):
    if code != 0 or "session_handle" not in data:
        finish({"status": "denied", "reason": f"CreateSession failed (response={code})"})
        return
    session_handle[0] = str(data["session_handle"])
    opts = {
        "handle_token": GLib.Variant("s", f"sd_{tok}"),
        "types": GLib.Variant("u", devices_mask),
    }
    if persist_mode > 0:
        opts["persist_mode"] = GLib.Variant("u", persist_mode)
    if restore_token:
        opts["restore_token"] = GLib.Variant("s", restore_token)
    portal_call("SelectDevices", GLib.Variant("(oa{sv})", (session_handle[0], opts)), on_selected)

try:
    portal_call(
        "CreateSession",
        GLib.Variant("(a{sv})", ({
            "handle_token": GLib.Variant("s", f"cs_{tok}"),
            "session_handle_token": GLib.Variant("s", sess_tok),
        },)),
        on_created,
    )
    loop.run()
except Exception as exc:
    result = {"status": "unavailable", "reason": str(exc)}

print(json.dumps(result))
`

/**
 * Opens an `org.freedesktop.portal.RemoteDesktop` consent session (`B2`) with an explicit timeout.
 * Refuses immediately if emergency stop (`LaptopPanic.engaged()`) is active.
 */
export const openSession = (options: {
  readonly timeoutMs?: number
  readonly persistMode?: 0 | 1 | 2
  readonly restoreToken?: string
  readonly deviceTypes?: number
  readonly runner?: (args: ReadonlyArray<string>) => Effect.Effect<string, { readonly message: string }>
} = {}): Effect.Effect<PortalSessionOutcome> =>
  Effect.gen(function* () {
    if (LaptopPanic.engaged()) {
      return { status: "blocked_by_panic", reason: LaptopPanic.REFUSAL }
    }
    const timeoutMs = Math.max(500, Math.min(120_000, options.timeoutMs ?? 15_000))
    const persistMode = options.persistMode ?? 0
    const restoreToken = options.restoreToken ?? ""
    const deviceTypes = options.deviceTypes ?? 3 // keyboard (1) | pointer (2)

    if (options.runner) {
      const out = yield* options.runner([String(timeoutMs), String(persistMode), restoreToken, String(deviceTypes)]).pipe(
        Effect.orElseSucceed((err) => JSON.stringify({ status: "unavailable", reason: err.message })),
      )
      return parsePortalResponse(out)
    }

    if (!LaptopVision.which("python3")) {
      return { status: "unavailable", reason: "python3 is not installed" }
    }

    const raw = yield* Effect.tryPromise({
      try: () =>
        new Promise<string>((resolve, reject) => {
          const child = spawn(
            "python3",
            ["-c", PORTAL_SESSION_SCRIPT, String(timeoutMs), String(persistMode), restoreToken, String(deviceTypes)],
            { stdio: ["ignore", "pipe", "pipe"], env: LaptopVision.mergedEnv({}) },
          )
          const out: string[] = []
          const err: string[] = []
          const hardTimer = setTimeout(() => {
            child.kill("SIGKILL")
            resolve(JSON.stringify({ status: "timeout", reason: `Portal helper exceeded hard timeout (${timeoutMs + 2000}ms)` }))
          }, timeoutMs + 2000)
          child.stdout?.on("data", (chunk: Buffer) => out.push(chunk.toString("utf8")))
          child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
          child.on("error", (error) => {
            clearTimeout(hardTimer)
            reject(error)
          })
          child.on("close", () => {
            clearTimeout(hardTimer)
            const text = out.join("").trim()
            resolve(text || JSON.stringify({ status: "unavailable", reason: err.join("").trim() || "Portal helper exited empty" }))
          })
        }),
      catch: (error) => new PortalError({ message: String(error) }),
    }).pipe(Effect.orElseSucceed((error) => JSON.stringify({ status: "unavailable", reason: error.message })))

    return parsePortalResponse(raw)
  })
