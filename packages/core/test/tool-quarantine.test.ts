import { describe, expect, test } from "bun:test"
import { QuarantineTool } from "@opencode/core/tool/plugin/quarantine"

describe("QuarantineTool.render", () => {
  test("shows output and a timeout", () => {
    const base = { exitCode: 0, stdout: "hi\n", stderr: "", timedOut: false }
    expect(QuarantineTool.render(base)).toBe("exit 0\nstdout:\nhi")
    expect(QuarantineTool.render({ ...base, exitCode: null, timedOut: true, stdout: "", stderr: "late" })).toBe(
      "exit none (timed out)\nstderr:\nlate",
    )
  })
})
