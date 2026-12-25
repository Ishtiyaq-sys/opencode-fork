import { describe, expect } from "bun:test"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "path"
import { LaptopDoctor } from "@opencode/core/orchestration/laptop/doctor"
import { LaptopKwin } from "@opencode/core/orchestration/laptop/kwin"
import { LaptopUinput } from "@opencode/core/orchestration/laptop/uinput"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { Duration, Effect, Layer, Option } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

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

describe("Phase 0 B5: uinput setup helper", () => {
  it.live("reports exact modprobe, udev and group commands when module and /dev/uinput are missing", () =>
    Effect.sync(() => {
      const diag = LaptopUinput.diagnose({
        env: {},
        deviceExists: () => false,
        deviceWritable: () => false,
        moduleLoaded: () => false,
        hasPython: () => true,
      })
      expect(diag.ok).toBe(false)
      expect(diag.status).toBe("missing_device")
      expect(diag.fixCommands.some((cmd) => cmd.includes("modprobe uinput"))).toBe(true)
      expect(diag.fixCommands.some((cmd) => cmd.includes("99-uinput.rules"))).toBe(true)
      expect(diag.fixCommands.some((cmd) => cmd.includes("usermod -aG input"))).toBe(true)
    }),
  )

  it.live("reports udev/permission commands without modprobe when /dev/uinput exists but is not writable", () =>
    Effect.sync(() => {
      const diag = LaptopUinput.diagnose({
        env: {},
        deviceExists: () => true,
        deviceWritable: () => false,
        moduleLoaded: () => true,
        hasPython: () => true,
      })
      expect(diag.ok).toBe(false)
      expect(diag.status).toBe("no_permission")
      expect(diag.fixCommands.some((cmd) => cmd.includes("modprobe"))).toBe(false)
      expect(diag.fixCommands.some((cmd) => cmd.includes("99-uinput.rules"))).toBe(true)
    }),
  )

  it.live("reports disabled when OPENCODE_LAPTOP_UINPUT=0 and ready when writable with python3", () =>
    Effect.sync(() => {
      const disabled = LaptopUinput.diagnose({
        env: { OPENCODE_LAPTOP_UINPUT: "0" },
        deviceExists: () => true,
        deviceWritable: () => true,
        moduleLoaded: () => true,
        hasPython: () => true,
      })
      expect(disabled.status).toBe("disabled")
      expect(disabled.fixCommands).toEqual(["unset OPENCODE_LAPTOP_UINPUT"])

      const ready = LaptopUinput.diagnose({
        env: {},
        deviceExists: () => true,
        deviceWritable: () => true,
        moduleLoaded: () => true,
        hasPython: () => true,
      })
      expect(ready.ok).toBe(true)
      expect(ready.status).toBe("ready")
      expect(ready.fixCommands).toEqual([])
    }),
  )
})

