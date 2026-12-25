/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider } from "../../src/context/theme"
import { Button } from "../../src/ui/button"
import { emptyThemeSource } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("a button presses once, never when disabled, and does not trigger the row around it", async () => {
  const pressed: string[] = []
  const app = await testRender(
    () => (
      <TestTuiContexts>
        <ConfigProvider config={createTuiResolvedConfig({})}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            <box flexDirection="row" onMouseUp={() => pressed.push("row")}>
              <Button label="Open" onPress={() => pressed.push("open")} />
              <Button label="Stop" variant="destructive" disabled onPress={() => pressed.push("stop")} />
            </box>
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 30, height: 2 },
  )

  try {
    app.renderer.start()
    await app.waitForFrame((frame) => frame.includes("Open") && frame.includes("Stop"))
    await app.mockMouse.click(2, 0)
    expect(pressed).toEqual(["open"])
    // A disabled button does nothing, and the click is still its own: the row is not told either.
    await app.mockMouse.click(9, 0)
    expect(pressed).toEqual(["open"])
  } finally {
    app.renderer.destroy()
  }
})
