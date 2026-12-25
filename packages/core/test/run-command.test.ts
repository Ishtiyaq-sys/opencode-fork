import { expect, test } from "bun:test"
import { RunCommandTool } from "@opencode/core/tool/plugin/run-command"

test("an agent is offered working commands, never those that are the person's to decide", () => {
  const names = ["init", "review", "evolve", "goal", "admit", "safety", "clear", "humanize", "forget"]
  expect(RunCommandTool.offered(names.map((name) => ({ name })) as never).map((item) => item.name)).toEqual(["init", "review", "humanize"])
})
