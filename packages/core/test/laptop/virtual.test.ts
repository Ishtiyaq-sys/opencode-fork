import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopInput } from "@opencode/core/orchestration/laptop/input"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { LaptopVirtual } from "@opencode/core/orchestration/laptop/virtual"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Duration, Effect, Layer, Schedule, Scope } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.empty)

const fixtures = (dir: string, scripts: Record<string, string>) =>
  Effect.promise(async () => {
    const bin = path.join(dir, "bin")
    await fs.mkdir(bin, { recursive: true })
    await Promise.all(
      Object.entries(scripts).map(([name, body]) =>
        fs.writeFile(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 }),
      ),
    )
    return bin
  })
const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf8").catch(() => ""))
/** Polls until a condition holds (a signalled process needs a moment to exit), failing the test after ~3 s. */
const until = (condition: () => Promise<boolean> | boolean) =>
  Effect.tryPromise(async () => {
    if (!(await condition())) throw new Error("not yet")
  }).pipe(Effect.retry({ schedule: Schedule.spaced(Duration.millis(25)), times: 120 }), Effect.orDie)
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe("Phase 7.5: the virtual desktop (#11)", () => {
  it.live("a display's variables reach every command the laptop tools run", () =>
    Effect.gen(function* () {
      const out = yield* LaptopVision.exec("sh", ["-c", 'echo "$DISPLAY|${WAYLAND_DISPLAY-unset}"']).pipe(
        Effect.provideService(LaptopVision.DisplayEnv, { DISPLAY: ":77", WAYLAND_DISPLAY: undefined }),
      )
      expect(out.trim()).toBe(":77|unset")
      const real = yield* LaptopVision.exec("sh", ["-c", 'echo "${DISPLAY-unset}"']).pipe(
        Effect.provideService(LaptopVision.DisplayEnv, {}),
      )
      expect(real.trim()).toBe(process.env.DISPLAY ?? "unset")
    }),
  )

  it.live("Xvfb is started on a free display number and stopped with its scope", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, {
        Xvfb: `echo $$ > "${dir.path}/xvfb.pid"; echo "$@" > "${dir.path}/xvfb.args"; echo 99 >&3; exec /usr/bin/sleep 30`,
      })
      yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_RUNTIME_DIR: dir.path }, () =>
        Effect.gen(function* () {
          const scope = yield* Scope.make()
          const display = yield* LaptopVirtual.start({ backend: "xvfb", size: "800x600" }).pipe(Scope.provide(scope))
          expect(display.env).toEqual({ DISPLAY: ":99", WAYLAND_DISPLAY: undefined, XDG_SESSION_TYPE: "x11" })
          expect(yield* read(path.join(dir.path, "xvfb.args"))).toContain("-screen 0 800x600x24")
          const pid = Number((yield* read(path.join(dir.path, "xvfb.pid"))).trim())
          expect(alive(pid)).toBe(true)
          yield* Scope.close(scope, { _tag: "Success", value: undefined } as never)
          yield* until(() => !alive(pid))
        }),
      )
    }),
  )

  it.live("nested KWin serves a Wayland socket in an isolated XDG child dir, scrubs secrets, and cleans up on exit", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, {
        kwin_wayland: `socket=""; while [ $# -gt 0 ]; do [ "$1" = "--socket" ] && socket="$2"; shift; done; : > "$XDG_RUNTIME_DIR/$socket"; : > "$XDG_RUNTIME_DIR/$socket.lock"; echo $$ > "${dir.path}/kwin.pid"; exec /usr/bin/sleep 30`,
        qtapp: `echo $$ > "${dir.path}/qtapp.pid"; echo "$OPENAI_API_KEY|$XDG_CONFIG_HOME" > "${dir.path}/qtapp.env"; exec /usr/bin/sleep 30`,
      })
      yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_RUNTIME_DIR: dir.path, OPENAI_API_KEY: "sk-secret-must-be-scrubbed" }, () =>
        Effect.gen(function* () {
          const scope = yield* Scope.make()
          const display = yield* LaptopVirtual.start({ backend: "kwin" }).pipe(Scope.provide(scope))
          const socketName = display.env.WAYLAND_DISPLAY!
          const wsRuntime = display.env.XDG_RUNTIME_DIR!
          expect(socketName).toStartWith("opencode-virtual-")
          expect(wsRuntime).toStartWith(dir.path)
          expect(wsRuntime).not.toBe(dir.path)
          expect(display.env.XDG_CONFIG_HOME).toStartWith(wsRuntime)
          expect(display.env.XDG_DATA_HOME).toStartWith(wsRuntime)
          expect(display.env.DISPLAY).toBeUndefined()
          const appPid = yield* LaptopVirtual.launchIn(display, "qtapp")
          expect(appPid).toBeGreaterThan(0)
          yield* until(async () => (await read(path.join(dir.path, "qtapp.env")).pipe(Effect.runPromise)).trim() !== "")
          const appEnv = (yield* read(path.join(dir.path, "qtapp.env"))).trim()
          expect(appEnv).toBe(`|${display.env.XDG_CONFIG_HOME}`)
          const kwinPid = Number((yield* read(path.join(dir.path, "kwin.pid"))).trim())
          expect(alive(kwinPid)).toBe(true)
          expect(alive(appPid)).toBe(true)
          yield* Scope.close(scope, { _tag: "Success", value: undefined } as never)
          yield* until(() => !alive(kwinPid) && !alive(appPid))
          expect(yield* Effect.promise(() => Bun.file(path.join(wsRuntime, socketName)).exists())).toBe(false)
          expect(yield* Effect.promise(() => Bun.file(path.join(wsRuntime, `${socketName}.lock`)).exists())).toBe(false)
          expect(yield* Effect.promise(() => fs.stat(wsRuntime).then(() => true, () => false))).toBe(false)
        }),
      )

      const crashing = yield* fixtures(path.join(dir.path, "crash"), {
        kwin_wayland: `echo "missing egl backend" >&2; exit 2`,
      })
      yield* withEnv({ PATH: `${crashing}:/usr/bin`, XDG_RUNTIME_DIR: dir.path }, () =>
        Effect.gen(function* () {
          const error = yield* LaptopVirtual.start({ backend: "kwin" }).pipe(Effect.flip, Effect.scoped)
          expect(error.message).toContain("exited 2")
          expect(error.message).toContain("missing egl backend")
        }),
      )
    }),
  )

  it.live("no backend gives a reason, and a broken Xvfb fails instead of hanging", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const none = yield* fixtures(dir.path, {})
      yield* withEnv({ PATH: none }, () =>
        Effect.gen(function* () {
          expect(LaptopVirtual.available()).toEqual([])
          expect((yield* LaptopVirtual.start().pipe(Effect.flip, Effect.scoped)).message).toContain("install Xvfb")
        }),
      )
      const broken = yield* fixtures(path.join(dir.path, "b"), { Xvfb: "exit 1" })
      yield* withEnv({ PATH: `${broken}:/usr/bin` }, () =>
        Effect.gen(function* () {
          expect((yield* LaptopVirtual.start({ backend: "xvfb" }).pipe(Effect.flip, Effect.scoped)).message).toContain("exited 1")
        }),
      )
    }),
  )

  it.live("input in a virtual X display uses xdotool even on a Wayland host", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, { xdotool: `echo "DISPLAY=$DISPLAY $@" >> "${dir.path}/x.log"` })
      yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1" }, () =>
        LaptopInput.perform({ kind: "click", x: 5, y: 6 }).pipe(
          Effect.provideService(LaptopVision.DisplayEnv, { DISPLAY: ":99", WAYLAND_DISPLAY: undefined, XDG_SESSION_TYPE: "x11" }),
        ),
      )
      expect(yield* read(path.join(dir.path, "x.log"))).toBe("DISPLAY=:99 mousemove 5 6 click 1\n")
    }),
  )

  it.live("capture in a virtual X display reads its root window, not spectacle (live Xvfb regression)", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, {
        spectacle: `echo spectacle >> "${dir.path}/x.log"`,
        import: `echo "DISPLAY=$DISPLAY $@" >> "${dir.path}/x.log"`,
      })
      yield* withEnv({ PATH: bin }, () =>
        LaptopVision.capture("/s.png").pipe(
          Effect.provideService(LaptopVision.DisplayEnv, { DISPLAY: ":99", WAYLAND_DISPLAY: undefined, XDG_SESSION_TYPE: "x11" }),
        ),
      )
      expect(yield* read(path.join(dir.path, "x.log"))).toBe("DISPLAY=:99 -window root /s.png\n")
    }),
  )

  it.live("the tool starts a hidden display, acts inside it, launches an app there, and stops everything", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, {
        Xvfb: `echo 42 >&3; exec /usr/bin/sleep 30`,
        xdotool: `echo "DISPLAY=$DISPLAY $@" >> "${dir.path}/x.log"`,
        editor: `echo $$ > "${dir.path}/app.pid"; echo "$DISPLAY" > "${dir.path}/app.display"; exec /usr/bin/sleep 30`,
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        return h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      const call = (id: string, name: string, input: unknown) =>
        withEnv({ PATH: `${bin}:/usr/bin`, XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1" }, () =>
          executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make(`msg_${id}`),
            call: { type: "tool-call", id, name, input },
            // The fake app lives in a temp folder a real sandbox hides; test/laptop/sandbox.test.ts covers confinement.
          }).pipe(Effect.provideService(LaptopSandbox.Enforce, false)),
        )
      expect((yield* call("start", "laptop_virtual", { action: "start", backend: "xvfb" })).status).toBe("completed")
      expect((yield* call("click", "laptop_input", { action: "click", x: 9, y: 8 })).status).toBe("completed")
      // The window list is read around an action, from the hidden display as well.
      const log = (yield* read(path.join(dir.path, "x.log"))).trim().split("\n")
      expect(log.filter((line) => !line.includes(" search "))).toEqual(["DISPLAY=:42 mousemove 9 8 click 1"])
      expect(log.every((line) => line.startsWith("DISPLAY=:42 "))).toBe(true)
      expect((yield* call("launch", "laptop_virtual", { action: "launch", command: "editor" })).status).toBe("completed")
      yield* until(async () => (await read(path.join(dir.path, "app.display")).pipe(Effect.runPromise)).trim() === ":42")
      const pid = Number((yield* read(path.join(dir.path, "app.pid"))).trim())
      expect(alive(pid)).toBe(true)
      expect((yield* call("stop", "laptop_virtual", { action: "stop" })).status).toBe("completed")
      yield* until(() => !alive(pid))
      expect(JSON.stringify(yield* call("status", "laptop_virtual", { action: "status" }))).toContain("none running")
    }),
  )
})
