import { detectTerminal } from "../../util/terminal-capability"
import { linear, setCompanionActive } from "../../util/view-mode"
import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, createSignal, Match, onCleanup, Show, Switch, untrack } from "solid-js"
import { Behavior, BotSprite, Companion, setShade, themeNear } from "../../component/companion"
import { ActivityHeatmap, ExecutionTimeline, KnowledgeGraph, PerformanceMonitor } from "../../component/insight"
import { BEHAVIORS, MOTION_INFO } from "../../../../../vendor/companion/ethereal-nexus/src/index.mjs"
import { companionSnapshot, monthOf } from "../../companion/snapshot"
import { ambientPose, evolve, expires, fresh, observeChildren, pose, reconnected, step, type Live } from "../../companion/activity"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { useToast } from "../../ui/toast"
import { ACTS, DESCRIPTIONS, SKINS, THEMES, FORMS } from "../../../../../vendor/companion/ethereal-v5/src/index.mjs"
import { EXPERIMENTS } from "../../../../../vendor/companion/ethereal-v5/src/extensions.mjs"
import type { LiveSettings } from "../../../../../vendor/companion/ethereal-v5/src/live.mjs"
import { SESSION_SIDEBAR_WIDTH } from "../../ui/layout"
import { Button, ButtonBar } from "../../ui/button"
import { clampVisualFps, VISUAL_FPS_CHOICES } from "../../util/perf-budget"
import { spendText, watchSnapshot, type Snapshot } from "./snapshot"

const id = "opencode.companion"

/** What a person set for the companion. The frames are never stored, only these choices and the month the bot was picked in. */
export interface Prefs {
  enabled: boolean
  skin: LiveSettings["skin"]
  /** A bot theme, or `Auto` to take the colours of the harness theme. */
  theme: LiveSettings["theme"] | "Auto"
  placement: LiveSettings["placement"]
  pixel: LiveSettings["pixel"]
  level: number
  autoLevel: boolean
  /** The stage follows this month's words against the milestones (block 5.2); off means `autoLevel` or the fixed `level`. */
  monthly?: boolean
  children: boolean
  reducedMotion: boolean
  ascii: boolean
  experimental: boolean
  experiment: string
  /** Task-aware colours change with what the bot does; Fixed keeps the theme's colours. */
  colorMode: LiveSettings["colorMode"]
  fps: number
  /** How bright the bot is drawn, in percent. The approved palettes are unchanged; this only scales what is painted. */
  shade: number
  /** Idle this long, the bot falls asleep. */
  idleSeconds: number
  /** Which defaults this record was written under; older records are moved to the current ones once. */
  version?: number
  /** `YYYY-MM` the bot was picked in. A new month resets the bot to the default until another is picked. */
  month: string
}

const initial = (): Prefs => ({
  enabled: true,
  skin: "Ethereal",
  theme: "Auto",
  placement: "Floating",
  pixel: "Medium",
  level: 3,
  autoLevel: false,
  monthly: true,
  children: true,
  reducedMotion: false,
  ascii: false,
  experimental: false,
  experiment: EXPERIMENTS[0] ?? "",
  colorMode: "Task-aware",
  fps: 8,
  shade: 65,
  idleSeconds: 120,
  month: "",
  version: 3,
})

/** Words a month (input, output and reasoning; cache re-reads excluded) at which each stage begins: owner decision 2026-12-11. */
export const MILESTONES = [0, 500_000, 1_500_000, 3_000_000, 6_000_000, 10_000_000, 18_000_000, 30_000_000, 50_000_000, 80_000_000]

/** The stage, 1 to 10, that this many words a month has reached. */
export const stageOf = (words: number) => MILESTONES.filter((at) => words >= at).length

/** The bot a person picked, or the default once the month they picked it in is over. */
export const botFor = (prefs: Pick<Prefs, "skin" | "month">, now: Date) =>
  prefs.month === monthOf(now) ? prefs.skin : initial().skin

/** Cells to reserve above the input: the placement's own size, less when the terminal is short. Under 9 rows it draws one status line. */
export function reserve(placement: Prefs["placement"], hasChildren: boolean, terminal: { width: number; height: number }) {
  const wanted = placement === "Floating" ? { width: 38, height: hasChildren ? 27 : 18 } : placement === "Monitor" ? { width: 46, height: 26 } : { width: 60, height: 32 }
  return {
    width: Math.max(1, Math.min(wanted.width, terminal.width - 4)),
    height: Math.max(0, Math.min(wanted.height, terminal.height - 10)),
  }
}


/** Every motion the packages draw: the 30 motion studies, the 20 activities and the 8 experiments, each once. */
export const MOTIONS = [...new Set([...BEHAVIORS, ...ACTS, ...EXPERIMENTS])]

