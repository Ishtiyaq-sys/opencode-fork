import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopEis } from "@opencode/core/orchestration/laptop/eis"
import { LaptopInput } from "@opencode/core/orchestration/laptop/input"
import { LaptopUinput } from "@opencode/core/orchestration/laptop/uinput"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer, Ref } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

// These tests act on a fake real desktop; item 0.6 refuses that while the sandbox is enforced.
const it = testEffect(Layer.succeed(LaptopSandbox.Enforce, false))

const tools = (dir: string, scripts: Record<string, string>) =>
  Effect.promise(async () => {
    const bin = path.join(dir, "bin")
    await fs.mkdir(bin, { recursive: true })
    await Promise.all(
      Object.entries(scripts).map(async ([name, body]) => {
        const file = path.join(bin, name)
        await fs.writeFile(file, `#!/bin/sh\necho "${name} $*" >> "${dir}/calls.log"\n${body}\n`)
        await fs.chmod(file, 0o755)
      }),
    )
    return bin
  })
const calls = (dir: string) =>
  Effect.promise(() => fs.readFile(path.join(dir, "calls.log"), "utf8").catch(() => ""))

const line = (item: LaptopInput.Command) => [item.command, ...item.args].join(" ")
const planned = (driver: Exclude<LaptopInput.Driver, "uinput">, action: LaptopInput.Action) => {
  const built = LaptopInput.plan(driver, action)
  if ("error" in built) throw new Error(built.error)
  return built.commands.map(line)
}

describe("Phase 7.2: the native input engine (#3)", () => {
  it.live("xdotool plans click, double, right, drag, scroll, type and hotkey", () =>
    Effect.sync(() => {
      expect(planned("xdotool", { kind: "click", x: 10, y: 20 })).toEqual(["xdotool mousemove 10 20 click 1"])
      expect(planned("xdotool", { kind: "click", x: 10, y: 20, button: "right", count: 2 })).toEqual([
        "xdotool mousemove 10 20 click --repeat 2 --delay 60 3",
      ])
      expect(planned("xdotool", { kind: "drag", x: 1, y: 2, toX: 30, toY: 40 })).toEqual([
        "xdotool mousemove 1 2 mousedown 1 mousemove 30 40 mouseup 1",
      ])
      expect(planned("xdotool", { kind: "scroll", dy: 3, dx: -2 })).toEqual([
        "xdotool click --repeat 3 5",
        "xdotool click --repeat 2 6",
      ])
      expect(planned("xdotool", { kind: "type", text: "-rm hi" })).toEqual(["xdotool type --delay 20 -- -rm hi"])
      expect(planned("xdotool", { kind: "hotkey", keys: "ctrl+s" })).toEqual(["xdotool key ctrl+s"])
    }),
  )

  it.live("ydotool plans absolute moves, button codes, drags and key sequences", () =>
    Effect.sync(() => {
      expect(planned("ydotool", { kind: "click", x: 5, y: 6, button: "right", count: 2 })).toEqual([
        "ydotool mousemove --absolute -x 5 -y 6",
        "ydotool click 0xC1",
        "ydotool click 0xC1",
      ])
      expect(planned("ydotool", { kind: "drag", x: 1, y: 2, toX: 3, toY: 4 })).toEqual([
        "ydotool mousemove --absolute -x 1 -y 2",
        "ydotool click 0x40",
        "ydotool mousemove --absolute -x 3 -y 4",
        "ydotool click 0x80",
      ])
      expect(planned("ydotool", { kind: "scroll", dy: 2 })).toEqual(["ydotool mousemove --wheel -x 0 -y -2"])
      expect(planned("ydotool", { kind: "hotkey", keys: "ctrl+shift+t" })).toEqual([
        "ydotool key 29:1 42:1 20:1 20:0 42:0 29:0",
      ])
      const unknown = LaptopInput.plan("ydotool", { kind: "hotkey", keys: "ctrl+hyper" })
      expect(unknown).toEqual({ error: 'Unknown key "hyper" for ydotool' })
    }),
  )

  it.live("wtype and dotool carry the keyboard only", () =>
    Effect.sync(() => {
      expect(planned("wtype", { kind: "hotkey", keys: "ctrl+alt+t" })).toEqual(["wtype -M ctrl -M alt -k t -m alt -m ctrl"])
      expect(planned("wtype", { kind: "type", text: "hi" })).toEqual(["wtype -- hi"])
      expect(LaptopInput.plan("wtype", { kind: "click", x: 1, y: 1 })).toEqual({ error: "wtype drives the keyboard only" })
      expect(LaptopInput.plan("dotool", { kind: "type", text: "hi" })).toEqual({
        commands: [{ command: "dotool", args: [], stdin: "type hi\n" }],
      })
    }),
  )

  it.live("a pointer action skips keyboard-only drivers and says what is missing", () =>
    Effect.sync(() => {
      const click = { kind: "click", x: 1, y: 1 } as const
      expect(LaptopInput.pick(click, ["wtype", "dotool", "ydotool"])).toBe("ydotool")
      expect(LaptopInput.pick({ kind: "type", text: "a" }, ["wtype", "ydotool"])).toBe("wtype")
      expect(LaptopInput.pick(click, ["wtype"])).toBeUndefined()
      expect(LaptopInput.unavailable(click, { XDG_SESSION_TYPE: "wayland" })).toContain("pointer injection is not possible")
      expect(LaptopInput.unavailable({ kind: "type", text: "a" }, { XDG_SESSION_TYPE: "x11" })).toContain("xdotool")
    }),
  )

  it.live("perform runs the planned commands through the installed driver, and stdin drivers get their script", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { xdotool: "true", dotool: `/usr/bin/cat >> "${dir.path}/dotool.in"` })
      yield* withEnv({ PATH: bin, XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: undefined }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopInput.perform({ kind: "click", x: 3, y: 4, count: 2 })).toBe("xdotool")
        }),
      )
      expect(yield* calls(dir.path)).toContain("xdotool mousemove 3 4 click --repeat 2 --delay 60 1")
      yield* withEnv({ PATH: bin, XDG_SESSION_TYPE: "wayland" }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopInput.perform({ kind: "hotkey", keys: "ctrl+s" })).toBe("dotool")
          const error = yield* LaptopInput.perform({ kind: "click", x: 1, y: 1 }).pipe(Effect.flip)
          expect(error.message).toContain("pointer injection is not possible")
        }),
      )
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir.path, "dotool.in"), "utf8"))).toBe("key ctrl+s\n")
    }),
  )
})

