/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { onMount } from "solid-js"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import {
  MOTION_MS,
  ONE_CELL_GLYPHS,
  formatDuration,
  formatPassedRunToast,
  formatTabTitle,
  isTestedOneCellGlyph,
  osc94Progress,
  shouldPlaySound,
  supportsOsc94,
} from "../../src/ui/motion-polish"
import { Toast, ToastProvider, useToast, type ToastContext } from "../../src/ui/toast"
import { emptyThemeSource } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("motion vocabulary timings and tested one-cell glyphs contain no emoji", () => {
  expect(MOTION_MS.micro).toBe(120)
  expect(MOTION_MS.enter).toBeGreaterThanOrEqual(200)
  expect(MOTION_MS.enter).toBeLessThanOrEqual(300)
  expect(MOTION_MS.leave).toBeGreaterThanOrEqual(200)
  expect(MOTION_MS.leave).toBeLessThanOrEqual(300)
  expect(MOTION_MS.travel).toBe(600)

  for (const glyph of Object.values(ONE_CELL_GLYPHS)) {
    expect(isTestedOneCellGlyph(glyph)).toBe(true)
  }
  expect(isTestedOneCellGlyph("🚀")).toBe(false)
  expect(isTestedOneCellGlyph("ab")).toBe(false)
})

test("formatTabTitle, osc94Progress and sound gate obey terminal capabilities and defaults", () => {
  expect(formatTabTitle({ state: "idle" })).toBe("OpenCode")
  expect(formatTabTitle({ state: "idle", title: "Demo session" })).toBe("OC | Demo session")
  expect(formatTabTitle({ state: "running", title: "Fix\nparser\tbug" })).toBe("▪ OC | Fix parser bug")
  expect(formatTabTitle({ state: "passed", title: "Build" })).toBe("✓ OC | Build")

  expect(supportsOsc94({ TERM_PROGRAM: "ghostty" })).toBe(true)
  expect(supportsOsc94({ WT_SESSION: "1" })).toBe(true)
  expect(supportsOsc94({ TERM: "dumb", TERM_PROGRAM: "ghostty" })).toBe(false)
  expect(supportsOsc94({ TMUX: "/tmp/tmux", TERM_PROGRAM: "ghostty" })).toBe(false)

  expect(osc94Progress("normal", 64, { TERM_PROGRAM: "ghostty" })).toBe("\x1b]9;4;1;64\x07")
  expect(osc94Progress("indeterminate", 50, { TERM_PROGRAM: "wezterm" })).toBe("\x1b]9;4;3;0\x07")
  expect(osc94Progress("clear", 0, { TERM_PROGRAM: "ghostty" })).toBe("\x1b]9;4;0;0\x07")
  expect(osc94Progress("normal", 50, { TERM: "xterm-256color" })).toBe("")

  expect(shouldPlaySound(undefined)).toBe(false)
  expect(shouldPlaySound({ attention: {} })).toBe(false)
  expect(shouldPlaySound({ attention: { sound: false } })).toBe(false)
  expect(shouldPlaySound({ attention: { sound: true } })).toBe(true)

  expect(formatDuration(450)).toBe("450ms")
  expect(formatDuration(3_400)).toBe("3.4s")
  expect(formatDuration(125_000)).toBe("2m 5s")

  const passed = formatPassedRunToast({ label: "Verify", durationMs: 4_200 })
  expect(passed.variant).toBe("success")
  expect(passed.title).toContain("Verify passed")
  expect(passed.message).toContain("4.2s")
})

test("stacked toasts render up to three entries and runPassed displays duration", async () => {
  let toast!: ToastContext
  function Capture() {
    const value = useToast()
    onMount(() => {
      toast = value
    })
    return null
  }

  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
        <ThemeProvider mode="dark" source={emptyThemeSource}>
          <ToastProvider>
            <Capture />
            <Toast stacked />
          </ToastProvider>
        </ThemeProvider>
      </ConfigProvider>
    ),
    { width: 70, height: 18 },
  )

  try {
    await app.waitFor(() => toast !== undefined)
    toast.pause()
    toast.runPassed({ label: "Lint", durationMs: 2_300, duration: 60_000 })
    toast.pause()
    toast.show({ message: "Second notice", variant: "info", duration: 60_000 })
    toast.show({ message: "Third notice", variant: "warning", duration: 60_000 })
    await app.renderOnce()

    const frame = app.captureCharFrame()
    expect(toast.visibleStack.length).toBe(3)
    expect(frame).toContain("Lint passed")
    expect(frame).toContain("2.3s")
    expect(frame).toContain("Second notice")
    expect(frame).toContain("Third notice")
  } finally {
    app.renderer.destroy()
  }
})
