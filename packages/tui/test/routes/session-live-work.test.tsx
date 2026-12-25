/** @jsxImportSource @opentui/solid */
import { expect, jest, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { SessionMessageInfo } from "@opencode/client"
import { resolveThemeDocument } from "@opencode/theme/tui"
import { ConfigProvider } from "../../src/config"
import {
  InlineSubagentChip,
  LiveToolRow,
  RunReceiptBlock,
  SessionStepStrip,
  sessionCrew,
  formatStepStrip,
} from "../../src/routes/session/live-work"
import {
  computeRunReceipt,
  computeStepStrip,
  extractSubagentChips,
  formatToolRowText,
  type ToolPartLike,
} from "../../src/routes/session/live-work-model"
import { getOpenCodeTheme } from "../../src/theme"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

function assistantMsg(input: {
  id: string
  content: unknown[]
  cost?: number
  tokens?: { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
}): SessionMessageInfo {
  return {
    id: input.id,
    sessionID: "ses_1",
    type: "assistant",
    content: input.content,
    cost: input.cost ?? 0,
    tokens: input.tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  } as unknown as SessionMessageInfo
}

test("pure models extract subagent chips, format running/collapsed tool rows, step strip, and factual receipt", () => {
  const runningTool: ToolPartLike = {
    id: "t1",
    name: "edit",
    state: { status: "running", input: { filePath: "src/auth.ts" } },
  }
  expect(formatToolRowText(runningTool, 14)).toBe("edit src/auth.ts · 14s")

  const doneTool: ToolPartLike = {
    id: "t2",
    name: "read",
    state: {
      status: "completed",
      input: { path: "src/app.ts" },
      content: [{ type: "text", text: "x".repeat(2_048) }],
    },
  }
  expect(formatToolRowText(doneTool)).toBe("read src/app.ts · 2.0KB")

  const messages: SessionMessageInfo[] = [
    { id: "u1", sessionID: "ses_1", type: "user", text: "Fix auth and run tests" } as unknown as SessionMessageInfo,
    assistantMsg({
      id: "a1",
      cost: 0.015,
      tokens: { input: 1000, output: 200, reasoning: 0, cache: { read: 500, write: 0 } },
      content: [
        {
          type: "tool",
          id: "sub1",
          name: "subagent",
          state: {
            status: "running",
            input: { description: "Auth reviewer" },
            metadata: { sessionID: "ses_child_1" },
          },
        },
        {
          type: "tool",
          id: "e1",
          name: "edit",
          state: { status: "completed", input: { filePath: "src/a.ts" }, content: [{ type: "text", text: "ok" }] },
        },
        {
          type: "tool",
          id: "e2",
          name: "write",
          state: { status: "completed", input: { path: "src/b.ts" }, content: [{ type: "text", text: "ok" }] },
        },
      ],
    }),
    assistantMsg({
      id: "a2",
      cost: 0.025,
      tokens: { input: 800, output: 100, reasoning: 0, cache: { read: 400, write: 0 } },
      content: [
        {
          type: "tool",
          id: "sh1",
          name: "shell",
          state: {
            status: "completed",
            input: { command: "bun test test/auth.test.ts" },
            content: [{ type: "text", text: "12 pass\n0 fail" }],
          },
        },
      ],
    }),
  ]

  const chips = extractSubagentChips(messages, () => ({ status: "running", activeTool: "grep auth" }))
  expect(chips).toEqual([
    {
      callID: "sub1",
      childSessionID: "ses_child_1",
      role: "judge",
      name: "Auth reviewer",
      state: "working",
      activeTool: "grep auth",
    },
  ])

  // The tool call succeeds as soon as the subagent starts, so only its own session says how it ended.
  const launched = [
    assistantMsg({
      id: "a3",
      content: [{ type: "tool", id: "sub2", name: "subagent", state: { status: "completed", input: { description: "Auth review" }, content: [], metadata: { sessionID: "ses_child_2" } } }],
    }),
  ]
  const ended = (outcome?: "succeeded" | "failed" | "interrupted") => extractSubagentChips(launched, () => ({ status: "idle", outcome }))[0]!.state
  expect([ended("succeeded"), ended("failed"), ended("interrupted")]).toEqual(["finished", "failed", "stopped"])

  expect(computeStepStrip(messages)).toEqual({ steps: 2, input: 1800, output: 300, cached: 900, cost: 0.04, unpriced: false })
  expect(sessionCrew(false, [])).toEqual([])
  expect(sessionCrew(true, chips).map((member) => [member.role, member.state])).toEqual([
    ["lead", "working"],
    ["judge", "working"],
  ])
  expect(sessionCrew(false, [{ ...chips[0]!, state: "passed" }])).toEqual([])
  expect(formatStepStrip({ steps: 8, input: 12_000, output: 4_000, cached: 260_000, cost: 0, unpriced: false })).toBe(
    "this turn 8 steps · in 272.0k (260.0k cached) · out 4.0k",
  )
  // 1.4: a model with no known price is named, never shown as free.
  expect(formatStepStrip({ steps: 1, input: 10, output: 5, cached: 0, cost: 0, unpriced: true })).toContain("unpriced")
  expect(formatStepStrip({ steps: 1, input: 10, output: 5, cached: 0, cost: 0.5, unpriced: true })).toContain("$0.5000 + unpriced")

  expect(computeRunReceipt(messages)).toEqual({
    fileCount: 2,
    files: ["src/a.ts", "src/b.ts"],
    testResult: "12 pass, 0 fail",
    spend: 0.04,
  })

  // Receipt never invents test results when no tests ran.
  const noTests = computeRunReceipt([
    assistantMsg({
      id: "a3",
      cost: 0.01,
      content: [
        {
          type: "tool",
          id: "e3",
          name: "edit",
          state: { status: "completed", input: { filePath: "README.md" }, content: [{ type: "text", text: "ok" }] },
        },
      ],
    }),
  ])
  expect(noTests).toEqual({ fileCount: 1, files: ["README.md"], spend: 0.01 })
})

test("InlineSubagentChip opens child on click, RunReceiptBlock renders facts, and LiveToolRow obeys reduced motion", async () => {
  jest.useFakeTimers()
  const theme = resolveThemeDocument(getOpenCodeTheme(), "dark")
  const opened: string[] = []
  const now = Date.now()

  const app = await testRender(
    () => (
      <ConfigProvider config={createTuiResolvedConfig({ animations: false })}>
        <box flexDirection="column" gap={1}>
          <InlineSubagentChip
            theme={theme}
            chip={{
              callID: "sub1",
              childSessionID: "ses_child_9",
              role: "builder",
              name: "API builder",
              state: "working",
              activeTool: "edit routes.ts",
            }}
            onOpen={(sid) => opened.push(sid)}
          />
          <LiveToolRow
            theme={theme}
            part={{
              id: "t1",
              name: "shell",
              state: { status: "running", input: { command: "bun test" } },
            }}
            startedAt={now - 5_000}
            visible
          />
          <SessionStepStrip
            theme={theme}
            messages={[
              assistantMsg({
                id: "a1",
                cost: 0.0125,
                tokens: { input: 1200, output: 300, reasoning: 0, cache: { read: 0, write: 0 } },
                content: [],
              }),
            ]}
          />
          <RunReceiptBlock
            theme={theme}
            receipt={{
              fileCount: 6,
              files: ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"],
              testResult: "18 pass, 0 fail",
              spend: 0.042,
            }}
          />
        </box>
      </ConfigProvider>
    ),
    { width: 96, height: 16 },
  )

  try {
    await app.renderOnce()
    // With animations=false (reduced motion), LiveToolRow and InlineSubagentChip start zero timers.
    expect(jest.getTimerCount()).toBe(0)
    jest.useRealTimers()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Builder is working (API builder: edit routes.ts).")
    expect(frame).toContain("shell bun test · 5s")
    expect(frame).toContain("this turn 1 step · in 1.2k · out 300 · $0.0125")
    expect(frame).toContain("Run receipt")
    expect(frame).toContain("Files changed (6): a.ts, b.ts, c.ts, d.ts, e.ts (+1 more)")
    expect(frame).toContain("Tests: 18 pass, 0 fail")
    expect(frame).toContain("Spend: $0.0420")

    const lines = frame.split("\n")
    const chipRow = lines.findIndex((line) => line.includes("API builder"))
    await app.mockMouse.click(lines[chipRow]!.indexOf("API builder") + 1, chipRow)
    await app.renderOnce()
    expect(opened).toEqual(["ses_child_9"])
  } finally {
    app.renderer.destroy()
    jest.useRealTimers()
  }
})
