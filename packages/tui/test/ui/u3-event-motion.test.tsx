/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { createRoot, createSignal } from "solid-js"
import { eventTicker } from "../../src/feature-plugins/sidebar/orchestration-motion"
import { BotCrewStrip } from "../../src/ui/bot-crew"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("U3 eventTicker advances only on orchestration.*/harness.* events and resets to 0 when idle", () => {
  const handlers = new Map<string, Set<() => void>>()
  const subscribe = (type: string, handler: () => void) => {
    const set = handlers.get(type) ?? new Set()
    set.add(handler)
    handlers.set(type, set)
    return () => set.delete(handler)
  }
  const emit = (type: string) => {
    for (const fn of handlers.get(type) ?? []) fn()
  }

  createRoot((dispose) => {
    const [active, setActive] = createSignal(true)
    const tick = eventTicker(subscribe, active, true)
    expect(tick()).toBe(0)
    emit("orchestration.node.started")
    expect(tick()).toBe(1)
    emit("harness.skill.loaded")
    expect(tick()).toBe(2)

    // Idle means still: tick resets to 0 and ignores events while idle.
    setActive(false)
    expect(tick()).toBe(0)
    emit("orchestration.node.started")
    expect(tick()).toBe(0)
    dispose()
  })
})

test("BotCrewStrip draws a settled helper as a still Ethereal bot with its name", async () => {
  await using tmp = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            {(() => {
              const theme = useThemes().currentTokens()
              return (
                <BotCrewStrip
                  theme={theme}
                  members={[{ id: "b1", role: "builder", label: "builder", state: "passed" }]}
                />
              )
            })()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 60, height: 6 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toMatch(/[▀▄]/)
    expect(frame).toContain("builder")
  } finally {
    app.renderer.destroy()
  }
})
