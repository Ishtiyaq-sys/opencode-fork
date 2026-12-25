/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { SessionMessageInfo } from "@opencode/client"
import type { Context } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { MissingToolCard, detectMissingTool } from "../../src/feature-plugins/sidebar/missing-tool"
import { emptyThemeSource } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

function toolMessage(
  id: string,
  name: string,
  input: Record<string, unknown>,
  outputText: string,
): SessionMessageInfo {
  return {
    id,
    sessionID: "ses_1",
    type: "assistant",
    content: [
      {
        type: "tool",
        id: `call_${id}`,
        name,
        state: {
          status: "completed",
          input,
          content: [{ type: "text", text: outputText }],
        },
      },
    ],
  } as unknown as SessionMessageInfo
}

test("detectMissingTool flags empty keel.find, tool search, and registry results, and clears when later resolved", () => {
  const emptyKeel = toolMessage("m1", "keel.find", { query: "postgres migrations" }, JSON.stringify({ band: "none", results: [] }))
  expect(detectMissingTool([emptyKeel])).toEqual({
    id: "call_m1",
    query: "postgres migrations",
    source: "keel.find",
  })

  const emptyTools = toolMessage("m2", "search_tools", { query: "jira issues" }, JSON.stringify({ items: [], total: 0 }))
  expect(detectMissingTool([emptyTools])).toEqual({
    id: "call_m2",
    query: "jira issues",
    source: "tool.search",
  })

  const foundLater = toolMessage("m3", "search_tools", { query: "jira issues" }, JSON.stringify({ items: [{ name: "jira.list" }], total: 1 }))
  expect(detectMissingTool([emptyTools, foundLater])).toBeUndefined()

  const nonSearch = toolMessage("m4", "shell", { command: "ls" }, "0 results")
  expect(detectMissingTool([nonSearch])).toBeUndefined()
})

test("MissingToolCard renders the pre-filled /find prompt offer and launches /find without auto-installing", async () => {
  const messages = [
    toolMessage("m1", "keel.find", { query: "stripe invoices" }, JSON.stringify({ band: "none", results: [] })),
  ]
  const opened: string[] = []

  function Harness() {
    const theme = useThemes().currentTokens()
    const context = {
      data: {
        session: {
          message: { list: () => messages },
        },
      },
      get theme() {
        return theme
      },
      ui: {
        dialog: {
          show: () => {},
        },
      },
    } as unknown as Context
    return <MissingToolCard context={context} sessionID="ses_1" onOpenFind={(query) => opened.push(query)} />
  }

  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig()}>
        <ThemeProvider mode="dark" source={emptyThemeSource}>
          <Harness />
        </ThemeProvider>
      </ConfigProvider>
    ),
    { width: 80, height: 10 },
  )

  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Missing tool (keel.find)")
    expect(frame).toContain("stripe invoices")
    expect(frame).toContain("Run continues unless you install.")
    expect(frame).toContain("Open /find [f]")
    expect(frame).toContain("Dismiss [d]")

    // Locate "Open /find [f]" coordinates and click it.
    const lines = frame.split("\n")
    const row = lines.findIndex((line) => line.includes("Open /find [f]"))
    const col = lines[row]!.indexOf("Open /find [f]") + 2
    await app.mockMouse.click(col, row)
    await app.renderOnce()
    expect(opened).toEqual(["stripe invoices"])

    // Clicking Dismiss hides the card.
    const dismissCol = lines[row]!.indexOf("Dismiss [d]") + 2
    await app.mockMouse.click(dismissCol, row)
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("Missing tool")
  } finally {
    app.renderer.destroy()
  }
})
