/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { VersionsEntry } from "@opencode/client"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { VersionsDialog, formatVersionRow } from "../../src/feature-plugins/system/versions"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("V16 formatVersionRow marks hv_0000 protected and supports text mode", () => {
  const factory: VersionsEntry = {
    id: "hv_0000",
    parent: null,
    kind: "code",
    what: "Factory",
    why: "base",
    madeBy: "you",
    snapshot: "b3b30005e4",
    scoreBefore: null,
    scoreAfter: 0.72,
    status: "kept",
    timeCreated: 1000,
  }
  expect(formatVersionRow(factory)).toBe("hv_0000 [protected] · code · kept · you · - -> 0.72 · Factory")
  expect(formatVersionRow(factory, "hv_0000", true)).toBe(
    "hv_0000 [protected] (code, kept, by you): Factory, - -> 0.72.",
  )
})

test("VersionsDialog confirms rollback showing unchanged state and calls rollback API", async () => {
  await using tmp = await tmpdir()
  const rolledBack: string[] = []
  const entries: VersionsEntry[] = [
    {
      id: "hv_0002",
      parent: "hv_0000",
      kind: "config",
      what: "Change setting",
      why: "test",
      madeBy: "you",
      snapshot: "abc",
      scoreBefore: 0.7,
      scoreAfter: 0.65,
      status: "rolled_back",
      timeCreated: 2000,
    },
    {
      id: "hv_0000",
      parent: null,
      kind: "code",
      what: "Factory",
      why: "base",
      madeBy: "you",
      snapshot: "b3b30005e4",
      scoreBefore: null,
      scoreAfter: 0.72,
      status: "kept",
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
        <VersionsDialog
          context={context}
          entries={entries}
          onRollback={(versionID) => {
            rolledBack.push(versionID)
            return { id: versionID, ok: true, restored: 10, problems: [] }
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
    { width: 96, height: 18, kittyKeyboard: true },
  )
  try {
    app.renderer.start()
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("hv_0000 [protected]")
    await app.mockInput.pressKey("r")
    await Bun.sleep(20)
    await app.renderOnce()
    const confirmFrame = app.captureCharFrame()
    expect(confirmFrame).toContain("Confirm rollback to hv_0002")
    expect(confirmFrame).toContain("sessions, memory, and chain folders")
    await app.mockInput.pressEnter()
    await Bun.sleep(20)
    await app.renderOnce()
    expect(rolledBack).toEqual(["hv_0002"])
    expect(app.captureCharFrame().replace(/\s+/g, " ")).toContain("opencode service restart")
  } finally {
    app.renderer.destroy()
  }
})
