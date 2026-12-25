import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { outcomeColor } from "../../ui/visual-language"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { BUDGETS, perfTracker, type BudgetCheck, type BudgetStatus } from "../../util/perf-budget"

const SAMPLE_MS = 2_000
const TICK_MS = 10

interface ProcessSample {
  readonly lagP95: number
  readonly lagMax: number
  readonly cpu: number
  readonly rss: number
}

/** Samples this process over `durationMs` (abortable via `signal`): timer jitter, CPU used, and resident memory. */
export async function measureEventLoop(durationMs = SAMPLE_MS, signal?: AbortSignal): Promise<ProcessSample> {
  const lags: number[] = []
  const cpu = process.cpuUsage()
  const started = performance.now()
  let last = started
  if (!signal?.aborted) {
    await new Promise<void>((done) => {
      const finish = () => {
        clearInterval(timer)
        signal?.removeEventListener("abort", finish)
        done()
      }
      const timer = setInterval(() => {
        const now = performance.now()
        const lag = Math.max(0, now - last - TICK_MS)
        lags.push(lag)
        last = now
        if (now - started < durationMs) return
        finish()
      }, TICK_MS)
      signal?.addEventListener("abort", finish, { once: true })
    })
  }
  const used = process.cpuUsage(cpu)
  const sorted = lags.toSorted((a, b) => a - b)
  const elapsed = Math.max(1, performance.now() - started)
  return {
    lagP95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    lagMax: sorted.at(-1) ?? 0,
    cpu: ((used.user + used.system) / 1000 / elapsed) * 100,
    rss: process.memoryUsage().rss / 1024 / 1024,
  }
}

const STATUS_GLYPH: Record<BudgetStatus, string> = {
  pass: "✓",
  warn: "!",
  over: "✗",
  unmeasured: "?",
}

const STATUS_LABEL: Record<BudgetStatus, string> = {
  pass: "PASS",
  warn: "ADAPTIVE",
  over: "OVER",
  unmeasured: "UNMEASURED",
}

function statusColor(theme: Plugin.Context["theme"], status: BudgetStatus) {
  if (status === "pass") return outcomeColor(theme, "success")
  if (status === "warn") return outcomeColor(theme, "warning")
  if (status === "over") return outcomeColor(theme, "error")
  return theme.text.muted
}

