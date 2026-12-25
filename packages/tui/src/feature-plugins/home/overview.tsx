import { ago } from "../system/blackboard-view"
import type { ControlHealth, EvolutionMission, SessionInfo } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { outcomeColor } from "../../ui/visual-language"
import { watchAsks, type Ask } from "../system/needs-you"

const id = "opencode.home.overview"

/** Mission states that are still the person's business on Home (anything not finished). */
const OPEN_MISSION = new Set([
  "draft",
  "authorized",
  "snapshotting",
  "preparing",
  "candidate_ready",
  "developing",
  "paused",
  "blocked",
  "awaiting_approval",
  "promoting",
])
const MISSION_NEEDS_YOU = new Set(["draft", "blocked", "awaiting_approval", "paused"])

export interface SessionRow {
  readonly id: string
  readonly title: string
  readonly mark: string
  readonly state: "working" | "interrupted" | "needs-you" | "idle"
  readonly needs: number
  readonly updated: number
}

/**
 * `§12.2`: what Home says about sessions, from the data the terminal already holds. Root sessions only (subagents
 * belong to their parent), newest first; a session with a pending permission or question counts toward Needs-You, one
 * whose last run was interrupted is offered for resuming, and one still running is background work.
 */
export const homeSessions = (input: {
  readonly sessions: ReadonlyArray<SessionInfo>
  readonly status: (id: string) => "idle" | "running"
  readonly needs: (id: string) => number
  readonly limit?: number
}) => {
  const roots = input.sessions.filter((item) => !item.parentID && !item.time.archived)
  const rows: SessionRow[] = roots
    .map((item) => {
      const needs = input.needs(item.id)
      const running = input.status(item.id) === "running"
      const state: SessionRow["state"] =
        needs > 0 ? "needs-you" : running ? "working" : item.outcome === "interrupted" ? "interrupted" : "idle"
      const mark = state === "needs-you" ? "!" : state === "working" ? "●" : state === "interrupted" ? "↺" : "✓"
      return {
        id: item.id,
        title: item.title?.trim() || "untitled session",
        mark,
        state,
        needs,
        updated: Number(item.time.updated),
      }
    })
    .toSorted((a, b) => b.updated - a.updated)
  return {
    recent: rows.slice(0, input.limit ?? 5),
    interrupted: rows.filter((row) => row.state === "interrupted"),
    background: rows.filter((row) => row.state === "working"),
    needsYou: rows.reduce((sum, row) => sum + row.needs, 0),
    needing: rows.filter((row) => row.needs > 0),
  }
}

/** The warnings worth a line on Home: only what needs the person, never a healthy check. */
export const homeWarnings = (health: ControlHealth | undefined) =>
  (health?.items ?? [])
    .filter(
      (item) =>
        item.status !== "ok" &&
        ["halt", "backups", "connectivity", "audit", "database", "interrupted"].includes(item.area),
    )
    .map((item) => ({
      tone: item.status === "problem" ? ("error" as const) : ("warning" as const),
      text: item.summary,
    }))

/**
 * The studio shortcuts Home offers, each the first of its choices that is a registered command, so a link never points
 * at a command that does not exist (the Intelligence Studio and System Center take over from the Learning Studio and
 * Doctor once they are registered).
 */
export const STUDIO_LINKS: ReadonlyArray<ReadonlyArray<{ readonly id: string; readonly label: string }>> = [
  [{ id: "command.palette.show", label: "Ctrl+P commands" }],
  [{ id: "evolution.studio", label: "/evolve" }],
  [
    { id: "intelligence.studio", label: "/intelligence" },
    { id: "learning.studio", label: "/learning" },
  ],
  [
    { id: "system.center", label: "/system" },
    { id: "system.doctor", label: "/doctor" },
  ],
]

/** What each page is for, in the words of someone who has never opened it. Only registered commands are shown. */
export const GUIDE: ReadonlyArray<{ readonly id: string; readonly label: string; readonly about: string }> = [
  { id: "find.search.home", label: "/find", about: "Get a skill, MCP server or plugin" },
  { id: "orchestration.board", label: "/board", about: "Watch and steer the agents at work" },
  { id: "blackboard.open", label: "/blackboard", about: "What agents know, found and decided" },
  { id: "artifacts.open", label: "/artifacts", about: "Every file they made, also in the browser" },
  { id: "companion.open", label: "/companion", about: "Where a session's time went, as charts" },
  { id: "learning.studio", label: "/learning", about: "What it learned, and teach it yourself" },
  { id: "ultimate.open", label: "/ultimate", about: "Let it work on this computer" },
  { id: "app.connect", label: "/apps", about: "Connect mail, calendar and other apps" },
  { id: "model.tasks", label: "/task-models", about: "Choose which model does what" },
]

