/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { ChangeEntry } from "@opencode/client"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { ChangeDrawerDialog, formatChangeRow } from "../../src/feature-plugins/system/change-drawer"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("U10 formatChangeRow formats normal and accessible text mode", () => {
  const entry: ChangeEntry = {
    id: "chg_1",
    sessionID: "ses_1",
    callID: "c1",
    tool: "edit",
    directory: "/repo",
    paths: ["src/a.ts"],
    timeCreated: 1000,
  }
  expect(formatChangeRow(entry)).toBe("↺ edit · src/a.ts")
  expect(formatChangeRow(entry, true)).toBe("edit changed src/a.ts (chg_1).")
})

test("ChangeDrawerDialog renders changes and invokes undo on u", async () => {
  await using tmp = await tmpdir()
  const undone: string[] = []
  const entries: ChangeEntry[] = [
    {
      id: "chg_1",
      sessionID: "ses_1",
      callID: "c1",
      tool: "edit",
      directory: "/repo",
      paths: ["src/a.ts"],
      timeCreated: 1000,
    },
  ]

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
        <ChangeDrawerDialog
          context={context}
          sessionID="ses_1"
          entries={entries}
          onUndo={(entry) => {
            undone.push(entry.id)
            return { restored: [...entry.paths], skipped: [] }
          }}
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
    { width: 80, height: 14, kittyKeyboard: true },
  )
  try {
    app.renderer.start()
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Change Drawer (1)")
    expect(app.captureCharFrame()).toContain("↺ edit · src/a.ts")
    await app.mockInput.pressKey("u")
    await Bun.sleep(20)
    await app.renderOnce()
    expect(undone).toEqual(["chg_1"])
    expect(app.captureCharFrame()).toContain("Restored 1, skipped 0")
  } finally {
    app.renderer.destroy()
  }
})
