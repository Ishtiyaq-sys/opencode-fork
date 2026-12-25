/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { PacksEntry } from "@opencode/client"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { PackPickerDialog, formatPackRow } from "../../src/feature-plugins/system/pack-picker"
import { DialogProvider, useDialog } from "../../src/ui/dialog"
import { ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("I13 formatPackRow formats normal and accessible text mode", () => {
  const pack: PacksEntry = {
    name: "developer",
    description: "Code review and git skills",
    skills: [
      { name: "git-commit", standing: "active" },
      { name: "test-audit", standing: "library" },
    ],
    mcp: ["github"],
    ready: false,
  }
  expect(formatPackRow(pack)).toBe("○ developer · 1/2 active · 1 MCP")
  expect(formatPackRow(pack, true)).toBe("developer: Code review and git skills (1/2 active, 1 MCP).")
})

test("PackPickerDialog lists packs and applies selected pack on Enter", async () => {
  await using tmp = await tmpdir()
  const applied: string[] = []
  const packs: PacksEntry[] = [
    {
      name: "developer",
      description: "Code review and git skills",
      skills: [{ name: "git-commit", standing: "library" }],
      mcp: ["github"],
      ready: false,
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
        <PackPickerDialog
          context={context}
          packs={packs}
          onApply={(name) => {
            applied.push(name)
            return { name, activated: ["git-commit"], alreadyActive: [], held: [], missing: [] }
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
    expect(app.captureCharFrame()).toContain("Workload Packs (1)")
    await app.mockInput.pressEnter()
    await Bun.sleep(20)
    await app.renderOnce()
    expect(applied).toEqual(["developer"])
    expect(app.captureCharFrame()).toContain("Applied developer: +1 active, 0 held, 0 missing")
  } finally {
    app.renderer.destroy()
  }
})
