import { describe, expect } from "bun:test"
import { chmod, mkdir, writeFile } from "fs/promises"
import path from "path"
import { LaptopOpen } from "@opencode/core/orchestration/laptop/open"
import type { LaptopSystem } from "@opencode/core/orchestration/laptop/system"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { Effect, Layer } from "effect"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)
const editor: LaptopSystem.Window = { id: "1", title: "notes — Kate" }

/** A desktop whose windows change the way `then` says once something is started. */
const desk = (first: ReadonlyArray<LaptopSystem.Window>, then: ReadonlyArray<LaptopSystem.Window>, failed?: string) => {
  const log: Array<string> = []
  let windows = first
  return {
    log,
    desk: {
      windows: () => Effect.sync(() => windows),
      focus: (id: string) => Effect.sync(() => void log.push(`focus ${id}`)),
      start: (command: string, args: ReadonlyArray<string>) =>
        Effect.sync(() => {
          log.push([command, ...args].join(" "))
          windows = then
          return () => failed
        }),
    } satisfies LaptopOpen.Desk,
  }
}
const quick = { waitMs: 60, settleMs: 20 }

describe("opening something and seeing it open", () => {
  it.live("a new window with the folder's name is the proof, and it is brought to the front", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const site = path.join(dir.path, "atlas")
      yield* Effect.promise(() => mkdir(site))
      const fake = desk([editor], [editor, { id: "2", title: "atlas — Dolphin" }])
      const outcome = yield* LaptopOpen.open({ target: site }, { desk: fake.desk, ...quick })
      expect(outcome).toMatchObject({ state: "opened", window: "atlas — Dolphin", target: site })
      expect(fake.log).toEqual([`xdg-open ${site}`, "focus 2"])
    }),
  )

  it.live("a command that ran and showed nothing is reported as not confirmed", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const outcome = yield* LaptopOpen.open({ target: dir.path }, { desk: desk([editor], [editor]).desk, ...quick })
      expect(outcome.state).toBe("unseen")
      expect(LaptopOpen.describe(outcome)).toStartWith("NOT CONFIRMED")
    }),
  )

  it.live("an unrelated title is reported with the doubt, and a program's failure as a failure", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const odd = yield* LaptopOpen.open({ target: dir.path }, { desk: desk([], [{ id: "9", title: "Untitled" }]).desk, ...quick })
      expect(LaptopOpen.describe(odd)).toContain("make sure it is the right one")
      const error = yield* LaptopOpen.open({ target: dir.path }, { desk: desk([], [], "xdg-open ended with 4").desk, ...quick }).pipe(Effect.flip)
      expect(error.message).toBe("Not opened: xdg-open ended with 4")
    }),
  )

  it.live("a page is known by its title, and what would run shows its folder", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const page = path.join(dir.path, "index.html")
      const script = path.join(dir.path, "setup.sh")
      yield* Effect.promise(() => Promise.all([writeFile(page, "<title>The Care Atlas</title>"), writeFile(script, "rm -rf /")]).then(() => chmod(script, 0o755)))
      const opened = yield* LaptopOpen.open({ target: page }, { desk: desk([{ id: "b", title: "News - Brave" }], [{ id: "b", title: "The Care Atlas - Brave" }]).desk, ...quick })
      expect(opened.state).toBe("opened")
      const fake = desk([], [{ id: "1", title: path.basename(dir.path) }])
      const shown = yield* LaptopOpen.open({ target: script }, { desk: fake.desk, ...quick })
      expect(fake.log[0]).toBe(`xdg-open ${dir.path}`)
      expect(shown.note).toContain("would run when opened")
    }),
  )

  it.live("nothing is started for a missing path, a secret, or an address that is no web address", () =>
    Effect.gen(function* () {
      const fake = desk([], [])
      const refuse = (target: string) => LaptopOpen.open({ target }, { desk: fake.desk, ...quick }).pipe(Effect.flip, Effect.map((error: LaptopVision.VisionError) => error.message))
      expect(yield* refuse("/no/such/folder")).toContain("laptop_find")
      expect(yield* refuse("~/.ssh/id_ed25519")).toContain("credentials")
      expect(yield* refuse("javascript:alert(1)")).toContain("Refused")
      expect(fake.log).toEqual([])
    }),
  )

  it.live("an app is found by its everyday name, and an unknown one names what is close", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const entry = (name: string, more = "") => `[Desktop Entry]\nType=Application\nName=${name}\nExec=x\n${more}\n[Desktop Action new]\nName=Other\n`
      yield* Effect.promise(() =>
        Promise.all([
          writeFile(path.join(dir.path, "code.desktop"), entry("Visual Studio Code", "Keywords=vscode;")),
          writeFile(path.join(dir.path, "org.kde.dolphin.desktop"), entry("Dolphin", "GenericName=File Manager")),
          writeFile(path.join(dir.path, "secret.desktop"), entry("Hidden Tool", "NoDisplay=true")),
        ]),
      )
      const installed = LaptopOpen.apps([dir.path])
      const name = (wanted: string) => LaptopOpen.app(wanted, installed)?.name
      expect(["dolphin", "vs code", "file manager", "hidden tool", "spotify"].map(name)).toEqual(["Dolphin", "Visual Studio Code", "Dolphin", undefined, undefined])
      const error = yield* LaptopOpen.open({ app: "studio one" }, { desk: desk([], []).desk, installed, ...quick }).pipe(Effect.flip)
      expect(error.message).toContain("Close: Visual Studio Code")
    }),
  )
})
