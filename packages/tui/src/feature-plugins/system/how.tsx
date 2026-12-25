import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { useToast } from "../../ui/toast"
import { extractSettingsSnapshot, type SettingsSnapshot } from "./settings"

const id = "opencode.how"

export interface GuideTopic {
  readonly id: string
  readonly title: string
  readonly keywords: readonly string[]
  readonly summary: string
  readonly commandId?: string
  readonly commandLabel?: string
}

export const GUIDE_TOPICS: readonly GuideTopic[] = [
  {
    id: "why",
    title: "Executive inspector & live steering (/why)",
    keywords: ["why", "executive", "mode", "contract", "assumptions", "steer", "decision", "rationale", "skills"],
    summary:
      "Open /why to inspect why Mode 1–4 was selected, review assumptions separately from confirmed requirements, see allocated skills/models and verification evidence, and press s to submit validated live contract revisions.",
    commandId: "orchestration.why",
    commandLabel: "/why",
  },
  {
    id: "context",
    title: "Adaptive context intelligence (/context)",
    keywords: ["context", "tokens", "budget", "compaction", "capsule", "masking", "layers", "memory", "conflicts"],
    summary:
      "Open /context to view the adaptive token meter, L0–L5 layer breakdown, retrieved and excluded knowledge handles, observation masking savings, and Mission Capsule restoration status.",
    commandId: "orchestration.context",
    commandLabel: "/context",
  },
  {
    id: "memory",
    title: "Memory studio (/memory)",
    keywords: ["memory", "memories", "preferences", "lessons", "knowledge", "facts", "conflicts", "search"],
    summary:
      "Open /memory to search project-scoped preferences, architectural decisions, past failure lessons, and shared blackboard entries with conflict inspection.",
    commandId: "orchestration.memory",
    commandLabel: "/memory",
  },
  {
    id: "board",
    title: "Orchestration board (/board)",
    keywords: ["board", "orchestration", "run", "runs", "worker", "workers", "verifier", "tree", "escalated"],
    summary:
      "Open /board to inspect active and recent orchestration runs, worker progress, verifier outcomes, and waiting blocks.",
    commandId: "orchestration.board",
    commandLabel: "/board",
  },
  {
    id: "safety",
    title: "Safety switches & device rules (/safety)",
    keywords: ["safety", "flag", "flags", "pin", "admission", "device", "lock", "unlock", "hardening", "mission"],
    summary:
      "Use /safety to toggle opt-in hardening switches (mission_state, mcp_pin, skill_pin, admission). Enable experimental.device_rules so physical and irreversible device actions always ask.",
    commandId: "safety.switches",
    commandLabel: "/safety",
  },
  {
    id: "settings",
    title: "Settings & config patches (/settings)",
    keywords: ["settings", "config", "shell", "permission", "permissions", "json", "patch", "diff"],
    summary:
      "Use /settings to search global settings, inspect configured MCP entries and permission rules, preview a - / + diff, and save changes through Config.Patch.",
    commandId: "settings.open",
    commandLabel: "/settings",
  },
  {
    id: "blocks",
    title: "Blocked approvals (/blocks)",
    keywords: ["block", "blocks", "approval", "approve", "deny", "waiting", "unattended", "permission"],
    summary:
      "Use /blocks to review calls waiting for human approval (Allow, Deny, or Cancel) and wake the blocked session. Unattended asks automatically deny.",
    commandId: "blocks.answer",
    commandLabel: "/blocks",
  },
  {
    id: "recipe",
    title: "Reusable recipes (/recipe)",
    keywords: ["recipe", "recipes", "save", "repeat", "reusable", "command", "commands", "macro", "template"],
    summary:
      "Use /recipe save <name> to turn a finished session into a parameterized markdown command under .opencode/commands/, /recipe list to browse, and /recipe run <name> to execute.",
    commandId: "recipe.manage",
    commandLabel: "/recipe",
  },
  {
    id: "connect",
    title: "Connect an app (/apps)",
    keywords: ["connect", "app", "apps", "integration", "integrations", "pair", "browser", "desktop", "link"],
    summary:
      "Use /apps <app> to add an app as an MCP server (it shows the plan before anything is saved). To open this session from a browser, phone or the desktop app, run `opencode pair` in a terminal for one-time links.",
    commandId: "app.connect",
    commandLabel: "/apps",
  },
  {
    id: "gateways",
    title: "Phone gateways, Apprise & MCP integrations",
    keywords: [
      "phone",
      "gateway",
      "telegram",
      "signal",
      "slack",
      "discord",
      "whatsapp",
      "email",
      "sms",
      "ntfy",
      "apprise",
      "activepieces",
      "home",
      "assistant",
      "iot",
      "zigbee",
      "mqtt",
      "mcp",
    ],
    summary:
      "Phone gateways follow your session chain automatically and reply once on failure. Use the apprise-notify skill for email/SMS/Matrix/ntfy, Activepieces MCP for apps, and Home Assistant MCP (/mcp_server/sse) for smart-home devices.",
    commandId: "settings.open",
    commandLabel: "/settings",
  },
  {
    id: "evolve",
    title: "Change OpenCode itself (/evolve)",
    keywords: ["evolve", "upgrade", "improve", "rollback", "release", "mission", "fix", "itself"],
    summary:
      "Type /evolve <what to change>, naming the package or file if you know it. You authorize it by typing its branch name; the change is made and verified in an isolated copy, and you approve the release. /evolve rollback returns to an earlier one. After a restart, authorize the paused mission again.",
    commandId: "evolution.studio",
    commandLabel: "/evolve",
  },
  {
    id: "recovery",
    title: "Stopped or failed work (/recovery)",
    keywords: ["recovery", "recover", "crash", "crashed", "stopped", "failed", "resume", "stuck"],
    summary:
      "Open /recovery to see work that failed or was interrupted, why, and what is being done. /needs lists sessions waiting for you, and /stop-all stops everything at once.",
    commandId: "recovery.view",
    commandLabel: "/recovery",
  },
  {
    id: "doctor",
    title: "Health checks (/doctor)",
    keywords: ["doctor", "health", "broken", "diagnose", "problem", "repair"],
    summary:
      "Open /doctor to check each part of the harness and see the repair it offers. If the server itself is stuck, run opencode service restart in a terminal.",
    commandId: "system.doctor",
    commandLabel: "/doctor",
  },
  {
    id: "exec-mode",
    title: "Choose how prompts are handled (/exec-mode)",
    keywords: ["direct", "specialized", "orchestrated", "quality", "auto", "agents", "pin"],
    summary:
      "Open /exec-mode to pin Direct, Specialized, Orchestrated or Quality First for this session, or leave it on Auto. /mode is something else: whether permission requests ask you.",
    commandId: "center.exec-mode",
    commandLabel: "/exec-mode",
  },
  {
    id: "artifacts",
    title: "Files the agents produced (/artifacts)",
    keywords: ["artifact", "artifacts", "file", "files", "document", "documents", "output", "version", "versions"],
    summary:
      "Open /artifacts to see each file the agents produced, with its versions and sources. /changes reviews and undoes edits to your project.",
    commandId: "artifacts.open",
    commandLabel: "/artifacts",
  },
  {
    id: "backup",
    title: "Backups and your data (/backup)",
    keywords: ["backup", "backups", "restore", "export", "import", "forget", "delete", "data"],
    summary:
      "Open /backup to back up now, verify and rehearse a restore. /restore brings one back, /export and /import move data between machines, and /forget removes a project.",
    commandId: "system.backup",
    commandLabel: "/backup",
  },
  {
    id: "skills",
    title: "Skills (/pool)",
    keywords: ["skill", "skills", "pool", "install"],
    summary:
      "Open /pool to see and search every skill, and use /skill <GitHub address or folder> to install one. The harness picks the skills for a task itself.",
    commandId: "skills.pool",
    commandLabel: "/pool",
  },
  {
    id: "keel",
    title: "Keel integration & objective checks",
    keywords: ["keel", "check", "checks", "vault", "contract", "prose", "pdf", "docx", "xlsx"],
    summary:
      "OpenCode integrates natively with Keel (KEEL_HOST=opencode) using Code Mode tools and objective checks for code, documents, spreadsheets, and web outputs.",
    commandId: "orchestration.board",
    commandLabel: "/board",
  },
]

