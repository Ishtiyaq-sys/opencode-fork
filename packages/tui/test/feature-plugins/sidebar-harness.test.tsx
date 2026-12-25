/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { HarnessStatus } from "../../src/feature-plugins/sidebar/harness"

const color = RGBA.fromInts(200, 200, 200)
const theme = {
  text: { base: color, muted: color, feedback: { warning: { base: color } } },
} as unknown as Context["theme"]

async function frame(status: Parameters<typeof HarnessStatus>[0]["status"], tick?: number, plainText?: boolean) {
  const app = await testRender(
    () => <HarnessStatus theme={theme} status={status} tick={tick} plainText={plainText} />,
    { width: 64, height: 6 },
  )
  try {
    await app.renderOnce()
    return app.captureCharFrame()
  } finally {
    app.renderer.destroy()
  }
}

test("shows mode, the opt-in switches that are on, and calls waiting", async () => {
  const text = await frame({ mode: "manual", switches: ["mission_state", "mcp_pin"], blocks: 2 })
  expect(text).toContain("Harness · manual")
  expect(text).toContain("mission_state · mcp_pin")
  expect(text).toContain("2 waiting for you · /blocks")
})

test("shows nothing while everything is quiet", async () => {
  expect((await frame({ switches: [], blocks: 0 })).trim()).toBe("")
})

test("omits lines with nothing to say", async () => {
  const text = await frame({ mode: "orchestration off", switches: [], blocks: 0 })
  expect(text).toContain("Harness · orchestration off")
  expect(text).not.toContain("waiting")
})

test("with a clock the waiting line pulses, and the text beside it stays put", async () => {
  const status = { switches: [], blocks: 1 }
  const first = await frame(status, 0)
  const second = await frame(status, 1)
  expect(first).toContain("◆ 1 waiting for you · /blocks")
  expect(second).toContain("◇ 1 waiting for you · /blocks")
})

test("in accessible plainText mode the waiting line renders one plain sentence with no pulsing diamond", async () => {
  const text = await frame({ switches: [], blocks: 2 }, 0, true)
  expect(text).toContain("Lead waiting for your approval (2 blocked calls, open /blocks).")
  expect(text).not.toContain("◆")
  expect(text).not.toContain("◇")
})