describe("Phase 0 C1: KWin ScreenShot2 capture and fallback", () => {
  it.live("uses ScreenShot2 on Wayland for workspace and window modes and parses metadata", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const logFile = path.join(dir.path, "py.log")
      const outFile = path.join(dir.path, "frame.png")
      const bin = yield* fixtures(dir.path, {
        python3: `echo "$3|$4|$5" >> "${logFile}"; echo '{"width":1280,"height":800,"scale":1,"format":16,"method":"'"$3"'"}'`,
        spectacle: `echo "spectacle" >> "${logFile}"`,
      })
      yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1" }, () =>
        Effect.gen(function* () {
          const ws = yield* LaptopKwin.screenshot(outFile)
          expect(ws).toEqual({ file: outFile, width: 1280, height: 800, scale: 1, format: 16, method: "CaptureWorkspace" })
          const win = yield* LaptopKwin.screenshot(outFile, { mode: "window" })
          expect(win.method).toBe("CaptureActiveWindow")
          const cap = yield* LaptopVision.capture(outFile, { mode: "screen" })
          expect(cap).toBe(outFile)
        }),
      )
      const log = yield* Effect.promise(() => fs.readFile(logFile, "utf8"))
      expect(log).not.toContain("spectacle")
      expect(log).toContain(`CaptureWorkspace|${outFile}|0`)
      expect(log).toContain(`CaptureActiveWindow|${outFile}|0`)
    }),
  )

  it.live("falls back to spectacle when ScreenShot2 fails on Wayland", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const logFile = path.join(dir.path, "fallback.log")
      const outFile = path.join(dir.path, "frame.png")
      const bin = yield* fixtures(dir.path, {
        python3: `echo "NotAuthorized" >&2; exit 1`,
        spectacle: `echo "spectacle $@" >> "${logFile}"`,
      })
      yield* withEnv({ PATH: `${bin}:/usr/bin`, XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1" }, () =>
        LaptopVision.capture(outFile, { mode: "window" }),
      )
      const log = yield* Effect.promise(() => fs.readFile(logFile, "utf8"))
      expect(log.trim()).toBe(`spectacle -b -n -a -o ${outFile}`)
    }),
  )

  it.live("a grabber that never gives a picture is ended, and so is one whose caller stopped waiting", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const pids = path.join(dir.path, "pids")
      const bin = yield* fixtures(dir.path, { spectacle: `echo $$ >> "${pids}"; exec sleep 60` })
      const alive = Effect.promise(async () => {
        await Bun.sleep(100)
        return (await fs.readFile(pids, "utf8")).trim().split("\n").filter((pid) => existsSync(`/proc/${pid}`) || process.platform !== "linux")
      })
      const stuck = (limit: Duration.Duration) =>
        withEnv({ PATH: `${bin}:/usr/bin:/bin` }, () => LaptopVision.capture(path.join(dir.path, "x.png"), { skipKwin: true, limit }).pipe(Effect.flip, Effect.timeoutOption("400 millis")))
      expect(Option.getOrThrow(yield* stuck(Duration.millis(200))).message).toContain("spectacle gave no picture")
      expect(yield* alive).toEqual([])
      expect(Option.isNone(yield* stuck(Duration.seconds(50)))).toBe(true)
      expect(yield* alive).toEqual([])
    }),
  )

  it.live("captureForModel keeps the full frame and writes a downscaled copy", () =>
    Effect.gen(function* () {
      if (!LaptopVision.which("convert") && !LaptopVision.which("magick")) return
      const dir = yield* tmpdirScoped()
      const fullFile = path.join(dir.path, "full.png")
      const modelFile = path.join(dir.path, "model.png")
      const cmd = LaptopVision.which("magick") ? "magick" : "convert"
      yield* LaptopVision.exec(cmd, ["-size", "1600x800", "xc:navy", fullFile])
      const bin = yield* fixtures(dir.path, {
        spectacle: `cp "${fullFile}" "$5"`,
      })
      const targetFull = path.join(dir.path, "captured-full.png")
      const result = yield* withEnv({ PATH: `${bin}:${process.env.PATH ?? ""}`, XDG_SESSION_TYPE: "wayland" }, () =>
        LaptopVision.captureForModel(targetFull, modelFile, { skipKwin: true, maxEdge: 800 }),
      )
      expect(result.full).toBe(targetFull)
      expect(result.model).toBe(modelFile)
      expect(result.width).toBe(1600)
      expect(result.height).toBe(800)
      expect(result.scale).toBe(2)
      const modelSize = yield* LaptopVision.imageSize(modelFile)
      expect(modelSize).toEqual({ width: 800, height: 400 })
    }),
  )
})

