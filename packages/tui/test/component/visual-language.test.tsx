/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { resolveThemeDocument } from "@opencode/theme/tui"
import { getOpenCodeTheme } from "../../src/theme"
import {
  ISOLATION_BORDER,
  REVERSIBILITY_BADGE,
  ROLE_FACE,
  VisualLanguageLegend,
  identityPair,
  outcomeColor,
} from "../../src/ui/visual-language"

test("maps isolation borders, outcome feedback tokens, identity pair, role faces and reversibility badges consistently", () => {
  const theme = resolveThemeDocument(getOpenCodeTheme(), "dark")
  expect(ISOLATION_BORDER.in_place.style).toBe("single")
  expect(ISOLATION_BORDER.worktree.style).toBe("double")
  expect(ISOLATION_BORDER.sandbox.style).toBe("heavy")
  expect(ISOLATION_BORDER.container.style).toBe("heavy")

  expect(outcomeColor(theme, "success")).toBe(theme.text.feedback.success.base)
  expect(outcomeColor(theme, "error")).toBe(theme.text.feedback.error.base)
  expect(outcomeColor(theme, "warning")).toBe(theme.text.feedback.warning.base)
  expect(outcomeColor(theme, "info")).toBe(theme.text.feedback.info.base)

  expect(identityPair(theme)).toEqual({ fg: theme.text.identity.base, bg: theme.background.identity.base })

  // All role faces are fixed-width plain ASCII (5 chars, no emoji).
  for (const entry of Object.values(ROLE_FACE)) {
    expect(entry.face.length).toBe(5)
    expect(/^[\x20-\x7e]+$/.test(entry.face)).toBe(true)
  }
  expect(REVERSIBILITY_BADGE.undoable.glyph).toBe("↺")
  expect(REVERSIBILITY_BADGE.snapshot.glyph).toBe("◌")
  expect(REVERSIBILITY_BADGE.irreversible.glyph).toBe("!")
})

test("VisualLanguageLegend renders every visual rule cleanly at wide and narrow widths", async () => {
  const theme = resolveThemeDocument(getOpenCodeTheme(), "dark")
  for (const width of [90, 48]) {
    const app = await testRender(() => <VisualLanguageLegend theme={theme} />, { width, height: 14 })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("Visual language")
      expect(frame).toContain("in place")
      expect(frame).toContain("worktree")
      expect(frame).toContain("sandbox")
      expect(frame).toContain("[o_o]")
      expect(frame).toContain("undoable")
      expect(frame).toContain("irreversible")
    } finally {
      app.renderer.destroy()
    }
  }
})
