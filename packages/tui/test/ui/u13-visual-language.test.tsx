/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { Keymap } from "../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { BoardPage, formatBoardRunSentences } from "../../src/feature-plugins/system/board"
import { RunReplayDialog, type ReplayStep } from "../../src/feature-plugins/system/run-replay"
import type { Run } from "../../src/feature-plugins/sidebar/orchestration"
import { formatReceiptSentence } from "../../src/routes/session/live-work"
import { DialogProvider } from "../../src/ui/dialog"
import { ToastProvider } from "../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("formatBoardRunSentences and formatReceiptSentence produce plain sentences", () => {
  const run: Run = {
    run: {
      id: "run_1",
      callerSessionID: "ses_1",
      mission: "Fix auth",
      route: "fast",
      directory: "/repo",
      timeCreated: 1000,
    },
    workOrders: [],
    nodes: [
      {
        runID: "run_1",
        nodeID: "n_1",
        parentSessionID: "ses_1",
        sessionID: "ses_1",
        template: "lead",
        tier: "cheap",
        hops: 0,
        tainted: false,
        verifierSessionIDs: [],
        timeCreated: 1000,
        outcome: "passed",
      },
      {
        runID: "run_1",
        nodeID: "n_2",
        parentSessionID: "ses_1",
        sessionID: "ses_2",
        template: "verifier",
        tier: "cheap",
        hops: 1,
        tainted: false,
        verifierSessionIDs: [],
        timeCreated: 2000,
      },
    ],
  }
  // Blocks are keyed by the session that asked, as the board reads them.
  const lines = formatBoardRunSentences(run, new Set(["ses_2"]))
  expect(lines).toEqual(["Lead passed (n_1 (lead)).", "Judge waiting for your approval (n_2 (verifier))."])

  expect(
    formatReceiptSentence({
      fileCount: 2,
      files: ["a.ts", "b.ts"],
      testResult: "4 pass",
      spend: 0.0123,
    }),
  ).toBe("Run receipt: 2 files changed, (a.ts, b.ts), tests 4 pass, spend $0.0123.")
})

test("BoardPage plainText mode renders sentences without animated tree glyphs", async () => {
  await using tmp = await tmpdir()
  const run: Run = {
    run: {
      id: "run_1",
      callerSessionID: "ses_1",
      mission: "Fix auth",
      route: "fast",
      directory: "/repo",
      timeCreated: 1000,
    },
    workOrders: [],
    nodes: [
      {
        runID: "run_1",
        nodeID: "n_1",
        parentSessionID: "ses_1",
        sessionID: "ses_1",
        template: "lead",
        tier: "cheap",
        hops: 0,
        tainted: false,
        verifierSessionIDs: [],
        timeCreated: 1000,
        outcome: "passed",
      },
    ],
  }
  const client = {
    experimental: {
      orchestration: { runs: async () => ({ data: [run] }) },
      block: { list: async () => [] },
    },
  } as unknown as Context["client"]

  function Harness() {
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      client,
      keymap: { layer: () => () => {} },
      data: { session: { get: () => undefined }, on: () => () => {} },
    } as unknown as Context
    return <BoardPage context={context} sessionID="ses_1" plainText onClose={() => {}} />
  }

  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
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
    { width: 90, height: 20 },
  )
  try {
    let frame = ""
    const deadline = Date.now() + 3000
    while (Date.now() < deadline && !frame.includes("Lead passed")) {
      await app.renderOnce()
      frame = app.captureCharFrame()
      await Bun.sleep(10)
    }
    expect(frame).toContain("Lead passed (n_1 (lead)).")
  } finally {
    app.renderer.destroy()
  }
})

test("RunReplayDialog renders AccessibleStatusLine without ASCII faces in text mode", async () => {
  await using tmp = await tmpdir()
  const steps: ReplayStep[] = [
    {
      offsetMs: 0,
      runID: "run_1",
      nodeID: "n_1",
      role: "builder",
      state: "working",
      summary: "editing auth.ts",
      file: "src/auth.ts",
      line: 12,
      kind: "edit",
    },
  ]

  function Harness() {
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return <RunReplayDialog context={context} steps={steps} />
  }

  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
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
    { width: 90, height: 22 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Builder is working (editing auth.ts).")
    expect(frame).not.toContain("{o_o}")
  } finally {
    app.renderer.destroy()
  }
})
