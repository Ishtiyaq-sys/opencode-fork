import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { LaptopDesk } from "../../src/orchestration/laptop/desk"

const window = (id: string, app: string, title: string, rest: Partial<LaptopDesk.Window> = {}): LaptopDesk.Window => ({ id, app, title, active: false, x: 0, y: 0, width: 800, height: 600, ...rest })
const terminal = window("t", "org.kde.konsole", "~ : fish", { active: true })
const notes = window("n", "org.kde.kwrite", "notes.txt — KWrite")
const desk = (before: ReadonlyArray<LaptopDesk.Window>, after: ReadonlyArray<LaptopDesk.Window>) => ({ read: (activate?: string) => Effect.succeed(activate ? after : before) })
const aim = (input: LaptopDesk.Input, before: ReadonlyArray<LaptopDesk.Window>, after: ReadonlyArray<LaptopDesk.Window> = before) =>
  Effect.runPromise(LaptopDesk.aim(input, desk(before, after)).pipe(Effect.map((item) => item.id), Effect.catch((error) => Effect.succeed(error.message))))
const raised = [{ ...terminal, active: false }, { ...notes, active: true }]

describe("input on the person's own desktop", () => {
  test("goes to the named window once it is in front, also when the person has just answered in the terminal", async () => {
    expect(await aim({ action: "type", text: "hi", window: "notes" }, [notes, terminal], raised)).toBe("n")
    expect(await aim({ action: "click", x: 10, y: 10, window: "notes" }, [notes, terminal], raised)).toBe("n")
  })

  test("is not sent when the window does not come to the front, is gone, or something else lies under the point", async () => {
    expect(await aim({ action: "type", text: "hi", window: "notes" }, [notes, terminal])).toContain("did not come to the front")
    expect(await aim({ action: "type", text: "hi", window: "notes" }, [notes, terminal], [terminal])).toContain("is gone")
    const covered = [{ ...notes, active: true }, window("p", "org.kde.dialog", "Popup", { width: 100, height: 100 })]
    expect(await aim({ action: "click", x: 10, y: 10, window: "notes" }, covered)).toContain("not in")
    expect(await aim({ action: "drag", x: 200, y: 200, toX: 10, toY: 10, window: "notes" }, covered)).toContain("not in")
    expect(await aim({ action: "type", text: "x", x: 900, y: 10, window: "notes" }, covered)).toContain("not in")
  })

  test("terminals, OpenCode, editors, launchers and password prompts are never a target", async () => {
    for (const [app, title] of [
      ["org.kde.konsole", "work"],
      ["foot", "work"],
      ["brave-browser", "Session - OpenCode"],
      ["ai.opencode.desktop", "Home"],
      ["code", "main.ts"],
      ["jetbrains-idea", "main"],
      ["org.kde.krunner", "KRunner"],
      ["org.kde.polkit-kde-authentication-agent-1", "Authentication Required"],
      ["org.keepassxc.KeePassXC", "Passwords"],
    ] as const)
      expect(await aim({ action: "type", text: "ls\n", window: title }, [window("x", app, title, { active: true })])).toContain("Refused")
    for (const app of ["com.brave.Browser", "org.kde.dolphin", "libreoffice-writer", "football-manager", "org.kde.kcalc", "encoder"]) expect(LaptopDesk.barred({ app, title: "x" })).toBeUndefined()
  })

  test("needs one window by name, and no desktop-wide shortcut or held key", async () => {
    expect(LaptopDesk.refusal({ action: "type", text: "x" })).toContain("name the window")
    expect(LaptopDesk.refusal({ action: "key_down", keys: "ctrl", window: "notes" })).toContain("Holding")
    for (const keys of ["meta", "Meta+D", "alt+F2", "alt+space", "alt+tab", "ctrl+alt+t", "F4", "Super + L"]) expect(LaptopDesk.refusal({ action: "hotkey", keys, window: "notes" })).toContain("whole desktop")
    for (const keys of ["ctrl+s", "shift+tab", "Return", "ctrl+shift+t", "F5"]) expect(LaptopDesk.refusal({ action: "hotkey", keys, window: "notes" })).toBeUndefined()
    expect(await aim({ action: "type", text: "x", window: "notes" }, [notes, { ...notes, id: "m", title: "notes.txt (2)" }])).toContain("2 windows")
    expect(await aim({ action: "type", text: "x", window: "gimp" }, [notes])).toContain("No open window")
  })
})
