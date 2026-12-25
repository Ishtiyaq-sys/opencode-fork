/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { BotCrewStrip } from "../../src/ui/bot-crew"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("U11 BotCrewStrip draws all four roles as Ethereal helper bots and falls back to plain sentences when animations are off", async () => {
  await using tmp = await tmpdir()

  const members = [
    { id: "lead", role: "lead" as const, label: "Lead", state: "conducting" as const },
    { id: "scout", role: "scout" as const, label: "Scout", state: "passed" as const },
    { id: "builder", role: "builder" as const, label: "Builder", state: "working" as const },
    { id: "judge", role: "judge" as const, label: "Judge", state: "checking" as const },
  ]

  const animApp = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            {(() => {
              const theme = useThemes().currentTokens()
              return <BotCrewStrip theme={theme} members={members} />
            })()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 6 },
  )
  try {
    await animApp.renderOnce()
    const frame = animApp.captureCharFrame()
    expect(frame).toContain("Lead")
    expect(frame).toContain("Scout")
    expect(frame).toContain("Builder")
    expect(frame).toContain("Judge")
    expect(frame).toMatch(/[▀▄]/)
  } finally {
    animApp.renderer.destroy()
  }

  const plainApp = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            {(() => {
              const theme = useThemes().currentTokens()
              return <BotCrewStrip theme={theme} members={members} />
            })()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 80, height: 8 },
  )
  try {
    await plainApp.renderOnce()
    const frame = plainApp.captureCharFrame()
    expect(frame).toContain("Lead is coordinating (Lead).")
    expect(frame).toContain("Judge is verifying (Judge).")
  } finally {
    plainApp.renderer.destroy()
  }
})
