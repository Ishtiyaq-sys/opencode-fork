import { expect, test } from "bun:test"
import { AutomationCode } from "@opencode/core/automation/code"

test("bounded output names where the whole text was kept and stays within the byte budget", () => {
  const text = "界".repeat(20_000)
  const kept = AutomationCode.boundedOutput(text, "/data/tool-output/tool_abc")
  expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(AutomationCode.MAX_OUTPUT_BYTES)
  expect(kept.endsWith(`… [${Buffer.byteLength(text)} bytes; full output saved to /data/tool-output/tool_abc]`)).toBe(true)
  expect(kept.startsWith("界界")).toBe(true)
  expect(AutomationCode.boundedOutput("short", "/x")).toBe("short")
  expect(AutomationCode.boundedOutput(text).endsWith("界…")).toBe(true)
})
