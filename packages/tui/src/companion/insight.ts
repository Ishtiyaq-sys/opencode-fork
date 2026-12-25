import type { Plugin } from "@opencode/plugin/tui"
import type { Activity } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import { executeCalls } from "../util/tool-display"
import { toolPose } from "./activity"

/**
 * The four analytical views of one session (knowledge graph, activity heatmap, execution timeline, performance
 * monitor), computed from the session's own stored steps. Nothing is sampled or estimated: a value the steps do not
 * record is left out, and a step still running ends at `now`.
 */
type Message = ReturnType<Plugin.Context["data"]["session"]["message"]["list"]>[number]
type Step = Extract<Message, { type: "assistant" }>
type Tool = Extract<Step["content"][number], { type: "tool" }>

const steps = (messages: readonly Message[]) => messages.filter((message): message is Step => message.type === "assistant")
const tools = (step: Step) => step.content.filter((part): part is Tool => part.type === "tool")

/** One bar on the timeline: a model call, or a tool call, from its start to its end. */
export type Bar = { id: string; label: string; start: number; end: number; pose: Activity; running: boolean; failed: boolean; detail: string }

export function timeline(messages: readonly Message[], now: number): Bar[] {
  return steps(messages).flatMap((step) => [
    {
      id: step.id,
      label: "model",
      start: step.time.created,
      // The model's own part ends when its response body ended; tools run after that.
      end: step.time.streamed ?? step.time.completed ?? now,
      pose: "Thinking" as const,
      running: step.time.streamed === undefined && step.time.completed === undefined,
      failed: step.error !== undefined,
      detail: step.tokens?.output ? `${step.tokens.output} tokens` : "",
    },
    ...tools(step).map((tool) => ({
      id: tool.id,
      label: tool.name,
      start: tool.time.ran ?? tool.time.created,
      end: tool.time.completed ?? now,
      pose: toolPose(tool.name, tool.state.status === "streaming" ? undefined : tool.state.input),
      running: tool.time.completed === undefined,
      failed: tool.state.status === "error",
      detail: detailOf(tool),
    })),
  ])
}

/** What a call was about, in a few words: the file, command, search or skill it named. */
function detailOf(tool: Tool): string {
  if (tool.state.status === "streaming") return ""
  const calls = tool.name === "execute" ? executeCalls(tool.state.metadata?.toolCalls) : []
  if (calls.length > 0) return [...new Set(calls.map((call) => call.tool))].join(", ")
  const input: Record<string, unknown> = tool.state.input
  const said = ["command", "path", "filePath", "query", "url", "pattern", "id", "description"].map((key) => input[key]).find((value) => typeof value === "string")
  return typeof said === "string" ? said.replace(/\s+/g, " ").trim() : ""
}

/**
 * Time on the screen, with the waits taken out: while a person reads or types nothing runs, and drawn to scale those
 * waits squeeze the work into a few cells. A wait longer than a twentieth of the work becomes one short break.
 */
export function squeeze(bars: ReadonlyArray<Pick<Bar, "start" | "end">>) {
  const spans = bars.toSorted((a, b) => a.start - b.start).reduce<{ start: number; end: number }[]>((merged, bar) => {
    const last = merged.at(-1)
    if (last && bar.start <= last.end) last.end = Math.max(last.end, bar.end)
    else merged.push({ start: bar.start, end: bar.end })
    return merged
  }, [])
  const busy = Math.max(1, spans.reduce((sum, span) => sum + span.end - span.start, 0))
  const pause = busy / 40
  const parts: Array<{ start: number; end: number; at: number }> = []
  const breaks: Array<{ at: number; ms: number }> = []
  let at = 0
  spans.forEach((span, index) => {
    const wait = index === 0 ? 0 : span.start - spans[index - 1]!.end
    if (wait > busy / 20) breaks.push({ at: at + pause / 2, ms: wait })
    at += wait > busy / 20 ? pause : wait
    parts.push({ ...span, at })
    at += span.end - span.start
  })
  const total = Math.max(1, at)
  return {
    busy,
    breaks: breaks.map((item) => ({ at: item.at / total, ms: item.ms })),
    /** Where a moment falls, 0 to 1. */
    at: (time: number) => {
      const part = parts.findLast((item) => item.start <= time)
      return part ? Math.min(1, (part.at + Math.min(time, part.end) - part.start) / total) : 0
    },
  }
}

