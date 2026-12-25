import { expect, setDefaultTimeout, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { perfTracker } from "../src/util/perf-budget"

setDefaultTimeout(30_000)

const open = async (app: Awaited<ReturnType<typeof createAppFixture>>, command: string) => {
  await app.mockInput.typeText(command)
  await app.waitForFrame((frame) => frame.includes(command))
  app.mockInput.pressEnter()
}

test.each([
  { label: "wide", width: 120, height: 36 },
  { label: "narrow", width: 56, height: 26 },
])("/perf shows all performance budgets and works for both keyboard and mouse users ($label)", async ({ width, height }) => {
  perfTracker.reset()
  await using app = await createAppFixture({
    width,
    height,
    fetch: async () => undefined,
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))

  await open(app, "/perf")
  await app.waitForFrame((frame) => frame.includes("PERFORMANCE BUDGETS") && frame.includes("Visual systems FPS"))

  const initial = app.captureCharFrame()
  expect(initial).toContain("Input latency")
  expect(initial).toContain("Home first paint")
  expect(initial).toContain("Event-to-screen latency")
  expect(initial).toContain("Visual systems FPS")
  expect(initial).toContain("Chat transcript budget")
  expect(initial).toContain("Startup context budget")

  // Keyboard: move down to Home first paint and check detail updates.
  app.mockInput.pressKey("j")
  await app.waitForFrame((frame) => frame.includes("TUI startup to first Home frame render"))

  // Mouse: click directly on the "Visual systems FPS" row.
  const lines = app.captureCharFrame().split("\n")
  const visualRow = lines.findIndex((line) => line.includes("Visual systems FPS"))
  expect(visualRow).toBeGreaterThan(-1)
  await app.mockMouse.click(4, visualRow)
  await app.waitForFrame((frame) => frame.includes("<= 8 fps") && frame.includes("125 ms"))

  // Mouse: click the Esc Close button in HintBar to exit back to Home.
  const closeLines = app.captureCharFrame().split("\n")
  const closeRow = closeLines.findIndex((line) => line.includes("Esc Close"))
  expect(closeRow).toBeGreaterThan(-1)
  const closeCol = closeLines[closeRow]!.indexOf("Esc Close") + 1
  await app.mockMouse.click(closeCol, closeRow)
  await app.waitForFrame((frame) => !frame.includes("PERFORMANCE BUDGETS"))
})

test("/system Resource usage shows live performance summary and jumps to /perf via keyboard p", async () => {
  perfTracker.reset()
  await using app = await createAppFixture({
    width: 140,
    height: 44,
    fetch: async () => undefined,
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))

  await open(app, "/system")
  await app.waitForFrame((frame) => frame.includes("SYSTEM CENTER"))

  // Click directly on "Resource usage" in the System Center sidebar (mouse navigation).
  const lines = app.captureCharFrame().split("\n")
  const resourceRow = lines.findIndex((line) => line.includes("Resource usage"))
  expect(resourceRow).toBeGreaterThan(-1)
  await app.mockMouse.click(4, resourceRow)
  await app.waitForFrame((frame) => frame.includes("Resource usage") && frame.includes("Performance budgets"))

  // Press p to open /perf from System Center.
  app.mockInput.pressKey("p")
  await app.waitForFrame((frame) => frame.includes("PERFORMANCE BUDGETS"))

  // Press s inside /perf to jump back to System Center Resource usage.
  app.mockInput.pressKey("s")
  await app.waitForFrame((frame) => frame.includes("SYSTEM CENTER") && frame.includes("Resource usage"))
})
