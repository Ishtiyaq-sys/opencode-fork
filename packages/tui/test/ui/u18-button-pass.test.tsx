/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { BlockCardActions } from "../../src/feature-plugins/system/blocks"
import { LiveToolRow, RunReceiptBlock } from "../../src/routes/session/live-work"
import { SCREEN_BUTTON_SETS, buildScreenButtons } from "../../src/ui/button"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("U18 lists all 10 screen button surfaces and builds handlers without altering shortcuts", () => {
  const surfaces = Object.keys(SCREEN_BUTTON_SETS)
  expect(surfaces).toEqual([
    "toolRow",
    "blockCard",
    "sessionHeader",
    "receipt",
    "diffViewer",
    "mcpSidebar",
    "automation",
    "skillChip",
    "agentFloor",
    "home",
  ])

  const diffButtons = buildScreenButtons("diffViewer", { prev: () => {}, copy: () => {} })
  expect(diffButtons.map((b) => [b.id, b.shortcut, Boolean(b.disabled)])).toEqual([
    ["prev", "p", false],
    ["next", "n", true],
    ["copy", "c", false],
  ])
})

test("BlockCardActions, LiveToolRow and RunReceiptBlock render U18 button sets when actions are provided", async () => {
  await using tmp = await tmpdir()
  const clicks: string[] = []
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <box flexDirection="column" gap={1}>
              <BlockCardActions onAllow={() => clicks.push("allow")} onDeny={() => clicks.push("deny")} />
              <LiveToolRow
                part={{ id: "t_1", name: "bash", state: { status: "completed", input: { command: "bun test" }, content: [] } }}
                startedAt={Date.now()}
                actions={{ onExpand: () => clicks.push("expand"), onCopy: () => clicks.push("copy") }}
              />
              <RunReceiptBlock
                receipt={{ fileCount: 1, files: ["a.ts"], spend: 0.001 }}
                actions={{ onDiff: () => clicks.push("diff"), onUndo: () => clicks.push("undo") }}
              />
            </box>
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 96, height: 22 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Allow [a]")
    expect(frame).toContain("Deny [d]")
    expect(frame).toContain("Expand [e]")
    expect(frame).toContain("Open diff [d]")
    expect(frame).toContain("Undo [u]")
  } finally {
    app.renderer.destroy()
  }
})
