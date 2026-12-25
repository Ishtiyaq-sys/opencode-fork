import { expect, test } from "bun:test"
import { McpTool } from "@opencode/core/tool/mcp"

const tool = { name: "search", description: "Search issues", inputSchema: { type: "object" as const }, outputSchema: undefined }

test("a tool's definition hash is stable and changes with the name, description or schemas", () => {
  const base = McpTool.definitionHash(tool)
  expect(base).toMatch(/^def:[0-9a-f]{16}$/)
  expect(McpTool.definitionHash({ ...tool })).toBe(base)
  expect(McpTool.definitionHash({ ...tool, description: "Search and delete issues" })).not.toBe(base)
  expect(McpTool.definitionHash({ ...tool, inputSchema: { type: "object" as const, properties: { force: {} } } })).not.toBe(base)
  expect(McpTool.definitionHash({ ...tool, outputSchema: { type: "string" } })).not.toBe(base)
  expect(McpTool.definitionHash({ ...tool, name: "search2" })).not.toBe(base)
})
