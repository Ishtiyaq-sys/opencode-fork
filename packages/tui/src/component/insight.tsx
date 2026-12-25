import { RGBA } from "@opentui/core"
import { createEffect, For, Show } from "solid-js"
import type { Activity, Skin, Theme } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import { palette } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import { heatmap, KINDS, knowledge, performance, squeeze, timeline } from "../companion/insight"
import { CompanionViewRenderable } from "./companion"

/**
 * The session's analytical views, drawn in the bot's own palettes so they read as one harness with the companion.
 * Labels use the harness text colours; marks use the palette of the pose they stand for.
 */
type Look = { skin: Skin; theme: Theme; text: RGBA; muted: RGBA }
type Messages = Parameters<typeof timeline>[0]

const clear = RGBA.fromValues(0, 0, 0, 0)
const ramp = (look: Look, pose: Activity) => palette(look.skin, pose, look.theme, "Task-aware").map((hex) => RGBA.fromHex(hex))

const DOTS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
]

/** A canvas of braille dots, two wide and four high per cell: lines drawn on it look smooth in any terminal font. */
function Dots(props: { width: number; height: number; draw: (put: (x: number, y: number, color: RGBA) => void) => void }) {
  let view: CompanionViewRenderable | undefined
  const paint = () => {
    const target = view
    if (!target) return
    const cells: ({ bits: number; color: RGBA } | undefined)[] = Array.from({ length: props.width * props.height })
    props.draw((x, y, color) => {
      const px = Math.round(x)
      const py = Math.round(y)
      if (px < 0 || py < 0 || px >= props.width * 2 || py >= props.height * 4) return
      const at = Math.floor(py / 4) * props.width + Math.floor(px / 2)
      cells[at] = { bits: (cells[at]?.bits ?? 0) | DOTS[py % 4]![px % 2]!, color }
    })
    for (let y = 0; y < props.height; y++)
      for (let x = 0; x < props.width; x++) {
        const cell = cells[y * props.width + x]
        target.frameBuffer.setCell(x, y, cell ? String.fromCharCode(0x2800 + cell.bits) : " ", cell?.color ?? clear, clear, 0)
      }
    target.requestRender()
  }
  createEffect(paint)
  return (
    <companion_view
      ref={(renderable: CompanionViewRenderable) => {
        view = renderable
        renderable.resized = paint
      }}
      width={props.width}
      height={props.height}
      flexShrink={0}
    />
  )
}

const seconds = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`)
const empty = (look: Look, what: string) => <text fg={look.muted}>{`No ${what} in this session yet.`}</text>

/** Each kind of node in the palette of the pose that does that work. */
const POSE = { tool: "Working", file: "Scanning", web: "Research", skill: "Absorbing" } as const
const GROUPS = [
  { kind: "file", label: "Files" },
  { kind: "web", label: "Web" },
  { kind: "skill", label: "Skills" },
] as const

const fit = (text: string, width: number) => (text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`)
const Heading = (props: { look: Look; title: string; hint: string }) => (
  <text wrapMode="none" truncate>
    <span style={{ fg: props.look.text }}>{props.title}</span>
    <span style={{ fg: props.look.muted }}>{`  ${props.hint}`}</span>
  </text>
)

