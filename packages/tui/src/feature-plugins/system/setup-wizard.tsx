import { Plugin } from "@opencode/plugin/tui"
import { openCenter } from "./center-model"
import { createSignal, Match, Switch } from "solid-js"
import { useConfig } from "../../config"
import { useThemes } from "../../context/theme"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"
import { ConnectDialog } from "./connect"
import { DoctorDialog } from "./doctor"

const id = "opencode.setup"

export type SetupStep = "theme" | "safety" | "workload" | "done"
export type SafetyPreset = "standard" | "hardened"
export type WorkloadProfile = "developer" | "research" | "ops"

export const SAFETY_PRESET_PATCH = {
  standard: { experimental: { mission_state: false, mcp_pin: false, skill_pin: false } },
  hardened: { experimental: { mission_state: true, mcp_pin: true, skill_pin: true } },
} as const

const STEPS: readonly SetupStep[] = ["theme", "safety", "workload", "done"]

export function SetupWizardDialog(props: {
  context: Plugin.Context
  onFinish?: (summary: {
    readonly theme: string
    readonly animations: boolean
    readonly safety?: SafetyPreset
    readonly workload?: WorkloadProfile
  }) => void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const config = useConfig()
  const themes = useThemes()

  const [stepIndex, setStepIndex] = createSignal(0)
  const [chosenTheme, setChosenTheme] = createSignal(config.data.theme?.name ?? "opencode")
  const [animations, setAnimations] = createSignal(config.data.animations !== false)
  const [safety, setSafety] = createSignal<SafetyPreset | undefined>()
  const [workload, setWorkload] = createSignal<WorkloadProfile | undefined>()

  const step = () => STEPS[stepIndex()] ?? "done"
  const next = () => setStepIndex((i) => Math.min(STEPS.length - 1, i + 1))

  const pickTheme = async (name: string) => {
    setChosenTheme(name)
    themes.set(name)
    await config
      .update((draft) => {
        draft.theme = { ...(typeof draft.theme === "object" && draft.theme ? draft.theme : {}), name }
      })
      .catch(() => undefined)
  }

  const toggleAnimations = async () => {
    const nextValue = !animations()
    setAnimations(nextValue)
    await config
      .update((draft) => {
        draft.animations = nextValue
      })
      .catch(() => undefined)
  }

  const applySafety = async (preset: SafetyPreset) => {
    setSafety(preset)
    await props.context.client.experimental.config
      .update(SAFETY_PRESET_PATCH[preset])
      .then(() => {
        toast.show({ variant: "success", message: `Applied ${preset} safety preset` })
        next()
      })
      .catch((error: unknown) => toast.error(error))
  }

  const finish = () => {
    props.onFinish?.({
      theme: chosenTheme(),
      animations: animations(),
      safety: safety(),
      workload: workload(),
    })
    dialog.clear()
  }

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.context.theme.text.base}>
        <b>{`OpenCode Developer Setup (step ${stepIndex() + 1}/${STEPS.length})`}</b>
      </text>
      <Switch>
        <Match when={step() === "theme"}>
          <box flexDirection="column" gap={1}>
            <text fg={props.context.theme.text.muted} wrapMode="word">
              {`Theme: ${chosenTheme()} · Animations: ${animations() ? "on (bot crew)" : "off (accessible text mode)"}`}
            </text>
            <ButtonBar
              buttons={[
                { id: "bots", label: "Harness Bots", shortcut: "1", variant: "primary", onPress: () => void pickTheme("harness-bots") },
                { id: "focus", label: "Focus", shortcut: "2", onPress: () => void pickTheme("focus") },
                { id: "cozy", label: "Cozy", shortcut: "3", onPress: () => void pickTheme("cozy") },
                { id: "hc", label: "High Contrast", shortcut: "4", onPress: () => void pickTheme("high-contrast") },
              ]}
            />
            <ButtonBar
              buttons={[
                {
                  id: "motion",
                  label: animations() ? "Switch to accessible text" : "Enable bot animations",
                  shortcut: "a",
                  onPress: () => void toggleAnimations(),
                },
                { id: "next", label: "Continue", shortcut: "n", variant: "primary", onPress: next },
                { id: "skip", label: "Skip", shortcut: "s", onPress: next },
              ]}
            />
          </box>
        </Match>
        <Match when={step() === "safety"}>
          <box flexDirection="column" gap={1}>
            <text fg={props.context.theme.text.muted} wrapMode="word">
              Choose a safety preset (written through Config.Patch). You can change individual flags anytime in /safety.
            </text>
            <ButtonBar
              buttons={[
                {
                  id: "hardened",
                  label: "Hardened (pins + tracking)",
                  shortcut: "h",
                  variant: "primary",
                  onPress: () => void applySafety("hardened"),
                },
                {
                  id: "standard",
                  label: "Standard",
                  shortcut: "t",
                  onPress: () => void applySafety("standard"),
                },
                { id: "skip", label: "Skip", shortcut: "s", onPress: next },
              ]}
            />
          </box>
        </Match>
        <Match when={step() === "workload"}>
          <box flexDirection="column" gap={1}>
            <text fg={props.context.theme.text.muted} wrapMode="word">
              Pick your primary workload so OpenCode highlights the best starting commands.
            </text>
            <ButtonBar
              buttons={[
                {
                  id: "dev",
                  label: "Developer",
                  shortcut: "d",
                  variant: "primary",
                  onPress: () => {
                    setWorkload("developer")
                    next()
                  },
                },
                {
                  id: "research",
                  label: "Research",
                  shortcut: "r",
                  onPress: () => {
                    setWorkload("research")
                    next()
                  },
                },
                {
                  id: "ops",
                  label: "Home & Ops",
                  shortcut: "o",
                  onPress: () => {
                    setWorkload("ops")
                    next()
                  },
                },
                { id: "skip", label: "Skip", shortcut: "s", onPress: next },
              ]}
            />
          </box>
        </Match>
        <Match when={step() === "done"}>
          <box flexDirection="column" gap={1}>
            <text fg={props.context.theme.text.feedback.success.base}>
              <b>Setup complete!</b>
            </text>
            <text fg={props.context.theme.text.muted} wrapMode="word">
              {`Theme: ${chosenTheme()} · Animations: ${animations() ? "on" : "off"} · Safety: ${safety() ?? "unchanged"} · Profile: ${workload() ?? "skipped"}`}
            </text>
            <ButtonBar
              buttons={[
                { id: "finish", label: "Finish", shortcut: "f", variant: "primary", onPress: finish },
                {
                  id: "connect",
                  label: "Connect an app",
                  shortcut: "c",
                  onPress: () => dialog.replace(() => <ConnectDialog context={props.context} app="github" />),
                },
                {
                  id: "doctor",
                  label: "Run /doctor",
                  shortcut: "d",
                  onPress: () => dialog.replace(() => <DoctorDialog context={props.context} />),
                },
              ]}
            />
          </box>
        </Match>
      </Switch>
    </box>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "system.setup",
        title: "Setup: machine scan and one-step apply (/setup)",
        group: "System",
        slash: { name: "setup" },
        palette: true,
        run() {
          openCenter(props.context, "setup")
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
  },
})