export const studioLinks = (registered: ReadonlyArray<string>) => {
  const reachable = new Set([...registered, "command.palette.show"])
  return STUDIO_LINKS.flatMap((choices) => {
    const found = choices.find((choice) => reachable.has(choice.id))
    return found ? [found] : []
  })
}

export const homeEvolution = (missions: ReadonlyArray<EvolutionMission>) => {
  const open = missions
    .filter((item) => OPEN_MISSION.has(item.status))
    .toSorted((a, b) => b.timeUpdated - a.timeUpdated)
  const waiting = open.filter((item) => MISSION_NEEDS_YOU.has(item.status))
  return { open: open.length, waiting: waiting.length, latest: open[0] }
}

export function Overview(props: { context: Plugin.Context }) {
  const theme = props.context.theme
  const dimensions = useTerminalDimensions()
  const [tick, setTick] = createSignal(0)
  // Bursts (a stop report, a backup's progress, a mission's steps) read health and missions again once, when quiet.
  let pending: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (!(type.startsWith("evolution.mission") || type.startsWith("control.") || type === "server.connected")) return
    if (pending) clearTimeout(pending)
    pending = setTimeout(() => {
      pending = undefined
      setTick((value) => value + 1)
    }, 1000)
  })
  onCleanup(() => {
    unsubscribe()
    if (pending) clearTimeout(pending)
  })
  const location = () => (props.context.location ? { location: { directory: props.context.location.directory } } : {})
  const [health] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      (await props.context.client.experimental.control.health(loc).catch(() => undefined))?.data as
        | ControlHealth
        | undefined,
  )
  const [missions] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      ((await props.context.client.experimental.evolution.missions(loc).catch(() => undefined))?.data ??
        []) as ReadonlyArray<EvolutionMission>,
  )
  // The harness's own list of open questions (permissions, forms, safety blocks), for every session, loaded or not.
  const asks = watchAsks(props.context, () => undefined)
  const sessions = createMemo(() =>
    homeSessions({
      sessions: props.context.data.session.list(),
      status: (sessionID) => props.context.data.session.status(sessionID),
      needs: (sessionID) => asks().filter((ask) => ask.sessionID === sessionID).length,
    }),
  )
  const warnings = createMemo(() => homeWarnings(health()))
  const evolution = createMemo(() => homeEvolution(missions() ?? []))
  const model = createMemo(() => props.context.data.location.model.list(props.context.location))
  // Narrow or short terminals keep Home to the prompt: the overview would push it off screen or wrap into columns.
  const visible = () => dimensions().width >= 60 && dimensions().height >= 26
  const rows = () => Math.max(1, Math.min(5, Math.floor((dimensions().height - 22) / 2)))
  const open = (sessionID: string) => props.context.ui.router.navigate({ type: "session", sessionID })
  const studios = createMemo(() =>
    studioLinks(props.context.keymap.commands().flatMap((command) => (command.id ? [command.id] : []))),
  )
  const guide = createMemo(() => {
    const registered = new Set(props.context.keymap.commands().flatMap((command) => (command.id ? [command.id] : [])))
    const room = dimensions().height - 28 - Math.min(rows(), sessions().recent.length)
    return GUIDE.filter((item) => registered.has(item.id)).slice(0, Math.max(0, room))
  })
  const tone = (state: SessionRow["state"]) =>
    state === "needs-you"
      ? outcomeColor(theme, "warning")
      : state === "working"
        ? outcomeColor(theme, "info")
        : state === "interrupted"
          ? outcomeColor(theme, "warning")
          : theme.text.muted

  return (
    <Show when={visible()}>
      <box width="100%" maxWidth={75} flexShrink={0} paddingTop={1} gap={0}>
        <box flexDirection="row" flexWrap="wrap" columnGap={2} flexShrink={0}>
          <text fg={theme.text.muted} flexShrink={0}>
            v{props.context.app.version}
          </text>
          <Show when={sessions().needsYou > 0}>
            <text
              flexShrink={0}
              fg={outcomeColor(theme, "warning")}
              onMouseUp={() => props.context.keymap.dispatch("home.needs-you")}
            >
              ! {sessions().needsYou} need{sessions().needsYou === 1 ? "s" : ""} you
            </text>
          </Show>
          <Show when={sessions().background.length > 0}>
            <text flexShrink={0} fg={outcomeColor(theme, "info")}>
              ● {sessions().background.length} working
            </text>
          </Show>
          <Show when={sessions().interrupted.length > 0}>
            <text
              flexShrink={0}
              fg={outcomeColor(theme, "warning")}
              onMouseUp={() => props.context.keymap.dispatch("home.resume")}
            >
              ↺ {sessions().interrupted.length} to resume
            </text>
          </Show>
          <Show when={evolution().open > 0}>
            <text
              flexShrink={0}
              fg={theme.text.feedback.info.base}
              onMouseUp={() => props.context.keymap.dispatch("evolution.studio")}
            >
              ◇ evolution: {evolution().open} open
              {evolution().waiting > 0 ? `, ${evolution().waiting} waiting for you` : ""}
            </text>
          </Show>
          <Show when={model()?.length === 0}>
            <text flexShrink={0} fg={outcomeColor(theme, "warning")}>
              no model available
            </text>
          </Show>
        </box>
        <For each={warnings().slice(0, 2)}>
          {(warning) => (
            <text fg={theme.text.base}>
              <span style={{ fg: outcomeColor(theme, warning.tone) }}>⊙ </span>
              {warning.text}
            </text>
          )}
        </For>
        <Show when={sessions().recent.length > 0}>
          <box paddingTop={1} flexShrink={0}>
            <text fg={theme.text.muted}>Recent sessions</text>
            <For each={sessions().recent.slice(0, rows())}>
              {(row) => (
                <box flexDirection="row" gap={1} onMouseUp={() => open(row.id)}>
                  <text fg={tone(row.state)}>{row.mark}</text>
                  <text fg={theme.text.base} flexGrow={1} flexShrink={1} wrapMode="none" truncate>
                    {row.title}
                  </text>
                  <text fg={theme.text.muted}>
                    {row.state === "idle" ? ago(row.updated, Date.now()) : row.state === "needs-you" ? `needs you (${row.needs})` : row.state}
                  </text>
                </box>
              )}
            </For>
          </box>
        </Show>
        <Show when={guide().length >= 3}>
          <box paddingTop={1} flexShrink={0}>
            <text fg={theme.text.muted}>What you can open</text>
            <For each={guide()}>
              {(item) => (
                <box flexDirection="row" onMouseUp={() => props.context.keymap.dispatch(item.id)}>
                  <text fg={theme.text.base} width={14} flexShrink={0} wrapMode="none">{item.label}</text>
                  <text fg={theme.text.muted} wrapMode="none" truncate>{item.about}</text>
                </box>
              )}
            </For>
          </box>
        </Show>
        <box flexDirection="row" flexWrap="wrap" columnGap={2} paddingTop={1} flexShrink={0}>
          <For each={studios()}>
            {(item) => (
              <text flexShrink={0} fg={theme.text.muted} onMouseUp={() => props.context.keymap.dispatch(item.id)}>
                {item.label}
              </text>
            )}
          </For>
        </box>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "home.overview", render: () => <Overview context={context} /> })
    // Commands read the questions when they run, so they agree with Home even when Home is not on screen.
    const rows = async () => {
      const asks: ReadonlyArray<Ask> =
        (await context.client.experimental.harness.asks({}).catch(() => undefined))?.data ?? []
      return homeSessions({
        sessions: context.data.session.list(),
        status: (sessionID) => context.data.session.status(sessionID),
        needs: (sessionID) => asks.filter((ask) => ask.sessionID === sessionID).length,
      })
    }
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "home.resume",
          title: "Resume interrupted work: open the newest session whose last run was interrupted",
          group: "Session",
          palette: true,
          run: async () => {
            const target = (await rows()).interrupted[0]
            if (!target) return context.ui.toast.show({ message: "No interrupted session to resume", variant: "info" })
            context.ui.router.navigate({ type: "session", sessionID: target.id })
          },
        },
        {
          id: "home.needs-you",
          title: "Needs you: open the newest session waiting for a permission or an answer (/needs)",
          group: "Session",
          palette: true,
          slash: { name: "needs" },
          run: async () => {
            const target = (await rows()).needing[0]
            if (!target) return context.ui.toast.show({ message: "Nothing is waiting for you", variant: "info" })
            context.ui.router.navigate({ type: "session", sessionID: target.id })
          },
        },
      ],
    }))
  },
})