describe("Phase 0 J6: laptop doctor", () => {
  it.live("reports every dependency, missing input drivers and missing /dev/kvm with exact owner fix commands", () =>
    Effect.gen(function* () {
      const present = new Set(["kwin_wayland", "dbus-daemon", "spectacle", "grim", "bwrap", "python3", "busctl", "id"])
      const report = yield* LaptopDoctor.run({
        settings: { voice: { wakeWord: "hey laptop" } },
        probe: {
          env: { XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1", XDG_RUNTIME_DIR: "/run/user/1000" },
          which: (name) => (present.has(name) ? `/usr/bin/${name}` : undefined),
          exists: () => false,
          access: () => false,
          readText: (target) => (target === "/proc/cpuinfo" ? "flags : fpu vmx sse" : undefined),
          uinput: () =>
            LaptopUinput.diagnose({
              env: {},
              deviceExists: () => false,
              deviceWritable: () => false,
              moduleLoaded: () => false,
              hasPython: () => true,
            }),
          screenShot2: () => Effect.succeed({ available: true, version: 5 }),
          exec: (command, args) => {
            if (command === "kwin_wayland" && args[0] === "--version") return Effect.succeed("kwin 6.8.4")
            if (command === "busctl") return Effect.succeed("org.freedesktop.portal.RemoteDesktop interface")
            if (command === "python3") return Effect.succeed("ok")
            if (command === "id") return Effect.succeed("user wheel")
            return Effect.fail(new LaptopVision.VisionError({ message: `unexpected ${command}` }))
          },
        },
      })

      const byId = new Map(report.checks.map((row) => [row.id, row]))
      expect(byId.get("kwin-version")?.status).toBe("ok")
      expect(byId.get("driver-uinput")?.status).toBe("fail")
      expect(byId.get("driver-uinput")?.fix).toContain("modprobe uinput")
      expect(byId.get("driver-ydotool")?.status).toBe("warn")
      expect(byId.get("driver-ydotool")?.fix).toContain("ydotool")
      expect(byId.get("dev-kvm")?.status).toBe("warn")
      expect(byId.get("dev-kvm")?.fix).toContain("modprobe kvm_intel")
      expect(byId.get("capture-screenshot2")?.status).toBe("ok")
      expect(byId.get("atspi")?.status).toBe("ok")
      expect(byId.get("bwrap")?.status).toBe("ok")
      expect(byId.get("groups")?.fix).toContain("usermod -aG input,kvm")
      // B3: one row per target, from the input layer's own probe. Without libei the nested desktop has no pointer driver,
      // and the real-seat drivers are refused there with the reason, never offered as a fallback.
      expect(byId.get("input-real")).toBeDefined()
      expect(byId.get("input-nested")?.status).toBe("warn")
      expect(byId.get("input-nested")?.detail).toContain("no driver can move the pointer here")
      expect(byId.get("input-nested")?.detail).toContain("uinput: uinput drives the real seat, never the agent's nested desktop")
      expect(byId.get("input-nested")?.detail).not.toContain("usable: uinput")

      const table = LaptopDoctor.formatTable(report)
      expect(table).toContain("| Check | Category | Status | Detail | Fix |")
      expect(table).toContain("Input driver: uinput (real)")
      expect(table).toContain("Device: /dev/kvm & QEMU")
    }),
  )

  it.live("probeNested runs the nested launch check and reports failures clearly", () =>
    Effect.gen(function* () {
      const report = yield* LaptopDoctor.run({
        probeNested: true,
        probe: {
          env: { XDG_SESSION_TYPE: "wayland", XDG_RUNTIME_DIR: "/run/user/1000" },
          which: (name) => (name === "kwin_wayland" ? "/usr/bin/kwin_wayland" : undefined),
          exists: () => false,
          access: () => false,
          readText: () => "",
          uinput: () => LaptopUinput.diagnose({ env: { OPENCODE_LAPTOP_UINPUT: "0" } }),
          screenShot2: () => Effect.succeed({ available: false, reason: "no python3" }),
          nestedLaunch: () => Effect.succeed({ ok: true, detail: "launched nested KWin socket=opencode-virtual-1" }),
          exec: (command) =>
            command === "kwin_wayland"
              ? Effect.succeed("kwin 6.8.4")
              : Effect.fail(new LaptopVision.VisionError({ message: "unavailable" })),
        },
      })
      const nested = report.checks.find((row) => row.id === "nested-kwin")
      expect(nested?.status).toBe("ok")
      expect(nested?.detail).toContain("opencode-virtual-1")
    }),
  )
})