/** The heatmap's rows: the model, then each kind of tool work. */
export const KINDS = [
  { pose: "Thinking", label: "Model" },
  { pose: "Research", label: "Research" },
  { pose: "Working", label: "Work" },
  { pose: "Scanning", label: "Checks" },
  { pose: "Absorbing", label: "Memory" },
  { pose: "Shielding", label: "Safety" },
] as const

/** How many calls of each kind started in each of `columns` equal slices of the session's span. */
export function heatmap(messages: readonly Message[], columns: number, now: number) {
  const bars = timeline(messages, now)
  const first = Math.min(...bars.map((bar) => bar.start))
  const last = Math.max(...bars.map((bar) => bar.end))
  const width = Math.max(1, last - first)
  const grid = KINDS.map(() => Array.from({ length: columns }, () => 0))
  for (const bar of bars) {
    const row = KINDS.findIndex((kind) => kind.pose === bar.pose)
    grid[row === -1 ? 2 : row]![Math.min(columns - 1, Math.floor(((bar.start - first) / width) * columns))]! += 1
  }
  return { grid, first: bars.length ? first : now, last: bars.length ? last : now }
}

/** One point per step: how long it took, how many tokens it wrote, what it cost. */
export function performance(messages: readonly Message[], now: number) {
  return steps(messages).map((step) => ({
    at: step.time.created,
    latency: (step.time.completed ?? now) - step.time.created,
    output: step.tokens?.output ?? 0,
    cost: step.cost ?? 0,
  }))
}

const PATH_KEYS = ["filePath", "path", "file", "filename", "target"]

/** What a node in the graph is: a tool, or a thing a tool call named. */
export type Thing = "tool" | "file" | "web" | "skill"

/** The things one call named: files by path, pages by URL, searches by query, skills by name. */
const named = (tool: string, input: Record<string, unknown>): Array<{ kind: Exclude<Thing, "tool">; label: string }> => [
  ...PATH_KEYS.flatMap((key) => (typeof input[key] === "string" ? [{ kind: "file" as const, label: input[key] as string }] : [])),
  ...(typeof input.url === "string" ? [{ kind: "web" as const, label: input.url.replace(/^https?:\/\/(www\.)?/, "") }] : []),
  ...(typeof input.query === "string" && /search|fetch|web/i.test(tool) ? [{ kind: "web" as const, label: `? ${input.query}` }] : []),
  ...(/skill/i.test(tool) && typeof input.name === "string" ? [{ kind: "skill" as const, label: input.name }] : []),
]

/**
 * What the session touched and with what: tools and the files, pages, searches and skills they named, with an edge
 * per pair. Calls made inside a Code Mode program (`execute`) count as the calls they are. Only the busiest `limit`
 * nodes are kept.
 */
export function knowledge(messages: readonly Message[], limit = 14) {
  const calls = steps(messages)
    .flatMap(tools)
    .flatMap((tool) => {
      if (tool.state.status === "streaming") return []
      const own = { tool: tool.name, input: tool.state.input }
      if (tool.name !== "execute") return [own]
      const nested = executeCalls(tool.state.metadata?.toolCalls).flatMap((call) => (call.input ? [{ tool: call.tool, input: call.input }] : []))
      return nested.length > 0 ? nested : [own]
    })
  const edges = new Map<string, { tool: string; kind: Exclude<Thing, "tool">; file: string; count: number }>()
  for (const call of calls)
    for (const thing of named(call.tool, call.input)) {
      const key = `${call.tool}\u0000${thing.kind}:${thing.label}`
      edges.set(key, { tool: call.tool, kind: thing.kind, file: thing.label, count: (edges.get(key)?.count ?? 0) + 1 })
    }
  const weight = new Map<string, number>()
  for (const edge of edges.values()) {
    weight.set(`tool:${edge.tool}`, (weight.get(`tool:${edge.tool}`) ?? 0) + edge.count)
    weight.set(`${edge.kind}:${edge.file}`, (weight.get(`${edge.kind}:${edge.file}`) ?? 0) + edge.count)
  }
  const kept = new Set(
    [...weight.entries()]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => id),
  )
  return {
    nodes: [...kept].map((id) => {
      const split = id.indexOf(":")
      return { id, kind: id.slice(0, split) as Thing, label: id.slice(split + 1), weight: weight.get(id)! }
    }),
    edges: [...edges.values()].filter((edge) => kept.has(`tool:${edge.tool}`) && kept.has(`${edge.kind}:${edge.file}`)),
  }
}
