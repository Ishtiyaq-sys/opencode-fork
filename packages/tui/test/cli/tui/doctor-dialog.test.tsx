/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { Doctor } from "../../../src/util/doctor-checks"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { onCleanup } from "solid-js"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import { DoctorDialog } from "../../../src/feature-plugins/system/doctor"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("DoctorDialog lists health checks and asks for approval before running any fix", async () => {
  const checks: Doctor.DoctorCheck[] = [
    {
      id: "mcp",
      title: "MCP servers",
      status: "fail",
      detail: "homeassistant (needs_auth)",
      fixLabel: "Open /mcps to sign in or reconnect",
      fixCommand: "/mcps",
    },
    { id: "server", title: "Background server", status: "ok", detail: "Server reachable" },
  ]
  const approved: string[] = []

  function Harness() {
    onCleanup(Keymap.use().mode.push("modal"))
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return <DoctorDialog context={context} checks={checks} onApproveFix={(check) => approved.push(check.id)} />
  }

  await using tmp = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig()}>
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
    { width: 96, height: 24, kittyKeyboard: true },
  )
  app.renderer.start()

  try {
    await app.waitForFrame((frame) => frame.includes("[✗] MCP servers") && frame.includes("[✓] Background server"))
    expect(approved).toEqual([])

    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => frame.includes("Approve fix for MCP servers?") && frame.includes("Run fix [y]"))
    const lines = app.captureCharFrame().split("\n")
    const row = lines.findIndex((line) => line.includes("Run fix [y]"))
    await app.mockMouse.click(lines[row]!.indexOf("Run fix [y]") + 2, row)
    await app.waitFor(() => approved.length === 1)
    expect(approved).toEqual(["mcp"])
  } finally {
    app.renderer.destroy()
  }
})