export function PerfPage(props: {
  context: Plugin.Context
  onClose: () => void
  onOpenSystem: () => void
  sampleMs?: number
}) {
  const theme = props.context.theme
  const dimensions = useTerminalDimensions()
  const [snap, setSnap] = createSignal(perfTracker.snapshot())
  const [selected, setSelected] = createSignal(0)
  const [hovered, setHovered] = createSignal<number>()
  const [sampling, setSampling] = createSignal(false)
  const [sample, setSample] = createSignal<ProcessSample>()
  let activeSample: AbortController | undefined
  onCleanup(() => {
    activeSample?.abort()
    activeSample = undefined
  })

  const runSample = async () => {
    if (sampling()) return
    const controller = new AbortController()
    activeSample = controller
    setSampling(true)
    setSnap(perfTracker.snapshot())
    const result = await measureEventLoop(props.sampleMs ?? SAMPLE_MS, controller.signal)
    if (controller.signal.aborted) return
    activeSample = undefined
    setSample(result)
    setSnap(perfTracker.snapshot())
    setSampling(false)
  }

  onMount(() => {
    setSnap(perfTracker.snapshot())
  })

  const rows = createMemo<ReadonlyArray<BudgetCheck>>(() => {
    const current = snap()
    const proc = sample()
    const loopRow: BudgetCheck = {
      id: "event_loop",
      label: "Event-loop lag (2s sample)",
      target: `< ${BUDGETS.inputLatencyMs} ms`,
      measured: proc ? `p95 ${proc.lagP95.toFixed(1)} ms` : sampling() ? "sampling…" : "press r to sample",
      detail: proc
        ? `worst ${proc.lagMax.toFixed(1)} ms · CPU ${proc.cpu.toFixed(1)}% · RSS ${proc.rss.toFixed(0)} MB`
        : "Samples 10 ms timer jitter, CPU%, and resident memory over 2 seconds",
      status: !proc ? "unmeasured" : proc.lagP95 < BUDGETS.inputLatencyMs ? "pass" : "over",
    }
    return [...current.budgets, loopRow]
  })

  const currentRow = () => rows()[selected()] ?? rows()[0]!
  const step = (delta: number) => setSelected((index) => (index + delta + rows().length) % rows().length)
  const narrow = () => dimensions().width < 76
  const summary = createMemo(() => {
    const items = rows()
    const pass = items.filter((item) => item.status === "pass").length
    const over = items.filter((item) => item.status === "over").length
    const warn = items.filter((item) => item.status === "warn").length
    const rss = (sample()?.rss ?? process.memoryUsage().rss / 1024 / 1024).toFixed(0)
    return `${pass}/${items.length} pass${warn > 0 ? ` · ${warn} adaptive` : ""}${over > 0 ? ` · ${over} over` : ""} · RSS ${rss} MB`
  })

  Keymap.createLayer(() => ({
    commands: [
      { bind: "escape", title: "Close performance budgets", group: "Performance", run: props.onClose },
      { bind: "j,down", title: "Next budget", group: "Performance", run: () => step(1) },
      { bind: "k,up", title: "Previous budget", group: "Performance", run: () => step(-1) },
      { bind: "r", title: "Re-sample event loop & refresh budgets", group: "Performance", run: () => void runSample() },
      { bind: "s", title: "Open System Center resource usage", group: "Performance", run: props.onOpenSystem },
    ],
  }))

  return (
    <box
      width="100%"
      height="100%"
      backgroundColor={theme.background.base}
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} flexWrap="wrap" columnGap={2}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          PERFORMANCE BUDGETS
        </text>
        <text fg={theme.text.muted}>{summary()}</text>
      </box>

      <scrollbox flexGrow={1} minHeight={0} border borderColor={theme.border.base} paddingLeft={1} paddingRight={1}>
        <For each={rows()}>
          {(item, index) => {
            const active = () => selected() === index()
            const isHovered = () => hovered() === index()
            const glyph = () => STATUS_GLYPH[item.status]
            return (
              <box
                flexDirection="row"
                justifyContent="space-between"
                flexShrink={0}
                backgroundColor={active() || isHovered() ? theme.background.raised.base : undefined}
                paddingLeft={1}
                paddingRight={1}
                columnGap={1}
                onMouseOver={() => setHovered(index())}
                onMouseOut={() => setHovered((prev) => (prev === index() ? undefined : prev))}
                onMouseUp={() => setSelected(index())}
              >
                <text
                  fg={active() ? theme.text.formfield.selected : theme.text.base}
                  attributes={active() ? TextAttributes.BOLD : undefined}
                  wrapMode="none"
                  truncate
                >
                  <span style={{ fg: statusColor(theme, item.status) }}>{`${glyph()} `}</span>
                  {item.label}
                </text>
                <text fg={theme.text.muted} wrapMode="none" truncate flexShrink={1}>
                  {narrow() ? item.measured : `${item.measured} · target ${item.target}`}
                </text>
              </box>
            )
          }}
        </For>
      </scrollbox>

      <Show when={currentRow()}>
        {(detail) => (
          <box flexDirection="column" border borderColor={theme.border.base} paddingLeft={1} paddingRight={1} flexShrink={0}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">
              {`${detail().label} · `}
              <span style={{ fg: statusColor(theme, detail().status) }}>{STATUS_LABEL[detail().status]}</span>
              {` (target ${detail().target})`}
            </text>
            <text fg={theme.text.base} wrapMode="word">
              {`Measured: ${detail().measured}`}
            </text>
            <text fg={theme.text.muted} wrapMode="word">
              {detail().detail}
            </text>
          </box>
        )}
      </Show>

      <box flexShrink={0}>
        <HintBar
          theme={theme}
          buttons
          text={`${sampling() ? "r Sampling…" : "r Re-sample"} · s System Center · j/k Select · Esc Close`}
        />
      </box>
    </box>
  )
}

/** `/perf`: real runtime performance budgets for this terminal client, usable by both keyboard and mouse. */
export default Plugin.define({
  id: "opencode.perf",
  setup(context) {
    context.ui.router.register({
      name: "perf",
      render: (route) => {
        const data = (route.data ?? {}) as { readonly sessionID?: string }
        const close = () =>
          data.sessionID
            ? context.ui.router.navigate({ type: "session", sessionID: data.sessionID })
            : context.ui.router.navigate({ type: "home" })
        return (
          <PerfPage
            context={context}
            onClose={close}
            onOpenSystem={() =>
              context.ui.router.navigate({
                type: "plugin",
                id: "opencode.system-center",
                name: "system-center",
                data: {
                  section: "resources",
                  ...(data.sessionID ? { sessionID: data.sessionID } : {}),
                },
              })
            }
          />
        )
      },
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "perf.show",
          title: "Performance budgets & measurements (/perf)",
          group: "Help",
          palette: true,
          slash: { name: "perf" },
          run() {
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session"
                ? current.sessionID
                : current.type === "plugin"
                  ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
                  : undefined
            context.ui.router.navigate({
              type: "plugin",
              id: "opencode.perf",
              name: "perf",
              ...(sessionID ? { data: { sessionID } } : {}),
            })
          },
        },
      ],
    }))
  },
})
