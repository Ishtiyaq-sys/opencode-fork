/** @jsxImportSource @opentui/solid */
import { expect, jest, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { resolveThemeDocument } from "@opencode/theme/tui"
import { createSignal } from "solid-js"
import { Config, ConfigProvider, useConfig } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { allThemes, getOpenCodeTheme } from "../../src/theme"
import { getBuiltinThemePacks, type BuiltinThemePackName } from "../../src/theme/packs"
import { BotCrewStrip } from "../../src/ui/bot-crew"
import {
  FirstRunSplash,
  PeekOverlay,
  VoiceOverlay,
  buildDesktopNotification,
  exportRunAsciinema,
  renderLevelMeter,
} from "../../src/ui/u17-extras"
import { emptyThemeSource } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

function contrastRatio(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number {
  const lum = (c: { r: number; g: number; b: number }) => {
    const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
  }
  const l1 = Math.max(lum(a), lum(b))
  const l2 = Math.min(lum(a), lum(b))
  return (l1 + 0.05) / (l2 + 0.05)
}

test("built-in developer and harness-bots theme packs resolve in light & dark with readable contrast", () => {
  const packs = getBuiltinThemePacks()
  const registered = allThemes()
  const names: BuiltinThemePackName[] = ["harness-bots", "focus", "cozy", "high-contrast"]

  for (const name of names) {
    expect(registered[name]).toBeDefined()
    for (const mode of ["dark", "light"] as const) {
      const resolved = resolveThemeDocument(packs[name], mode)
      const baseRatio = contrastRatio(resolved.text.base, resolved.background.base)
      const idRatio = contrastRatio(resolved.text.identity.base, resolved.background.identity.base)
      expect(baseRatio).toBeGreaterThanOrEqual(name === "high-contrast" ? 7 : 4.5)
      expect(idRatio).toBeGreaterThanOrEqual(4.5)
    }
  }
})

test("BotCrewStrip draws Ethereal helper bots with animations on and switches live to plain sentences with zero timers when off", async () => {
  jest.useFakeTimers()
  let current: Config.Info = { animations: true }
  const service: Config.Interface = {
    get: async () => current,
    update: async (mutate) => {
      const draft: Record<string, unknown> = { ...current }
      mutate(draft)
      current = draft as Config.Info
      return current
    },
  }
  let toggle: ((enabled: boolean) => Promise<void>) | undefined

  const resolvedTheme = resolveThemeDocument(getOpenCodeTheme(), "dark")
  function Harness() {
    const config = useConfig()
    toggle = async (enabled: boolean) => {
      await config.update((draft) => {
        draft.animations = enabled
      })
    }
    return (
      <BotCrewStrip
        theme={resolvedTheme}
        members={[
          { id: "n1", role: "lead", label: "lead", state: "working" },
          { id: "n2", role: "builder", label: "coder", state: "working" },
        ]}
        handoff={{ from: "lead", to: "builder", label: "diff" }}
      />
    )
  }

  const app = await testRender(
    () => (
      <ConfigProvider config={Config.resolve(current, { terminalSuspend: true })} service={service}>
        <Harness />
      </ConfigProvider>
    ),
    { width: 84, height: 6 },
  )

  try {
    await app.renderOnce()
    expect(jest.getTimerCount()).toBeGreaterThan(0)
    const animatedFrame = app.captureCharFrame()
    expect(animatedFrame).toContain("lead")
    expect(animatedFrame).toContain("coder")
    expect(animatedFrame).toContain("→ diff →")
    expect(animatedFrame).toMatch(/[▀▄]/)

    await toggle!(false)
    await app.renderOnce()
    await app.renderOnce()
    expect(jest.getTimerCount()).toBe(0)
    const plainFrame = app.captureCharFrame()
    expect(plainFrame).toContain("Lead is working (lead).")
    expect(plainFrame).toContain("Builder is working (coder).")
    expect(plainFrame).not.toMatch(/[▀▄]/)
  } finally {
    app.renderer.destroy()
    jest.useRealTimers()
  }
})

test("U17 extras build desktop notifications, export valid Asciinema v2 casts, and render peek/voice/splash", async () => {
  const notif = buildDesktopNotification({
    role: "judge",
    state: "passed",
    title: "Verifier passed",
    body: "All 42 checks passed",
  })
  expect(notif.title).toBe("Verifier passed")
  expect(notif.commandArgs).toEqual(["notify-send", "Verifier passed", "All 42 checks passed"])

  const cast = exportRunAsciinema({
    title: "Run 42",
    timestamp: 1_700_000_000_000,
    events: [
      { offsetSeconds: 0.25, text: "Lead started" },
      { offsetSeconds: 1.5, text: "Builder edited auth.ts" },
    ],
  })
  const lines = cast.trim().split("\n")
  expect(lines.length).toBe(3)
  expect(JSON.parse(lines[0]!)).toMatchObject({ version: 2, title: "Run 42" })
  expect(JSON.parse(lines[1]!)).toEqual([0.25, "o", "Lead started\r\n"])

  expect(renderLevelMeter(0.5, 6)).toBe("▪▪▪···")

  const [seen, setSeen] = createSignal(false)
  function Extras() {
    const theme = useThemes().currentTokens()
    return (
      <box flexDirection="column" gap={1}>
        <PeekOverlay theme={theme} title="Peek: auth.ts" lines={["+12 -3 lines", "status: verified"]} />
        <VoiceOverlay theme={theme} active level={0.6} transcript="run tests" />
        <FirstRunSplash theme={theme} seen={seen()} onDismiss={() => setSeen(true)} />
      </box>
    )
  }

  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
        <ThemeProvider mode="dark" source={emptyThemeSource}>
          <Extras />
        </ThemeProvider>
      </ConfigProvider>
    ),
    { width: 90, height: 22 },
  )

  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Peek: auth.ts")
    expect(frame).toContain("MIC LIVE")
    expect(frame).toContain("run tests")
    expect(frame).toContain("[•_•] [o_o] [^_^] [✓_✓] OpenCode Harness")

    setSeen(true)
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("OpenCode Harness")
  } finally {
    app.renderer.destroy()
  }
})
