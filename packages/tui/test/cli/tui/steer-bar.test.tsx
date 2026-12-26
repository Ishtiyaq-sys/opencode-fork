/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onCleanup } from "solid-js"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import {
  SteerDialog,
  parseSteerCommand,
  resolveSteerTarget,
  type AgentPaneSummary,
} from "../../../src/feature-plugins/system/steer-bar"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("parseSteerCommand and resolveSteerTarget route @worker messages accurately", () => {
  expect(parseSteerCommand("@worker use zod for validation")).toEqual({
    target: "worker",
    message: "use zod for validation",
  })
  expect(parseSteerCommand("missing at sign")).toBeUndefined()
  expect(parseSteerCommand("@worker")).toBeUndefined()

  const panes = [
    { sessionID: "ses_root", name: "lead" },
    { sessionID: "ses_w1", name: "worker-api" },
  ]
  expect(resolveSteerTarget("worker", panes)?.sessionID).toBe("ses_w1")
  expect(resolveSteerTarget("ses_root", panes)?.sessionID).toBe("ses_root")
  expect(resolveSteerTarget("unknown", panes)).toBeUndefined()
})

test("SteerDialog shows two agents side-by-side and delivers a steer message to the chosen agent", async () => {
  const panes: AgentPaneSummary[] = [
    { sessionID: "ses_1", name: "lead", role: "lead", state: "working", lines: ["Planning endpoints"] },
    { sessionID: "ses_2", name: "worker", role: "builder", state: "working", lines: ["Editing parser.ts"] },
  ]
  const sent: { sessionID: string; text: string }[] = []

  function Harness() {
    onCleanup(Keymap.use().mode.push("modal"))
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return (
      <SteerDialog
        context={context}
        panes={panes}
        onDeliver={(sessionID, text) => {
          sent.push({ sessionID, text })
        }}
      />
    )
  }

  await using tmp = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state: tmp.path, worktree: tmp.path }}>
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
    { width: 96, height: 16, kittyKeyboard: true },
  )
  app.renderer.start()

  try {
    await app.waitForFrame((frame) => frame.includes("Planning endpoints") && frame.includes("Editing parser.ts"))
    const frame = app.captureCharFrame()
    expect(frame).toContain("Steer @lead [s]")
    expect(frame).toContain("Steer @worker [s]")

    const lines = frame.split("\n")
    const row = lines.findIndex((line) => line.includes("Steer @worker [s]"))
    await app.mockMouse.click(lines[row]!.indexOf("Steer @worker [s]") + 2, row)
    await app.waitForFrame((f) => f.includes("Steer @worker"))
    await app.mockInput.typeText("use zod")
    app.mockInput.pressEnter()

    await app.waitFor(() => sent.length === 1)
    expect(sent).toEqual([{ sessionID: "ses_2", text: "use zod" }])
  } finally {
    app.renderer.destroy()
  }
})

test("SteerDialog says what appears there and when while no agent works", async () => {
  function Harness() {
    onCleanup(Keymap.use().mode.push("modal"))
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return <SteerDialog context={context} panes={[]} />
  }
  await using tmp = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state: tmp.path, worktree: tmp.path }}>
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
  app.renderer.start()
  try {
    await app.waitForFrame(
      (frame) => frame.includes("No agent is working in this session") && frame.includes("Close [x]"),
    )
  } finally {
    app.renderer.destroy()
  }
})
