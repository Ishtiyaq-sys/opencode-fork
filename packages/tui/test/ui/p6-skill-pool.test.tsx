/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { SkillPoolEntry } from "@opencode/client"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { SkillPoolDialog, formatSkillRow } from "../../src/feature-plugins/system/skill-pool"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const entry: SkillPoolEntry = {
  name: "pdf",
  hash: "3f9a1c00deadbeef",
  source: "/home/me/.config/opencode/skills/pdf",
  state: "library",
  chosen: true,
  importedAt: 0,
  loads: 4,
  passed: 3,
  judged: 4,
  conflicts: ["docx"],
}

test("P6 formatSkillRow shows state, pin, use, success and conflicts, and a sentence in text mode", () => {
  expect(formatSkillRow(entry)).toBe("○ pdf 3f9a1c00 · library · pinned · 4 loads · 75% passed · overlaps with 1")
  expect(formatSkillRow(entry, true)).toBe(
    "pdf version 3f9a1c00 is library and pinned, loaded 4 times, 75% passed, conflicts: docx, from /home/me/.config/opencode/skills/pdf.",
  )
})

test("SkillPoolDialog sends pin and disable for the selected version", async () => {
  await using tmp = await tmpdir()
  const moves: string[] = []
  function Harness() {
    const theme = useThemes().currentTokens()
    const dialog = useDialog()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    queueMicrotask(() =>
      dialog.replace(() => (
        <SkillPoolDialog
          context={context}
          entries={[entry]}
          onMove={(item, move) => moves.push(`${item.name}:${move.kind === "pin" ? "pin" : move.state}`)}
        />
      )),
    )
    return null
  }
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <Keymap.Provider>
            <ThemeProvider mode="dark" source={emptyThemeSource}>
              <ToastProvider>
                <DialogProvider>
                  <Harness />
                </DialogProvider>
              </ToastProvider>
            </ThemeProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 16, kittyKeyboard: true },
  )
  try {
    app.renderer.start()
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Skill pool (1 versions)")
    await app.mockInput.typeText("p")
    await Bun.sleep(20)
    await app.mockInput.typeText("x")
    await Bun.sleep(20)
    await app.renderOnce()
    expect(moves).toEqual(["pdf:pin", "pdf:disabled"])
    expect(app.captureCharFrame()).toContain("pdf 3f9a1c00 set to disabled")
  } finally {
    app.renderer.destroy()
  }
})
