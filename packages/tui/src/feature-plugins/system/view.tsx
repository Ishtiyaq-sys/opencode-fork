import { Plugin } from "@opencode/plugin/tui"
import { useConfig, type Info } from "../../config"
import { defaultVerbosity } from "../../routes/session/grouping/session"
import { useToast } from "../../ui/toast"
import { linear, setLinear } from "../../util/view-mode"

type Session = NonNullable<Info["session"]>
type Level = keyof typeof LEVELS

/** How much of the work a session shows. Each level is a set of ordinary settings, so each one can still be changed alone. */
export const LEVELS = {
  simple: { verbosity: "low", thinking: "hide", sidebar: "hide", tps: false },
  // The defaults of a fresh install.
  normal: { verbosity: defaultVerbosity, thinking: "hide", sidebar: "auto", tps: true },
  expert: { verbosity: "high", thinking: "show", sidebar: "auto", tps: true },
} as const satisfies Record<string, Pick<Session, "verbosity" | "thinking" | "sidebar" | "tps">>

/** The level these settings add up to, or undefined when a person mixed their own. */
export const levelOf = (session: Session | undefined) => {
  const now = { ...LEVELS.normal, ...session }
  return (Object.keys(LEVELS) as Level[]).find((level) =>
    (Object.keys(LEVELS[level]) as (keyof typeof LEVELS.normal)[]).every((key) => now[key] === LEVELS[level][key]),
  )
}

function Commands(props: { context: Plugin.Context; saveLinear: (on: boolean) => Promise<void> }) {
  const config = useConfig()
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "view.choose",
        title: "Choose the view: simple, normal, expert or linear",
        group: "System",
        palette: true,
        slash: { name: "view" },
        async run() {
          const choice = await props.context.ui.dialog.select<Level | "linear">({
            title: "View",
            current: levelOf(config.data.session),
            options: [
              { title: "Simple", value: "simple", description: "Short summaries of the work, no sidebar" },
              { title: "Normal", value: "normal", description: "Summaries of the work, with the sidebar" },
              { title: "Expert", value: "expert", description: "Every step opened, with the model's thinking" },
              {
                title: `Linear: ${linear() ? "on" : "off"}`,
                value: "linear",
                description: "No animation and a text-only bot, at any level",
              },
            ],
          })
          if (!choice) return
          if (choice === "linear") {
            const next = !linear()
            setLinear(next)
            await props.saveLinear(next)
            return toast.show({ variant: "info", message: `Linear view ${next ? "on" : "off"}` })
          }
          await config
            .update((draft) => {
              draft.session = { ...draft.session, ...LEVELS[choice] }
            })
            .then(
              () => toast.show({ variant: "info", message: `${choice[0]!.toUpperCase()}${choice.slice(1)} view on` }),
              toast.error,
            )
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id: "opencode.view",
  setup(context) {
    const [saved, save] = context.storage.store("view", { initial: { linear: false } })
    setLinear(saved.linear)
    context.ui.slot({
      append: "app",
      render: () => (
        <Commands context={context} saveLinear={(on) => save((draft) => void (draft.linear = on))} />
      ),
    })
  },
})
