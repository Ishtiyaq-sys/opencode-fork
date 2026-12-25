import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopAtspi } from "@opencode/core/orchestration/laptop/atspi"
import { LaptopSystem } from "@opencode/core/orchestration/laptop/system"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { Effect, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

/** Writes fake tools into a private `bin` dir that is the whole PATH, and logs each call's arguments. */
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

const calls = (dir: string) => Effect.promise(() => fs.readFile(path.join(dir, "calls.log"), "utf8").catch(() => ""))

const KRUNNER = `echo "([('0_{0e71f211-16f7-42c5-9ede-157e3f87b94b}', 'Notes — Kate', 'kate', 100, 0.8, {'subtext': <'x'>}), ('0_{fcc56f22-824c-4a04-a8c4-2e1786b0e8fa}', 'It\\\\'s a page — Brave', '', 100, 0.8, {})],)"`

describe("Phase 7.1: system control (#1, #2)", () => {
  it.live("parses volume from wpctl, pactl and amixer output", () =>
    Effect.sync(() => {
      expect(LaptopSystem.parseVolume("Volume: 0.63")).toBe(63)
      expect(LaptopSystem.parseVolume("Volume: front-left: 41000 /  63% / -12.0 dB")).toBe(63)
      expect(LaptopSystem.parseVolume("  Mono: Playback 40 [55%] [on]")).toBe(55)
      expect(LaptopSystem.parseVolume("nonsense")).toBeUndefined()
    }),
  )

  it.live("clipboard writes through the Wayland tool and reads it back", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, {
        "wl-copy": `/usr/bin/cat > "${dir.path}/clip"`,
        "wl-paste": `/usr/bin/cat "${dir.path}/clip"`,
      })
      yield* withEnv({ PATH: bin, XDG_SESSION_TYPE: "wayland" }, () =>
        Effect.gen(function* () {
          yield* LaptopSystem.clipboardWrite("hello laptop")
          expect(yield* LaptopSystem.clipboardRead()).toBe("hello laptop")
        }),
      )
    }),
  )

  it.live("a machine with no clipboard tool says so instead of failing silently", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, {})
      yield* withEnv({ PATH: bin, XDG_SESSION_TYPE: "wayland" }, () =>
        Effect.gen(function* () {
          const error = yield* LaptopSystem.clipboardRead().pipe(Effect.flip)
          expect(error.message).toContain("No clipboard tool")
        }),
      )
    }),
  )

  it.live("volume clamps to 0..100 and Wi-Fi and notifications call their tools", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { wpctl: "echo 'Volume: 0.50'", nmcli: "echo enabled", "notify-send": "true" })
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopSystem.volumeSet(250)).toBe(100)
          expect(yield* LaptopSystem.volumeSet(-5)).toBe(0)
          expect(yield* LaptopSystem.volumeGet()).toBe(50)
          expect(yield* LaptopSystem.wifi("off")).toBe("enabled")
          yield* LaptopSystem.notify("Done", "report ready")
        }),
      )
      const log = yield* calls(dir.path)
      expect(log).toContain("wpctl set-volume @DEFAULT_AUDIO_SINK@ 100%")
      expect(log).toContain("wpctl set-volume @DEFAULT_AUDIO_SINK@ 0%")
      expect(log).toContain("nmcli radio wifi off")
      expect(log).toContain("notify-send Done report ready")
    }),
  )

  it.live("launch refuses a command that is not on PATH", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, {})
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          const error = yield* LaptopSystem.launch("no-such-app").pipe(Effect.flip)
          expect(error.message).toContain("not on PATH")
        }),
      )
    }),
  )

  it.live("KDE windows list, focus and snap through KWin; a hostile id never reaches the script", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, {
        gdbus: `case "$*" in *Match*) ${KRUNNER};; *loadScript*) echo "(7,)";; *) echo "()";; esac`,
      })
      yield* withEnv({ PATH: bin, XDG_CURRENT_DESKTOP: "KDE" }, () =>
        Effect.gen(function* () {
          const list = yield* LaptopSystem.windows("")
          expect(list.map((item) => item.title)).toEqual(["Notes — Kate", "It's a page — Brave"])
          yield* LaptopSystem.focus(list[0]!.id)
          yield* LaptopSystem.place(list[0]!.id, "left")
          const bad = yield* LaptopSystem.place('0_{x"}; evil()', "left").pipe(Effect.flip)
          expect(bad.message).toContain("Not a KWin window id")
        }),
      )
      const log = yield* calls(dir.path)
      expect(log).toContain("org.kde.krunner1.Run 0_{0e71f211-16f7-42c5-9ede-157e3f87b94b}")
      expect(log).toContain("org.kde.kwin.Scripting.loadScript")
      expect(log).toContain("/Scripting/Script7 -m org.kde.kwin.Script.run")
      expect(log).toContain("org.kde.kwin.Scripting.unloadScript")
      expect(log).not.toContain("evil")
    }),
  )

  it.live("the KWin script targets one window id and halves the work area for a snap", () =>
    Effect.sync(() => {
      const script = LaptopSystem.placeScript("0e71f211-16f7-42c5-9ede-157e3f87b94b", "right")
      expect(script).toContain('"{0e71f211-16f7-42c5-9ede-157e3f87b94b}"')
      expect(script).toContain("a.x + a.width / 2")
      expect(LaptopSystem.placeScript("0e71f211-16f7-42c5-9ede-157e3f87b94b", { x: 10.4, y: 20, width: 800, height: 600 })).toContain(
        "x: 10, y: 20, width: 800, height: 600",
      )
    }),
  )

  it.live("X11 falls back to wmctrl for list, focus and placement", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { wmctrl: `case "$1" in -l) echo "0x04000007  0 host Terminal";; esac` })
      yield* withEnv({ PATH: bin, XDG_CURRENT_DESKTOP: "GNOME" }, () =>
        Effect.gen(function* () {
          expect(yield* LaptopSystem.windows("term")).toEqual([{ id: "0x04000007", title: "Terminal" }])
          yield* LaptopSystem.focus("0x04000007")
          yield* LaptopSystem.place("0x04000007", { x: 0, y: 0, width: 640, height: 480 })
          yield* LaptopSystem.place("0x04000007", "maximize")
        }),
      )
      const log = yield* calls(dir.path)
      expect(log).toContain("wmctrl -i -a 0x04000007")
      expect(log).toContain("wmctrl -i -r 0x04000007 -e 0,0,0,640,480")
      expect(log).toContain("add,maximized_vert,maximized_horz")
    }),
  )

  it.live("inside a virtual display without its own bus, windows are that display's and the real desktop stays out of reach", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* tools(dir.path, { gdbus: KRUNNER, python3: "echo '[]'", xdotool: `case "$1" in search) echo 12; echo 13;; getwindowname) echo "Untitled - KWrite $2";; esac` })
      yield* withEnv({ PATH: bin, XDG_CURRENT_DESKTOP: "KDE" }, () =>
        Effect.gen(function* () {
          const inside = Effect.provideService(LaptopVision.DisplayEnv, { DISPLAY: ":99", WAYLAND_DISPLAY: undefined, XDG_SESSION_TYPE: "x11" })
          expect((yield* LaptopSystem.windows("").pipe(inside)).map((item) => item.title)).toEqual(["Untitled - KWrite 12", "Untitled - KWrite 13"])
          expect((yield* LaptopSystem.worldState({ includeClipboard: false }).pipe(inside)).windows).toHaveLength(2)
          expect((yield* LaptopAtspi.act([0]).pipe(inside, Effect.flip)).message).toContain("must not be touched")
          expect(yield* calls(dir.path)).not.toMatch(/gdbus|python3/)
          expect((yield* LaptopSystem.windows("")).map((item) => item.title)).toContain("Notes — Kate")
        }),
      )
    }),
  )
})