describe("Phase 7.2: capture, zoom and batching (#4, #9)", () => {
  it.live("a downscaled capture maps OCR boxes back to screen pixels, and a zoomed region to its origin", () =>
    Effect.sync(() => {
      const box = { text: "Save", x: 50, y: 20, width: 40, height: 10, confidence: 90 }
      expect(LaptopVision.toScreen([box], { scale: 2 })).toEqual([{ ...box, x: 100, y: 40, width: 80, height: 20 }])
      expect(LaptopVision.toScreen([box], { zoom: 2, originX: 300, originY: 200 })).toEqual([
        { ...box, x: 325, y: 210, width: 20, height: 5 },
      ])
    }),
  )

  it.live("downscale and zoom produce the images ImageMagick is told to", () =>
    Effect.gen(function* () {
      if (!LaptopVision.which("convert") && !LaptopVision.which("magick")) return
      const dir = yield* tmpdirScoped()
      const source = path.join(dir.path, "big.png")
      yield* LaptopVision.exec(LaptopVision.which("magick") ? "magick" : "convert", ["-size", "2000x1000", "xc:white", source])
      const small = yield* LaptopVision.downscale(source, path.join(dir.path, "small.png"), 500)
      expect(small.scale).toBe(4)
      expect(yield* LaptopVision.imageSize(small.file)).toEqual({ width: 500, height: 250 })
      const zoom = yield* LaptopVision.zoomRegion(source, path.join(dir.path, "zoom.png"), { x: 100, y: 100, width: 200, height: 100 }, 3)
      expect(yield* LaptopVision.imageSize(zoom.file)).toEqual({ width: 600, height: 300 })
      // An image already under the limit is never enlarged.
      const kept = yield* LaptopVision.downscale(small.file, path.join(dir.path, "kept.png"), 800)
      expect(kept.scale).toBe(1)
      expect(yield* LaptopVision.imageSize(kept.file)).toEqual({ width: 500, height: 250 })
    }),
  )

  it.live("window capture asks the grabber for the active window only", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { spectacle: "true" })
      yield* withEnv({ PATH: bin }, () => LaptopVision.capture(path.join(dir.path, "a.png"), { mode: "window" }))
      yield* withEnv({ PATH: bin }, () => LaptopVision.capture(path.join(dir.path, "b.png")))
      const log = yield* calls(dir.path)
      expect(log).toContain(`spectacle -b -n -a -o ${dir.path}/a.png`)
      expect(log).toContain(`spectacle -b -n -f -o ${dir.path}/b.png`)
    }),
  )

  it.live("a batch runs its steps after one approval and stops at the first failure", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { xdotool: "true" })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const asked = yield* Ref.make(0)
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        if (request.action !== LaptopPlugin.ACTION) return Effect.void
        return Ref.update(asked, (n) => n + 1).pipe(
          Effect.andThen(h.permissions.reply({ requestID: request.id, reply: "once" }).pipe(Effect.ignore)),
        )
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      const call = (id: string, steps: ReadonlyArray<unknown>) =>
        executeTool(h.tools, {
          sessionID: h.caller.id,
          agent: LaptopPlugin.AGENT,
          messageID: SessionMessage.ID.make(`msg_${id}`),
          call: { type: "tool-call", id, name: "laptop_batch", input: { steps } },
        })
      const ok = yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: undefined }, () =>
        call("batch-ok", [
          { tool: "input", input: { action: "click", x: 10, y: 20 } },
          { tool: "input", input: { action: "type", text: "query" } },
          { tool: "input", input: { action: "hotkey", keys: "Return" } },
        ]),
      )
      expect(ok.status).toBe("completed")
      expect(yield* Ref.get(asked)).toBe(1)
      const log = yield* calls(dir.path)
      expect(log.split("\n").filter((row) => row.startsWith("xdotool")).length).toBe(3)
      const bad = yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: undefined }, () =>
        call("batch-bad", [
          { tool: "input", input: { action: "click" } },
          { tool: "input", input: { action: "type", text: "never" } },
        ]),
      )
      expect(bad.status).toBe("error")
      expect(yield* calls(dir.path)).not.toContain("never")
    }),
    20_000,
  )
})

