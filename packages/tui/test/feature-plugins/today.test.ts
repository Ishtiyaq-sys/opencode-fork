import { expect, test } from "bun:test"
import { todayStatus } from "../../src/feature-plugins/home/today"

const check = (status: "ok" | "warn" | "fail", title: string, fixCommand?: string) => ({
  id: title,
  title,
  status,
  detail: "",
  ...(fixCommand ? { fixCommand } : {}),
})

test("a healthy install shows nothing on the home screen", () => {
  expect(todayStatus([])).toBeUndefined()
  expect(todayStatus([check("ok", "Server")])).toBeUndefined()
})

test("the worst problem is named with the command that fixes it", () => {
  expect(
    todayStatus([check("warn", "Database size"), check("fail", "MCP servers", "/mcps"), check("ok", "Server")]),
  ).toEqual({
    tone: "error",
    text: "2 checks need attention: MCP servers",
    hint: "/mcps",
  })
  expect(todayStatus([check("warn", "Database size")])).toEqual({
    tone: "warning",
    text: "1 check needs attention: Database size",
    hint: "/doctor",
  })
})
