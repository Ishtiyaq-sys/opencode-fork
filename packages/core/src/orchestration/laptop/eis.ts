export * as LaptopEis from "./eis.js"

import { existsSync } from "fs"
import { LaptopUinput } from "./uinput.js"
import { LaptopVision } from "./vision.js"

/**
 * EIS input for the agent's nested KWin (`B1`). KWin 6 exports `org.kde.KWin.EIS.RemoteDesktop.connectToEIS(int caps)
 * -> (fd, cookie)` on its session bus; libei on that fd emulates an absolute pointer and a keyboard inside that
 * compositor only. The helper connects to the bus address it is given, never the inherited one, so a nested desktop
 * without a private bus cannot reach the host KWin.
 */

const LIBEI = ["/usr/lib/libei.so.1", "/usr/lib64/libei.so.1", "/usr/lib/x86_64-linux-gnu/libei.so.1"]

/** libei is installed and python3 can load it. */
export const installed = () => LaptopVision.which("python3") !== undefined && LIBEI.some((file) => existsSync(file))

/**
 * Whether a display environment is a nested KWin with its own bus. Only the workspace's own variables count:
 * an inherited `DBUS_SESSION_BUS_ADDRESS` would be the host session, whose KWin drives the owner's real seat.
 */
export const ready = (display: Readonly<Record<string, string | undefined>>) =>
  display.WAYLAND_DISPLAY !== undefined && display.DBUS_SESSION_BUS_ADDRESS !== undefined && installed()

/** KWin's capability bits (portal device types), not libei's: keyboard 1, pointer 2. */
export const KWIN_CAPS = 1 | 2

/**
 * Reads `LaptopUinput.steps` JSON on stdin and plays it through libei. argv: bus address. Coordinates are KWin logical
 * coordinates, which equal pixels on the nested desktop's single output.
 */