describe("B3: driver targets and the capability probe", () => {
  it.live("reports every driver with its target, and a nested desktop never gets a real-seat driver", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { xdotool: "true", ydotool: "true", dotool: "true", wtype: "true" })
      yield* withEnv({ PATH: bin }, () =>
        Effect.sync(() => {
          const host = { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" }
          const real = LaptopInput.probe(host, { portalReady: true })
          expect(real.map((row) => row.driver)).toEqual([...LaptopInput.DRIVERS])
          expect(Object.fromEntries(real.map((row) => [row.driver, row.target]))).toEqual({
            eis: "virtual",
            portal: "real",
            uinput: "real",
            xdotool: "real",
            ydotool: "real",
            dotool: "real",
            wtype: "real",
          })
          expect(real.filter((row) => !row.ok).every((row) => row.reason.length > 0)).toBe(true)
          expect(LaptopInput.available(host, { portalReady: true })).toEqual(["portal", "ydotool", "dotool", "wtype"])

          // Nested KWin: the inherited host DISPLAY is gone and only display-bound or EIS drivers remain.
          const nested = { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "opencode-virtual-1" }
          expect(LaptopInput.available(nested, { virtual: true, portalReady: true, eisReady: true })).toEqual(["eis", "wtype"])
          expect(LaptopInput.available(nested, { virtual: true })).toEqual(["wtype"])
          const click = { kind: "click", x: 1, y: 1 } as const
          expect(LaptopInput.pick(click, LaptopInput.available(nested, { virtual: true }))).toBeUndefined()
          const reason = LaptopInput.unavailable(click, nested, { virtual: true })
          expect(reason).toContain("nested desktop has no pointer driver")
          expect(reason).toContain("ydotool: ydotool drives the real seat")
          expect(reason).toContain("eis: nested desktop has no KWin EIS endpoint")

          // Xvfb workspace: xdotool targets the virtual X display.
          const xvfb = { XDG_SESSION_TYPE: "x11", DISPLAY: ":7" }
          expect(LaptopInput.available(xvfb, { virtual: true })).toEqual(["xdotool"])
          expect(LaptopInput.driverTarget("xdotool", { virtual: true })).toBe("virtual")
          expect(LaptopInput.driverTarget("ydotool", { virtual: true })).toBe("real")
          expect(LaptopInput.driverTarget("eis")).toBe("virtual")
          expect(LaptopInput.pick(click, ["eis"])).toBe("eis")
          expect(LaptopInput.plan("eis", click)).toHaveProperty("error")
        }),
      )
    }),
  )
})

