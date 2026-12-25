import { Plugin } from "@opencode/plugin/tui"
import { mkdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { createResource, Show } from "solid-js"
import { DialogSelect } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"
import { INITIAL_IDLE_STATE, PANEL_NAME, UltimatePanel, type UltimatePanelState, type UltimatePlanStep } from "./ultimate-panel"

const id = "opencode.ultimate"

export type UltimateProfile = "workspace" | "home-ro" | "full"

export interface UltimateLaunchAction {
  readonly kind: "launch" | "live" | "doctor" | "panel" | "enable" | "stop" | "resume"
  readonly profile?: UltimateProfile
  readonly watchMode?: "hidden" | "windowed"
}

/** Reads whether `experimental.laptop` is currently enabled in the resolved config documents (`J8`, `H1`). */
export async function isLaptopEnabled(context: Plugin.Context): Promise<boolean> {
  const entries = await context.client.config.get()
  const docs = entries.flatMap((entry) => (entry.type === "document" ? [entry.info.experimental] : []))
  const setting = docs.findLast((doc) => doc?.laptop !== undefined)?.laptop
  return setting === true || typeof setting === "object"
}

/** Builds the bootstrap prompt sent to the `laptop` agent when starting `/ultimate` (`H1`). */
export function buildUltimatePrompt(input: {
  readonly profile: UltimateProfile
  readonly watchMode: "hidden" | "windowed"
  readonly doctorOnly?: boolean
  /** Control the user's own desktop (real pointer and keyboard) instead of an isolated workspace. */
  readonly live?: boolean
}): string {
  if (input.doctorOnly) {
    return "Run laptop_doctor (read-only) and summarize readiness, missing tools, and exact owner commands if anything needs setup."
  }
  if (input.live)
    return [
      "Live mode: control my REAL desktop, my actual pointer and keyboard, in real time, doing what I tell you.",
      "1. Run laptop_doctor and confirm a real-seat input driver (portal or uinput) works. Do not start a workspace; if one exists, run laptop_virtual stop first.",
      "2. Find projects, folders and files with laptop_find and open them, web pages and apps with laptop_open. Prefer commands over screenshots: shell tools (D-Bus, wpctl, nmcli), laptop_system for windows, and laptop_desktop for apps by element name. Use laptop_input and laptop_screen only when those cannot do it. Check what exists with `command -v` first. Say what you are about to do before pointer or key actions.",
      "3. Ask me what to do now, then do it. Stop and ask before anything irreversible (sending, deleting, buying, submitting). Never type into password fields.",
      "I can stop you at any moment with Ctrl+Alt+Esc.",
    ].join("\n")
  return [
    `Start Ultimate / Laptop Mode with access profile "${input.profile}" and watch mode "${input.watchMode}".`,
    "1. Run laptop_doctor first to confirm the desktop, capture, and input drivers are ready.",
    `2. Start an isolated nested workspace (laptop_virtual action="start", persistent=true).`,
    "3. Create a structured plan with laptop_plan before taking actions, verify every step with laptop_verify, and report status.",
  ].join("\n")
}

const PLAN_STATUS: Record<string, UltimatePlanStep["status"]> = {
  " ": "pending",
  ">": "in_progress",
  x: "completed",
  "!": "failed",
  "-": "skipped",
}

/** Reads the step lines of a formatted laptop_plan (`[x] s1: goal | expect: result (attempts …`) into panel steps. */
export function planSteps(text: string): ReadonlyArray<UltimatePlanStep> {
  return text.split("\n").flatMap((line) => {
    const match = /^\[(.)\] (\S+): (.*?) \| expect: (.*?) \(attempts /.exec(line)
    const status = match ? PLAN_STATUS[match[1]!] : undefined
    return match && status ? [{ id: match[2]!, goal: match[3]!, expectedResult: match[4]!, status }] : []
  })
}

/** Interactive `/ultimate` command dialog (`H1`): gates on `experimental.laptop`, picks profile/watch mode, runs doctor, opens panel. */
export function UltimateDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [panelStore, setPanelStore] = props.context.storage.memory<{ state: UltimatePanelState }>("ultimate.panel.state", {
    initial: { state: INITIAL_IDLE_STATE },
  })
  const [enabled] = createResource(() => isLaptopEnabled(props.context))

  const dispatchToLaptop = async (action: UltimateLaunchAction) => {
    if (action.kind === "enable") {
      dialog.clear()
      toast.show({
        variant: "info",
        message: "Laptop mode is opt-in: restart with OPENCODE_FLAGS=laptop or set experimental.laptop: true in config",
        duration: 5000,
      })
      return
    }

    if (action.kind === "panel") {
      const opened = props.context.ui.panel.open(PANEL_NAME)
      dialog.clear()
      if (!opened) toast.show({ variant: "info", message: "Open a session to view the Ultimate control panel", duration: 3000 })
      return
    }

    if (action.kind === "stop" || action.kind === "resume") {
      // The kill switch is one sentinel file the laptop plugin and its watchdog both watch; this client runs on the same machine.
      const sentinel = path.join(process.env.OPENCODE_HARNESS_HOME ?? path.join(os.homedir(), ".opencode-harness"), "KILL")
      try {
        if (action.kind === "stop") {
          await mkdir(path.dirname(sentinel), { recursive: true })
          await writeFile(sentinel, `${Date.now()} stopped from /ultimate\n`)
        } else await rm(sentinel, { force: true })
      } catch (error) {
        toast.error(error instanceof Error ? error : new Error(String(error)))
        return
      }
      setPanelStore((draft) => {
        draft.state = { ...draft.state, mode: action.kind === "stop" ? "stopped" : "agent" }
      })
      dialog.clear()
      toast.show({
        variant: "warning",
        message: action.kind === "stop" ? "Kill switch engaged: laptop tools are stopped" : "Kill switch cleared: the agent may act again",
        duration: 4000,
      })
      return
    }

    const route = props.context.ui.router.current()
    if (route.type !== "session") {
      toast.error(new Error("Open a session before starting /ultimate"))
      return
    }

    const profile = action.profile ?? "workspace"
    const watchMode = action.watchMode ?? "hidden"
    setPanelStore((draft) => {
      draft.state = {
        ...panelStore.state,
        task: action.kind === "doctor" ? "Running laptop doctor" : action.kind === "live" ? "Live control of the real desktop" : `Ultimate (${profile}, ${watchMode})`,
        mode: "agent",
        profile,
        watchMode,
      }
    })
    props.context.ui.panel.open(PANEL_NAME)
    dialog.clear()

    try {
      // The laptop tools exist only for the laptop agent, so the session switches to it; an `agents` attachment is just a
      // mention, and left the session's current agent (Build) answering without those tools.
      await props.context.client.session.switchAgent({ sessionID: route.sessionID, agent: "laptop" })
      await props.context.client.session.prompt({
        sessionID: route.sessionID,
        text: buildUltimatePrompt({ profile, watchMode, doctorOnly: action.kind === "doctor", live: action.kind === "live" }),
      })
      toast.show({
        variant: "info",
        message: action.kind === "doctor" ? "Running laptop doctor..." : `Ultimate started (${profile}, ${watchMode})`,
        duration: 3000,
      })
    } catch (error) {
      toast.error(error instanceof Error ? error : new Error(String(error)))
    }
  }

  return (
    <Show
      when={enabled() !== false}
      fallback={
        <DialogSelect
          title="Ultimate / Laptop Mode (disabled)"
          options={[
            {
              title: "Enable experimental.laptop",
              value: { kind: "enable" as const },
              description: "Turns on the opt-in laptop flag (or start with OPENCODE_FLAGS=laptop)",
            },
          ]}
          onSelect={(option) => void dispatchToLaptop(option.value)}
          onCancel={() => dialog.clear()}
        />
      }
    >
      <DialogSelect
        title="Ultimate / Laptop Mode"
        options={[
          {
            title: "Start · workspace profile (hidden desktop)",
            value: { kind: "launch" as const, profile: "workspace" as const, watchMode: "hidden" as const },
            description: "Default safest profile: runs doctor first, starts isolated workspace & control panel",
          },
          {
            title: "Start · workspace profile (windowed watch)",
            value: { kind: "launch" as const, profile: "workspace" as const, watchMode: "windowed" as const },
            description: "Opens nested KWin in windowed watch mode so you can watch and take over",
          },
          {
            title: "Start · home-ro profile (read home, write workspace)",
            value: { kind: "launch" as const, profile: "home-ro" as const, watchMode: "hidden" as const },
            description: "Reads home except secrets, writes only inside the workspace",
          },
          {
            title: "Start · full profile (snapshot first + risk pause)",
            value: { kind: "launch" as const, profile: "full" as const, watchMode: "windowed" as const },
            description: "Broad access with pre-task snapshot and mandatory risk confirmation",
          },
          {
            title: "Live · control my real desktop (pointer and keyboard)",
            value: { kind: "live" as const },
            description: "No isolation: the agent moves your real mouse and types in real time. Ctrl+Alt+Esc stops it",
          },
          {
            title: "Run laptop doctor (read-only)",
            value: { kind: "doctor" as const },
            description: "Check KWin, nested desktop, input drivers, capture, AT-SPI, bwrap, snapper & groups",
          },
          {
            title: "Toggle control panel",
            value: { kind: "panel" as const },
            description: "Show plan, live action feed, latest frame, budget, queue & approvals",
          },
          {
            title: "Stop now (kill switch)",
            value: { kind: "stop" as const },
            description: "Stops every laptop action and closes workspaces within about a second. Same as Ctrl+Alt+Esc",
          },
          {
            title: "Resume after a stop",
            value: { kind: "resume" as const },
            description: "Clears the kill switch so the agent may act again",
          },
        ]}
        onSelect={(option) => void dispatchToLaptop(option.value)}
        onCancel={() => dialog.clear()}
      />
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "ultimate.open",
        title: "Ultimate / Laptop Mode (start, watch, doctor, stop)",
        group: "System",
        slash: { name: "ultimate" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <UltimateDialog context={props.context} />)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
    // The panel is rendered by the plugin that opens it: `panel.current()` only answers for the opener's own id, and
    // storage is namespaced per plugin, so a separate panel plugin saw neither the open panel nor the state.
    const [panelStore, setPanelStore] = context.storage.memory<{ state: UltimatePanelState }>("ultimate.panel.state", {
      initial: { state: INITIAL_IDLE_STATE },
    })
    // Live feed: every laptop tool call becomes a line in the action feed, and each one counts as a step.
    const calls = new Map<string, string>()
    const record = (id: string, ok: boolean, text?: string) => {
      const tool = calls.get(id)
      if (!tool) return
      calls.delete(id)
      const detail = text?.split("\n")[0]?.slice(0, 90)
      const steps = tool === "laptop_plan" && text ? planSteps(text) : []
      setPanelStore((draft) => {
        draft.state = {
          ...draft.state,
          ...(steps.length > 0 ? { steps } : {}),
          actionFeed: [
            ...draft.state.actionFeed,
            { at: new Date().toLocaleTimeString(), tool, summary: detail ?? (ok ? "done" : "failed"), ok },
          ].slice(-30),
          budget: { ...draft.state.budget, stepsUsed: draft.state.budget.stepsUsed + 1 },
        }
      })
    }
    context.data.on("session.tool.input.started", (event) => {
      if (event.data.name.startsWith("laptop_")) calls.set(event.data.id, event.data.name)
    })
    context.data.on("session.tool.success", (event) => {
      const first = event.data.content[0]
      record(event.data.id, true, first && first.type === "text" ? first.text : undefined)
    })
    context.data.on("session.tool.failed", (event) => record(event.data.id, false))
    context.ui.slot({
      append: "session.panel",
      render: () => {
        if (context.ui.panel.current()?.name !== PANEL_NAME) return null
        return <UltimatePanel theme={context.theme} state={panelStore.state} />
      },
    })
  },
})
