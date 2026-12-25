/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { RolloverBar, formatRolloverBar } from "../../src/routes/session/live-work"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("L7 formatRolloverBar formats bar and plain-text sentence", () => {
  expect(
    formatRolloverBar({ part: 2, usedTokens: 75_000, triggerTokens: 150_000 }),
  ).toBe("Part 2 · [█████░░░░░] 50% (75.0k/150.0k)")

  expect(
    formatRolloverBar({ part: 2, usedTokens: 75_000, triggerTokens: 150_000, plainText: true }),
  ).toBe("Chain part 2: 75.0k of 150.0k tokens used (50% of rollover trigger).")
})

test("RolloverBar renders when enabled and renders nothing when session_rollover is off", async () => {
  await using tmp = await tmpdir()

  const offApp = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <RolloverBar sessionID="ses_1" messages={[]} enabled={false} part={3} usedTokens={25_000} triggerTokens={100_000} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 6 },
  )
  try {
    await offApp.renderOnce()
    expect(offApp.captureCharFrame().trim()).toBe("")
  } finally {
    offApp.renderer.destroy()
  }

  const onApp = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <RolloverBar sessionID="ses_1" messages={[]} enabled={true} part={3} usedTokens={25_000} triggerTokens={100_000} />
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 6 },
  )
  try {
    await onApp.renderOnce()
    expect(onApp.captureCharFrame()).toContain("Part 3 · [███░░░░░░░] 25% (25.0k/100.0k)")
  } finally {
    onApp.renderer.destroy()
  }
})
