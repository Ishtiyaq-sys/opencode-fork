/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import {
  HarnessVisualsView,
  formatBudgetMeter,
  formatCacheGauge,
} from "../../src/feature-plugins/system/harness-visuals"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("U7 formatBudgetMeter and formatCacheGauge format bars and text mode", () => {
  const budget = { spendUsd: 0.5, limitUsd: 1.0, cacheHitRate: 0.75, cachedTokens: 7500, totalTokens: 10000 }
  expect(formatBudgetMeter(budget)).toBe("Budget [████████░░░░░░░░] 50% ($0.50 / $1.00)")
  expect(formatBudgetMeter(budget, true)).toBe("Budget: $0.50 of $1.00 spent (50%).")
  expect(formatCacheGauge(budget)).toBe("Cache  [▓▓▓▓▓▓▓▓▓▓▓▓░░░░] 75% (7,500/10,000 tok)")
  expect(formatCacheGauge(budget, true)).toBe("Cache hit rate: 75% (7,500 of 10,000 tokens).")
})

test("HarnessVisualsView renders timeline, budget meter and cache gauge", async () => {
  await using tmp = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            {(() => {
              const theme = useThemes().currentTokens()
              return (
                <HarnessVisualsView
                  theme={theme}
                  budget={{ spendUsd: 0.8, limitUsd: 1.0, cacheHitRate: 0.5, cachedTokens: 500, totalTokens: 1000 }}
                  events={[{ id: "1", at: "10:00", type: "harness.skill.loaded", summary: "pdf loaded", outcome: "info" }]}
                  plainText={false}
                />
              )
            })()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 88, height: 14 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Harness Visuals")
    expect(frame).toContain("80% ($0.80 / $1.00)")
    expect(frame).toContain("harness.skill.loaded")
  } finally {
    app.renderer.destroy()
  }
})