/** The motion study each one-off pose plays in the bot's place: a real event, never a guess (Nexus DESIGN-SPEC). */
export const EVENT_MOTION: Partial<Record<string, string>> = {
  Materialize: "Portal travel",
  Spawning: "Child spawning",
  Merging: "Fusion",
  Absorbing: "Knowledge bloom",
  Evolving: "Evolution",
  Repairing: "Recovery",
}

/** What a motion shows, in the package's own words. */
export const motionInfo = (motion: string) =>
  MOTION_INFO[motion] ?? (DESCRIPTIONS as Record<string, string>)[motion] ?? (EXPERIMENTS.includes(motion) ? "Experimental animation" : "")

/** The companion page's tabs: the bot, its numbers, and the four analytical views. */
const TABS = [
  { id: "bot", label: "Bot" },
  { id: "stats", label: "Stats" },
  { id: "graph", label: "Graph" },
  { id: "heatmap", label: "Heatmap" },
  { id: "timeline", label: "Timeline" },
  { id: "monitor", label: "Monitor" },
] as const

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

/** The numbers the small bot has no room for, as plain lines for the page's Stats tab. Only what the snapshot knows is listed. */
export function statLines(snapshot: Snapshot, doing?: string) {
  return [
    doing ? `Doing       ${doing}` : undefined,
    `Status      ${snapshot.status} · ${snapshot.activity.steps} step${snapshot.activity.steps === 1 ? "" : "s"} · revision ${snapshot.revision}`,
    snapshot.activity.lastError ? `Last error  ${snapshot.activity.lastError}` : undefined,
    `Tokens      in ${compact.format(snapshot.context.input)} · out ${compact.format(snapshot.context.output)} · cache read ${compact.format(snapshot.context.cache.read)}`,
    `Cost        ${spendText(snapshot.cost) ?? "none yet"}${snapshot.cost.budget ? ` · ${Math.round(snapshot.cost.budget.percent)}% of the ${snapshot.cost.budget.scope} ${snapshot.cost.budget.unit === "tokens" ? "token " : ""}budget` : ""}`,
    snapshot.checkpoint ? `Checkpoint  ${snapshot.checkpoint.reason}` : undefined,
    `Helpers     ${snapshot.children.length === 0 ? "none" : snapshot.children.map((child) => `${child.role ?? "helper"} ${child.state}`).join(" · ")}`,
    `Needs you   ${snapshot.asks.length === 0 ? "nothing" : snapshot.asks.map((ask) => ask.question).join(" · ")}`,
    ...snapshot.progress.parts.map((part) => `${part.status === "satisfied" ? "✓" : part.status === "waived" ? "–" : "○"} ${part.text ?? part.id}`),
  ].filter((line): line is string => line !== undefined)
}

/** What the event stream has said about each session, kept for the whole app so a page opened later still knows it. */
type Lives = { all: () => Record<string, Live>; change: (sessionID: string, next: (live: Live) => Live) => void }

/** The record for events that belong to no session: learning jobs and procedures, evolution missions, Stop-All. */
export const AMBIENT = "ambient"
/** Event types folded into the ambient record. Anything else without a session is not the companion's to show. */
export const ambientEvent = (type: string) =>
  type.startsWith("learning.") || type.startsWith("evolution.") || type === "control.stop.finished" || type === "control.halt.changed"

/**
 * Where one event goes: a session's own events to that session; an orchestration run's events to the session that
 * started the run (learned from `run.started`, or from the first node, which the caller delegated to directly); the rest
 * to the ambient record. Returns undefined for an event no bot shows.
 */
export function routeEvent(details: { type: string; data?: Record<string, unknown> }, callers: Map<string, string>): string | undefined {
  const data = details.data ?? {}
  if (details.type.startsWith("orchestration.")) {
    const runID = typeof data.runID === "string" ? data.runID : undefined
    if (!runID) return undefined
    if (details.type === "orchestration.run.started" && typeof data.callerSessionID === "string") callers.set(runID, data.callerSessionID)
    if (details.type === "orchestration.node.started" && data.hops === 0 && typeof data.parentSessionID === "string" && !callers.has(runID))
      callers.set(runID, data.parentSessionID)
    const caller = callers.get(runID)
    if (details.type === "orchestration.run.ended") callers.delete(runID)
    // shortcut: a run whose start this app never saw and whose first node is already running reaches no bot until its next run.
    return caller
  }
  if (typeof data.sessionID === "string" && data.sessionID) return data.sessionID
  return ambientEvent(details.type) ? AMBIENT : undefined
}

/**
 * The companion's snapshot for one session: the server snapshot (`G1`) plus what the live event stream says the session
 * is doing. The revision is counted here, because the package ignores a revision it has seen and the pose changes
 * between server revisions.
 */