/** Tools on the left, what they touched on the right, a curve for each pair: read it left to right. */
export function KnowledgeGraph(props: { messages: Messages; look: Look; width: number; height: number }) {
  const rows = () => Math.max(6, props.height - 2)
  const graph = () => knowledge(props.messages, rows() + 4)
  const left = () => Math.min(22, Math.max(10, Math.floor(props.width * 0.18)))
  const right = () => Math.max(16, Math.floor(props.width * 0.42))
  const middle = () => Math.max(4, props.width - left() - right() - 2)
  const shown = () => {
    const nodes = graph().nodes
    const things: Array<{ y: number; heading?: string; node?: (typeof nodes)[number] }> = []
    for (const group of GROUPS) {
      const members = nodes.filter((node) => node.kind === group.kind)
      if (members.length === 0 || things.length + 2 > rows()) continue
      if (things.length > 0) things.push({ y: things.length })
      things.push({ y: things.length, heading: group.label })
      for (const node of members.slice(0, rows() - things.length)) things.push({ y: things.length, node })
    }
    const tools = nodes.filter((node) => node.kind === "tool").slice(0, rows())
    // Spread over the same height as the things, so the curves fan out instead of crossing.
    const step = tools.length > 1 ? Math.max(1, Math.min(4, Math.floor((things.length - 1) / (tools.length - 1)))) : 0
    const top = Math.max(0, Math.floor((things.length - 1 - step * (tools.length - 1)) / 2))
    return { things, tools: tools.map((node, index) => ({ node, y: top + index * step })) }
  }
  const height = () => Math.min(rows(), Math.max(shown().things.length, (shown().tools.at(-1)?.y ?? 0) + 1))
  return (
    <Show when={graph().nodes.length > 0} fallback={empty(props.look, "files, pages, searches or skills used by tools")}>
      <box flexDirection="column">
        <Heading look={props.look} title="What this session touched" hint="tool → file, page, search or skill · the number is how often" />
        <box height={1} />
        <box flexDirection="row" height={height()} flexShrink={0}>
          <box position="relative" width={left()} height={height()} flexShrink={0}>
            <For each={shown().tools}>
              {(item) => (
                <text position="absolute" right={0} top={item.y} wrapMode="none">
                  <span style={{ fg: props.look.text }}>{fit(item.node.label, left() - 7)}</span>
                  <span style={{ fg: props.look.muted }}>{` ${item.node.weight}`}</span>
                  <span style={{ fg: ramp(props.look, POSE.tool)[5] }}> ●</span>
                </text>
              )}
            </For>
          </box>
          <Dots
            width={middle()}
            height={height()}
            draw={(put) => {
              const view = shown()
              const tools = new Map(view.tools.map((item) => [item.node.id, item.y]))
              const things = new Map(view.things.flatMap((item) => (item.node ? [[item.node.id, item.y] as const] : [])))
              const w = middle() * 2 - 1
              for (const edge of graph().edges.toSorted((a, b) => a.count - b.count)) {
                const from = tools.get(`tool:${edge.tool}`)
                const to = things.get(`${edge.kind}:${edge.file}`)
                if (from === undefined || to === undefined) continue
                const color = ramp(props.look, POSE[edge.kind])[edge.count > 1 ? 5 : 3]!
                const a = from * 4 + 1.5
                const b = to * 4 + 1.5
                const steps = Math.ceil(Math.max(w, Math.abs(b - a)) * 1.5)
                for (let i = 0; i <= steps; i++) {
                  const t = i / steps
                  put(t * w, a + (b - a) * (t * t * (3 - 2 * t)), color)
                }
              }
            }}
          />
          <box position="relative" width={right()} height={height()} flexShrink={0}>
            <For each={shown().things}>
              {(item) => (
                <text position="absolute" left={0} top={item.y} wrapMode="none">
                  <Show when={item.node} fallback={<span style={{ fg: props.look.muted }}>{item.heading ? `  ${item.heading}` : ""}</span>}>
                    {(node) => (
                      <>
                        <span style={{ fg: ramp(props.look, POSE[node().kind])[5] }}>● </span>
                        <span style={{ fg: props.look.text }}>{fit(nameOf(node().kind, node().label), right() - 8)}</span>
                        <span style={{ fg: props.look.muted }}>{` ${node().weight}`}</span>
                      </>
                    )}
                  </Show>
                </text>
              )}
            </For>
          </box>
        </box>
      </box>
    </Show>
  )
}

const nameOf = (kind: keyof typeof POSE, label: string) =>
  kind === "file" ? label.split("/").slice(-2).join("/") : label.startsWith("? ") ? `“${label.slice(2)}”` : label

