import { createMemo, createSignal, onMount, useContext } from "solid-js"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { useConfig, useNewDesigns } from "../config"
import { flagEnabled, flagState } from "../config/flag"
import { ClientContext } from "../context/client"
import { useTuiApp } from "../context/runtime"
import { DIALOG_LIST_INSET } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useTheme } from "../context/theme"
import { useToast } from "../ui/toast"

type Experiment = {
  id: string
  title: string
  description: string
  /** Whether the experiment is on when the config does not set it. */
  default?: boolean
  /**
   * The feature flag the entry switches, whose id is its key in the TUI config. A flag is on by default in local and
   * dev builds, so the entry shows its resolved value rather than only the config's.
   */
  flag?: ConfigFlag.Key
}

// In-flight features anyone can opt into. Each entry is temporary: an
// experiment either graduates (delete the entry, make the behavior
// unconditional) or dies (delete the entry and the branch it gated).
export const experiments: Experiment[] = [
  {
    id: "new-designs",
    title: "New designs",
    description: "Preview the new TUI designs",
    default: true,
  },
  {
    id: "client-mcp",
    title: "TUI tools",
    description: "Let the agent open terminals in this TUI (requires server support)",
  },
  {
    id: "session-find",
    title: "Find in session",
    description: "Search the open session's messages with /search or <leader>f",
  },
  {
    id: "compaction_fold",
    title: "Fold compactions",
    description: "Show a finished compaction as one line that opens its summary",
  },
  {
    id: "terminal-results",
    title: "Terminal result badges",
    description: "Report unread completions and errors to terminals that support OSC 7501",
  },
  {
    id: "rich_media",
    title: "Rich media",
    description: "Inline video, a fullscreen media viewer and picture-in-picture",
    flag: "rich_media",
  },
  // The harness switches: each shows in plain words what it needs, and greys while that is off.
  harnessSwitch("orchestration", "Team mode"),
  harnessSwitch("mission_state", "Mission state"),
  harnessSwitch("budget", "Budget caps"),
  harnessSwitch("change_record", "Change record"),
  harnessSwitch("sqlite_fts", "Full-text search"),
  harnessSwitch("capability_blocks", "Capability blocks"),
  harnessSwitch("injection_firewall", "Injection firewall"),
  harnessSwitch("admission", "Admission"),
  harnessSwitch("direct_edits", "Small direct edits"),
  harnessSwitch("safe_undo", "Safe undo"),
  harnessSwitch("shell_sandbox", "Shell sandbox"),
  harnessSwitch("risk_isolation", "Risk isolation"),
]

function harnessSwitch(flag: ConfigFlag.Key, title: string): Experiment {
  return { id: flag, title, description: ConfigFlag.registry[flag], flag }
}

export function DialogExperiments() {
  const config = useConfig()
  const app = useTuiApp()
  const newDesigns = useNewDesigns()
  const theme = useTheme()
  const toast = useToast()
  const [selected, setSelected] = createSignal<Experiment>()
  const [saving, setSaving] = createSignal(false)
  const client = useContext(ClientContext)
  // The circuit breaker lives on the server, so its state is read from there once when the page opens.
  const [breakers, setBreakers] = createSignal<Record<string, { state: string; reason?: string }>>({})
  onMount(() => {
    void client?.api.experimental.flag
      .state()
      .then((response) =>
        setBreakers(
          Object.fromEntries(Object.entries(response.data).flatMap(([key, info]) => (info.breaker ? [[key, info.breaker]] : []))),
        ),
      )
      .catch(() => {})
  })

  const enabled = (experiment: Experiment) =>
    experiment.flag
      ? flagEnabled(experiment.flag, config.data.experimental, app.channel)
      : (config.data.experimental?.[experiment.id] ?? experiment.default ?? false) === true

  // Why a switch cannot be turned on right now, in plain words: a tripped breaker, or a switch it needs that is off.
  const blocker = (experiment: Experiment) => {
    if (!experiment.flag) return
    const breaker = breakers()[experiment.flag]
    if (breaker && breaker.state !== "on") return `${breaker.state === "canary" ? "limited" : "stopped"} by breaker${breaker.reason ? `: ${breaker.reason}` : ""}`
    const need = ConfigFlag.requires[experiment.flag]?.find((key) => !flagEnabled(key, config.data.experimental, app.channel))
    if (need) return `needs ${experiments.find((item) => item.flag === need)?.title ?? need}`
  }

  const options = createMemo(() =>
    experiments.map((experiment) => {
      const reason = blocker(experiment)
      return {
        title: experiment.title,
        searchText: experiment.description,
        footer: reason ?? (enabled(experiment) ? "on" : "off"),
        // Greyed rather than disabled: a disabled option is left out of the list, and the reason should stay readable.
        ...(reason === undefined ? {} : { fg: theme.text.muted, footerColor: theme.text.muted }),
        value: experiment,
      }
    }),
  )

  // All experiments are booleans, so either direction toggles.
  async function change(experiment = selected()) {
    if (saving()) return
    if (!experiment) return
    const reason = blocker(experiment)
    // Turning a stopped or gated switch on would change nothing, so it says why instead; turning one off is always allowed.
    if (reason && !enabled(experiment)) return toast.show({ message: `${experiment.title} ${reason}`, variant: "warning" })
    if (experiment.flag && flagState(experiment.flag, config.data.experimental, app.channel).source === "env")
      return toast.show({
        message: `OPENCODE_FLAGS sets ${experiment.title}, so this setting cannot change it`,
        variant: "warning",
      })
    const next = !enabled(experiment)
    setSaving(true)
    await config
      .update((draft) => {
        if (!draft.experimental || typeof draft.experimental !== "object") draft.experimental = {}
        draft.experimental[experiment.id] = next
      })
      .catch(toast.error)
      .finally(() => setSaving(false))
  }

  return (
    <DialogSelect
      title="Experiments"
      options={options()}
      renderFilter={experiments.length > 0}
      onMove={(option) => setSelected(option.value)}
      onSelect={(option) => void change(option.value)}
      emptyView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted}>No experiments available</text>
        </box>
      }
      footerHints={experiments.length > 0 && !newDesigns() ? [{ title: "change", label: "←/→" }] : []}
      bindings={
        experiments.length > 0
          ? [
              {
                bind: "left",
                title: "Previous value",
                group: "Experiments",
                run: () => void change(),
              },
              {
                bind: "right",
                title: "Next value",
                group: "Experiments",
                run: () => void change(),
              },
            ]
          : []
      }
    />
  )
}
