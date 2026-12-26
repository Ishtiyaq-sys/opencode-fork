import { Plugin } from "@opencode/plugin/tui"
import { DialogSelect } from "../../ui/dialog-select"

const id = "opencode.harness-menu"

/** Every harness screen, by what a person wants to do. Commands that are not loaded are left out. */
export const HARNESS_SCREENS = [
  { command: "model.add", category: "Set up", title: "Models and API keys", what: "add your own endpoint, set or remove keys (/add-model)" },
  { command: "provider.connect", category: "Set up", title: "Sign in to a provider", what: "OpenAI, Anthropic, OpenRouter… (/connect)" },
  { command: "app.connect", category: "Set up", title: "Apps", what: "connect, sign in or remove MCP apps (/apps)" },
  { command: "settings.open", category: "Set up", title: "Settings", what: "shell, default agent, experimental switches (/settings)" },
  { command: "system.setup", category: "Set up", title: "Guided setup", what: "step-by-step developer setup (/setup)" },
  { command: "safety.switches", category: "Set up", title: "Safety switches", what: "kill switch, device rules (/safety)" },
  { command: "orchestration.board", category: "Watch work", title: "Orchestration board", what: "runs, branches and their state (/board)" },
  { command: "orchestration.why", category: "Watch work", title: "Executive inspector", what: "Mode 1–4 decision, assumptions & live contract steering (/why)" },
  { command: "orchestration.context", category: "Watch work", title: "Context intelligence", what: "adaptive token meter, L0–L5 allocation & reductions (/context)" },
  { command: "orchestration.memory", category: "Watch work", title: "Memory studio", what: "searchable preferences, project decisions & lessons (/memory)" },
  { command: "orchestration.blackboard", category: "Watch work", title: "Shared blackboard", what: "facts, assumptions, findings & contradictions (/blackboard)" },
  { command: "orchestration.artifacts", category: "Watch work", title: "Artifact registry", what: "versioned deliverables, SHA-256 & lineage (/artifacts)" },
  { command: "orchestration.floor", category: "Watch work", title: "Agent floor", what: "every agent in the chain, live (/floor)" },
  { command: "agent.steer", category: "Watch work", title: "Steer an agent", what: "nudge an agent or watch panes side by side (/steer)" },
  { command: "orchestration.replay", category: "Watch work", title: "Replay a run", what: "step through a finished run (/replay)" },
  { command: "session.changes", category: "Watch work", title: "Changes and undo", what: "every file change, with undo (/changes)" },
  { command: "blocks.answer", category: "Watch work", title: "Blocked approvals", what: "calls waiting for your answer (/blocks)" },
  { command: "run.report", category: "Watch work", title: "Report on the last turn", what: "what ran, what it cost (/report)" },
  { command: "stats.open", category: "Watch work", title: "Usage statistics", what: "tokens and cost over time (/stats)" },
  { command: "find.search", category: "Extend", title: "Find skills, MCP servers and plugins", what: "search, review, then admit (/find)" },
  { command: "plugins.project", category: "Extend", title: "Project plugins", what: "approve a project's own plugins, or stop asking (/project-plugins)" },
  { command: "automations.open", category: "Set up", title: "Automations", what: "work that starts by itself: make one, run it now, turn it off (/automations)" },
  { command: "admission.admit", category: "Extend", title: "Admit extensions", what: "approve quarantined installs (/admit)" },
  { command: "skills.pool", category: "Extend", title: "Skill pool", what: "active and library skills (/pool)" },
  { command: "packs.pick", category: "Extend", title: "Workload packs", what: "switch skill and tool sets by task (/packs)" },
  { command: "plugins.list", category: "Extend", title: "Plugins", what: "loaded plugins (/plugins)" },
  { command: "recipe.manage", category: "Extend", title: "Recipes", what: "save, list or run reusable prompts (/recipe)" },
  { command: "harness.versions", category: "Maintain", title: "Harness versions", what: "history and rollback (/versions)" },
  { command: "system.doctor", category: "Maintain", title: "Health checks", what: "find what is broken and how to fix it (/doctor)" },
  { command: "ultimate.open", category: "Maintain", title: "Laptop mode", what: "start, watch, doctor, stop (/ultimate)" },
  { command: "study.toggle", category: "Learn", title: "Study mode", what: "explain what is happening while it works (/study)" },
  { command: "help.how", category: "Learn", title: "Ask the guide", what: "\"how do I…\" in plain words (/how)" },
] as const

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "harness.menu",
        title: "Harness: every screen in one menu (/harness)",
        group: "System",
        slash: { name: "harness", aliases: ["menu"] },
        palette: true,
        run() {
          const loaded = new Set(props.context.keymap.commands().map((command) => command.id))
          props.context.ui.dialog.show(() => (
            <DialogSelect<string>
              title="Harness"
              clippedDescriptionDetail
              placeholder="What do you want to do?"
              options={HARNESS_SCREENS.filter((screen) => loaded.has(screen.command)).map((screen) => ({
                title: screen.title,
                category: screen.category,
                description: screen.what,
                value: screen.command,
              }))}
              onSelect={(option) => {
                props.context.ui.dialog.clear()
                props.context.keymap.dispatch(option.value)
              }}
              onCancel={() => props.context.ui.dialog.clear()}
            />
          ))
          // Wide enough for what each screen does; a narrow terminal still clamps it.
          props.context.ui.dialog.set({ size: "large" })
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