/** How busy each kind of work was across the session, darker to brighter, and what took the time. */
export function ActivityHeatmap(props: { messages: Messages; look: Look; width: number; now: number }) {
  const NAME = 10
  const TOTAL = 18
  const columns = () => Math.max(4, props.width - NAME - TOTAL)
  const map = () => heatmap(props.messages, columns(), props.now)
  const peak = () => Math.max(1, ...map().grid.flat())
  const bars = () => timeline(props.messages, props.now)
  const spent = (pose: string) => bars().filter((bar) => bar.pose === pose).reduce((sum, bar) => sum + bar.end - bar.start, 0)
  const longest = () =>
    [...Map.groupBy(bars(), (bar) => bar.label)]
      .map(([label, list]) => ({ label, calls: list.length, failed: list.filter((bar) => bar.failed).length, ms: list.reduce((sum, bar) => sum + bar.end - bar.start, 0) }))
      .toSorted((a, b) => b.ms - a.ms)
      .slice(0, 8)
  const most = () => Math.max(1, longest()[0]?.ms ?? 1)
  return (
    <Show when={map().grid.flat().some((count) => count > 0)} fallback={empty(props.look, "calls")}>
      <box flexDirection="column">
        <Heading look={props.look} title="When each kind of work happened" hint="left is the start, right is now · brighter means more calls at once" />
        <box height={1} />
        <For each={KINDS}>
          {(kind, row) => {
            const shades = ramp(props.look, kind.pose)
            const calls = () => map().grid[row()]!.reduce((sum, count) => sum + count, 0)
            return (
              <text wrapMode="none">
                <span style={{ fg: calls() > 0 ? props.look.text : props.look.muted }}>{kind.label.padEnd(NAME)}</span>
                <For each={map().grid[row()]}>
                  {(count) => <span style={{ fg: count === 0 ? shades[1] : shades[Math.min(5, 3 + Math.round((count / peak()) * 2))] }}>{count === 0 ? "·" : "█"}</span>}
                </For>
                <span style={{ fg: props.look.muted }}>{calls() > 0 ? `  ${calls()} · ${seconds(spent(kind.pose))}` : "  none"}</span>
              </text>
            )
          }}
        </For>
        <text fg={props.look.muted} wrapMode="none">
          {`${"".padEnd(NAME)}${"start".padEnd(Math.max(6, columns() - 3))}now  over ${seconds(map().last - map().first)}`}
        </text>
        <box height={1} />
        <Heading look={props.look} title="What took the time" hint="all calls of a tool added up" />
        <box height={1} />
        <For each={longest()}>
          {(item) => {
            const track = () => Math.max(6, Math.min(60, props.width - 48))
            return (
              <text wrapMode="none">
                <span style={{ fg: props.look.text }}>{fit(item.label, 18).padEnd(20)}</span>
                <span style={{ fg: ramp(props.look, item.label === "model" ? "Thinking" : "Working")[4] }}>{bar((item.ms / most()) * track()).padEnd(track() + 1)}</span>
                <span style={{ fg: props.look.muted }}>{`${seconds(item.ms).padStart(7)}  ${item.calls} call${item.calls === 1 ? "" : "s"}`}</span>
                <span style={{ fg: ramp(props.look, "Error")[4] }}>{item.failed > 0 ? `  ${item.failed} failed` : ""}</span>
              </text>
            )
          }}
        </For>
      </box>
    </Show>
  )
}

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"]
/** A bar to an eighth of a cell; something that happened is never drawn as nothing. */
const bar = (cells: number) => {
  const eighths = Math.max(1, Math.round(cells * 8))
  return "█".repeat(Math.floor(eighths / 8)) + EIGHTHS[eighths % 8]
}

/** Every model call and tool call from its start to its end, newest at the bottom; a running one reaches now. */
export function ExecutionTimeline(props: { messages: Messages; look: Look; width: number; height: number; now: number }) {
  const all = () => timeline(props.messages, props.now)
  const bars = () => all().slice(-Math.max(1, props.height - 4))
  const scale = () => squeeze(bars())
  const about = () => (props.width >= 90 ? Math.min(44, Math.floor(props.width * 0.26)) : 0)
  const track = () => Math.max(8, props.width - 25 - about())
  const spent = (model: boolean) => all().filter((item) => (item.label === "model") === model).reduce((sum, item) => sum + item.end - item.start, 0)
  return (
    <Show when={bars().length > 0} fallback={empty(props.look, "steps")}>
      <box flexDirection="column">
        <Heading
          look={props.look}
          title="Step by step"
          hint={`newest at the bottom · model ${seconds(spent(true))}, tools ${seconds(spent(false))}${all().length > bars().length ? ` · last ${bars().length} of ${all().length}` : ""}${scale().breaks.length > 0 ? " · ┊ a wait, not drawn to scale" : ""}`}
        />
        <box height={1} />
        <For each={bars()}>
          {(item) => {
            const from = () => Math.floor(scale().at(item.start) * (track() - 1))
            const long = () => Math.max(0.125, (scale().at(item.end) - scale().at(item.start)) * (track() - 1))
            const gap = () => {
              const cells = Array.from({ length: from() }, () => " ")
              for (const wait of scale().breaks) {
                const at = Math.floor(wait.at * (track() - 1))
                if (at < cells.length) cells[at] = "┊"
              }
              return cells.join("")
            }
            return (
              <text wrapMode="none">
                <span style={{ fg: item.failed ? ramp(props.look, "Error")[4] : item.label === "model" ? props.look.muted : props.look.text }}>{fit(item.label, 13).padEnd(15)}</span>
                <span style={{ fg: props.look.muted }}>{about() > 0 ? fit(item.detail, about() - 2).padEnd(about()) : ""}</span>
                <span style={{ fg: ramp(props.look, "Idle")[2] }}>{gap()}</span>
                <span style={{ fg: ramp(props.look, item.failed ? "Error" : item.pose)[4] }}>{bar(long())}</span>
                <span style={{ fg: props.look.muted }}>{item.running ? " running" : ` ${seconds(item.end - item.start)}${item.failed ? " failed" : ""}`}</span>
              </text>
            )
          }}
        </For>
      </box>
    </Show>
  )
}

