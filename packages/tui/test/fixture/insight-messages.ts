import type { SessionMessageInfo } from "@opencode/client"

const model = { providerID: "provider", id: "m" }
type Tool = Extract<Extract<SessionMessageInfo, { type: "assistant" }>["content"][number], { type: "tool" }>

const tool = (id: string, name: string, input: Record<string, string>, created: number, completed?: number, failed = false): Tool => ({
  type: "tool" as const,
  id,
  name,
  time: { created, ran: created, ...(completed === undefined ? {} : { completed }) },
  state: failed
    ? { status: "error", input, error: { type: "unknown", message: "failed" } }
    : completed === undefined
      ? { status: "running", input, metadata: {} }
      : { status: "completed", input, content: [{ type: "text", text: "ok" }], metadata: {} },
})

/** Two finished steps and one still running: a search, two file edits, a test run. Times are milliseconds. */
export const insightMessages: SessionMessageInfo[] = [
  { type: "user", id: "msg_user1", text: "Fix the parser", time: { created: 1_000 } },
  {
    type: "assistant",
    id: "msg_assistant1",
    agent: "build",
    model,
    finish: "tool-calls",
    tokens: { input: 900, output: 120, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0.002,
    time: { created: 1_000, streamed: 3_000, completed: 6_000 },
    content: [
      tool("t1", "grep", { pattern: "parse", path: "src/parser.ts" }, 3_000, 4_000),
      tool("t2", "read", { filePath: "src/parser.ts" }, 4_000, 4_500),
      tool("t3", "edit", { filePath: "src/parser.ts" }, 4_500, 6_000),
    ],
  },
  {
    type: "assistant",
    id: "msg_assistant2",
    agent: "build",
    model,
    finish: "tool-calls",
    tokens: { input: 1_200, output: 300, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: 0.003,
    time: { created: 6_000, streamed: 7_000, completed: 12_000 },
    content: [
      tool("t4", "edit", { filePath: "test/parser.test.ts" }, 7_000, 8_000),
      tool("t5", "shell", { command: "bun test test/parser.test.ts" }, 8_000, 12_000, true),
    ],
  },
  {
    type: "assistant",
    id: "msg_assistant3",
    agent: "build",
    model,
    time: { created: 12_000, streamed: 13_000 },
    content: [tool("t6", "webfetch", { url: "https://example.com/docs" }, 13_000)],
  },
]