export interface HowAnswer {
  readonly topic: GuideTopic
  readonly configLines: readonly string[]
}

export function answerHow(question: string, snapshot?: SettingsSnapshot): HowAnswer {
  const tokens = question
    .toLowerCase()
    .split(/[^a-z0-9_/-]+/)
    .filter((token) => token.length > 1)

  let best = GUIDE_TOPICS[0]!
  let bestScore = -1
  for (const topic of GUIDE_TOPICS) {
    let score = 0
    const titleLower = topic.title.toLowerCase()
    const summaryLower = topic.summary.toLowerCase()
    for (const token of tokens) {
      // A short word only counts whole: "app" must not match "approval".
      if (topic.keywords.some((kw) => kw === token || (token.length >= 4 && kw.startsWith(token)))) score += 4
      if (titleLower.includes(token)) score += 3
      if (summaryLower.includes(token)) score += 1
    }
    if (score > bestScore) {
      bestScore = score
      best = topic
    }
  }

  const configLines: string[] = []
  if (snapshot) {
    const enabledFlags = Object.entries(snapshot.experimental)
      .filter(([, on]) => on)
      .map(([name]) => name)
    configLines.push(`Shell: ${snapshot.shell ?? "system default"}`)
    configLines.push(`Safety flags on: ${enabledFlags.length > 0 ? enabledFlags.join(", ") : "none"}`)
    configLines.push(
      `MCP servers: ${snapshot.mcpNames.length > 0 ? snapshot.mcpNames.join(", ") : "none"} · Permissions: ${snapshot.permissionCount}`,
    )
  }
  return { topic: best, configLines }
}