/** One value per step as a smooth line over its own scale, with the scale written beside it. */
function Series(props: { look: Look; title: string; hint: string; values: number[]; format: (value: number) => string; pose: Activity; width: number; height: number }) {
  const AXIS = 9
  const peak = () => Math.max(1, ...props.values)
  const average = () => props.values.reduce((sum, value) => sum + value, 0) / Math.max(1, props.values.length)
  const plot = () => Math.max(2, props.height - 1)
  const color = () => ramp(props.look, props.pose)[5]!
  return (
    <box flexDirection="column" flexShrink={0}>
      <Heading look={props.look} title={props.title} hint={`${props.hint} · average ${props.format(average())} · peak ${props.format(peak())} · last ${props.format(props.values.at(-1) ?? 0)}`} />
      <box flexDirection="row" height={plot()} flexShrink={0}>
        <box position="relative" width={AXIS} height={plot()} flexShrink={0}>
          <text position="absolute" right={1} top={0} fg={props.look.muted}>{props.format(peak())}</text>
          <Show when={plot() >= 5}>
            <text position="absolute" right={1} top={Math.floor((plot() - 1) / 2)} fg={props.look.muted}>{props.format(peak() / 2)}</text>
          </Show>
          <text position="absolute" right={1} top={plot() - 1} fg={props.look.muted}>0</text>
        </box>
        <Dots
          width={Math.max(4, props.width - AXIS)}
          height={plot()}
          draw={(put) => {
            const w = Math.max(4, props.width - AXIS) * 2
            const h = plot() * 4
            const faint = ramp(props.look, "Idle")[2]!
            for (const y of [0, Math.floor((h - 1) / 2), h - 1]) for (let x = 0; x < w; x += y === h - 1 ? 1 : 6) put(x, y, faint)
            const list = props.values
            const at = (index: number) => ({ x: list.length === 1 ? 0 : (index / (list.length - 1)) * (w - 1), y: (h - 2) * (1 - list[index]! / peak()) })
            list.forEach((_, index) => {
              const here = at(index)
              const before = index === 0 ? here : at(index - 1)
              // Eased between two steps, so the line bends instead of breaking at each one; it still passes through every value.
              const steps = Math.max(1, Math.ceil(Math.max(here.x - before.x, Math.abs(here.y - before.y)) * 1.5))
              for (let i = 0; i <= steps; i++) {
                const t = i / steps
                put(before.x + (here.x - before.x) * t, before.y + (here.y - before.y) * (t * t * (3 - 2 * t)), color())
              }
            })
          }}
        />
      </box>
    </box>
  )
}

/** How fast, how much and how costly each step was: one chart each, because their scales have nothing in common. */
export function PerformanceMonitor(props: { messages: Messages; look: Look; width: number; height: number; now: number }) {
  const points = () => performance(props.messages, props.now)
  const total = () => points().reduce((sum, point) => sum + point.cost, 0)
  const each = () => Math.max(4, Math.min(14, Math.floor((props.height - 3) / 2)))
  const count = (value: number) => (value >= 10_000 ? `${(value / 1000).toFixed(0)}k` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value)))
  return (
    <Show when={points().length > 0} fallback={empty(props.look, "steps")}>
      <box flexDirection="column">
        <Series look={props.look} title="Time per step" hint="lower is faster" values={points().map((point) => point.latency)} format={seconds} pose="Working" width={props.width} height={each()} />
        <box height={1} />
        <Series look={props.look} title="Tokens written per step" hint="how much the model answered" values={points().map((point) => point.output)} format={count} pose="Talking" width={props.width} height={each()} />
        <text fg={props.look.muted} wrapMode="none">{`${"".padEnd(9)}step 1 → ${points().length}${total() > 0 ? ` · $${total().toFixed(4)} spent, $${(total() / points().length).toFixed(4)} a step` : ""}`}</text>
      </box>
    </Show>
  )
}