describe("B1: EIS input into the nested KWin", () => {
  it.live("the helper scripts are valid Python", () =>
    Effect.promise(async () => {
      for (const script of [LaptopEis.SCRIPT, LaptopUinput.SCRIPT]) {
        const proc = Bun.spawn(["python3", "-c", "import sys; compile(sys.stdin.read(), 'helper', 'exec')"], { stdin: "pipe", stderr: "pipe" })
        proc.stdin.write(script)
        proc.stdin.end()
        expect(await proc.exited, await new Response(proc.stderr).text()).toBe(0)
      }
    }),
  )

  it.live("only a display with its own bus is EIS-ready, and a click there goes to that bus with the step sequence", () =>
    Effect.gen(function* () {
      expect(LaptopEis.ready({ WAYLAND_DISPLAY: "opencode-virtual-1" })).toBe(false)
      if (!LaptopEis.installed()) return
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { python3: `/usr/bin/cat > "${dir.path}/eis.stdin"; echo "$3" > "${dir.path}/eis.bus"` })
      const nested = {
        WAYLAND_DISPLAY: "opencode-virtual-1",
        DISPLAY: undefined,
        XDG_SESSION_TYPE: "wayland",
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/test/nested-bus",
      }
      const driver = yield* withEnv({ PATH: bin, DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/host-bus" }, () =>
        LaptopInput.perform({ kind: "click", x: 40, y: 50 }).pipe(Effect.provideService(LaptopVision.DisplayEnv, nested)),
      )
      expect(driver).toBe("eis")
      const read = (name: string) => Effect.promise(() => fs.readFile(path.join(dir.path, name), "utf8"))
      expect((yield* read("eis.bus")).trim()).toBe("unix:path=/run/test/nested-bus")
      expect(JSON.parse(yield* read("eis.stdin"))).toEqual(LaptopUinput.steps({ kind: "click", x: 40, y: 50 }))
    }),
  )
})

describe("Phase 7.2: the uinput driver (no ydotool, no root)", () => {
  it.live("is off in tests, and never offered for a hidden display", () =>
    Effect.sync(() => {
      expect(process.env.OPENCODE_LAPTOP_UINPUT).toBe("0")
      expect(LaptopInput.available({ XDG_SESSION_TYPE: "wayland" })).not.toContain("uinput")
    }),
  )

  it.live("turns each action into a device event sequence", () =>
    Effect.sync(() => {
      expect(LaptopUinput.steps({ kind: "click", x: 10, y: 20, button: "right", count: 2 })).toEqual([
        { move: [10, 20] },
        { button: "right", down: true },
        { button: "right", down: false },
        { pause: 0.06 },
        { button: "right", down: true },
        { button: "right", down: false },
        { pause: 0.06 },
      ])
      expect(LaptopUinput.steps({ kind: "scroll", dy: 3, dx: -1 })).toEqual([{ wheel: -3 }, { wheel: -1, horizontal: true }])
      expect(LaptopUinput.steps({ kind: "hotkey", keys: "ctrl+shift+t" })).toEqual([
        { key: "ctrl", down: true },
        { key: "shift", down: true },
        { key: "t", down: true },
        { key: "t", down: false },
        { key: "shift", down: false },
        { key: "ctrl", down: false },
      ])
      expect(LaptopUinput.steps({ kind: "type", text: "Hi!" })).toEqual([{ text: "Hi!" }])
    }),
  )

  it.live("reads the desktop size from kscreen-doctor, scaled", () =>
    Effect.sync(() => {
      const json = JSON.stringify({
        outputs: [
          { enabled: true, pos: { x: 0, y: 0 }, size: { width: 2880, height: 1800 }, scale: 2 },
          { enabled: true, pos: { x: 1440, y: 0 }, size: { width: 1920, height: 1080 }, scale: 1 },
          { enabled: false, pos: { x: 0, y: 0 }, size: { width: 9999, height: 9999 }, scale: 1 },
        ],
      })
      expect(LaptopUinput.parseKscreen(json)).toEqual({ width: 3360, height: 1080 })
      expect(LaptopUinput.parseKscreen(JSON.stringify({ outputs: [] }))).toBeUndefined()
    }),
  )

  it.live("the device script compiles", () =>
    Effect.gen(function* () {
      expect(yield* LaptopVision.exec("python3", ["-c", `import ast,sys; ast.parse(sys.argv[1]); print("ok")`, LaptopUinput.SCRIPT])).toBe("ok\n")
    }),
  )
})
