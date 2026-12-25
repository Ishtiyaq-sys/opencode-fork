/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import {
  Button,
  ButtonBar,
  SCREEN_BUTTON_SETS,
  buildScreenButtons,
  type ButtonSurface,
} from "../../src/ui/button"
import { emptyThemeSource } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("SCREEN_BUTTON_SETS defines key-paired buttons for every U18 screen surface", () => {
  const surfaces: ButtonSurface[] = [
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
  ]
  for (const surface of surfaces) {
    const items = SCREEN_BUTTON_SETS[surface]
    expect(items.length).toBeGreaterThanOrEqual(2)
    for (const item of items) {
      expect(item.label.length).toBeGreaterThan(0)
      expect(item.shortcut.length).toBe(1)
    }
  }
})

test("ButtonBar renders shortcuts, fires enabled handlers, and marks unbound buttons disabled", async () => {
  const pressed: string[] = []
  const buttons = buildScreenButtons("blockCard", {
    allow: () => pressed.push("allow"),
    deny: () => pressed.push("deny"),
  })

  expect(buttons.map((b) => b.disabled)).toEqual([false, false, true])

  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
        <ThemeProvider mode="dark" source={emptyThemeSource}>
          <box flexDirection="column" gap={1}>
            <ButtonBar buttons={buttons} />
            <Button label="Plain" onPress={() => pressed.push("plain")} />
          </box>
        </ThemeProvider>
      </ConfigProvider>
    ),
    { width: 60, height: 6 },
  )

  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Allow [a]")
    expect(frame).toContain("Deny [d]")
    expect(frame).toContain("Cancel [x]")
    expect(frame).toContain("Plain")

    buttons[0]!.onPress()
    buttons[1]!.onPress()
    expect(pressed).toEqual(["allow", "deny"])
  } finally {
    app.renderer.destroy()
  }
})
