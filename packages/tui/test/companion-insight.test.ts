import { expect, test } from "bun:test"
import { heatmap, KINDS, knowledge, performance, timeline } from "../src/companion/insight"
import { insightMessages } from "./fixture/insight-messages"

test("the timeline has every model call and tool call, posed by what it did, and a running one reaches now", () => {
  const bars = timeline(insightMessages, 20_000)
  expect(bars.map((bar) => bar.label)).toEqual(["model", "grep", "read", "edit", "model", "edit", "shell", "model", "webfetch"])
  expect(bars.find((bar) => bar.id === "t1")).toMatchObject({ pose: "Research", start: 3_000, end: 4_000, running: false })
  expect(bars.find((bar) => bar.id === "t5")).toMatchObject({ pose: "Scanning", failed: true })
  expect(bars.find((bar) => bar.id === "t6")).toMatchObject({ pose: "Research", running: true, end: 20_000 })
  expect(bars.find((bar) => bar.id === "msg_assistant1")).toMatchObject({ pose: "Thinking", start: 1_000, end: 3_000 })
})

test("the heatmap counts each kind of call in its time slice", () => {
  const map = heatmap(insightMessages, 4, 20_000)
  const row = (label: string) => map.grid[KINDS.findIndex((kind) => kind.label === label)]!
  expect(map.first).toBe(1_000)
  expect(map.last).toBe(20_000)
  expect(row("Model").reduce((a, b) => a + b, 0)).toBe(3)
  expect(row("Research").reduce((a, b) => a + b, 0)).toBe(2)
  expect(row("Checks")).toEqual([0, 1, 0, 0])
  expect(heatmap([], 4, 5).grid.flat().every((count) => count === 0)).toBe(true)
})

test("the monitor has one point per step, from the steps' own times, tokens and cost", () => {
  expect(performance(insightMessages, 20_000)).toEqual([
    { at: 1_000, latency: 5_000, output: 120, cost: 0.002 },
    { at: 6_000, latency: 6_000, output: 300, cost: 0.003 },
    { at: 12_000, latency: 8_000, output: 0, cost: 0 },
  ])
})

test("the graph links tools to the files they named, busiest first", () => {
  const graph = knowledge(insightMessages)
  expect(graph.nodes.map((node) => node.id).toSorted()).toEqual(["file:src/parser.ts", "file:test/parser.test.ts", "tool:edit", "tool:grep", "tool:read", "tool:webfetch", "web:example.com/docs"])
  expect(graph.edges).toContainEqual({ tool: "edit", kind: "file", file: "src/parser.ts", count: 1 })
  expect(knowledge(insightMessages, 2).nodes.map((node) => node.id)).toEqual(["file:src/parser.ts", "tool:edit"])
})

test("calls inside a Code Mode program, skills and web searches are nodes too", () => {
  const step = structuredClone(insightMessages.find((message) => message.type === "assistant")!) as any
  step.id = "msg_exec"
  step.content = [
    {
      type: "tool",
      id: "t_exec",
      name: "execute",
      time: { created: 1, ran: 1, completed: 2 },
      state: {
        status: "completed",
        input: { code: "..." },
        metadata: { toolCalls: [{ tool: "read", status: "completed", input: { path: "package.json" } }, { tool: "unlimited-search_search", status: "completed", input: { query: "contron india" } }] },
        structured: {},
        content: [],
      },
    },
    { type: "tool", id: "t_skill", name: "skill", time: { created: 2, ran: 2, completed: 3 }, state: { status: "completed", input: { name: "keel" }, structured: {}, content: [] } },
  ]
  const ids = knowledge([step]).nodes.map((node) => node.id).toSorted()
  expect(ids).toEqual(["file:package.json", "skill:keel", "tool:read", "tool:skill", "tool:unlimited-search_search", "web:? contron india"])
})