export const SCRIPT = `
import ctypes, json, select, sys, time
from gi.repository import Gio, GLib
address = sys.argv[1]
steps = json.loads(sys.stdin.read())
CAP_POINTER_ABSOLUTE, CAP_KEYBOARD, CAP_SCROLL, CAP_BUTTON = 1 << 1, 1 << 2, 1 << 4, 1 << 5
EV_DISCONNECT, EV_SEAT_ADDED, EV_DEVICE_ADDED, EV_DEVICE_RESUMED = 2, 3, 5, 8
BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112}
KEYS = ${JSON.stringify(LaptopUinput.KEYCODES)}
PLAIN = {" ":"space","-":"minus","=":"equal","[":"leftbrace","]":"rightbrace",";":"semicolon","'":"apostrophe","\`":"grave","\\\\":"backslash",",":"comma",".":"dot","/":"slash","\\n":"enter","\\t":"tab"}
SHIFTED = {"!":"1","@":"2","#":"3","$":"4","%":"5","^":"6","&":"7","*":"8","(":"9",")":"0","_":"minus","+":"equal","{":"leftbrace","}":"rightbrace",":":"semicolon","\\"":"apostrophe","~":"grave","|":"backslash","<":"comma",">":"dot","?":"slash"}

bus = Gio.DBusConnection.new_for_address_sync(
    address, Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
reply, fds = bus.call_with_unix_fd_list_sync(
    "org.kde.KWin", "/org/kde/KWin/EIS/RemoteDesktop", "org.kde.KWin.EIS.RemoteDesktop", "connectToEIS",
    GLib.Variant("(i)", (${KWIN_CAPS},)), GLib.VariantType("(hi)"), Gio.DBusCallFlags.NONE, 5000, None, None)
handle, cookie = reply.unpack()
fd = fds.get(handle)

lib = None
for name in ("libei.so.1", "libei.so"):
    try:
        lib = ctypes.CDLL(name); break
    except OSError:
        pass
if lib is None: raise SystemExit("libei is not installed")
P = ctypes.c_void_p
for fn, res, args in (
    ("ei_new_sender", P, [P]), ("ei_configure_name", None, [P, ctypes.c_char_p]), ("ei_setup_backend_fd", ctypes.c_int, [P, ctypes.c_int]),
    ("ei_get_fd", ctypes.c_int, [P]), ("ei_dispatch", None, [P]), ("ei_get_event", P, [P]), ("ei_now", ctypes.c_uint64, [P]),
    ("ei_event_get_type", ctypes.c_int, [P]), ("ei_event_get_seat", P, [P]), ("ei_event_get_device", P, [P]), ("ei_event_unref", P, [P]),
    ("ei_device_ref", P, [P]), ("ei_device_unref", P, [P]), ("ei_device_has_capability", ctypes.c_bool, [P, ctypes.c_int]),
    ("ei_device_start_emulating", None, [P, ctypes.c_uint32]), ("ei_device_stop_emulating", None, [P]), ("ei_device_frame", None, [P, ctypes.c_uint64]),
    ("ei_device_pointer_motion_absolute", None, [P, ctypes.c_double, ctypes.c_double]), ("ei_device_button_button", None, [P, ctypes.c_uint32, ctypes.c_bool]),
    ("ei_device_scroll_discrete", None, [P, ctypes.c_int32, ctypes.c_int32]), ("ei_device_keyboard_key", None, [P, ctypes.c_uint32, ctypes.c_bool]),
    ("ei_unref", P, [P])):
    f = getattr(lib, fn); f.restype = res; f.argtypes = args

ei = lib.ei_new_sender(None)
lib.ei_configure_name(ei, b"opencode laptop")
if lib.ei_setup_backend_fd(ei, fd) < 0: raise SystemExit("libei refused the EIS fd")
pointer = keyboard = None
resumed = set()
deadline = time.time() + 5
def pump():
    global pointer, keyboard
    select.select([lib.ei_get_fd(ei)], [], [], 0.1)
    lib.ei_dispatch(ei)
    while True:
        ev = lib.ei_get_event(ei)
        if not ev: return
        kind = lib.ei_event_get_type(ev)
        if kind == EV_DISCONNECT:
            raise SystemExit("KWin closed the EIS connection")
        if kind == EV_SEAT_ADDED:
            # The sentinel NULL ends the variadic list.
            lib.ei_seat_bind_capabilities(P(lib.ei_event_get_seat(ev)), ctypes.c_int(CAP_POINTER_ABSOLUTE), ctypes.c_int(CAP_BUTTON),
                                          ctypes.c_int(CAP_SCROLL), ctypes.c_int(CAP_KEYBOARD), P(None))
        elif kind == EV_DEVICE_ADDED:
            dev = lib.ei_event_get_device(ev)
            if pointer is None and lib.ei_device_has_capability(dev, CAP_POINTER_ABSOLUTE): pointer = lib.ei_device_ref(dev)
            elif keyboard is None and lib.ei_device_has_capability(dev, CAP_KEYBOARD): keyboard = lib.ei_device_ref(dev)
        elif kind == EV_DEVICE_RESUMED:
            resumed.add(lib.ei_event_get_device(ev))
        lib.ei_event_unref(ev)
need_pointer = any("move" in s or "button" in s or "wheel" in s for s in steps)
need_keyboard = any("key" in s or "text" in s for s in steps)
def have(dev): return dev is not None and dev in resumed
while time.time() < deadline and ((need_pointer and not have(pointer)) or (need_keyboard and not have(keyboard))):
    pump()
if need_pointer and not have(pointer): raise SystemExit("nested KWin offered no absolute pointer over EIS")
if need_keyboard and not have(keyboard): raise SystemExit("nested KWin offered no keyboard over EIS")
seq = 1
for dev in (pointer, keyboard):
    if dev is not None: lib.ei_device_start_emulating(dev, seq); seq += 1
def frame(dev):
    lib.ei_device_frame(dev, lib.ei_now(ei)); lib.ei_dispatch(ei); time.sleep(0.012)
def key(name, down): lib.ei_device_keyboard_key(keyboard, KEYS[name], down); frame(keyboard)
def tap(name, shift=False):
    if shift: key("shift", True)
    key(name, True); key(name, False)
    if shift: key("shift", False)
try:
    for step in steps:
        if "move" in step:
            lib.ei_device_pointer_motion_absolute(pointer, float(step["move"][0]), float(step["move"][1])); frame(pointer)
        elif "button" in step:
            lib.ei_device_button_button(pointer, BUTTONS[step["button"]], bool(step["down"])); frame(pointer)
        elif "wheel" in step:
            # Steps use evdev wheel signs (positive up/right); libei discrete is 120 per detent with positive down/right.
            amount = int(step["wheel"]) * 120
            lib.ei_device_scroll_discrete(pointer, amount if step.get("horizontal") else 0, 0 if step.get("horizontal") else -amount); frame(pointer)
        elif "key" in step:
            if step["key"] not in KEYS: raise SystemExit("unknown key " + step["key"])
            key(step["key"], bool(step["down"]))
        elif "text" in step:
            for ch in step["text"]:
                if ch.isalpha() and ch.isascii(): tap(ch.lower(), ch.isupper())
                elif ch.isdigit(): tap(ch)
                elif ch in PLAIN: tap(PLAIN[ch])
                elif ch in SHIFTED: tap(SHIFTED[ch], True)
                else: raise SystemExit("cannot type " + repr(ch))
        elif "pause" in step:
            time.sleep(step["pause"])
    time.sleep(0.1)
finally:
    for dev in (pointer, keyboard):
        if dev is not None:
            lib.ei_device_stop_emulating(dev); lib.ei_device_unref(dev)
    lib.ei_dispatch(ei)
    lib.ei_unref(ei)
    bus.call_sync("org.kde.KWin", "/org/kde/KWin/EIS/RemoteDesktop", "org.kde.KWin.EIS.RemoteDesktop", "disconnect",
                  GLib.Variant("(i)", (cookie,)), None, Gio.DBusCallFlags.NONE, 2000, None)
`

/** The command that plays `steps` on the nested KWin reachable at `busAddress`. */
export const command = (busAddress: string, steps: ReadonlyArray<LaptopUinput.Step>) => ({
  command: "python3",
  args: ["-c", SCRIPT, busAddress],
  stdin: JSON.stringify(steps),
})
