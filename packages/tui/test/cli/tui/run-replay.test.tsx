/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import { RunReplayDialog, computeRepoHeatMap, type ReplayStep } from "../../../src/feature-plugins/system/run-replay"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("computeRepoHeatMap marks edited files bright and read-only files dim, ordered by edits", () => {
  const heat = computeRepoHeatMap([
    { path: "src/readme.md", kind: "read" },
    { path: "src/auth.ts", kind: "read" },
    { path: "src/auth.ts", kind: "edit" },
    { path: "src/auth.ts", kind: "edit" },
  ])
  expect(heat).toEqual([
    { path: "src/auth.ts", reads: 1, edits: 2, temperature: "edited" },
    { path: "src/readme.md", reads: 1, edits: 0, temperature: "read" },
  ])
})

test("RunReplayDialog renders split live code view, repo heat map, speed toggle and exports .cast", async () => {
  const steps: ReplayStep[] = [
    {
      offsetMs: 0,
      runID: "run_1",
      nodeID: "scout-1",
      role: "scout",
      state: "working",
      summary: "Inspected src/router.ts",
      file: "src/router.ts",
      line: 14,
      kind: "read",
    },
    {
      offsetMs: 800,
      runID: "run_1",
      nodeID: "builder-1",
      role: "builder",
      state: "working",
      summary: "Patched src/auth.ts",
      file: "src/auth.ts",
      line: 42,
      kind: "edit",
    },
  ]
  const exported: string[] = []

  function Harness() {
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return <RunReplayDialog context={context} steps={steps} onExportCast={(cast) => exported.push(cast)} />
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
    { width: 96, height: 18 },
  )

  try {
    await app.renderOnce()
    const frame1 = app.captureCharFrame()
    expect(frame1).toContain("Run Replay (4x · step 1/2)")
    expect(frame1).toContain("Live code view")
    expect(frame1).toContain("Repo heat map")
    expect(frame1).toContain("src/router.ts:14")

    // Click Next [n] to advance to builder edit step.
    const lines = frame1.split("\n")
    const btnRow = lines.findIndex((line) => line.includes("Next [n]"))
    await app.mockMouse.click(lines[btnRow]!.indexOf("Next [n]") + 2, btnRow)
    await app.renderOnce()

    const frame2 = app.captureCharFrame()
    expect(frame2).toContain("step 2/2")
    expect(frame2).toContain("src/auth.ts:42")
    expect(frame2).toContain("▪ src/auth.ts (r:0 e:1)")

    // Click Export .cast [e].
    const lines2 = frame2.split("\n")
    const exportRow = lines2.findIndex((line) => line.includes("Export .cast [e]"))
    await app.mockMouse.click(lines2[exportRow]!.indexOf("Export .cast [e]") + 2, exportRow)
    await app.renderOnce()
    expect(exported.length).toBe(1)
    expect(exported[0]).toContain("builder-1: Patched src/auth.ts [src/auth.ts:42]")
  } finally {
    app.renderer.destroy()
  }
})

test("RunReplayDialog says what appears there and when while there is no run", async () => {
  function Harness() {
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return <RunReplayDialog context={context} steps={[]} />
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
    { width: 100, height: 16 },
  )
  app.renderer.start()
  try {
    await app.waitForFrame(
      (frame) => frame.includes("Run Replay") && frame.includes("No finished run in this session yet"),
    )
  } finally {
    app.renderer.destroy()
  }
})