function watchCompanion(context: Plugin.Context, sessionID: () => string | undefined, lives: Lives) {
  const snapshot = watchSnapshot(context, sessionID)
  const [now, setNow] = createSignal(Date.now())
  const live = () => {
    const id = sessionID()
    return (id && lives.all()[id]) || fresh()
  }
  const ambient = () => lives.all()[AMBIENT]
  createEffect(() => {
    const id = sessionID()
    const children = snapshot()?.children
    if (id && children) lives.change(id, (current) => observeChildren(current, children, Date.now()))
  })
  // A pose that ends by itself (a switch, a celebration) is looked at again when it ends.
  createEffect(() => {
    const times = [expires(live(), now()), ambient() ? expires(ambient()!, now()) : undefined].filter((time): time is number => time !== undefined)
    const at = times.length === 0 ? undefined : Math.min(...times)
    if (at === undefined) return
    const timer = setTimeout(() => setNow(Date.now()), at - Date.now() + 10)
    onCleanup(() => clearTimeout(timer))
  })
  let revision = 0
  let last = ""
  const mapped = createMemo(() => {
    const current = snapshot()
    // A session nothing has happened in since the server started is still a session: the bot rests there, idle.
    if (!current) return undefined
    // An event changes the live record; reading the clock here keeps a fresh pose fresh.
    const next = companionSnapshot(current, live(), Math.max(now(), Date.now()), 0, ambient())
    const signature = JSON.stringify(next)
    if (signature !== last) {
      last = signature
      revision += 1
    }
    return { ...next, revision }
  })
  /** The §12.8 state in words, for the page and the compact helper; the package itself takes no label. */
  const label = createMemo(() => {
    const current = snapshot()
    return current ? pose(current, live(), Math.max(now(), Date.now()), ambient()).label : undefined
  })
  return Object.assign(mapped, { label })
}