export function HowDialog(props: {
  context: Plugin.Context
  initialQuestion?: string
  onRunCommand?: (commandId: string, label: string) => void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const [question, setQuestion] = createSignal(props.initialQuestion?.trim() ?? "")
  const [snapshot] = createResource(async () => {
    const entries = await props.context.client.config.get()
    return extractSettingsSnapshot(entries)
  })

  const result = createMemo(() => answerHow(question(), snapshot()))

  const runMatched = () => {
    const topic = result().topic
    if (!topic.commandId || !topic.commandLabel) {
      dialog.clear()
      return
    }
    if (props.onRunCommand) {
      props.onRunCommand(topic.commandId, topic.commandLabel)
      dialog.clear()
      return
    }
    dialog.clear()
    toast.show({ variant: "info", message: `Run ${topic.commandLabel} from the prompt or command palette` })
  }

  return (
    <Show
      when={question().length > 0}
      fallback={
        <DialogPrompt
          title="/how — ask the harness guide"
          placeholder="e.g. how do I toggle safety switches or connect Home Assistant?"
          onConfirm={(text) => {
            const clean = text.trim()
            if (!clean) return
            setQuestion(clean)
          }}
          onCancel={() => dialog.clear()}
        />
      }
    >
      <HowAnswerView
        theme={props.context.theme}
        question={question()}
        answer={result()}
        onRun={runMatched}
        onAskAgain={() => setQuestion("")}
        onClose={() => dialog.clear()}
      />
    </Show>
  )
}

function HowAnswerView(props: {
  theme: Plugin.Context["theme"]
  question: string
  answer: HowAnswer
  onRun: () => void
  onAskAgain: () => void
  onClose: () => void
}) {
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Run matching command", group: "Help", run: props.onRun },
      { bind: "r", title: "Run matching command", group: "Help", run: props.onRun },
      { bind: "a", title: "Ask another question", group: "Help", run: props.onAskAgain },
      { bind: "escape", title: "Close help", group: "Help", run: props.onClose },
    ],
  }))

  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.theme.text.muted}>{`Question: ${props.question}`}</text>
      <text fg={props.theme.text.base}>
        <b>{props.answer.topic.title}</b>
      </text>
      <text fg={props.theme.text.base} wrapMode="word">
        {props.answer.topic.summary}
      </text>
      <Show when={props.answer.configLines.length > 0}>
        <box flexDirection="column">
          <text fg={props.theme.text.muted}>Current config:</text>
          <For each={props.answer.configLines}>{(line) => <text fg={props.theme.text.muted}>{`  ${line}`}</text>}</For>
        </box>
      </Show>
      <ButtonBar
        buttons={[
          ...(props.answer.topic.commandLabel
            ? [
                {
                  id: "run",
                  label: `Run ${props.answer.topic.commandLabel}`,
                  shortcut: "r",
                  variant: "primary" as const,
                  onPress: props.onRun,
                },
              ]
            : []),
          { id: "ask", label: "Ask another", shortcut: "a", onPress: props.onAskAgain },
          { id: "close", label: "Close", shortcut: "x", onPress: props.onClose },
        ]}
      />
    </box>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "help.how",
        title: "Ask the harness guide (/how)",
        group: "System",
        slash: { name: "how", arguments: true },
        palette: true,
        run(input) {
          props.context.ui.dialog.show(() => <HowDialog context={props.context} initialQuestion={input} />)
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