export default Plugin.define({
  id,
  setup(context) {
    const [prefs, update] = context.storage.store("prefs", { initial: initial() })
    // Version 2: the bot holds its stage instead of shrinking to a dot when idle, sleeps after two minutes, and has deeper colours.
    if ((prefs.version ?? 1) < 2)
      void update((draft) => void Object.assign(draft, { autoLevel: false, idleSeconds: Math.max(draft.idleSeconds ?? 30, 120), shade: initial().shade, version: 2 }))
    // Version 3: the stage follows this month's words.
    if ((prefs.version ?? 1) < 3) void update((draft) => void Object.assign(draft, { monthly: true, version: 3 }))
    // This month's words, from the server's own session stats; read at start and after each run, never polled.
    const [words, setWords] = createSignal<number>()
    const [statsFailed, setStatsFailed] = createSignal(false)
    const readMonth = () => {
      const now = new Date()
      setStatsFailed(false)
      void context.client.experimental.session
        .stats({ from: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", tools: "none" })
        .then((stats) => {
          const before = words()
          const next = stats.tokens.input + stats.tokens.output + stats.tokens.reasoning
          setWords(next)
          // A milestone crossed while the harness runs is a real evolution: the bot plays it.
          const route = context.ui.router.current()
          if (before !== undefined && stageOf(next) > stageOf(before) && route.type === "session") lives.change(route.sessionID, (current) => evolve(current, Date.now()))
        })
        .catch(() => setStatsFailed(true))
    }
    readMonth()
    context.data.on("session.execution.succeeded", () => readMonth())
    context.data.on("server.connected", () => readMonth())
    const stage = () => {
      const count = words()
      return prefs.monthly !== false && count !== undefined ? stageOf(count) : prefs.level
    }
    // A terminal that shows no colour gets the text-only bot whatever the setting says.
    const colorless = detectTerminal(process.env, { columns: 80, rows: 24 }).color === "ascii"
    const settings = () => ({ ...prefs, fps: clampVisualFps(prefs.fps), level: stage(), autoLevel: prefs.monthly === false && prefs.autoLevel, ascii: prefs.ascii || colorless || linear(), reducedMotion: prefs.reducedMotion || linear(), skin: botFor(prefs, new Date()) })
    // A bot is picked once a month, so the first launch of a new month asks again.
    let reminded = false

    const [open, setOpen] = createSignal("")
    const [all, setAll] = createSignal<Record<string, Live>>({})
    // shortcut: one record per session seen this run, never dropped; fine for the sessions one person opens, prune if that grows.
    const lives: Lives = { all, change: (sessionID, next) => setAll((current) => ({ ...current, [sessionID]: next(current[sessionID] ?? fresh()) })) }
    // A reconnect may have missed a run's end event, so the live "running" flag is dropped and the refetched snapshot decides.
    // Standing states and one-off poses go too: the events that would end them may be among those missed. A halt is read
    // again, so a harness that is still halted shows Paused at once.
    // A run's caller never changes, so the map is kept across reconnects: a run still going reaches its bot afterwards.
    const callers = new Map<string, string>()
    // A halt event heard while the read was out is newer than the read's answer, so the answer is then dropped.
    let haltEvents = 0
    context.data.on("control.halt.changed", () => void (haltEvents += 1))
    context.data.on("control.stop.finished", () => void (haltEvents += 1))
    const readHalt = () => {
      const before = haltEvents
      void context.client.experimental.control
        .halt()
        .then((result) => {
          if (result.data.halted && haltEvents === before)
            lives.change(AMBIENT, (current) => step(current, { type: "control.halt.changed", data: { halted: true } }, Date.now()))
        })
        .catch(() => undefined)
    }
    context.data.on("server.connected", () => {
      setAll((current) => Object.fromEntries(Object.entries(current).map(([id, live]) => [id, reconnected(live)])))
      readHalt()
    })
    // One listener for every session, so the bot and its page agree on what happened, whenever each was opened.
    context.data.listen((event) => {
      const details = event.details as { type: string; data?: Record<string, unknown> }
      const target = routeEvent(details, callers)
      if (target) lives.change(target, (current) => step(current, details as { type: string; data: Record<string, unknown> }, Date.now()))
    })
    const theme = () => {
      if (prefs.theme !== "Auto") return prefs.theme
      const [r, g, b] = context.theme.background.action.primary.base.toInts()
      return themeNear([r, g, b])
    }
    const configured = (): Partial<LiveSettings> => ({ ...settings(), theme: theme() })

    // The full bot docks at the foot of the session sidebar, in cells of its own: it never covers the chat or takes the
    // clicks meant for it. Without a sidebar a compact helper sits in its own row above the prompt instead.
    const [docked, setDocked] = createSignal(0)
    const playing = (sessionID: () => string | undefined) => {
      const mapped = watchCompanion(context, sessionID, lives)
      // Verified success plays the Celebration motion for four seconds.
      const verified = createMemo(() => mapped()?.activity === "Success" && mapped()?.verified === true && !settings().reducedMotion)
      const [celebrating, setCelebrating] = createSignal(false)
      createEffect(() => {
        if (!verified()) return setCelebrating(false)
        setCelebrating(true)
        const timer = setTimeout(() => setCelebrating(false), 4000)
        onCleanup(() => clearTimeout(timer))
      })
      // A one-off fact plays its Nexus motion study for as long as the pose holds; the steady poses stay the package's own.
      const motion = createMemo(() => {
        if (settings().reducedMotion) return undefined
        if (celebrating()) return "Celebration"
        const activity = mapped()?.activity
        return activity ? EVENT_MOTION[activity] : undefined
      })
      return { mapped, celebrating, motion }
    }
    const openPage = (sessionID: string) => {
      setOpen(sessionID)
      context.ui.router.navigate({ type: "plugin", name: "companion", data: { sessionID } })
    }
    context.ui.slot({
      prepend: "sidebar.footer",
      render: (input) => {
        const toast = useToast()
        const dimensions = useTerminalDimensions()
        createEffect(() => setShade((prefs.shade ?? initial().shade) / 100))
        setDocked((count) => count + 1)
        onCleanup(() => setDocked((count) => count - 1))
        const bot = playing(() => input.sessionID)
        // The package's parent is 38×18 cells and a helper row adds 9; the sidebar and half the screen are the limits.
        const size = createMemo(() => {
          const wanted = reserve(prefs.placement, (bot.mapped()?.children?.length ?? 0) > 0, dimensions())
          return { width: Math.min(wanted.width, SESSION_SIDEBAR_WIDTH - 4), height: Math.min(wanted.height, Math.floor(dimensions().height / 2)) }
        })
        // Only someone who picked a bot in an earlier month is asked again; a first launch just shows the default bot.
        untrack(() => {
          if (reminded || prefs.month === "" || prefs.month === monthOf(new Date())) return
          reminded = true
          toast.show({ variant: "info", message: "New month: pick this month's bot with /ethereal", duration: 6000 })
        })
        return (
          <Show when={prefs.enabled && bot.mapped() && size().height >= 6}>
            <box width={size().width} height={size().height} flexShrink={0}>
              <Show
                when={bot.motion()}
                fallback={
                  <Companion
                    sessionID={input.sessionID}
                    snapshot={bot.mapped()}
                    settings={configured()}
                    width={size().width}
                    height={size().height}
                    onOpen={() => openPage(input.sessionID)}
                    onError={(error) => toast.error(error instanceof Error ? error : new Error(String(error)))}
                  />
                }
              >
                {(motion) => (
                  <box id={motion() === "Celebration" ? "companion-celebration" : "companion-motion"}>
                    <Behavior behavior={motion()} skin={settings().skin} level={stage()} moving theme={context.theme} width={size().width} height={size().height} />
                  </box>
                )}
              </Show>
            </box>
          </Show>
        )
      },
    })

    // The compact companion (INTEGRATION.md section 1, small terminals): one helper sprite and what it is doing, in words.
    context.ui.slot({
      prepend: "session.composer.top",
      render: (input) => {
        createEffect(() => setShade((prefs.shade ?? initial().shade) / 100))
        createEffect(() => setCompanionActive(prefs.enabled))
        onCleanup(() => setCompanionActive(false))
        const bot = playing(() => input.sessionID)
        const activity = () => (bot.celebrating() ? "Success" : (bot.mapped()?.activity ?? "Idle"))
        const still = () => settings().reducedMotion || activity() === "Idle" || activity() === "Sleeping"
        const dimensions = useTerminalDimensions()
        // A short terminal keeps every row for the chat; the footer's Companion button still opens the full bot.
        const rows = () => (dimensions().height >= 40 ? 5 : dimensions().height >= 30 ? 3 : 0)
        return (
          <Show when={prefs.enabled && docked() === 0 && bot.mapped() && rows() > 0}>
            <box flexDirection="row" justifyContent="flex-end" alignItems="center" gap={1} flexShrink={0} onMouseDown={() => openPage(input.sessionID)}>
              <text fg={context.theme.text.muted} wrapMode="none">{`${settings().skin} · ${bot.mapped.label() ?? activity()}`}</text>
              <BotSprite skin={settings().skin} role="Planner" activity={activity()} moving={!still()} theme={context.theme} width={rows() === 5 ? 12 : 8} height={rows()} />
            </box>
          </Show>
        )
      },
    })

    // The full view: everything the small bot cannot show, in tabs, one click from the footer or from Home.
    context.ui.router.register({
      name: "companion",
      render: (input) => {
        // The page names its session in the route, so it still knows it after a restart or a tab switch.
        untrack(() => {
          const id = input.data?.sessionID
          setOpen(typeof id === "string" && id ? id : "")
        })
        const preview = () => open() === ""
        const dimensions = useTerminalDimensions()
        const snapshot = watchSnapshot(context, () => (open() ? open() : undefined))
        const [tab, setTab] = createSignal<(typeof TABS)[number]["id"]>("bot")
        const mapped = watchCompanion(context, () => (open() ? open() : undefined), lives)
        // A step or call still running grows on the timeline and the monitor, so the clock moves while one is open.
        const [now, setNow] = createSignal(Date.now())
        const clock = setInterval(() => setNow(Date.now()), 1000)
        onCleanup(() => clearInterval(clock))
        // With no session open the bot shows what the harness does outside sessions: a learning job, an evolution
        // mission, a Stop-All. The clock below moves it on when a one-off pose ends.
        let previewRevision = 0
        let previewLast = ""
        const ambientNow = createMemo(() => ambientPose(lives.all()[AMBIENT] ?? fresh(), now()))
        const previewSnapshot = createMemo(() => {
          const { label: _label, ...posed } = ambientNow()
          const next = { sessionId: "home-preview", permission: false, children: [], ...posed, status: posed.status ?? ("waiting" as const) }
          const signature = JSON.stringify(next)
          if (signature !== previewLast) {
            previewLast = signature
            previewRevision += 1
          }
          return { ...next, revision: previewRevision }
        })
        const messages = () => (open() ? context.data.session.message.list(open()) : [])
        const look = () => ({ skin: settings().skin, theme: theme(), text: context.theme.text.base, muted: context.theme.text.muted })
        const area = () => ({ width: Math.max(20, dimensions().width - 4), height: Math.max(6, dimensions().height - 9) })
        const size = createMemo(() => {
          const wanted = reserve("Network", true, { width: dimensions().width, height: dimensions().height + 5 })
          return { width: wanted.width, height: Math.max(8, Math.min(wanted.height, dimensions().height - 8)) }
        })
        const back = () => (open() ? context.ui.router.navigate({ type: "session", sessionID: open() }) : context.ui.router.navigate({ type: "home" }))
        const previewStats = () => {
          const currentStage = stage()
          const nextMilestone = MILESTONES[currentStage]
          return [
            `Mode        Home preview (no active session)`,
            `Character   ${settings().skin} · Theme ${theme()}`,
            `Evolution   Stage ${currentStage} of 10 (${FORMS[currentStage - 1] ?? "Form"})`,
            `Monthly     ${words() === undefined ? (statsFailed() ? "unavailable" : "loading") : `${compact.format(words()!)} tokens this month${nextMilestone ? ` · next stage at ${compact.format(nextMilestone)}` : " · max stage reached"}`}`,
            ambientNow().label
              ? `Activity    ${ambientNow().label} (${ambientNow().activity})`
              : `Activity    Idle · start or open a session for live execution telemetry`,
          ]
        }
        context.keymap.layer(() => ({
          commands: [{ id: "companion.close", title: "Close the companion page", run: back }],
        }))
        return (
          <box width="100%" height="100%" backgroundColor={context.theme.background.base} flexDirection="column" paddingLeft={2} paddingTop={1} gap={1}>
            <box flexDirection="column" gap={0} flexShrink={0}>
              <ButtonBar
                buttons={[
                  ...TABS.map((item) => ({ id: item.id, label: item.label, variant: tab() === item.id ? ("primary" as const) : ("secondary" as const), onPress: () => setTab(item.id) })),
                  { id: "lab", label: "Lab", onPress: () => context.ui.router.navigate({ type: "plugin", name: "lab", data: open() ? { sessionID: open() } : {} }) },
                  { id: "flow", label: "Workflow", onPress: () => context.ui.router.navigate({ type: "plugin", name: "nexus", id: "opencode.nexus", data: open() ? { sessionID: open() } : { preview: true } }) },
                  { id: "back", label: "Back", shortcut: "esc", onPress: back },
                ]}
              />
              <ButtonBar
                buttons={[
                  {
                    id: "blackboard",
                    label: "Blackboard",
                    variant: "secondary",
                    onPress: () =>
                      context.ui.router.navigate({
                        type: "plugin",
                        name: "blackboard",
                        id: "opencode.blackboard",
                        data: open() ? { sessionID: open() } : {},
                      }),
                  },
                  {
                    id: "artifacts",
                    label: "Artifacts",
                    variant: "secondary",
                    onPress: () =>
                      context.ui.router.navigate({
                        type: "plugin",
                        name: "artifacts",
                        id: "opencode.artifacts",
                        data: open() ? { sessionID: open() } : {},
                      }),
                  },
                  {
                    id: "dep-graph",
                    label: "Dep Graph",
                    variant: "secondary",
                    onPress: () =>
                      context.ui.router.navigate({
                        type: "plugin",
                        name: "nexus",
                        id: "opencode.nexus",
                        data: { ...(open() ? { sessionID: open() } : { preview: true }), view: "Artifacts" },
                      }),
                  },
                ]}
              />
            </box>
            <text flexShrink={0} fg={context.theme.text.muted}>
              {`${settings().skin} · Stage ${stage()} (${FORMS[stage() - 1] ?? "Form"}) · Theme ${theme()}${words() === undefined ? "" : ` · ${compact.format(words()!)} tokens this month`} · ${preview() ? "Home preview" : "Live session"}${(preview() ? ambientNow().label : mapped.label()) ? ` · ${preview() ? ambientNow().label : mapped.label()}` : ""}`}
            </text>
            <Show
              when={!preview()}
              fallback={
                <Switch>
                  <Match when={tab() === "bot"}>
                    <Companion sessionID="home-preview" snapshot={previewSnapshot()} settings={{ ...configured(), placement: "Network" }} width={size().width} height={size().height} />
                  </Match>
                  <Match when={tab() === "stats"}>
                    <box flexDirection="column">{previewStats().map((line) => <text fg={context.theme.text.base}>{line}</text>)}</box>
                  </Match>
                  <Match when={true}>
                    <text fg={context.theme.text.muted}>No active session yet. Open or start a session to inspect live graph, heatmap, timeline, and monitor views.</text>
                  </Match>
                </Switch>
              }
            >
              <Show when={snapshot()} fallback={<text fg={context.theme.text.muted}>Loading this session…</text>}>
                <Switch>
                  <Match when={tab() === "bot"}>
                    <Show when={mapped()}>
                      <Companion sessionID={open()} snapshot={mapped()} settings={{ ...configured(), placement: "Network" }} width={size().width} height={size().height} />
                    </Show>
                  </Match>
                  <Match when={tab() === "stats"}>
                    <box flexDirection="column">{statLines(snapshot()!, mapped.label() ? `${mapped.label()} (${mapped()?.activity})` : mapped()?.activity).map((line) => <text fg={context.theme.text.base}>{line}</text>)}</box>
                  </Match>
                  <Match when={tab() === "graph"}>
                    <KnowledgeGraph messages={messages()} look={look()} width={area().width} height={area().height} />
                  </Match>
                  <Match when={tab() === "heatmap"}>
                    <ActivityHeatmap messages={messages()} look={look()} width={area().width} now={now()} />
                  </Match>
                  <Match when={tab() === "timeline"}>
                    <ExecutionTimeline messages={messages()} look={look()} width={area().width} height={area().height} now={now()} />
                  </Match>
                  <Match when={tab() === "monitor"}>
                    <PerformanceMonitor messages={messages()} look={look()} width={area().width} height={area().height} now={now()} />
                  </Match>
                </Switch>
              </Show>
            </Show>
            <text fg={context.theme.text.muted}>/blackboard shared notes · /artifacts files · /nexus what was made from what · /ethereal the look of the companion</text>
          </box>
        )
      },
    })

    // Every motion the packages have, one at a time, for any bot and stage: the full set the small bot draws from.
    context.ui.router.register({
      name: "lab",
      render: (input) => {
        const dimensions = useTerminalDimensions()
        const [index, setIndex] = createSignal(0)
        const [skin, setSkin] = createSignal(botFor(prefs, new Date()))
        const [level, setLevel] = createSignal(prefs.level)
        const motion = () => MOTIONS[index()]!
        const step = (by: number) => setIndex((current) => (current + by + MOTIONS.length) % MOTIONS.length)
        const nextSkin = () => setSkin((current) => SKINS[(SKINS.indexOf(current) + 1) % SKINS.length]!)
        const nextStage = () => setLevel((current) => (current % 10) + 1)
        const back = () => {
          const sessionID = input.data?.sessionID
          if (typeof sessionID === "string" && sessionID) return context.ui.router.navigate({ type: "session", sessionID })
          context.ui.router.navigate({ type: "home" })
        }
        context.keymap.layer(() => ({
          commands: [
            { id: "lab.close", title: "Close the animation lab", run: back },
            { id: "lab.next", title: "Next motion", run: () => step(1) },
            { id: "lab.previous", title: "Previous motion", run: () => step(-1) },
            { id: "lab.skin", title: "Next bot", run: nextSkin },
            { id: "lab.stage", title: "Next evolution stage", run: nextStage },
          ],
        }))
        return (
          <box width="100%" height="100%" backgroundColor={context.theme.background.base} flexDirection="column" paddingLeft={2} paddingTop={1} gap={1}>
            <ButtonBar
              buttons={[
                { id: "previous", label: "Previous", shortcut: "←", onPress: () => step(-1) },
                { id: "next", label: "Next", shortcut: "→", variant: "primary", onPress: () => step(1) },
                { id: "skin", label: `Bot: ${skin()}`, shortcut: "s", onPress: nextSkin },
                { id: "stage", label: `Stage ${level()}`, shortcut: "l", onPress: nextStage },
                { id: "back", label: "Back", shortcut: "esc", onPress: back },
              ]}
            />
            <text flexShrink={0} fg={context.theme.text.base}>{`${motion()} · ${index() + 1} of ${MOTIONS.length} · ${FORMS[level() - 1]}`}</text>
            <text flexShrink={0} fg={context.theme.text.muted}>{motionInfo(motion())}</text>
            <Behavior
              behavior={motion()}
              skin={skin()}
              level={level()}
              moving={!settings().reducedMotion}
              theme={context.theme}
              width={Math.max(20, Math.min(104, dimensions().width - 4))}
              height={Math.max(8, Math.min(32, dimensions().height - (dimensions().width < 80 ? 11 : 8)))}
            />
          </box>
        )
      },
    })

    // A button beside the status chips, so the bigger view is one click away from every session.
    context.ui.slot({
      append: "prompt.footer.status",
      render: (input) => (
        <Show when={prefs.enabled && input.sessionID}>
          <box flexShrink={0} paddingLeft={1}>
            <Button
              label="Companion"
              onPress={() => openPage(input.sessionID!)}
            />
          </box>
        </Show>
      ),
    })

    const choose = async <Value extends string>(title: string, values: readonly Value[], current: Value) =>
      context.ui.dialog.select({ title, current, options: values.map((value) => ({ title: value, value })) })

    const menu = async () => {
      const topic = await context.ui.dialog.select({
        title: "Companion",
        options: [
          { title: `Bot: ${botFor(prefs, new Date())}`, value: "skin" as const },
          { title: `Theme: ${prefs.theme}`, value: "theme" as const },
          { title: `Placement: ${prefs.placement}`, value: "placement" as const },
          { title: `Size: ${prefs.pixel}`, value: "pixel" as const },
          { title: `Helpers shown: ${prefs.children ? "on" : "off"}`, value: "children" as const },
          { title: `Reduced motion: ${prefs.reducedMotion ? "on" : "off"}`, value: "reducedMotion" as const },
          { title: `Text only: ${prefs.ascii ? "on" : "off"}`, value: "ascii" as const },
          { title: `Colours: ${prefs.colorMode ?? "Task-aware"}`, value: "colorMode" as const },
          { title: `Colour depth: ${prefs.shade ?? initial().shade}%`, value: "shade" as const },
          { title: `Frame rate: ${clampVisualFps(prefs.fps)} fps (max 8)`, value: "fps" as const },
          { title: `Sleep after: ${prefs.idleSeconds ?? initial().idleSeconds}s idle`, value: "idleSeconds" as const },
          { title: `Experimental animations: ${prefs.experimental ? "on" : "off"}`, value: "experimental" as const },
          { title: `Experiment: ${prefs.experiment}`, value: "experiment" as const },
          { title: `Companion: ${prefs.enabled ? "on" : "off"}`, value: "enabled" as const },
        ],
      })
      if (!topic) return
      if (topic === "skin") {
        const skin = await choose("Pick this month's bot", SKINS, botFor(prefs, new Date()))
        if (skin) await update((draft) => void Object.assign(draft, { skin, month: monthOf(new Date()) }))
      } else if (topic === "theme") {
        const theme = await choose("Theme (Auto follows the harness theme)", ["Auto", ...Object.keys(THEMES)] as Prefs["theme"][], prefs.theme)
        if (theme) await update((draft) => void (draft.theme = theme))
      } else if (topic === "placement") {
        const placement = await choose("Placement", ["Floating", "Monitor", "Network"] as const, prefs.placement)
        if (placement) await update((draft) => void (draft.placement = placement))
      } else if (topic === "pixel") {
        const pixel = await choose("Size", ["Medium", "Large", "XL"] as const, prefs.pixel)
        if (pixel) await update((draft) => void (draft.pixel = pixel))
      } else if (topic === "colorMode") {
        const colorMode = await choose("Colours (Task-aware changes with the work)", ["Task-aware", "Fixed"] as const, prefs.colorMode)
        if (colorMode) await update((draft) => void (draft.colorMode = colorMode))
      } else if (topic === "shade") {
        const shade = await context.ui.dialog.select({
          title: "Colour depth (100% is the supplied pastel palette; lower is deeper and darker)",
          current: prefs.shade ?? initial().shade,
          options: [100, 90, 80, 70, 60, 50, 40].map((value) => ({ title: `${value}%`, value })),
        })
        if (shade) await update((draft) => void (draft.shade = shade))
      } else if (topic === "fps") {
        const fps = await context.ui.dialog.select({ title: "Frame rate (max 8 fps)", current: clampVisualFps(prefs.fps), options: VISUAL_FPS_CHOICES.map((value) => ({ title: `${value} fps`, value })) })
        if (fps) await update((draft) => void (draft.fps = clampVisualFps(fps)))
      } else if (topic === "idleSeconds") {
        const idleSeconds = await context.ui.dialog.select({
          title: "Sleep after this long idle",
          current: prefs.idleSeconds,
          options: [15, 30, 60, 120, 300, 600].map((value) => ({ title: value < 60 ? `${value} seconds` : `${value / 60} minute${value === 60 ? "" : "s"}`, value })),
        })
        if (idleSeconds) await update((draft) => void (draft.idleSeconds = idleSeconds))
      } else if (topic === "experiment") {
        const experiment = await choose("Experimental animation (turn them on first)", EXPERIMENTS, prefs.experiment)
        if (experiment) await update((draft) => void (draft.experiment = experiment))
      } else await update((draft) => void (draft[topic] = !draft[topic]))
    }

    const evolution = async () => {
      const options = [
        { title: `This month's words (${words() === undefined ? "loading" : `${compact.format(words()!)}, stage ${stageOf(words()!)}`})`, value: -1 },
        { title: "Automatic (follows the work)", value: 0 },
        ...FORMS.map((form: string, index: number) => ({ title: `${index + 1}. ${form}`, value: index + 1 })),
      ]
      const level = await context.ui.dialog.select({ title: "Evolution stage", current: prefs.monthly !== false ? -1 : prefs.autoLevel ? 0 : prefs.level, options })
      if (level === undefined) return
      await update((draft) => {
        draft.monthly = level === -1
        draft.autoLevel = level === 0
        if (level > 0) draft.level = level
      })
      const route = context.ui.router.current()
      const sessionID = route.type === "session" ? route.sessionID : open()
      if (sessionID) lives.change(sessionID, (current) => evolve(current, Date.now()))
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "companion.open",
          title: "Open the companion page",
          group: "Companion",
          palette: true,
          slash: { name: "companion" },
          run() {
            const route = context.ui.router.current()
            const sessionID = route.type === "session" ? route.sessionID : ""
            setOpen(sessionID)
            context.ui.router.navigate({
              type: "plugin",
              name: "companion",
              data: sessionID ? { sessionID } : { preview: true },
            })
          },
        },
        { id: "companion.toggle", title: "Companion on or off", group: "Companion", palette: true, slash: { name: "bot" }, run: () => void update((draft) => void (draft.enabled = !draft.enabled)) },
        { id: "companion.settings", title: "Companion settings", group: "Companion", palette: true, slash: { name: "ethereal" }, run: () => void menu() },
        { id: "companion.evolution", title: "Companion evolution stage", group: "Companion", palette: true, slash: { name: "evolution" }, run: () => void evolution() },
        {
          id: "companion.lab",
          title: "Open the animation lab",
          group: "Companion",
          palette: true,
          slash: { name: "lab" },
          run() {
            const route = context.ui.router.current()
            context.ui.router.navigate({ type: "plugin", name: "lab", data: route.type === "session" ? { sessionID: route.sessionID } : {} })
          },
        },
      ],
    }))
  },
})
