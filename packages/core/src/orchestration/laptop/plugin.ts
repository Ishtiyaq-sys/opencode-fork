export * as LaptopPlugin from "./plugin.js"

import { HarnessFirewall } from "../../harness/firewall.js"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { FSUtil } from "@opencode/util/fs-util"
import { Duration, Effect, Exit, Option, Ref, Schedule, Schema, Scope } from "effect"
import { Global } from "@opencode/util/global"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionMessage } from "@opencode/schema/session-message"
import { TokenUsage } from "@opencode/schema/token-usage"
import { SessionStatusEvent } from "@opencode/schema/session-status-event"
import { Agent } from "../../agent.js"
import { Bus } from "../../bus.js"
import { IdentityStamp } from "../../identity-stamp.js"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Flag } from "../../flag.js"
import { Job } from "../../job.js"
import { WebBindings } from "../../integration/web.js"
import { Location } from "../../location.js"
import { Permission } from "../../permission.js"
import { DeviceRules } from "../../policy/device-rules.js"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationGuard } from "../guard.js"
import { OrchestrationSkills } from "../skills.js"
import { GOAL_VERIFIER } from "../verifier-permissions.js"
import { Session } from "../../session.js"
import type { Tool } from "../../tool.js"
import type { SessionSchema } from "../../session/schema.js"
import { SubagentCompletion } from "../../session/subagent-completion.js"
import { LaptopAtspi } from "./atspi.js"
import { LaptopAudit } from "./audit.js"
import { LaptopCdp } from "./cdp.js"
import { LaptopCards } from "./cards.js"
import { LaptopCheckpoint } from "./checkpoint.js"
import { LaptopDaemon } from "./daemon.js"
import { LaptopDbus } from "./dbus.js"
import { LaptopDemo } from "./demo.js"
import { LaptopDoctor } from "./doctor.js"
import { LaptopGateway } from "./gateway.js"
import { LaptopHandoff } from "./handoff.js"
import { LaptopInput } from "./input.js"
import { LaptopEffect } from "./effect.js"
import { LaptopFind } from "./find.js"
import { LaptopFilesAdapter } from "./adapters/files.js"
import { LaptopChange } from "./change.js"
import { LaptopJobs } from "./jobs.js"
import { LaptopKwin } from "./kwin.js"
import { LaptopOutbox } from "./outbox.js"
import { LaptopMacro } from "./macro.js"
import { LaptopMemory } from "./memory.js"
import { LaptopOpen } from "./open.js"
import { LaptopRecall } from "./recall.js"
import { LaptopSandbox } from "./sandbox.js"
import { LaptopSecrets } from "./secrets.js"
import { LaptopVoice } from "./voice.js"
import { LaptopPanic } from "./panic.js"
import { LaptopPlan } from "./plan.js"
import { LaptopRefs } from "./refs.js"
import { LaptopRisk } from "./risk.js"
import { LaptopSettings } from "./settings.js"
import { LaptopSkills } from "./skills.js"
import { LaptopSystem } from "./system.js"
import { LaptopTasks } from "./tasks.js"
import { LaptopTriggers } from "./triggers.js"
import { LaptopVerify } from "./verify.js"
import { LaptopVirtual } from "./virtual.js"
import { LaptopVm } from "./vm.js"
import { LaptopDesk } from "./desk.js"
import { LaptopVision } from "./vision.js"
import { LaptopWorkspace } from "./workspace.js"
import { PromptAssembler } from "../../session/prompt-assembler.js"

export const AGENT = Agent.ID.make("laptop")
/** Screens a trigger's output on a cheap model; it has no tools and answers WAKE or SKIP. */
export const TRIAGE_AGENT = Agent.ID.make("laptop-triage")
export const ACTION = "laptop"
/** A second question for risky actions (Send, Delete, Pay, Submit, destructive commands); never remembered. */
export const RISK_ACTION = "laptop_risk"

/** Seconds without a server heartbeat, while the agent is active, before the watchdog stops everything (`G11`). */
const DEADMAN_SECONDS = 30
/** How long after its last laptop tool call the agent still counts as active for the watchdog. */
const ACTIVE_WINDOW_MS = 120_000
/** Scoped expiring grant request for an unlisted app, domain, or folder (`G4`). */
export const ALLOWLIST_ACTION = "laptop_allowlist"

/** Current laptop tool schema version (`J2`). Macros record this so legacy schemas normalize cleanly. */
export const TOOL_SCHEMA_VERSION = "1.0" as const

/** Per-tool schema version registry (`J2`). */
export const TOOL_SCHEMA_VERSIONS: Readonly<Record<string, string>> = {
  laptop_batch: "1.0",
  laptop_browser: "1.0",
  laptop_card: "1.0",
  laptop_dbus: "1.0",
  laptop_demo: "1.0",
  laptop_desktop: "1.0",
  laptop_doctor: "1.0",
  laptop_document: "1.0",
  laptop_find: "1.0",
  laptop_gateway: "1.0",
  laptop_handoff: "1.0",
  laptop_input: "1.0",
  laptop_macro: "1.0",
  laptop_memory: "1.0",
  laptop_open: "1.0",
  laptop_outbox: "1.0",
  laptop_plan: "1.0",
  laptop_recall: "1.0",
  laptop_screen: "1.0",
  laptop_system: "1.0",
  laptop_task: "1.0",
  laptop_takeover: "1.0",
  laptop_trigger: "1.0",
  laptop_verify: "1.0",
  laptop_virtual: "1.0",
  laptop_voice: "1.0",
}

/**
 * Deprecated tool name aliases retained for one minor release so historical macros continue to replay (`J2`).
 * @deprecated Use canonical `laptop_*` names instead. Removed in the next minor.
 */
export const DEPRECATED_TOOL_ALIASES: Readonly<Record<string, string>> = {
  laptop_click: "laptop_input",
  laptop_screenshot: "laptop_screen",
  laptop_tree: "laptop_desktop",
  laptop_display: "laptop_virtual",
}

/**
 * Deprecated input field aliases per canonical tool (`J2`).
 * @deprecated Use canonical field names instead. Removed in the next minor.
 */
export const DEPRECATED_FIELD_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  laptop_input: { key: "keys", hotkey: "keys", value: "text" },
  laptop_browser: { target_url: "url", element_name: "name" },
  laptop_desktop: { element_name: "name", element_role: "role", value: "text" },
  laptop_screen: { find: "label", active_window: "window" },
  laptop_virtual: { resolution: "size", exec: "command" },
}

/** Upgrades a legacy or aliased tool invocation to its current canonical tool name and input shape (`J2`). */
export const normalizeToolCall = (
  tool: string,
  input: unknown,
): { readonly tool: string; readonly input: unknown; readonly migrated: boolean; readonly deprecatedAliases: ReadonlyArray<string> } => {
  const deprecatedAliases: string[] = []
  const canonicalTool = DEPRECATED_TOOL_ALIASES[tool] ?? tool
  if (canonicalTool !== tool) deprecatedAliases.push(`${tool}->${canonicalTool}`)
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { tool: canonicalTool, input, migrated: deprecatedAliases.length > 0, deprecatedAliases }
  }
  const fieldAliases = DEPRECATED_FIELD_ALIASES[canonicalTool] ?? {}
  const src = input as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(src)) {
    const mapped = fieldAliases[k]
    if (mapped && !(mapped in src)) {
      out[mapped] = v
      deprecatedAliases.push(`${k}->${mapped}`)
    } else if (!(k in out)) {
      out[k] = v
    }
  }
  if (tool === "laptop_click" && out.action === undefined) out.action = "click"
  if (tool === "laptop_tree" && out.action === undefined) out.action = "snapshot"
  return { tool: canonicalTool, input: out, migrated: deprecatedAliases.length > 0, deprecatedAliases }
}

/** Read-only shell commands that never change the machine; everything else asks first (`H4.1.1`). */
const SAFE_SHELL = ["ls*", "pwd", "cat *", "find *", "stat *", "df*", "du *", "uname*", "which *", "whoami", "date*"]

/**
 * The laptop agent's default ruleset (`H5.5.3`, `G14`): it controls the OS but never edits the repository, pushes
 * code, spawns subagents, or uses the orchestration spine; every OS action asks.
 */
export const PERMISSIONS: Permission.Ruleset = [
  { action: "edit", resource: "*", effect: "deny" },
  { action: "subagent", resource: "*", effect: "deny" },
  { action: "orchestration_*", resource: "*", effect: "deny" },
  { action: "shell", resource: "*", effect: "ask" },
  ...SAFE_SHELL.map((resource) => ({ action: "shell", resource, effect: "allow" as const })),
  { action: "shell", resource: "git push*", effect: "deny" },
  { action: "shell", resource: "* git push*", effect: "deny" },
  { action: ACTION, resource: "*", effect: "ask" },
  { action: RISK_ACTION, resource: "*", effect: "ask" },
  { action: ALLOWLIST_ACTION, resource: "*", effect: "ask" },
]

/**
 * Returns the reviewed profile-specific ruleset (`G14`):
 * - `workspace`: denies edits outside `workspaceDir`, allows edits inside `workspaceDir` ONLY with `ask`; denies credential paths, subagent, orchestration, and `git push`.
 * - `home-ro`: denies edits outside `workspaceDir`, allows read-only inspection except secrets, asks before OS actions.
 * - `full`: allows broad actions behind `ask` and non-rememberable `RISK_ACTION`, while keeping `subagent`, `orchestration_*`, and `git push` denied.
 */
export const rulesForProfile = (
  profile: "workspace" | "home-ro" | "full",
  workspaceDir?: string,
): Permission.Ruleset => {
  const wsGlob = workspaceDir ? `${path.resolve(workspaceDir)}/*` : undefined
  const secretDenies: Permission.Ruleset = [
    { action: "read", resource: "*/.ssh/*", effect: "deny" },
    { action: "read", resource: "*/.aws/*", effect: "deny" },
    { action: "read", resource: "*/.gnupg/*", effect: "deny" },
    { action: "read", resource: "*/.kube/*", effect: "deny" },
    { action: "read", resource: "*/.env", effect: "deny" },
    { action: "read", resource: "*/.env.*", effect: "deny" },
  ]
  if (profile === "full") {
    return [
      ...PERMISSIONS,
      ...(wsGlob ? [{ action: "edit", resource: wsGlob, effect: "ask" as const }] : []),
    ]
  }
  return [
    ...PERMISSIONS,
    ...(wsGlob ? [{ action: "edit", resource: wsGlob, effect: "ask" as const }] : []),
    ...(wsGlob ? [{ action: "write", resource: wsGlob, effect: "ask" as const }] : []),
    ...secretDenies,
  ]
}

const SYSTEM = [
  "You are openLaptop, an agent that operates this computer for the user.",
  "",
  "How to work:",
  "- First settle what the person wants to have at the end (a folder open in front of them, a setting changed, a form filled in), then take the shortest way there. A question is answered; an order is carried out: telling where a folder is does not open it.",
  "- To find a project, folder or file: laptop_find, one call. To open a folder, file, web address or app: laptop_open, which also says whether a window was seen. Do not list folder after folder in the shell.",
  "- Windows, volume, Wi-Fi and clipboard: laptop_system. Other settings and media: one shell command (D-Bus with `qdbus6`, `busctl --user` or `gdbus`, `brightnessctl`, `playerctl`, `kreadconfig6`/`kwriteconfig6`); use only what `command -v` finds.",
  "- Inside an app: laptop_desktop (elements by role and name) or laptop_browser (a web page). laptop_screen with laptop_input only when those fail. Never guess coordinates when a tree is available.",
  "- Work on the person's own desktop unless they ask for an isolated one; pointer, keyboard and element actions work there only when the person has allowed it (experimental.laptop.desktop_input), and laptop_input then names its `window`. When it is refused, act inside a desktop started with laptop_virtual (default backend).",
  "- If several things fit equally well and a wrong pick would matter, ask once with the question tool and give what you found as the options. After the answer, finish the job itself.",
  "- When a way fails or is refused, read why and take another way; do not send the same call again.",
  "",
  "Rules:",
  "- Report PASS only for something a tool result in this conversation shows. A click, read-back or screenshot you did not make is NOT DONE; never write that it worked because the next step ran.",
  "- Each click, key press and element action says what the screen did. When it says nothing changed, look before you act again and change the approach; the same miss is refused the third time.",
  "- For a job of several steps make a plan with laptop_plan first. It is kept through compaction and restarts, and a step counts as done only after laptop_verify confirmed its expected result.",
  "- Your shell's folder for files is $LAPTOP_WORKSPACE (also the shell's starting folder); /tmp is private and is erased with each command.",
  "- To read a field back use laptop_desktop action=value with its ref (snapshots also show value=\"...\"). The text action only sets text.",
  "- Every action asks the user first. Explain what you are about to do in one line before doing it.",
  "- Never edit the user's code repositories or push code; that is Dev mode's job.",
  "- When a task succeeds and will recur, save it with laptop_macro so it replays without a model next time.",
].join("\n")

/** Every main agent may find and open the person's things; it neither types nor clicks. */
const SHARED = new Set(["laptop_memory", "laptop_find", "laptop_open"])

/** What a verifier may look at on the desktop its parent worked on. */
const LOOKS: Readonly<Record<string, ReadonlyArray<string> | undefined>> = {
  laptop_verify: undefined,
  laptop_screen: undefined,
  laptop_system: ["windows"],
  laptop_desktop: ["apps", "snapshot", "tree", "expand", "value"],
}
const looks = (tool: string, input: unknown) => {
  const allowed = LOOKS[tool]
  return tool in LOOKS && (allowed === undefined || allowed.includes(String((input as { action?: unknown } | undefined)?.action)))
}

/** An order to open something, kept until a window was seen for it. */
interface Opening {
  readonly request: string
  readonly tried: boolean
  readonly seen: boolean
  readonly nudged: boolean
}

const Target = {
  role: Schema.optionalKey(Schema.String).annotate({ description: "Accessible role, e.g. button, textbox, link." }),
  name: Schema.optionalKey(Schema.String).annotate({ description: "Accessible name of the element." }),
}

export const BrowserInput = Schema.Struct({
  action: Schema.Literals(["navigate", "snapshot", "click", "fill", "press", "close"]),
  url: Schema.optionalKey(Schema.String),
  ...Target,
  text: Schema.optionalKey(Schema.String).annotate({ description: "Text to fill, or the key to press." }),
  endpoint: Schema.optionalKey(Schema.String).annotate({
    description: "DevTools endpoint (ws://…) of a running browser to attach to; omit for a private headless browser.",
  }),
})

export const DesktopInput = Schema.Struct({
  action: Schema.Literals(["apps", "snapshot", "expand", "tree", "act", "text", "value"]),
  app: Schema.optionalKey(Schema.String),
  ref: Schema.optionalKey(Schema.String).annotate({
    description: "Element id like @e12 from a snapshot; stands in for role and name, and is re-found if the UI changed.",
  }),
  depth: Schema.optionalKey(Schema.Int).annotate({ description: "Levels to read for snapshot (default 2), expand or tree." }),
  maxNodes: Schema.optionalKey(Schema.Int).annotate({ description: "Most elements to list in a snapshot (default 80)." }),
  delta: Schema.optionalKey(Schema.Boolean).annotate({
    description: "When true on snapshot, return only added/removed/changed nodes since the previous snapshot (C4).",
  }),
  ...Target,
  operation: Schema.optionalKey(Schema.String).annotate({ description: "Action name for act, default click." }),
  text: Schema.optionalKey(Schema.String),
})

export const ScreenInput = Schema.Struct({
  label: Schema.optionalKey(Schema.String).annotate({ description: "Text to find on screen; omit to list all text." }),
  window: Schema.optionalKey(Schema.Boolean).annotate({ description: "Capture only the active window (fewer vision tokens)." }),
  maxEdge: Schema.optionalKey(Schema.Int).annotate({ description: "Downscale so the longest edge is at most this many pixels." }),
  region: Schema.optionalKey(
    Schema.Struct({ x: Schema.Int, y: Schema.Int, width: Schema.Int, height: Schema.Int }),
  ).annotate({ description: "Crop to this screen region and zoom, to read tiny icons or dense tables." }),
  zoom: Schema.optionalKey(Schema.Number).annotate({ description: "Zoom factor for region, default 2." }),
})

export const InputInput = Schema.Struct({
  action: Schema.optionalKey(
    Schema.Literals([
      "click",
      "double_click",
      "right_click",
      "middle_click",
      "move",
      "hover",
      "mouse_down",
      "mouse_up",
      "drag",
      "scroll",
      "type",
      "hotkey",
      "key_down",
      "key_up",
    ]),
  ).annotate({ description: "Default click." }),
  button: Schema.optionalKey(Schema.Literals(["left", "right", "middle"])),
  x: Schema.optionalKey(Schema.Int),
  y: Schema.optionalKey(Schema.Int),
  toX: Schema.optionalKey(Schema.Int),
  toY: Schema.optionalKey(Schema.Int),
  dx: Schema.optionalKey(Schema.Number),
  dy: Schema.optionalKey(Schema.Number).annotate({ description: "Scroll notches; positive scrolls down." }),
  window: Schema.optionalKey(Schema.String).annotate({ description: "On the person's own desktop, required: a part of the title of the window this is meant for." }),
  text: Schema.optionalKey(Schema.String).annotate({ description: "Text to type (after a click, if x and y are given)." }),
  keys: Schema.optionalKey(Schema.String).annotate({ description: 'Hotkey such as "ctrl+s", or single key for key_down/key_up.' }),
})

export const BatchInput = Schema.Struct({
  steps: Schema.Array(
    Schema.Struct({
      tool: Schema.Literals(["input", "desktop", "browser", "system", "screen"]),
      input: Schema.Unknown,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
})

export const FindInput = Schema.Struct({
  what: Schema.Literals(["projects", "files", "folders"]).annotate({ description: "projects are told apart by what is in them; files and folders are matched by name and type." }),
  query: Schema.optionalKey(Schema.String).annotate({ description: 'Words of the name, and a type if known: "care atlas", "invoice pdf".' }),
  kind: Schema.optionalKey(Schema.Literals(["frontend-only", "full-stack", "backend", "other"])).annotate({ description: "For projects: only this kind." }),
  within: Schema.optionalKey(Schema.String).annotate({ description: "Folder to look in; default the whole home folder." }),
})

export const OpenInput = Schema.Struct({
  target: Schema.optionalKey(Schema.String).annotate({ description: "Path of a folder or file, or an http(s) address. Omit to start only the app." }),
  app: Schema.optionalKey(Schema.String).annotate({ description: 'App by its everyday name ("Dolphin", "file manager", "Chrome"). Omit for the usual one.' }),
})

export const SystemInput = Schema.Struct({
  action: Schema.Literals([
    "clipboard_read",
    "clipboard_write",
    "clipboard_in",
    "clipboard_out",
    "volume",
    "wifi",
    "notify",
    "launch",
    "windows",
    "focus",
    "resize",
    "snap",
    "desktops",
    "move_to_desktop",
    "tidy_folder",
    "find_duplicates",
  ]).annotate({ description: "clipboard_read and clipboard_write use the desktop you work on: the virtual one while it runs. clipboard_in and clipboard_out copy the clipboard from the person's desktop into the virtual one and back." }),
  folder: Schema.optionalKey(Schema.String).annotate({ description: "Absolute folder for tidy_folder and find_duplicates; folders inside it are left alone." }),
  categories: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({ description: 'For tidy_folder: file ending to subfolder, {".pdf": "Documents", ".jpg": "Pictures"}. Files of other kinds stay.' }),
  apply: Schema.optionalKey(Schema.Boolean).annotate({ description: "tidy_folder and find_duplicates only list what they would move; true moves it. Duplicates go to _duplicates, nothing is deleted." }),
  text: Schema.optionalKey(Schema.String).annotate({ description: "Clipboard text, notification title, or app command." }),
  body: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  level: Schema.optionalKey(Schema.Number).annotate({ description: "Volume 0-100; omit to read it." }),
  state: Schema.optionalKey(Schema.Literals(["on", "off"])),
  window: Schema.optionalKey(Schema.String).annotate({ description: "Window id from the windows action." }),
  query: Schema.optionalKey(Schema.String).annotate({ description: "Part of a window title, for windows and move_to_desktop." }),
  snap: Schema.optionalKey(Schema.Literals(["left", "right", "maximize", "restore"])),
  x: Schema.optionalKey(Schema.Int),
  y: Schema.optionalKey(Schema.Int),
  width: Schema.optionalKey(Schema.Int),
  height: Schema.optionalKey(Schema.Int),
})

export const VirtualInput = Schema.Struct({
  action: Schema.Literals(["start", "stop", "status", "launch", "reattach", "reap", "attach", "guest_script"]),
  backend: Schema.optionalKey(Schema.Literals(["xvfb", "kwin"])),
  mode: Schema.optionalKey(Schema.Literals(["hidden", "windowed"])).annotate({
    description: "Watch mode for nested KWin: hidden (--virtual, default) or windowed (--wayland-display) so you can watch live (A3).",
  }),
  size: Schema.optionalKey(Schema.String).annotate({ description: "Display size, e.g. 1280x800." }),
  persistent: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Keep the workspace alive across detach so a restarted harness can reattach (A4).",
  }),
  workspaceId: Schema.optionalKey(Schema.String).annotate({ description: "Workspace ID for start/reattach (A4)." }),
  target: Schema.optionalKey(Schema.String).annotate({
    description: "For attach: a running device or virtual machine, android:<adb serial>, vm:<QMP socket path>, or windows:<QMP socket path>|<file the guest writes its element tree to>. For guest_script: linux or windows; the person runs the script it returns.",
  }),
  profile: Schema.optionalKey(Schema.Literals(["workspace", "home-ro", "full"])).annotate({
    description:
      "Access profile for start (G2). Defaults to the owner's configured profile; anything wider asks the owner first.",
  }),
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
})

export const GatewayInput = Schema.Struct({
  action: Schema.Literals(["start", "stop", "status", "send"]),
  text: Schema.optionalKey(Schema.String).annotate({ description: "Message to send to your phone." }),
})

export const CardInput = Schema.Struct({
  card: LaptopCards.Card,
  via: Schema.optionalKey(Schema.Literals(["overlay", "phone"])).annotate({
    description: "overlay (a floating window on this computer, default) or phone (the gateway channels).",
  }),
  timeoutSeconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 900 }))),
})

export const RecallInput = Schema.Struct({
  action: Schema.Literals(["search", "recent", "status", "capture", "forget", "pause", "resume", "inspect", "wipe"]),
  query: Schema.optionalKey(Schema.String),
  minutes: Schema.optionalKey(Schema.Int),
  kind: Schema.optionalKey(Schema.Literals(["screen", "audio"])),
  limit: Schema.optionalKey(Schema.Int),
})

export const DbusInput = Schema.Struct({
  service: Schema.String.annotate({ description: "D-Bus service name, e.g. org.freedesktop.Notifications." }),
  objectPath: Schema.String.annotate({ description: "D-Bus object path, e.g. /org/freedesktop/Notifications." }),
  iface: Schema.String.annotate({ description: "D-Bus interface name." }),
  method: Schema.String.annotate({ description: "D-Bus method name." }),
  signature: Schema.optionalKey(Schema.String).annotate({ description: "Optional busctl argument signature, e.g. 's'." }),
  args: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "Optional method arguments." }),
})

export const VoiceInput = Schema.Struct({
  action: Schema.Literals(["listen", "speak", "start", "stop", "status"]),
  seconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))),
  text: Schema.optionalKey(Schema.String),
})

export const DemoInput = Schema.Struct({
  action: Schema.Literals(["start", "stop", "status", "save"]),
  name: Schema.optionalKey(Schema.String).annotate({ description: "Skill name for save." }),
})

export const HandoffInput = Schema.Struct({
  action: Schema.Literals(["status", "push", "arm", "disarm", "collect"]),
  workspace: Schema.optionalKey(Schema.Boolean).annotate({ description: "Build the workspace folders on the server first and write a report.md with the results." }),
  task: Schema.optionalKey(Schema.String).annotate({ description: "What the server should do, in words; written into the bundle's task.md." }),
  command: Schema.optionalKey(Schema.String).annotate({ description: "Shell command to run on the server, inside the job folder; write results to ./out/." }),
  paths: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "Files or folders to copy to the server with the task." }),
})

export const MacroInput = Schema.Struct({
  action: Schema.Literals(["save", "run", "list", "publish", "admit", "distill"]).annotate({
    description: "distill makes one macro with parameters out of two or more macros (from) that did the same steps with other values. publish writes the macro as a draft skill; admit asks the owner and makes that draft a skill every session can load.",
  }),
  name: Schema.optionalKey(Schema.String),
  from: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "For distill: names of the saved macros." }),
  params: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)).annotate({
    description: "Values for the macro's {{placeholders}}; passwords recorded in a demonstration must be given here.",
  }),
})

export const MemoryInput = Schema.Struct({
  action: Schema.Literals(["remember", "recall", "forget"]),
  file: Schema.optionalKey(Schema.Literals(["memory", "prefs"])).annotate({
    description: "memory (MEMORY.md: facts and habits, default) or prefs (PREFS.md: apps, hotkeys, tone).",
  }),
  app: Schema.optionalKey(Schema.String).annotate({ description: "Notes on one application instead: its shortcuts and quirks." }),
  key: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
})

export const TriggerInput = Schema.Struct({
  action: Schema.Literals(["start", "status", "stop", "restart", "tick", "health", "at_login"]).annotate({
    description: "at_login only returns the service file and commands with which the person can start OpenCode at login.",
  }),
  format: Schema.optionalKey(Schema.Literals(["json", "text"])).annotate({
    description: "Output format for health action (default json).",
  }),
  triggers: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        prompt: Schema.String,
        everyMinutes: Schema.optionalKey(Schema.Number.check(Schema.isGreaterThan(0))).annotate({
          description: "Interval for a shell check or a file watcher. Cron and calendar triggers tick every 30 seconds.",
        }),
        check: Schema.optionalKey(Schema.String).annotate({ description: "Shell command; output means there is work to do." }),
        cron: Schema.optionalKey(Schema.String).annotate({ description: 'Five-field cron expression, e.g. "30 8 * * 1-5".' }),
        watch: Schema.optionalKey(
          Schema.Struct({ path: Schema.String, pattern: Schema.optionalKey(Schema.String) }),
        ).annotate({ description: "Wake when files appear, change or disappear in this folder (or file)." }),
        calendar: Schema.optionalKey(
          Schema.Struct({ file: Schema.String, leadMinutes: Schema.optionalKey(Schema.Int) }),
        ).annotate({ description: "An .ics file; wake shortly before each event starts." }),
      }),
    ),
  ),
})

export const PlanInput = Schema.Struct({
  action: Schema.Literals(["create", "status", "start", "record"]),
  task: Schema.optionalKey(Schema.String),
  steps: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.optionalKey(Schema.String),
        goal: Schema.String,
        expectedResult: Schema.String,
        maxAttempts: Schema.optionalKey(Schema.Int),
        layer: Schema.optionalKey(Schema.Literals(["L1", "L1.5", "L2", "L3"])),
      }),
    ),
  ),
  stepId: Schema.optionalKey(Schema.String),
  passed: Schema.optionalKey(Schema.Boolean),
  observed: Schema.optionalKey(Schema.String),
  layer: Schema.optionalKey(Schema.Literals(["L1", "L1.5", "L2", "L3"])),
})

export const VerifyInput = Schema.Struct({
  kind: Schema.Literals([
    "element_present",
    "element_absent",
    "text_present",
    "window_opened",
    "window_closed",
    "file_exists",
    "screen_changed",
    "dom_matches",
  ]),
  app: Schema.optionalKey(Schema.String),
  role: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(Schema.String),
  contains: Schema.optionalKey(Schema.String),
  beforeFrame: Schema.optionalKey(Schema.String),
  timeoutMs: Schema.optionalKey(Schema.Int),
})

export const DoctorInput = Schema.Struct({
  about: Schema.optionalKey(Schema.Literals(["computer", "history"])).annotate({
    description: "computer (default): what is installed and works. history: how past laptop work went, whether its log was changed, voice, own skills, and how many hidden desktops the memory allows.",
  }),
  task: Schema.optionalKey(Schema.String).annotate({ description: "With history: what happened in one task, by its id." }),
  probeNested: Schema.optionalKey(Schema.Boolean).annotate({
    description: "Also launch and immediately clean up a live nested kwin_wayland --virtual instance to verify it works.",
  }),
  format: Schema.optionalKey(Schema.Literals(["table", "json"])).annotate({
    description: "Output format: markdown table (default) or structured JSON.",
  }),
})

/** Exactly one source per trigger; returns the daemon trigger or why it is malformed. */
export const toTrigger = (
  input: NonNullable<typeof TriggerInput.Type.triggers>[number],
): { readonly error: string } | { readonly trigger: LaptopDaemon.Trigger } => {
  const sources = [input.check, input.cron, input.watch, input.calendar].filter((item) => item !== undefined)
  if (sources.length !== 1) return { error: `Trigger ${input.id} needs exactly one of check, cron, watch or calendar` }
  const base = { id: input.id, prompt: input.prompt }
  if (input.cron) {
    if (!LaptopTriggers.parseCron(input.cron)) return { error: `Trigger ${input.id}: "${input.cron}" is not a cron expression` }
    return { trigger: { ...base, every: Duration.seconds(30), check: "", source: { kind: "cron", expression: input.cron } } }
  }
  if (input.watch)
    return { trigger: { ...base, every: Duration.minutes(input.everyMinutes ?? 0.1), check: "", source: { kind: "watch", ...input.watch } } }
  if (input.calendar)
    return { trigger: { ...base, every: Duration.seconds(30), check: "", source: { kind: "calendar", ...input.calendar } } }
  if (input.everyMinutes === undefined) return { error: `Trigger ${input.id} needs everyMinutes` }
  return { trigger: { ...base, every: Duration.minutes(input.everyMinutes), check: input.check ?? "" } }
}

export const Plugin = {
  id: "opencode.laptop",
  effect: Effect.fn("LaptopPlugin.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const permission = yield* Permission.Service
    const running = yield* Job.Service
    const fsutil = yield* FSUtil.Service
    // Website bindings (`2.4`) are per workspace; without a location only bindings for every workspace apply.
    const directory = Option.getOrUndefined(yield* Effect.serviceOption(Location.Service))?.directory
    const loaded = yield* ConfigEntryObserver.observe(
      config,
      ctx.event,
      Effect.all([ctx.tool.reload(), ctx.agent.reload()]).pipe(Effect.asVoid),
    )
    const enabled = () => flags.resolve(loaded.entries).laptop.enabled
    const settings = () => LaptopSettings.read(loaded.entries)
    const sessions = yield* Session.Service
    const spent = (message: SessionMessage.Info | undefined) =>
      message?.type === "assistant" && message.tokens ? { tokens: TokenUsage.total(message.tokens), usd: message.cost ?? 0 } : { tokens: 0, usd: 0 }
    const rate = (message: SessionMessage.Info | undefined) => {
      const { tokens, usd } = spent(message)
      return tokens > 0 ? (usd / tokens) * 1_000_000 : 0
    }
    const screenings = yield* Ref.make<ReadonlyArray<{ readonly tokens: number; readonly usd: number; readonly strong: number }>>([])
    const screeningReport = Ref.get(screenings).pipe(
      Effect.map((list) => {
        const each = list.map((item) =>
          LaptopTriggers.estimateRoutingSavings([{ role: "triage", tokens: item.tokens }], { strong: item.strong, cheap: item.tokens > 0 ? (item.usd / item.tokens) * 1_000_000 : 0 }),
        )
        return { screened: list.length, tokens: list.reduce((sum, item) => sum + item.tokens, 0), spentUsd: each.reduce((sum, item) => sum + item.routedUsd, 0), savedUsd: each.reduce((sum, item) => sum + item.savedUsd, 0) }
      }),
    )
    // Tiered heartbeat (feature #13): a cheap model reads a trigger's output first and the large model wakes only on WAKE.
    const triage = (parent: SessionSchema.ID, text: string): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const model = LaptopTriggers.selectModelForStep({ role: "triage", models: settings().models }).model
        if (!model) return true
        // A `ses_orc_` id keeps the screening session quiet: it reports to nobody and never wakes the parent.
        const screening = yield* sessions.create({
          id: Orchestration.nodeSessionID(),
          parentID: parent,
          title: "Heartbeat triage",
          agent: TRIAGE_AGENT,
          model,
        })
        yield* sessions.prompt({ sessionID: screening.id, text: `Reply with exactly WAKE or SKIP.\n\n${text}`, resume: false })
        yield* sessions.resume(screening.id)
        const answer = (yield* sessions.messages({ sessionID: screening.id, order: "desc", type: "assistant", limit: 1 }))[0]
        const own = (yield* sessions.messages({ sessionID: parent, order: "desc", type: "assistant", limit: 1 }))[0]
        yield* Ref.update(screenings, (list) => [...list, { ...spent(answer), strong: rate(own) }].slice(-200))
        const reply = SubagentCompletion.text(answer)
        return !/\bSKIP\b/i.test(reply)
      }).pipe(Effect.orElseSucceed(() => true))
    const daemon = yield* LaptopDaemon.make(sessions, () => ({
      maxWakes: settings().maxWakesPerNight,
      quietHours: settings().quietHours,
      triage,
    }))
    const bus = yield* Bus.Service
    const stamp = yield* Effect.serviceOption(IdentityStamp.Service)
    // Remote gateway (feature #12): phone messages become prompts of the bound Session; approval cards go out to the phone.
    const gateway = yield* LaptopGateway.make(
      {
        // A failed prompt is not swallowed here: the gateway replies on the phone with the reason (`H7`).
        prompt: (sessionID, text): Effect.Effect<void, unknown> => sessions.prompt({ sessionID: sessionID as never, text }).pipe(Effect.asVoid),
        reply: (requestID, decision): Effect.Effect<void> => permission.reply({ requestID: requestID as never, reply: decision }).pipe(Effect.ignore),
      },
      () => settings().gateway.pollInterval,
    )
    // The scope holds the WhatsApp webhook listener; it closes when the gateway stops.
    const gatewayScope = yield* Ref.make<Scope.Closeable | undefined>(undefined)
    const closeGatewayScope = Ref.getAndSet(gatewayScope, undefined).pipe(
      Effect.flatMap((scope) => (scope ? Scope.close(scope, Exit.void) : Effect.void)),
    )
    yield* Effect.addFinalizer(() => Effect.andThen(gateway.stop(), closeGatewayScope))
    const inbox = LaptopCards.createApprovalInbox({ defaultTtlMs: 24 * 60 * 60_000 })
    const approvalCard = (request: Permission.Request): { readonly kind: LaptopCards.ApprovalKind; readonly card: LaptopCards.Card } | undefined => {
      const said = (key: string) => (typeof request.metadata?.[key] === "string" ? request.metadata[key] : undefined)
      const reason = said("reason") ?? ""
      if (request.action === ALLOWLIST_ACTION && said("kind") === "domain")
        return { kind: "domain", card: LaptopCards.domainApprovalCard({ domain: said("resource") ?? "", url: said("resource") ?? "", ttlMinutes: Math.round(Duration.toMinutes(settings().allowlists.grantTtl)) }) }
      if (request.action !== RISK_ACTION) return undefined
      const [from, to] = [said("from"), said("to")]
      if (from && to) return { kind: "boundary", card: LaptopCards.boundaryCrossingCard({ fromProfile: from, toProfile: to, reason }) }
      return { kind: "risky", card: LaptopCards.riskyActionCard({ category: (said("category") ?? "action").replace(/_/g, " "), summary: request.resources.join(", ").replace(/ \[[0-9a-f-]{36}\]/g, ""), reason }) }
    }
    const unsubscribe = yield* bus.listen((event): Effect.Effect<void> => {
      if (event.type === Permission.Event.Asked.type) {
        const request = event.data as Permission.Request
        const shown = approvalCard(request)
        if (shown) inbox.submit({ id: request.id, kind: shown.kind, sessionID: request.sessionID, card: shown.card })
        return gateway
          .requestApproval({
            requestID: request.id,
            sessionID: request.sessionID,
            // Without the card's own reply line: the phone answers with the gateway's code.
            summary: shown ? LaptopCards.toText(shown.card).split("\n").slice(0, -1).join("\n") : `${request.action}: ${request.resources.join(", ")}`,
            ...(shown?.kind === "boundary" ? { widensProfile: true } : {}),
          })
          .pipe(Effect.ignore)
      }
      if (event.type === Permission.Event.Replied.type) {
        const reply = event.data as { readonly requestID: string; readonly reply: Permission.Reply }
        inbox.decide(reply.requestID, reply.reply === "reject" ? "reject" : "approve")
        return gateway.resolved(reply.requestID)
      }
      if (event.type === SessionEvent.Continued.type) {
        const data = event.data as { readonly sessionID: string; readonly from: string }
        return gateway.follow(data.from, data.sessionID).pipe(Effect.asVoid)
      }
      if (event.type === SessionStatusEvent.Status.type) {
        const data = event.data as { sessionID: string; status: { type: string } }
        if (data.status.type !== "idle") return Effect.void
        return sessions.messages({ sessionID: data.sessionID as never, order: "desc", type: "assistant", limit: 1 }).pipe(
          Effect.flatMap((messages) => {
            const answer = SubagentCompletion.text(messages[0])
            return Effect.all([gateway.notify(data.sessionID, answer), voice.confirm(data.sessionID, answer)], { discard: true })
          }),
          Effect.ignore,
        )
      }
      return Effect.void
    })
    yield* Effect.addFinalizer(() => unsubscribe)

    // Trace recorder (`H4.4.1`): every successful laptop-agent tool call, per Session, for the macro compiler.
    const traces = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<LaptopMacro.TraceEntry>>>(new Map())
    // One private browser per Session, alive until the plugin's scope closes or the agent closes it.
    const browsers = yield* Ref.make<ReadonlyMap<string, { browser: LaptopCdp.Browser; scope: Scope.Closeable; profile?: string; proxy?: LaptopSandbox.AllowlistProxy }>>(
      new Map(),
    )
    yield* Effect.addFinalizer(() =>
      Ref.get(browsers).pipe(
        Effect.flatMap((map) =>
          Effect.forEach(map.values(), (entry) => Scope.close(entry.scope, Exit.void), { discard: true }),
        ),
      ),
    )

    // Element ids from desktop snapshots, per Session, so an `@e12` means one element until the UI moves.
    const refTables = yield* Ref.make<ReadonlyMap<string, LaptopRefs.Table>>(new Map())
    const tableFor = (sessionID: string) => Ref.get(refTables).pipe(Effect.map((map) => map.get(sessionID) ?? LaptopRefs.empty))
    const keepTable = (sessionID: string, table: LaptopRefs.Table) =>
      Ref.update(refTables, (map) => new Map([...map, [sessionID, table]]))

    // Voice (feature #15): push-to-talk, wake word and spoken confirmations, all local.
    const voice = yield* LaptopVoice.make({
      prompt: (sessionID, text): Effect.Effect<void> => sessions.prompt({ sessionID: sessionID as never, text }).pipe(Effect.ignore),
      config: () => settings().voice,
    })
    yield* Effect.addFinalizer(() => voice.stop())

    // Screen and audio memory (feature #14): opt-in; one SQLite file, captured on an interval until paused or killed.
    const recall = yield* Ref.make<{ paused: boolean; last: string }>({ paused: false, last: "not started" })
    const memoryDb = yield* Effect.cached(Effect.sync(() => LaptopRecall.open()))
    const captureNow = Effect.gen(function* () {
      const db = yield* memoryDb
      const config = settings()
      const encryptionKey = LaptopRecall.loadOrCreateKey()
      const screen = yield* LaptopRecall.captureScreen(db, { encryptionKey })
      const audio = config.screenMemory.audio
        ? yield* LaptopRecall.captureAudio(db, { seconds: config.screenMemory.audioSeconds, model: config.voice.whisperModel, encryptionKey })
        : "audio off"
      LaptopRecall.prune(db, config.screenMemory.retentionDays)
      return `screen ${screen}; audio ${audio}`
    })
    yield* Effect.gen(function* () {
      const config = settings()
      if (!enabled() || !config.screenMemory.enabled || LaptopPanic.engaged() || (yield* Ref.get(recall)).paused) return
      const result = yield* captureNow.pipe(
        Effect.catch((error: { readonly message: string }) => Effect.succeed(`error: ${error.message}`)),
      )
      yield* Ref.update(recall, (current) => ({ ...current, last: result }))
    }).pipe(Effect.repeat(Schedule.spaced(Duration.seconds(5))), Effect.forkScoped)

    // "Watch me once" (feature #18): what the person did, per Session, until it is saved as a skill.
    const demos = yield* Ref.make<
      ReadonlyMap<string, { events: ReadonlyArray<LaptopDemo.Event>; recording?: { scope: Scope.Closeable } }>
    >(new Map())
    const pollDemo = (sessionID: string) =>
      Effect.gen(function* () {
        const browser = (yield* Ref.get(browsers)).get(sessionID)?.browser
        if (!browser) return
        const fresh = yield* LaptopDemo.pollBrowser((expression) => browser.evaluate(expression))
        if (fresh.length === 0) return
        yield* Ref.update(demos, (map) => {
          const entry = map.get(sessionID)
          return entry ? new Map([...map, [sessionID, { ...entry, events: [...entry.events, ...fresh] }]]) : map
        })
      })
    const demoAct = (sessionID: string, input: typeof DemoInput.Type) =>
      Effect.gen(function* () {
        const entry = (yield* Ref.get(demos)).get(sessionID)
        const summary = (events: ReadonlyArray<LaptopDemo.Event>) =>
          LaptopDemo.coalesce(events).map((event, index) => `${index + 1}. ${event.kind} ${event.role} "${event.name}"${event.secret ? " (password)" : event.value ? ` = ${event.value.slice(0, 40)}` : ""}`).join("\n") || "nothing recorded yet"
        if (input.action === "status") return entry ? `${entry.recording ? "recording" : "stopped"}\n${summary(entry.events)}` : "no demonstration"
        if (input.action === "start") {
          if (entry?.recording) return "already recording"
          const scope = yield* Scope.make()
          yield* Ref.update(demos, (map) => new Map([...map, [sessionID, { events: [], recording: { scope } }]]))
          // The accessibility stream is best effort: without python3 or an a11y bus the browser is still recorded.
          const desktop = yield* LaptopDemo.watchDesktop((event) =>
            Effect.runSync(
              Ref.update(demos, (map) => {
                const current = map.get(sessionID)
                return current ? new Map([...map, [sessionID, { ...current, events: [...current.events, event] }]]) : map
              }),
            ),
          ).pipe(Scope.provide(scope), Effect.as("desktop and browser"), Effect.orElseSucceed(() => "browser only"))
          yield* pollDemo(sessionID).pipe(Effect.repeat(Schedule.spaced(Duration.millis(400))), Effect.forkIn(scope))
          return `recording (${desktop}); do the task, then stop`
        }
        if (!entry) return yield* new LaptopVision.VisionError({ message: "Nothing has been recorded; start a demonstration first" })
        if (input.action === "stop") {
          yield* pollDemo(sessionID)
          if (entry.recording) yield* Scope.close(entry.recording.scope, Exit.void)
          const done = (yield* Ref.get(demos)).get(sessionID)
          yield* Ref.update(demos, (map) => new Map([...map, [sessionID, { events: done?.events ?? entry.events }]]))
          return `stopped\n${summary(done?.events ?? entry.events)}`
        }
        if (entry.recording) return yield* new LaptopVision.VisionError({ message: "Stop the demonstration before saving it" })
        if (!input.name) return yield* new LaptopVision.VisionError({ message: "Name the skill" })
        const skill = LaptopDemo.toSkill(input.name, entry.events)
        if (skill.macro.steps.length === 0) return yield* new LaptopVision.VisionError({ message: "The demonstration has no actions to save" })
        const file = yield* LaptopMacro.save(skill.macro).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.mapError((error) => new LaptopVision.VisionError({ message: String(error) })))
        return `saved ${skill.macro.steps.length} steps to ${file}; parameters: ${JSON.stringify(skill.parameters)}${skill.secrets.length > 0 ? `; secrets you must pass when running: ${skill.secrets.join(", ")}` : ""}`
      })

    // Lid-closed handoff (feature #20): armed with a task, the lid closing ships it to the personal server; opening collects it.
    const armed = yield* Ref.make<{ sessionID: string; task: string; command: string; paths: ReadonlyArray<string>; workspace?: boolean } | undefined>(undefined)
    const handoffSettings = () => settings().handoff
    const collectFinished: Effect.Effect<void> = LaptopHandoff.collect().pipe(
      Effect.flatMap((done) =>
        Effect.forEach(
          done,
          (job) =>
            sessions
              .prompt({
                sessionID: job.sessionID as never,
                text: `Handoff job ${job.id} ${job.exit === 0 ? "finished" : `failed (exit ${job.exit})`} on ${job.host}. Results are in ${LaptopHandoff.home()}/${job.id}/results. Task was: ${job.task}`,
              })
              .pipe(Effect.ignore),
          { discard: true },
        ),
      ),
      Effect.ignore,
    )
    yield* LaptopHandoff.watchLid({
      onClose: () =>
        Effect.gen(function* () {
          const spec = yield* Ref.get(armed)
          const target = handoffSettings()
          if (!spec || !target || !enabled() || LaptopPanic.engaged()) return
          yield* LaptopHandoff.push({ host: target.host, directory: target.directory, ...spec }).pipe(Effect.ignore)
          yield* Ref.set(armed, undefined)
        }),
      onOpen: () => collectFinished,
    }).pipe(Effect.forkScoped)

    // One isolated workspace per Session (`A2`, `J1`); screen, input, system, browser and desktop tools act through it.
    const virtuals = yield* Ref.make<
      ReadonlyMap<string, { readonly workspace: LaptopWorkspace.Workspace; readonly scope: Scope.Closeable }>
    >(new Map())
    // Per-session structured plans (`D1`), strictly data (no inner llm.stream loop).
    const plans = yield* Ref.make<ReadonlyMap<string, LaptopPlan.Plan>>(new Map())
    // Checkpoint writes (`F1`, `E6`) must never fail the tool that triggered them; a failed write is logged.
    const persist = (sessionID: string, change: (current: LaptopCheckpoint.Checkpoint) => LaptopCheckpoint.Checkpoint) =>
      Effect.try(() => LaptopCheckpoint.update(sessionID, change)).pipe(
        Effect.tapError((error) => Effect.logWarning("laptop checkpoint write failed", { sessionID, error: String(error) })),
        Effect.ignore,
      )
    const planFor = (sessionID: string) =>
      Effect.gen(function* () {
        const cached = (yield* Ref.get(plans)).get(sessionID)
        if (cached) return cached
        const saved = LaptopCheckpoint.read(sessionID)?.plan
        if (saved) yield* Ref.update(plans, (map) => new Map([...map, [sessionID, saved]]))
        return saved
      })
    const keepPlan = (sessionID: string, plan: LaptopPlan.Plan) =>
      Ref.update(plans, (map) => new Map([...map, [sessionID, plan]])).pipe(
        Effect.andThen(persist(sessionID, (current) => ({ ...current, plan }))),
      )
    /**
     * The Session's workspace. After a restart the in-memory map is empty, so a Session that acted in its own workspace
     * reattaches to it (`F1`, `A4`); if that fails the tool fails, because falling back to the real desktop would act
     * somewhere the owner never approved.
     */
    const workspaceFor = (sessionID: string) =>
      Effect.gen(function* () {
        const live = (yield* Ref.get(virtuals)).get(sessionID)
        if (live) return live.workspace
        const saved = LaptopCheckpoint.read(sessionID)?.workspaceId
        if (!saved) return undefined
        const scope = yield* Scope.make()
        const result = yield* LaptopWorkspace.reattach(saved).pipe(
          Scope.provide(scope),
          Effect.tapError(() => Scope.close(scope, Exit.void)),
          Effect.mapError(
            (error) =>
              new LaptopVision.VisionError({
                message: `This session's workspace ${saved} could not be reattached after a restart (${error.message}). Start a new one with laptop_virtual start, or run laptop_virtual stop to act on the real desktop.`,
              }),
          ),
        )
        yield* Ref.update(virtuals, (map) => new Map([...map, [sessionID, { workspace: result.workspace, scope }]]))
        return result.workspace
      })
    const withDisplay =
      (sessionID: string) =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        workspaceFor(sessionID).pipe(
          Effect.mapError(failure),
          Effect.flatMap((workspace) => effect.pipe(Effect.provideService(LaptopVision.DisplayEnv, workspace?.env ?? {}))),
        )
    const closeVirtual = (sessionID: string) =>
      Effect.gen(function* () {
        const entry = (yield* Ref.get(virtuals)).get(sessionID)
        if (!entry) return false
        yield* entry.workspace.destroy()
        yield* Scope.close(entry.scope, Exit.void)
        yield* Ref.update(virtuals, (map) => new Map([...map].filter((item) => item[0] !== sessionID)))
        return true
      })
    yield* Effect.addFinalizer(() =>
      Ref.get(virtuals).pipe(Effect.flatMap((map) => Effect.forEach([...map.keys()], closeVirtual, { discard: true }))),
    )

    const virtualAct = (context: Parameters<typeof Permission.invocation>[0], input: typeof VirtualInput.Type) =>
      Effect.gen(function* () {
        const sessionID = context.sessionID
        const current = (yield* Ref.get(virtuals)).get(sessionID)
        if (input.action === "status") {
          if (!current) return `none running; available: ${LaptopVirtual.available().join(", ") || LaptopVirtual.unavailable()}`
          const st = yield* current.workspace.status()
          return `${st.backend} ${st.size} ${JSON.stringify(st.env)} apps=${st.apps}\n${LaptopWorkspace.formatManifest(st.manifest)}`
        }
        if (input.action === "guest_script") {
          const guestOs = input.target === "windows" ? "windows" : "linux"
          return `The person runs this once; nothing was run.\n\n${LaptopVm.buildGuestImageScript({ guestOs, outputImage: path.join(LaptopMacro.home(), "vm", `${guestOs}.qcow2`) })}`
        }
        if (input.action === "attach") {
          if (current) return yield* new LaptopVision.VisionError({ message: "This session already has a workspace; stop it first" })
          const made = LaptopTasks.attach(input.target ?? "")
          if (!made) return yield* new LaptopVision.VisionError({ message: "Give a target: android:<adb serial>, vm:<QMP socket path> or windows:<QMP socket path>|<tree file>" })
          const scope = yield* Scope.make()
          const workspace = yield* made.pipe(Scope.provide(scope), Effect.tapError(() => Scope.close(scope, Exit.void)))
          yield* Ref.update(virtuals, (map) => new Map([...map, [sessionID, { workspace, scope }]]))
          // Kept so that after a restart the session refuses to act instead of falling back to the real desktop.
          yield* persist(sessionID, (checkpoint) => ({ ...checkpoint, workspaceId: workspace.id }))
          return `attached to ${input.target}`
        }
        if (input.action === "stop") {
          yield* persist(sessionID, (checkpoint) => ({ ...checkpoint, workspaceId: undefined }))
          if (current) closedDesks.set(sessionID, current.workspace.id)
          return (yield* closeVirtual(sessionID)) ? "stopped" : "none running"
        }
        if (input.action === "reap") {
          const report = yield* LaptopWorkspace.reapOrphans()
          return JSON.stringify(report)
        }
        if (input.action === "reattach") {
          if (current) return "already running"
          if (!input.workspaceId) return yield* new LaptopVision.VisionError({ message: "reattach needs workspaceId" })
          const scope = yield* Scope.make()
          const result = yield* LaptopWorkspace.reattach(input.workspaceId).pipe(Scope.provide(scope))
          yield* Ref.update(virtuals, (map) => new Map([...map, [sessionID, { workspace: result.workspace, scope }]]))
          yield* persist(sessionID, (checkpoint) => ({ ...checkpoint, workspaceId: result.workspace.id }))
          const st = yield* result.workspace.status()
          return `${result.mode} ${st.id} ${st.backend} ${st.size} pid=${st.pid}\n${LaptopWorkspace.formatManifest(st.manifest)}`
        }
        if (input.action === "launch") {
          if (!current) return yield* new LaptopVision.VisionError({ message: "Start a virtual display first" })
          if (!input.command) return yield* new LaptopVision.VisionError({ message: "launch needs a command" })
          const pid = yield* current.workspace.launch(input.command, input.args)
          return `started pid ${pid} in the virtual display`
        }
        if (current) return "already running"
        closedDesks.delete(sessionID)
        const granted = settings().profile
        const profile = input.profile ?? granted
        // The owner's configured profile is the ceiling; a wider one is the owner's call, never the model's.
        if (LaptopSandbox.widens(granted, profile)) {
          if ((yield* Permission.Unattended) !== undefined)
            return yield* new LaptopVision.VisionError({
              message: `Refused without a human present: profile "${profile}" is wider than the configured "${granted}"`,
            })
          yield* permission
            .assert({
              action: RISK_ACTION,
              resources: [`widen laptop access from ${granted} to ${profile} [${crypto.randomUUID()}]`],
              metadata: { from: granted, to: profile, reason: `The agent asks for the "${profile}" access profile; your configured profile is "${granted}".` },
              ...Permission.invocation(context),
            })
            .pipe(Effect.mapError((error) => new LaptopVision.VisionError({ message: error.message })))
        }
        const backend = yield* LaptopWorkspace.Backend
        const scope = yield* Scope.make()
        const workspace = yield* backend
          .create({
            id: input.workspaceId,
            backend: input.backend,
            mode: input.mode,
            size: input.size,
            persistent: input.persistent,
            profile,
            ...(settings().allowlists.folders ? { folders: settings().allowlists.folders } : {}),
          })
          .pipe(Scope.provide(scope))
        yield* Ref.update(virtuals, (map) => new Map([...map, [sessionID, { workspace, scope }]]))
        yield* persist(sessionID, (checkpoint) => ({ ...checkpoint, workspaceId: workspace.id }))
        const st = yield* workspace.status()
        return `started ${st.backend} ${st.size} ${JSON.stringify(st.env)} mode=${input.mode ?? "hidden"} persistent=${input.persistent ?? false}\n${LaptopWorkspace.formatManifest(st.manifest)}`
      })

    // `profile`: a bound site's own profile, so the sign-in made in its login window carries over. Switching to or from a
    // bound site restarts the session's browser on the right profile.
    const browserFor = (sessionID: string, endpoint?: string, profile?: string) =>
      Effect.gen(function* () {
        const existing = (yield* Ref.get(browsers)).get(sessionID)
        if (existing && (endpoint || existing.profile === profile)) return existing.browser
        if (existing) {
          yield* Scope.close(existing.scope, Exit.void)
          yield* Ref.update(browsers, (map) => new Map([...map].filter((entry) => entry[0] !== sessionID)))
        }
        const ws = yield* workspaceFor(sessionID)
        const scope = yield* Scope.make()
        // A page asks for more than its address: with a site list, links, scripts and pictures are held to it too.
        const proxy =
          endpoint || settings().allowlists.domains === undefined
            ? undefined
            : yield* LaptopSandbox.startAllowlistProxy({
                get allowedDomains() {
                  const list = Effect.runSync(allowlistFor(sessionID))
                  return [...(list.config.domains ?? []), ...list.grants.flatMap((grant) => (grant.kind === "domain" ? [grant.value] : []))]
                },
              }).pipe(Scope.provide(scope), Effect.mapError((error) => new LaptopCdp.CdpError({ message: error.message })))
        const browser = yield* (endpoint
          ? LaptopCdp.attach(endpoint)
          : LaptopCdp.launch({
              ...(profile ? { profileDir: profile } : ws ? { profileDir: ws.browserProfileDir } : {}),
              ...(ws ? { env: ws.env } : {}),
              ...(proxy ? { proxy: proxy.url } : {}),
            })
        ).pipe(Scope.provide(scope), Effect.tapError(() => Scope.close(scope, Exit.void)))
        yield* Ref.update(browsers, (map) => new Map([...map, [sessionID, { browser, scope, ...(profile ? { profile } : {}), ...(proxy ? { proxy } : {}) }]]))
        return browser
      })
    /** What the person typed into a card, for one site and one use; the model only ever holds its handle. */
    const broker = LaptopSecrets.createBroker()
    const binding = (url: string) => Effect.promise(() => WebBindings.lookup(Global.Path.data, url, directory))

    const element = (browser: LaptopCdp.Browser, role: string | undefined, name: string | undefined) =>
      Effect.gen(function* () {
        if (!role || !name) return yield* new LaptopCdp.CdpError({ message: "Give the element's role and name" })
        const found = LaptopCdp.find(yield* browser.snapshot(), role, name)
        if (!found) return yield* new LaptopCdp.CdpError({ message: `No ${role} named "${name}" on the page` })
        return found
      })

    const browserAct = (sessionID: string, input: typeof BrowserInput.Type) =>
      Effect.gen(function* () {
        if (input.action === "close") {
          const existing = (yield* Ref.get(browsers)).get(sessionID)
          if (existing) yield* Scope.close(existing.scope, Exit.void)
          yield* Ref.update(browsers, (map) => new Map([...map].filter((entry) => entry[0] !== sessionID)))
          return "closed"
        }
        if (input.action === "navigate") {
          if (!input.url) return yield* new LaptopCdp.CdpError({ message: "navigate needs a url" })
          const bound = input.endpoint ? undefined : yield* binding(input.url)
          const browser = yield* browserFor(sessionID, input.endpoint, bound && WebBindings.profileFor(Global.Path.data, bound.origin))
          yield* browser.navigate(input.url)
          const refused = [...new Set((yield* Ref.get(browsers)).get(sessionID)?.proxy?.decisions().filter((item) => !item.allowed).map((item) => item.host) ?? [])]
          return `opened ${input.url}${refused.length > 0 ? `; not loaded, because they are not on the person's site list: ${refused.slice(0, 10).join(", ")}` : ""}${bound ? ` (bound site, ${bound.access === "read" ? "read only" : "click and type allowed"})` : ""}`
        }
        const browser = yield* browserFor(sessionID, input.endpoint, (yield* Ref.get(browsers)).get(sessionID)?.profile)
        if (input.action !== "snapshot") {
          // Checked against the page's real origin, so a link followed from a bound site is judged where it landed.
          const at = yield* browser.evaluate("location.href").pipe(Effect.orElseSucceed(() => undefined))
          const bound = typeof at === "string" ? yield* binding(at) : undefined
          if (bound?.access === "read")
            return yield* new LaptopCdp.CdpError({ message: `${bound.origin} is bound read only; rebind it with click and type allowed in /web to act on it.` })
        }
        if (input.action === "snapshot") {
          return broker.redact(
            (yield* browser.snapshot()).map((item) => `${item.role} "${item.name}"${item.value ? ` = ${item.value}` : ""}`).join("\n"),
          )
        }
        if (input.action === "press") {
          yield* browser.press(input.text ?? "Enter")
          return `pressed ${input.text ?? "Enter"}`
        }
        const target = yield* element(browser, input.role, input.name)
        if (input.action === "fill") {
          const secret = LaptopSecrets.isSecretField({ role: target.role, name: target.name })
          if (input.text?.startsWith("cred_")) {
            if (!secret) return yield* new LaptopCdp.CdpError({ message: "A credential may only go into a password field" })
            const host = yield* browser.evaluate("location.hostname")
            const given = broker.consume(input.text, { taskID: sessionID, ...(typeof host === "string" ? { host } : {}) })
            if (!given.ok) return yield* new LaptopCdp.CdpError({ message: given.reason })
            yield* browser.fill(target.ref, given.value)
            return `filled ${input.role} "${input.name}" with what the person typed`
          }
          if (secret) return yield* new LaptopCdp.CdpError({ message: LaptopSecrets.SECRET_HANDOFF_MESSAGE })
          yield* browser.fill(target.ref, input.text ?? "")
          return `filled ${input.role} "${input.name}"`
        }
        yield* browser.click(target.ref)
        return `clicked ${input.role} "${input.name}"`
      })

    const desktopAct = (sessionID: string, input: typeof DesktopInput.Type) =>
      Effect.gen(function* () {
        const ws = yield* workspaceFor(sessionID)
        if (input.action === "apps") {
          const nodes = ws ? yield* ws.observeTree() : yield* LaptopAtspi.apps()
          return nodes.map((app) => app.name).join("\n")
        }
        const table = yield* tableFor(sessionID)
        if (input.action === "expand") {
          const entry = input.ref ? LaptopRefs.lookup(table, input.ref) : undefined
          if (!entry) return yield* new LaptopVision.VisionError({ message: `Unknown ref ${input.ref ?? ""}; take a snapshot first` })
          const { entry: live } = yield* LaptopRefs.revalidate(entry)
          const subtree = (yield* LaptopAtspi.subtree(live.path, input.depth ?? 2))[0]
          const listed = LaptopRefs.snapshot(table, entry.app, subtree?.children ?? [], { maxNodes: input.maxNodes })
          yield* keepTable(sessionID, listed.table)
          return listed.text
        }
        if (!input.app && !input.ref) return yield* new LaptopVision.VisionError({ message: "Name the application" })
        if (input.action === "snapshot" || input.action === "tree") {
          const app = input.app ?? ""
          const depth = input.depth ?? (input.action === "snapshot" ? 2 : 8)
          const tree = ws ? yield* ws.observeTree(app, depth) : yield* LaptopAtspi.tree(app, depth)
          if (input.action === "tree") return JSON.stringify(tree)
          if (input.delta) {
            const diffed = LaptopRefs.diffSnapshot(table, app, tree, { maxNodes: input.maxNodes })
            yield* keepTable(sessionID, diffed.table)
            return diffed.text
          }
          const listed = LaptopRefs.snapshot(table, app, tree, { maxNodes: input.maxNodes })
          yield* keepTable(sessionID, listed.table)
          return listed.text
        }
        // act / text: by ref (re-found if the UI shifted) or by role and name.
        const target = yield* Effect.gen(function* () {
          if (input.ref) {
            const entry = LaptopRefs.lookup(table, input.ref)
            if (!entry) return yield* new LaptopVision.VisionError({ message: `Unknown ref ${input.ref}; take a snapshot first` })
            const live = yield* LaptopRefs.revalidate(entry)
            if (live.refreshed) yield* keepTable(sessionID, { ...table, entries: new Map([...table.entries, [entry.ref, live.entry]]) })
            return {
              path: live.entry.path,
              role: live.entry.role,
              name: live.entry.name,
              secret: live.entry.secret,
              label: `${entry.ref} ${entry.role} "${entry.name}"${live.refreshed ? " (re-found)" : ""}`,
            }
          }
          if (!input.role || !input.name) return yield* new LaptopVision.VisionError({ message: "Give a ref, or role and name" })
          const found = LaptopAtspi.find(yield* LaptopAtspi.tree(input.app ?? ""), input.role, input.name)
          if (!found) return yield* new LaptopVision.VisionError({ message: `No ${input.role} named "${input.name}"` })
          return {
            path: found.path,
            role: found.role,
            name: found.name,
            secret: found.secret,
            label: `${input.role} "${input.name}"`,
          }
        })
        if (input.action === "value") {
          if (LaptopSecrets.isSecretField({ role: target.role, name: target.name, secret: target.secret }))
            return yield* new LaptopVision.VisionError({ message: LaptopSecrets.SECRET_HANDOFF_MESSAGE })
          const live = yield* LaptopAtspi.at(target.path)
          if (live?.value !== undefined) return `${target.label} value=${JSON.stringify(live.value)}`
          // Say why, so an empty field (the typing did not land) is told apart from one that publishes no text.
          const why =
            live?.chars === 0
              ? "its text is empty, so typing may not have reached it; check focus and type again"
              : `it offers no text interface (${(live?.interfaces ?? []).join(", ") || "none listed"})`
          return `${target.label} has no readable value: ${why}. Read it from a laptop_screen capture instead.`
        }
        if (input.action === "text") {
          if (LaptopSecrets.isSecretField({ role: target.role, name: target.name, secret: target.secret })) {
            return yield* new LaptopVision.VisionError({ message: LaptopSecrets.SECRET_HANDOFF_MESSAGE })
          }
          // A missing value must not silently clear the field; reading a field's value is done with snapshot.
          if (input.text === undefined)
            return yield* new LaptopVision.VisionError({
              message: "text sets an element's text and needs the text to set. To read a value use the value action.",
            })
          yield* LaptopAtspi.setText(target.path, input.text)
          return `set text of ${target.label}`
        }
        yield* LaptopAtspi.act(target.path, input.operation ?? "click")
        return `${input.operation ?? "click"} ${target.label}`
      })

    /**
     * The bubblewrap command line (binary first) for a process this Session starts outside its workspace display (`G1`):
     * its shell commands, macro shell steps and apps launched on the real desktop. Refuses when bwrap is missing.
     */
    const sandboxFor = (
      sessionID: string,
      extra: ReadonlyArray<string> = [],
      programs: ReadonlyArray<string> = [],
      // Shell commands have no allowlist proxy in front of them, so an allowlist profile means no network for them (`G9`).
      shell = false,
    ) =>
      Effect.gen(function* () {
        if (!(yield* LaptopSandbox.Enforce)) return undefined
        // Owner opt-in (`system_control`): the real desktop is driven as the user, with nothing in between.
        if (settings().systemControl && !(yield* workspaceFor(sessionID))) return undefined
        const bwrap = LaptopVision.which("bwrap")
        if (!bwrap)
          return yield* new LaptopVision.VisionError({
            message: "bwrap is not installed; the laptop agent's commands only run sandboxed (install bubblewrap)",
          })
        const workspace = yield* workspaceFor(sessionID)
        const workspaceDir =
          workspace?.filesDir ?? path.join(LaptopMacro.home(), "sandbox", sessionID.replace(/[^\w.-]+/g, "_"), "files")
        yield* Effect.sync(() => mkdirSync(workspaceDir, { recursive: true, mode: 0o700 }))
        // Live control of the real desktop has no workspace, and an app with an empty home cannot open the user's files,
        // so it gets at least a read-only home (secrets still hidden). `full` in config makes it writable.
        const configured = settings().profile
        const profile = workspace?.manifest.profile ?? (LaptopSandbox.widens(configured, "home-ro") ? "home-ro" : configured)
        const policy = LaptopSandbox.accessPolicy(profile, {
          home: os.homedir(),
          workspaceDir,
          folders: settings().allowlists.folders,
        })
        const confined = shell && policy.network === "allowlist" ? { ...policy, network: "none" as const } : policy
        return {
          policy: confined,
          argv: [bwrap, ...LaptopSandbox.bwrapArgs(confined, { home: os.homedir(), extra, programs })],
        }
      })

    const systemAct = (sessionID: string, input: typeof SystemInput.Type) =>
      Effect.gen(function* () {
        const need = <A>(value: A | undefined, what: string) =>
          value === undefined ? Effect.fail(new LaptopVision.VisionError({ message: `${input.action} needs ${what}` })) : Effect.succeed(value)
        switch (input.action) {
          case "clipboard_read":
            return yield* LaptopSystem.clipboardRead()
          case "clipboard_write":
            yield* LaptopSystem.clipboardWrite(yield* need(input.text, "text"))
            return (yield* workspaceFor(sessionID)) ? "copied to the virtual desktop's clipboard" : "copied to the person's clipboard"
          case "clipboard_in":
          case "clipboard_out": {
            const ws = yield* workspaceFor(sessionID)
            if (!ws) return yield* new LaptopVision.VisionError({ message: "There is no virtual desktop to copy to or from; clipboard_read and clipboard_write use the person's own" })
            const inward = input.action === "clipboard_in"
            const text = yield* LaptopSystem.clipboardRead().pipe(Effect.provideService(LaptopVision.DisplayEnv, inward ? {} : ws.env))
            // Outward is a risky action, so the person has just answered for this very copy.
            const passed = LaptopOutbox.createClipboardBridge().transfer({ direction: inward ? "host-to-workspace" : "workspace-to-host", text, explicitApproval: !inward })
            if (!passed.allowed) return yield* new LaptopVision.VisionError({ message: passed.reason ?? "refused" })
            yield* LaptopSystem.clipboardWrite(passed.text ?? "").pipe(Effect.provideService(LaptopVision.DisplayEnv, inward ? ws.env : {}))
            return `copied ${text.length} characters ${inward ? "into the virtual desktop" : "to the person's own clipboard"}`
          }
          case "volume":
            return input.level === undefined
              ? `volume ${yield* LaptopSystem.volumeGet()}%`
              : `volume ${yield* LaptopSystem.volumeSet(input.level)}%`
          case "wifi":
            return `wifi ${yield* LaptopSystem.wifi(input.state)}`
          case "notify":
            yield* LaptopSystem.notify(yield* need(input.text, "text"), input.body)
            return "notified"
          case "launch": {
            const command = yield* need(input.text, "text")
            // A Session with its own workspace launches there; launching on the real desktop instead would escape it.
            const workspace = yield* workspaceFor(sessionID)
            if (workspace) return `started pid ${yield* workspace.launch(command, input.args)} in the workspace`
            const program = path.isAbsolute(command) ? command : LaptopVision.which(command)
            const sandbox = yield* sandboxFor(sessionID, LaptopSandbox.hostDisplaySockets(), program ? [program] : [])
            return `started pid ${yield* LaptopSystem.launch(command, input.args, sandbox?.argv)}`
          }
          case "windows":
            return (yield* LaptopSystem.windows(input.query)).map((item) => `${item.id}\t${item.title}`).join("\n")
          case "focus":
            yield* LaptopSystem.focus(yield* need(input.window, "window"))
            return "focused"
          case "snap":
            yield* LaptopSystem.place(yield* need(input.window, "window"), yield* need(input.snap, "snap"))
            return `snapped ${input.snap}`
          case "desktops":
            return (yield* LaptopKwin.listVirtualDesktops()).map((item) => `${item.position + 1}\t${item.name}`).join("\n") || "no virtual desktops found (KDE Plasma only)"
          case "move_to_desktop": {
            const wanted = yield* need(input.text, "text (the desktop's name or number)")
            const title = yield* need(input.query, "query (a part of the window's title)")
            const target = (yield* LaptopKwin.listVirtualDesktops()).find((item) => item.name === wanted || String(item.position + 1) === wanted)
            if (!target) return yield* new LaptopVision.VisionError({ message: `No virtual desktop called ${wanted}` })
            const moved = yield* LaptopKwin.evaluate(`${LaptopKwin.moveWindowToDesktopScript(title, target.id)}\nemit(workspace.windowList().filter((win) => (win.caption || "").includes(${JSON.stringify(title)}) && win.desktops.some((d) => d.id === ${JSON.stringify(target.id)})).length)`)
            if (!moved || moved === "0") return yield* new LaptopVision.VisionError({ message: `No window with "${title}" in its title is on ${target.name} afterwards` })
            return `${moved} window(s) now on ${target.name}`
          }
          case "tidy_folder":
          case "find_duplicates": {
            const folder = yield* need(input.folder, "folder")
            const denied = path.isAbsolute(folder) ? HarnessFirewall.check({ target: folder, operation: "write", roots: HarnessFirewall.inventory() }) : { message: "folder must be an absolute path" }
            if (denied) return yield* new LaptopVision.VisionError({ message: denied.message })
            const unmoved = (error: { readonly message: string }) => new LaptopVision.VisionError({ message: error.message })
            const verb = input.apply ? "moved" : "would move"
            if (input.action === "tidy_folder") {
              const categories = Object.fromEntries(Object.entries(yield* need(input.categories, "categories")).map(([ending, name]) => [ending.startsWith(".") ? ending.toLowerCase() : `.${ending.toLowerCase()}`, name]))
              const result = yield* LaptopFilesAdapter.organizeByExtension(folder, categories, { dryRun: !input.apply }).pipe(Effect.mapError(unmoved))
              return [`${verb} ${result.moved.length}, left ${result.skipped.length}`, ...result.moved.map((item) => `${item.from} -> ${item.to}`)].join("\n")
            }
            const result = yield* LaptopFilesAdapter.deduplicate(folder, { quarantineDir: path.join(folder, "_duplicates"), dryRun: !input.apply }).pipe(Effect.mapError(unmoved))
            return [`${verb} ${result.duplicates.length} duplicates, ${result.kept.length} files differ`, ...result.duplicates.map((item) => `${item.duplicate} is the same as ${item.original}`)].join("\n")
          }
          case "resize": {
            const rect = {
              x: yield* need(input.x, "x"),
              y: yield* need(input.y, "y"),
              width: yield* need(input.width, "width"),
              height: yield* need(input.height, "height"),
            }
            yield* LaptopSystem.place(yield* need(input.window, "window"), rect)
            return "resized"
          }
        }
      })

    const inputAct = (sessionID: string, input: typeof InputInput.Type) =>
      Effect.gen(function* () {
        const ws = yield* workspaceFor(sessionID)
        const bounds = ws ? { width: ws.manifest.geometry.width, height: ws.manifest.geometry.height } : undefined
        const action = input.action ?? "click"
        const need = <A>(value: A | undefined, what: string) =>
          value === undefined
            ? Effect.fail(new LaptopVision.VisionError({ message: `${action} needs ${what}` }))
            : Effect.succeed(value)
        const done: string[] = []
        const perform = (item: LaptopInput.Action) => {
          const boundsError = LaptopInput.validateBounds(item, bounds)
          if (boundsError) return Effect.fail(new LaptopVision.VisionError({ message: boundsError }))
          return (ws ? ws.input(item) : LaptopInput.perform(item, { bounds })).pipe(
            Effect.tap((driver) => Effect.sync(() => done.push(driver))),
          )
        }
        if (action === "type") {
          if (input.x !== undefined && input.y !== undefined) yield* perform({ kind: "click", x: input.x, y: input.y })
          yield* perform({ kind: "type", text: yield* need(input.text, "text") })
        } else if (action === "hotkey") yield* perform({ kind: "hotkey", keys: yield* need(input.keys, "keys") })
        else if (action === "key_down") yield* perform({ kind: "key_down", key: yield* need(input.keys, "keys") })
        else if (action === "key_up") yield* perform({ kind: "key_up", key: yield* need(input.keys, "keys") })
        else if (action === "scroll") yield* perform({ kind: "scroll", dx: input.dx, dy: yield* need(input.dy, "dy") })
        else {
          const x = yield* need(input.x, "x")
          const y = yield* need(input.y, "y")
          if (action === "move") yield* perform({ kind: "move", x, y })
          else if (action === "hover") yield* perform({ kind: "hover", x, y })
          else if (action === "mouse_down") yield* perform({ kind: "mouse_down", x, y, button: input.button })
          else if (action === "mouse_up") yield* perform({ kind: "mouse_up", x, y, button: input.button })
          else if (action === "drag")
            yield* perform({ kind: "drag", x, y, toX: yield* need(input.toX, "toX"), toY: yield* need(input.toY, "toY") })
          else {
            yield* perform({
              kind: "click",
              x,
              y,
              button: action === "right_click" ? "right" : action === "middle_click" ? "middle" : "left",
              count: action === "double_click" ? 2 : 1,
            })
            if (input.text) yield* perform({ kind: "type", text: input.text })
          }
        }
        return `${action} with ${done[0] ?? "no driver"}`
      })

    const effects = yield* Ref.make<ReadonlyMap<string, LaptopEffect.Memory>>(new Map())
    /** Sessions whose current plan step a laptop_verify has confirmed since it began. */
    const confirmed = yield* Ref.make<ReadonlyMap<string, string>>(new Map())
    /** Pictures are kept only where the person switched screen memory on, and never of a private window or a password field. */
    const mayKeep = Effect.gen(function* () {
      const title = yield* LaptopRecall.activeTitle()
      return title !== undefined && !LaptopRecall.PRIVATE_TITLE.test(title) && !(yield* LaptopAtspi.activeHasSecretField(6))
    }).pipe(Effect.orElseSucceed(() => false))
    const keepEvidence = (sessionID: string, beforeFile: string, afterFile: string) =>
      Effect.gen(function* () {
        if (!(yield* mayKeep)) return
        yield* LaptopRecall.saveEvidencePair({ stepId: `${sessionID}-${Date.now().toString(36)}`, beforeFile, afterFile, maxEdge: 1280, maxAgeMs: settings().screenMemory.retentionDays * 86_400_000 })
      }).pipe(Effect.ignore)
    const watched = <E extends { readonly message: string }, R>(sessionID: string, action: unknown, act: Effect.Effect<string, E, R>) =>
      Effect.gen(function* () {
        const memory = (yield* Ref.get(effects)).get(sessionID) ?? LaptopEffect.start
        const refused = LaptopEffect.admit(memory, action)
        if (refused) return yield* new LaptopVision.VisionError({ message: refused })
        const ws = yield* workspaceFor(sessionID)
        const before = Global.temporary(`before-${sessionID.replace(/[^\w.-]+/g, "_")}.png`)
        const showable = settings().screenMemory.enabled && (yield* mayKeep)
        const { value, outcome } = yield* LaptopEffect.observe(act, {
          before,
          blind: memory.blind > 0,
          capture: (file) => (ws ? ws.capture(file) : LaptopVision.capture(file)),
          ...(showable ? { keep: (first: string, after: string) => keepEvidence(sessionID, first, after) } : {}),
          world: () => LaptopSystem.worldState({ includeClipboard: false, ...(ws ? { workspace: ws.id } : {}) }),
        })
        yield* Ref.update(effects, (map) => new Map([...map, [sessionID, LaptopEffect.remember(memory, action, outcome, before)]]))
        return `${value}. ${LaptopEffect.describe(outcome)}`
      })
    const POINTER_ONLY = new Set(["move", "hover", "mouse_down", "mouse_up", "key_down", "key_up"])
    // Approving a prompt moves the focus to OpenCode, so the window is brought back and judged after the answer, right before the event.
    const inputAimed = (sessionID: string, input: typeof InputInput.Type) =>
      Effect.gen(function* () {
        if (!(yield* LaptopSandbox.Enforce) || (yield* workspaceFor(sessionID))) return yield* inputAct(sessionID, input)
        const target = yield* LaptopDesk.aim(input)
        return `${yield* inputAct(sessionID, input)} in "${target.title}"`
      })
    const inputDo = (sessionID: string, input: typeof InputInput.Type) =>
      POINTER_ONLY.has(input.action ?? "click") ? inputAimed(sessionID, input) : watched(sessionID, { tool: "input", input }, inputAimed(sessionID, input))
    const desktopDo = (sessionID: string, input: typeof DesktopInput.Type) =>
      Effect.gen(function* () {
        if (["act", "text", "value"].includes(input.action) && (yield* LaptopSandbox.Enforce) && !(yield* workspaceFor(sessionID))) {
          const wanted = (input.ref ? LaptopRefs.lookup(yield* tableFor(sessionID), input.ref)?.app : input.app)?.toLowerCase()
          const apps = wanted ? (yield* LaptopAtspi.apps()).filter((app) => app.name.toLowerCase().includes(wanted)) : []
          const why = apps.map((app) => LaptopDesk.barred({ app: app.name, title: app.name })).find((reason) => reason !== undefined)
          if (apps.length === 0 || why) return yield* new LaptopVision.VisionError({ message: why ? `Refused in ${wanted}: ${why}.` : `No open application is called "${wanted ?? ""}".` })
        }
        if (input.action !== "act" && input.action !== "text") return yield* desktopAct(sessionID, input)
        // A ref is judged by the element it means now: one that moved is another target, and one that is gone says so.
        const entry = input.ref ? LaptopRefs.lookup(yield* tableFor(sessionID), input.ref) : undefined
        const at = entry ? (yield* LaptopRefs.revalidate(entry)).entry.path : undefined
        return yield* watched(sessionID, { tool: "desktop", input, at }, desktopAct(sessionID, input))
      })

    // The frame the model gets to see, per Session: the screen tool attaches it to its result.
    const lastFrame = yield* Ref.make<ReadonlyMap<string, { readonly full: string; readonly shown: string }>>(new Map())

    const screenAct = (sessionID: string, input: typeof ScreenInput.Type) =>
      Effect.gen(function* () {
        const ws = yield* workspaceFor(sessionID)
        const stem = Global.temporary(`laptop-${sessionID}-${Date.now().toString(36)}`)
        const mode = input.window ? "window" : "screen"
        const { full, model, ...size } = yield* LaptopVision.captureForModel(`${stem}.png`, `${stem}-shown.png`, {
          mode,
          maxEdge: input.region ? 1280 : (input.maxEdge ?? 1280),
          ...(ws ? { grab: (file: string) => ws.capture(file, { mode }) } : {}),
        })
        const view: { readonly file: string; readonly scale?: number; readonly zoom?: number; readonly originX?: number; readonly originY?: number } = input.region
          ? yield* LaptopVision.zoomRegion(full, `${stem}-zoom.png`, input.region, input.zoom)
          : input.maxEdge
            ? { file: model, scale: size.scale }
            : { file: full }
        const command = LaptopTriggers.selectModelForStep({ role: "grounder", models: settings().models }).grounderCommand
        if (!LaptopVision.which("tesseract") && !command) return yield* new LaptopVision.VisionError({ message: "tesseract is not installed" })
        const read = input.label
          ? (yield* LaptopVision.groundTarget(view.file, input.label, { grounderCommand: command })).boxes
          : [...(yield* LaptopVision.ocr(view.file)), ...(yield* LaptopVision.groundWith(view.file, command))]
        const boxes = LaptopVision.toScreen(read, view)
        yield* Ref.update(lastBoxes, (map) => new Map([...map, [sessionID, boxes]]))
        const shown = view.file === full ? model : view.file
        yield* Ref.update(lastFrame, (map) => new Map([...map, [sessionID, { full, shown }]]))
        // An empty answer reads as a broken tool, so say what was captured and that nothing was readable.
        // A window capture is cropped to the window, so its positions are not screen positions and a click there misses.
        // A bare X display has no window manager, so its picture is always the whole screen.
        const cropped = input.window && ws?.manifest.backend !== "nested-xvfb"
          ? "[window capture: these positions are inside the window image, not on the screen; capture without window=true before clicking with laptop_input]\n"
          : ""
        if (!input.label)
          return (
            cropped +
            (boxes.length > 0
              ? boxes.map((box) => `${box.text} @${box.x},${box.y}`).join("\n")
              : "Captured the screen; OCR found no text (the desktop may be empty, or the app has not drawn yet). The image is attached.")
          )
        const point = LaptopVision.ground(boxes, input.label)
        if (point && input.window && !ws) {
          const active = yield* LaptopDesk.seat.read().pipe(Effect.map((windows) => windows.find((item) => item.active)), Effect.orElseSucceed(() => undefined))
          if (active) {
            const origin = LaptopDesk.pictureOrigin(active, size)
            const click = LaptopVision.fromWindowPoint(origin, LaptopVision.centerOfBounds(point), origin.scale)
            return `"${input.label}" is in "${active.title}"; on the screen its centre is ${JSON.stringify(click)}, which laptop_input can click.`
          }
        }
        return point ? cropped + JSON.stringify(point) : `"${input.label}" is not on screen`
      })

    // Untrusted-content taint (`G6`, feature #17): a session that read injection markers on screen, in a page, tree,
    // clipboard, or MCP output loses acting tools and cannot widen allowlists; observations stay available.
    const tainted = yield* Ref.make<ReadonlySet<string>>(new Set())
    const taintReasons = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<string>>>(new Map())
    // Per-session allowlist grants (`G4`).
    const allowlists = yield* Ref.make<ReadonlyMap<string, LaptopRisk.AllowlistState>>(new Map())
    const allowlistFor = (sessionID: string) =>
      Ref.modify(allowlists, (map) => {
        const existing = map.get(sessionID)
        if (existing) return [LaptopRisk.pruneExpiredGrants(existing), map] as const
        const cfg = settings().allowlists
        const created = LaptopRisk.createAllowlist({
          ...(cfg.apps ? { apps: cfg.apps } : {}),
          ...(cfg.domains ? { domains: cfg.domains } : {}),
          ...(cfg.folders ? { folders: cfg.folders } : {}),
          grantTtlMs: Duration.toMillis(cfg.grantTtl),
        })
        return [created, new Map([...map, [sessionID, created]])] as const
      })

    const enforceAllowlist = (
      context: Parameters<typeof Permission.invocation>[0],
      kind: LaptopRisk.AllowlistKind,
      resource: string,
    ) =>
      Effect.gen(function* () {
        if (kind === "domain") {
          const domain = LaptopRisk.extractDomain(resource)
          const cfg = settings().allowlists
          if (domain && cfg.domains !== undefined && LaptopSandbox.isBlockedNetworkAddress(domain)) {
            return yield* new ToolFailure({ message: `Refused: ${domain} is a local or cloud metadata address (G9)` })
          }
        }
        const state = yield* allowlistFor(context.sessionID)
        const verdict = LaptopRisk.evaluateAllowlist(state, kind, resource)
        if (verdict.allowed) return
        if ((yield* Ref.get(tainted)).has(context.sessionID)) {
          return yield* new ToolFailure({
            message: `Refused: cannot widen ${kind} allowlist for "${verdict.resource}" while session is tainted by untrusted content (G6)`,
          })
        }
        yield* permission
          .assert({
            action: ALLOWLIST_ACTION,
            resources: [`${kind}:${verdict.resource}`],
            metadata: { kind, resource: verdict.resource, reason: verdict.reason ?? "not in allowlist" },
            ...Permission.invocation(context),
          })
          .pipe(Effect.mapError((error) => new ToolFailure({ message: verdict.reason ?? error.message, error })))
        const granted = LaptopRisk.grantTemporary(state, kind, verdict.resource)
        yield* Ref.update(allowlists, (map) => new Map([...map, [context.sessionID, granted]]))
      })
    // The last OCR boxes per Session, so a click at x,y can be checked against the words under it (action-risk pause).
    const lastBoxes = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<LaptopVision.Box>>>(new Map())
    // Sessions that used a laptop tool; the kill switch interrupts these.
    const touched = yield* Ref.make<ReadonlySet<string>>(new Set())
    // Per-session budget ledger (`F4`) and step counter for structured audit logs (`F9`).
    const budgets = yield* Ref.make<ReadonlyMap<string, LaptopTriggers.BudgetState>>(new Map())
    const stepCounts = yield* Ref.make<ReadonlyMap<string, number>>(new Map())
    const budgetFor = (sessionID: string) =>
      Ref.modify(budgets, (map) => {
        const existing = map.get(sessionID)
        if (existing) return [existing, map] as const
        const cfg = settings().budgets
        const fresh = LaptopTriggers.createBudget({
          maxDurationMs: Duration.toMillis(cfg.maxDuration),
          maxSteps: cfg.maxSteps,
          maxTokens: cfg.maxTokens,
          maxCostUsd: cfg.maxCostUsd,
          maxConsecutiveFailures: cfg.maxConsecutiveFailures,
          warnRatio: cfg.warnRatio,
        })
        // A resumed Session keeps the usage it had, so a crash loop cannot escape its budget (`F1`, `F4`).
        const saved = LaptopCheckpoint.read(sessionID)?.budget
        const created = saved ? { ...fresh, usage: saved } : fresh
        return [created, new Map([...map, [sessionID, created]])] as const
      })

    const isReadOnlyHealthCheck = (tool: string, input: unknown) => {
      if (tool === "laptop_doctor") return true
      if (tool === "laptop_trigger") {
        const action = (input as { action?: string } | undefined)?.action
        return action === "status" || action === "health"
      }
      return false
    }

    // The emergency stop chain (`G11`): armed with the first OS-controlling call, then fed a heartbeat from this process.
    const stopChainArmed = yield* Ref.make(false)
    const lastActivity = yield* Ref.make(0)
    const activeSince = yield* Ref.make<number | undefined>(undefined)
    /** The session acting on this computer now, for the harness feed: one started and one stopped event per spell of control. */
    const controlling = yield* Ref.make<string | undefined>(undefined)
    const awake = yield* Ref.make<Scope.Closeable | undefined>(undefined)
    /** The screen does not lock itself under the agent's hands. Only idling is held off: closing the lid still puts the computer to sleep. */
    const stayAwake = (on: boolean) =>
      Effect.gen(function* () {
        if (on === ((yield* Ref.get(awake)) !== undefined) || !(yield* LaptopSandbox.Enforce)) return
        const held = yield* Ref.getAndSet(awake, on ? yield* Scope.make() : undefined)
        if (held) return yield* Scope.close(held, Exit.void)
        const scope = yield* Ref.get(awake)
        if (scope) yield* LaptopHandoff.acquireSleepInhibitor("The laptop agent is at work", { what: "idle" }).pipe(Scope.provide(scope), Effect.ignore, Effect.forkIn(pluginScope))
      })
    yield* Effect.addFinalizer(() => stayAwake(false))
    const announceControl = (sessionID: string | undefined) =>
      Effect.gen(function* () {
        const before = yield* Ref.getAndSet(controlling, sessionID)
        if (before === sessionID) return
        yield* stayAwake(sessionID !== undefined)
        if (Option.isNone(stamp)) return
        const tell = (id: string, state: "started" | "stopped") =>
          stamp.value.of(Session.ID.make(id)).pipe(Effect.flatMap((identity) => bus.publish(HarnessEvent.LaptopControl, { identity, state })))
        if (before) yield* tell(before, "stopped")
        if (sessionID) yield* tell(sessionID, "started")
      }).pipe(Effect.ignore)
    const pluginScope = yield* Effect.scope
    const armStopChain = Effect.gen(function* () {
      yield* Ref.set(lastActivity, Date.now())
      if (yield* Ref.getAndSet(stopChainArmed, true)) return
      // The first beat is written before the watchdog starts, so it never has only an old server's file to read.
      yield* LaptopPanic.beat({ pid: process.pid, at: Date.now(), active: true, activeSince: Date.now() })
      yield* LaptopPanic.armWatchdog({
        deadmanSeconds: DEADMAN_SECONDS,
        // A little past the budget, so the in-process F4 stop normally fires first.
        maxRunSeconds: Math.ceil((Duration.toMillis(settings().budgets.maxDuration) / 1000) * 1.1),
      }).pipe(Effect.tapError((error) => Effect.logWarning("laptop watchdog not armed", { error: error.message })), Effect.ignore)
      if (settings().cornerStop && process.env.XDG_SESSION_TYPE === "x11") yield* LaptopPanic.cornerWatch().pipe(Effect.forkIn(pluginScope))
    })
    // The server goes on without this folder or plugin: a last beat that says "active" would read as a hung server and stop every agent.
    yield* Effect.addFinalizer(() =>
      Ref.get(stopChainArmed).pipe(
        Effect.flatMap((armed) => (armed ? LaptopPanic.beat({ pid: process.pid, at: Date.now(), active: false }) : Effect.void)),
        Effect.ignore,
      ),
    )
    yield* Effect.gen(function* () {
      if (!(yield* Ref.get(stopChainArmed))) return
      const now = Date.now()
      // Only recent tool calls count. A persistent workspace left idle must not run into the maximum run time and
      // engage the kill switch on its own.
      const active = now - (yield* Ref.get(lastActivity)) < ACTIVE_WINDOW_MS
      const since = active ? ((yield* Ref.get(activeSince)) ?? now) : undefined
      yield* Ref.set(activeSince, since)
      if (!active) yield* announceControl(undefined)
      yield* LaptopPanic.beat({ pid: process.pid, at: now, active, ...(since ? { activeSince: since } : {}) })
    }).pipe(Effect.ignore, Effect.repeat(Schedule.spaced(Duration.seconds(2))), Effect.forkScoped)

    const gate = (context: { readonly agent: Agent.ID; readonly sessionID: string }, tool: string, input: unknown) =>
      Effect.gen(function* () {
        // Memory is the one laptop tool every agent may use; it does not control the OS, so the kill switch need not interrupt its sessions.
        const looking = context.agent === GOAL_VERIFIER && looks(tool, input)
        const shared = looking || tool === "laptop_memory" || (SHARED.has(tool) && context.agent !== AGENT)
        if (!shared) yield* guard(context.agent)
        if (LaptopPanic.engaged()) return yield* new ToolFailure({ message: LaptopPanic.REFUSAL })
        // Item 0.6: the real desktop is unconfined, so acting on it fails closed; a nested desktop's apps run sandboxed.
        if (!shared && (yield* LaptopSandbox.Enforce) && !(yield* workspaceFor(context.sessionID).pipe(Effect.orElseSucceed(() => undefined)))) {
          const refused = HarnessFirewall.realDesktopRefusal(tool, input, { unconfinedLaunch: settings().systemControl === true, desktopInput: settings().desktopInput })
          if (refused) return yield* new ToolFailure({ message: refused })
          const acts = tool === "laptop_input" || (tool === "laptop_desktop" && ["act", "text", "value"].includes((input as typeof DesktopInput.Type).action))
          if (acts && (yield* Permission.Unattended) !== undefined) return yield* new ToolFailure({ message: "Refused without a human present: acting on the person's own desktop." })
          const early = tool === "laptop_input" ? LaptopDesk.refusal(input as typeof InputInput.Type) : undefined
          if (early) return yield* new ToolFailure({ message: early })
        }
        if (!shared) yield* armStopChain
        if (!shared) yield* Ref.update(touched, (set) => new Set([...set, context.sessionID]))
        if ((yield* Ref.get(tainted)).has(context.sessionID) && LaptopRisk.blockedWhenTainted(tool, input))
          return yield* new ToolFailure({
            message: `${tool} is blocked: this session read content that looked like a prompt injection. Observations still work; start a new session to act.`,
          })
        if (tool === "laptop_input" || tool === "laptop_screen") {
          const desk = (yield* Ref.get(virtuals)).get(context.sessionID)?.workspace
          const keyboard = ["type", "hotkey", "key_down", "key_up"].includes(String((input as { action?: string } | undefined)?.action))
          const able = desk ? LaptopWorkspace.canPerform(desk.manifest, tool === "laptop_screen" ? "capture" : keyboard ? "input.keyboard" : "input.pointer") : undefined
          if (able && !able.ok) return yield* new ToolFailure({ message: able.reason })
        }
        if (!shared && !isReadOnlyHealthCheck(tool, input)) {
          const verdict = LaptopTriggers.evaluateBudget(yield* budgetFor(context.sessionID))
          if (verdict.stopped) {
            return yield* new ToolFailure({
              message: verdict.reason ?? `Budget hard stop: ${verdict.exceededLimit ?? "limit"} exceeded`,
            })
          }
        }
        if (!shared) yield* announceControl(context.sessionID)
      })

    /** Virtual desktops that were stopped on request and not started again, by session. */
    const closedDesks = new Map<string, string>()
    /** A verifier looks at the desktop of the session whose work it checks. */
    const seat = <C extends { readonly agent: Agent.ID; readonly sessionID: SessionSchema.ID }>(context: C) =>
      context.agent !== GOAL_VERIFIER
        ? Effect.succeed(context)
        : sessions.get(context.sessionID).pipe(
            Effect.map((session): C => ({ ...context, sessionID: session.parentID ?? context.sessionID })),
            Effect.orElseSucceed(() => context),
          )

    /** Runs a look or an action where it belongs, and tells a verifier when that is a virtual desktop and not the person's screen. */
    const onDesk = <C extends { readonly agent: Agent.ID; readonly sessionID: SessionSchema.ID }, E, R>(
      caller: C,
      work: (context: C) => Effect.Effect<{ readonly content: string | ReadonlyArray<Tool.Content> }, E, R>,
    ) =>
      Effect.gen(function* () {
        const context = yield* seat(caller)
        const closed = caller.agent === GOAL_VERIFIER ? closedDesks.get(context.sessionID) : undefined
        if (closed)
          return {
            content: `Not looked: the agent worked on its own virtual desktop ${closed}, which has since been stopped, so nothing it did can be seen on a screen any more. The person's own screen says nothing about it. Judge this part by the tool results in the conversation.`,
          }
        const result = yield* work(context)
        const ws = caller.agent === GOAL_VERIFIER ? yield* workspaceFor(context.sessionID).pipe(Effect.orElseSucceed(() => undefined)) : undefined
        if (!ws) return result
        const where = `[Seen on the agent's own virtual desktop ${ws.id} (${ws.manifest.backend}, hidden from the person), not on the real screen.]`
        return typeof result.content === "string" ? { ...result, content: `${where}\n${result.content}` } : { ...result, content: [{ type: "text" as const, text: where }, ...result.content] }
      })

    const riskOf = (sessionID: string, step: LaptopRisk.Step) =>
      Effect.gen(function* () {
        const input = (step.input ?? {}) as { ref?: string; x?: number; y?: number; action?: string }
        const seen =
          step.tool === "laptop_input" && input.x !== undefined && input.y !== undefined
            ? LaptopRisk.inspectVisualClick((yield* Ref.get(lastBoxes)).get(sessionID) ?? [], { x: input.x, y: input.y }, input.action)
            : undefined
        const target = step.tool === "laptop_desktop" && input.ref ? LaptopRefs.lookup(yield* tableFor(sessionID), input.ref)?.name : undefined
        return seen ?? LaptopRisk.classify({ ...step, target })
      })

    // Side-effect keys begun by each in-flight tool call (`E6`), resolved when that call finishes.
    const pendingEffects = yield* Ref.make<ReadonlyMap<string, ReadonlyArray<string>>>(new Map())

    /**
     * Forces a fresh human decision for every risky step; an unattended run refuses instead of guessing. Each approved
     * step is recorded as started before it runs (`E6`), so after a crash the next identical or risky step tells the owner
     * what may already have happened instead of silently repeating it.
     */
    const confirm = (
      context: Parameters<typeof Permission.invocation>[0] & { readonly id: string },
      steps: ReadonlyArray<{ tool: string; input: unknown }>,
    ) =>
      Effect.forEach(
        steps,
        (step) =>
          Effect.gen(function* () {
            const risk = yield* riskOf(context.sessionID, step)
            if (!risk) return
            const key = LaptopCheckpoint.effectKey(context.sessionID, step.tool, step.input)
            const warnings = LaptopCheckpoint.effectWarnings(LaptopCheckpoint.read(context.sessionID), key)
            const reason = [risk.reason, ...warnings].join(" ")
            if ((yield* Permission.Unattended) !== undefined)
              return yield* new ToolFailure({ message: `Refused without a human present: ${reason}` })
            yield* permission
              .assert({
                action: RISK_ACTION,
                // The nonce keeps an "always allow" from ever matching the next risky action.
                resources: [`${risk.summary}${warnings.length > 0 ? " (possible repeat)" : ""} [${crypto.randomUUID()}]`],
                metadata: { reason, category: risk.category },
                ...Permission.invocation(context),
              })
              .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
            // Without the record a crash could repeat this action unannounced, so a failed write refuses it.
            yield* Effect.try({
              try: () => LaptopCheckpoint.beginEffect(context.sessionID, { key, tool: step.tool, summary: risk.summary }),
              catch: (error) => new ToolFailure({ message: `Refused: could not record the side effect before running it (${String(error)})` }),
            })
            yield* Ref.update(pendingEffects, (map) => new Map([...map, [context.id, [...(map.get(context.id) ?? []), key]]]))
          }),
        { discard: true },
      )

    const ask = (context: Parameters<typeof Permission.invocation>[0], summary: string) =>
      permission
        .assert({ action: ACTION, resources: [summary], ...Permission.invocation(context) })
        .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))

    const guard = (agent: Agent.ID) =>
      agent === AGENT
        ? Effect.void
        : Effect.fail(
            new ToolFailure({ message: "Laptop tools belong to the laptop agent; Dev mode cannot control the OS" }),
          )

    const failure = (error: { readonly message: string }) => new ToolFailure({ message: error.message, error })

    /** What is on screen now, as far as it can be read; a reader that fails leaves its part empty. */
    const observeWorld = (ws: LaptopWorkspace.Workspace | undefined) =>
      Effect.gen(function* () {
        const read = (app: string) => (ws ? ws.observeTree(app, 6) : LaptopAtspi.tree(app, 6)).pipe(Effect.orElseSucceed((): ReadonlyArray<LaptopAtspi.Node> => []))
        const apps = yield* (ws ? ws.observeTree() : LaptopAtspi.apps()).pipe(Effect.orElseSucceed((): ReadonlyArray<LaptopAtspi.Node> => []))
        const names = [...new Set(apps.filter((node) => node.role === "application").map((node) => node.name))].slice(0, 12)
        const nodes = [...apps, ...(yield* Effect.forEach(names, read, { concurrency: 3 })).flat()]
        const fields = Object.fromEntries(nodes.flatMap((node) => (node.value === undefined ? [] : [[`${node.role} ${node.name}`, LaptopAudit.redactText(node.value)]])))
        const windows = [...new Set(nodes.filter((node) => /^(?:application|frame|window|dialog)$/.test(node.role)).map((node) => node.name))]
        return { worldStateHash: String(Bun.hash(JSON.stringify([windows, fields]))), windows, fields, at: Date.now() }
      })

    const showCard = (card: LaptopCards.Card, seconds = 300) =>
      LaptopCards.serve(card, {
        timeout: Duration.seconds(seconds),
        // An app window with no browser chrome; without a Chrome-family browser the person gets the URL to open.
        open: (url) => {
          const binary = LaptopCdp.executable()
          return binary ? LaptopSystem.launch(binary, [`--app=${url}`, "--window-size=440,420"]).pipe(Effect.ignore) : Effect.void
        },
      }).pipe(Effect.mapError(failure))
    const showBanner = (html: string) =>
      Effect.gen(function* () {
        const binary = LaptopCdp.executable()
        if (!binary) return
        const dir = mkdtempSync(path.join(os.tmpdir(), "opencode-banner-"))
        writeFileSync(path.join(dir, "banner.html"), html)
        yield* Effect.acquireRelease(
          LaptopDaemon.spawnChildAgent(binary, [`--user-data-dir=${path.join(dir, "profile")}`, "--no-first-run", "--no-default-browser-check", "--window-size=640,90", `--app=file://${path.join(dir, "banner.html")}`]),
          (window) => window.kill().pipe(Effect.andThen(Effect.sync(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))), Effect.ignore),
        )
      }).pipe(Effect.ignore)

    const notifier = LaptopSystem.createTaskNotifier({
      desktop: (title, body) => Effect.flatMap(LaptopSandbox.Enforce, (real) => (real ? LaptopSystem.notify(title, body) : Effect.void)),
    })
    const LONG_WORK_MS = 2 * 60_000

    /** Commands that go on after the call that started them; they end with the kill switch, the budget or this plugin. */
    const jobs = new Map<string, { readonly sessionID: string; readonly job: LaptopJobs.Job; done: boolean }>()
    yield* Effect.addFinalizer(() => Effect.forEach([...jobs.values()].filter((item) => !item.done), (item) => item.job.stop("server_stopped"), { discard: true }))
    const jobsOf = (sessionID: string) => [...jobs.values()].filter((item) => item.sessionID === sessionID)
    const startJob = (context: Parameters<typeof confirm>[0], input: Parameters<LaptopTasks.Deps["run"]>[0]) =>
      Effect.gen(function* () {
        const secret = LaptopSecrets.credentialPathInShell(input.command)
        if (secret) return yield* new ToolFailure({ message: `Refused: the command names the credential path "${secret}"` })
        if (input.workdir && !(path.isAbsolute(input.workdir) && statSync(input.workdir, { throwIfNoEntry: false })?.isDirectory())) return yield* new ToolFailure({ message: `There is no folder ${input.workdir}` })
        const step = { tool: "shell", input: { command: input.command } }
        const denied = HarnessFirewall.toolDenial({ ...step, cwd: input.workdir ?? directory ?? os.homedir(), roots: HarnessFirewall.inventory() })
        if (denied) return yield* new ToolFailure({ message: denied.message })
        if (jobsOf(context.sessionID).filter((item) => !item.done).length >= 3) return yield* new ToolFailure({ message: "Three commands already run in the background; stop one or wait for it" })
        yield* confirm(context, [step])
        yield* permission
          .assert({ action: "shell", resources: [...new Set([input.command, ...input.command.split(/[;&|\n]+/).map((part) => part.trim()).filter(Boolean)])], ...Permission.invocation(context) })
          .pipe(Effect.mapError(failure))
        const sandbox = yield* sandboxFor(context.sessionID, [], [], true).pipe(Effect.mapError(failure))
        const id = `run-${crypto.randomUUID().slice(0, 8)}`
        const job = yield* LaptopJobs.start({
          id,
          sessionID: context.sessionID,
          command: input.command,
          ...(input.workdir ? { cwd: input.workdir } : {}),
          dir: sandbox?.policy.readWrite[0] ?? path.join(LaptopMacro.home(), "sandbox", context.sessionID.replace(/[^\w.-]+/g, "_"), "files"),
          ...(sandbox ? { sandbox: sandbox.argv } : {}),
          silentMs: (input.silentMinutes ?? 10) * 60_000,
          maxRestarts: input.restarts ?? 0,
          budget: { maxDurationMs: Duration.toMillis(settings().budgets.maxDuration) },
        })
        const entry = { sessionID: context.sessionID, job, done: false }
        jobs.set(id, entry)
        const notificationID = SessionMessage.ID.create()
        yield* running.start({
          id,
          type: "shell",
          title: input.command,
          background: true,
          notificationID,
          metadata: { sessionID: context.sessionID },
          recovery: { kind: "shell", sessionID: context.sessionID, shellID: id, command: input.command },
          run: job.wait().pipe(
            Effect.map((status) => LaptopJobs.describe(job, status)),
            Effect.onInterrupt(() => job.stop("server_stopped")),
          ),
          cancel: job.stop("stopped_by_agent"),
        })
        yield* job.wait().pipe(
          Effect.flatMap((status) =>
            Effect.gen(function* () {
              entry.done = true
              if (status.stopReason === "server_stopped") return
              if (["panic", "stopped_by_agent"].includes(status.stopReason ?? "")) return yield* running.completeBackground(notificationID)
              const fine = status.stopReason === "completed"
              yield* notifier.send({ kind: fine ? "finished" : "failed", taskID: id, title: fine ? "Background command finished" : "Background command failed", body: input.command.slice(0, 120) })
              yield* ctx.session.synthetic({
                id: notificationID,
                sessionID: context.sessionID,
                text: `The background command has ended.\n${LaptopJobs.describe(job, status)}`,
                description: fine ? "Background command finished" : "Background command failed",
                metadata: { source: "laptop-run" },
              })
              yield* running.completeBackground(notificationID)
            }),
          ),
          Effect.ignore,
          Effect.forkIn(pluginScope),
        )
        return `started ${id} in the background. You are told when it ends; go on with other work or end your turn.`
      })

    const openings = new Map<string, Opening>()
    const noteOpening = (sessionID: string, change: Partial<Opening>) =>
      Effect.sync(() => {
        const open = openings.get(sessionID)
        if (open) openings.set(sessionID, { ...open, ...change })
      })

    yield* ctx.agent.transform((editor) => {
      if (!enabled()) return
      editor.update(AGENT, (item) => {
        item.name = Agent.Name.make("Laptop")
        item.description = "Operates this computer through the shell, accessibility trees, browser DOM and vision."
        item.mode = "primary"
        item.system = SYSTEM
        item.permissions.push(...PERMISSIONS)
      })
      editor.update(TRIAGE_AGENT, (item) => {
        item.name = Agent.Name.make("Laptop triage")
        item.description = "Screens a trigger's output and answers WAKE or SKIP. Has no tools."
        item.mode = "subagent"
        item.system = "You screen background events for a personal assistant. Answer with exactly one word: WAKE if the event needs the user's attention or an action, SKIP if it can wait or is noise."
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })
    })

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled()) return
        const options = { namespace: "laptop", codemode: false } as const

        editor.add({
          name: "browser",
          description:
            "Operates a web page by element role and name (L2): navigate, snapshot the accessibility tree, click, fill, press. Uses a private headless browser unless an endpoint is given.",
          input: BrowserInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_browser", input)
              if (input.action === "navigate" && input.url) {
                yield* enforceAllowlist(context, "domain", input.url)
              }
              if (input.action !== "snapshot") {
                yield* confirm(context, [{ tool: "laptop_browser", input }])
                yield* ask(context, `browser ${input.action} ${input.url ?? input.name ?? ""}`.trim())
              }
              const content = yield* browserAct(context.sessionID, input).pipe(Effect.mapError(failure))
              return { content }
            }),
        })

        editor.add({
          name: "desktop",
          description:
            "Operates desktop applications through their accessibility tree (L2): list apps, read a tree, act on or set the text of an element by role and name.",
          input: DesktopInput,
          options,
          execute: (input, caller) =>
            onDesk(caller, (context) => Effect.gen(function* () {
              yield* gate(context, "laptop_desktop", input)
              yield* confirm(context, [{ tool: "laptop_desktop", input }])
              yield* ask(context, `desktop ${input.action} ${input.app ?? ""} ${input.ref ?? input.name ?? ""}`.trim())
              const content = yield* desktopDo(context.sessionID, input).pipe(Effect.mapError(failure))
              return { content }
            }).pipe(withDisplay(context.sessionID))),
        })

        editor.add({
          name: "screen",
          description:
            "Captures the screen and reads its text with OCR (L3). With a label, returns where that text is so laptop_input can click it.",
          input: ScreenInput,
          options,
          execute: (input, caller) =>
            onDesk(caller, (context) => Effect.gen(function* () {
              yield* gate(context, "laptop_screen", input)
              yield* ask(context, `screen capture${input.window ? " of the active window" : ""}${input.label ? ` to find "${input.label}"` : ""}`)
              const text = yield* screenAct(context.sessionID, input).pipe(Effect.mapError(failure))
              // Attach the frame so a model that can see images reads the screen itself; skipped when it is too big to send.
              const frame = (yield* Ref.get(lastFrame)).get(context.sessionID)
              const file = frame?.shown
              const image =
                file && statSync(file, { throwIfNoEntry: false })?.size !== undefined && statSync(file).size <= 1_500_000
                  ? [{ type: "file" as const, uri: `data:image/png;base64,${readFileSync(file).toString("base64")}`, mime: "image/png" }]
                  : []
              // laptop_verify screen_changed compares against this file as its beforeFrame.
              const named = frame ? `${text}\n[frame saved at ${frame.full}; pass it as beforeFrame to laptop_verify screen_changed]` : text
              return { content: [{ type: "text" as const, text: named }, ...image] }
            }).pipe(withDisplay(context.sessionID))),
        })

        editor.add({
          name: "input",
          description:
            "Native mouse and keyboard (L3 fallback): click, double_click, right_click, drag, scroll, type, hotkey. Only when shell, tree and DOM all failed.",
          input: InputInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_input", input)
              yield* confirm(context, [{ tool: "laptop_input", input }])
              yield* ask(context, `input ${input.action ?? "click"} ${input.x ?? ""},${input.y ?? ""} ${input.keys ?? input.text ?? ""}`.trim())
              return { content: yield* inputDo(context.sessionID, input).pipe(Effect.mapError(failure)) }
            }).pipe(withDisplay(context.sessionID)),
        })

        editor.add({
          name: "find",
          description:
            "Finds the person's projects, files or folders in one call. Projects come with what they are (frontend-only, full-stack, backend) and why, and the page to open first.",
          input: FindInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_find", input)
              if (context.agent !== AGENT) yield* ask(context, `find ${input.what} ${input.query ?? input.kind ?? ""}`.trim())
              const search = {
                ...(input.query ? { query: input.query } : {}),
                ...(input.within ? { within: path.resolve(directory ?? os.homedir(), input.within.replace(/^~(?=\/|$)/, os.homedir())) } : {}),
              }
              if (input.what !== "projects") return { content: LaptopFind.describePlaces(yield* LaptopFind.places({ ...search, folders: input.what === "folders" })) }
              const wanted = { ...search, ...(input.kind ? { kind: input.kind } : {}) }
              return { content: LaptopFind.describeProjects(yield* LaptopFind.projects(wanted), wanted) }
            }),
        })

        editor.add({
          name: "open",
          description:
            "Opens a folder, file, web address or app on the person's desktop, waits for its window and says whether it was seen. Only that makes it open: a path in your answer does not.",
          input: OpenInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_open", input)
              const site = /^https?:\/\//i.test(input.target ?? "")
              if (input.app) yield* enforceAllowlist(context, "app", input.app)
              if (input.target) yield* enforceAllowlist(context, site ? "domain" : "folder", input.target)
              yield* ask(context, `open ${[input.target, input.app].filter(Boolean).join(" with ")}`)
              yield* noteOpening(context.sessionID, { tried: true })
              const ws = yield* workspaceFor(context.sessionID).pipe(Effect.mapError(failure))
              const outcome = yield* LaptopOpen.open(input, {
                cwd: directory ?? os.homedir(),
                ...(ws
                  ? {
                      desk: {
                        windows: () => LaptopSystem.worldState({ workspace: ws.id, includeClipboard: false }).pipe(Effect.map((world) => world.windows)),
                        focus: () => Effect.void,
                        start: (command, args) => ws.launch(command, args).pipe(Effect.as(() => undefined)),
                      },
                    }
                  : {}),
              }).pipe(Effect.mapError(failure))
              if (outcome.state !== "unseen") yield* noteOpening(context.sessionID, { seen: true })
              const folder = outcome.target && !site && statSync(outcome.target, { throwIfNoEntry: false })?.isDirectory() ? outcome.target : undefined
              const project = folder ? yield* Effect.promise(() => LaptopFind.inspect(folder)) : undefined
              const holds = folder ? readdirSync(folder).filter((name) => !name.startsWith(".")) : []
              return {
                content: [LaptopOpen.describe(outcome), ...(project ? [`It is ${LaptopFind.describeProject(project)}.`] : []), ...(folder ? [holds.length === 0 ? "It is empty." : `In it: ${holds.slice(0, 40).join(", ")}${holds.length > 40 ? ` and ${holds.length - 40} more` : ""}.`] : [])].join("\n"),
                metadata: { state: outcome.state, ...(outcome.window ? { window: outcome.window } : {}), ...(outcome.target ? { target: outcome.target } : {}) },
              }
            }).pipe(withDisplay(context.sessionID)),
        })

        editor.add({
          name: "system",
          description:
            "Layer-1 system control with no vision: clipboard, volume, Wi-Fi, notifications, launching apps, and listing, focusing, resizing or snapping windows, moving them between virtual desktops, and tidying a folder.",
          input: SystemInput,
          options,
          execute: (input, caller) =>
            onDesk(caller, (context) => Effect.gen(function* () {
              yield* gate(context, "laptop_system", input)
              if (input.action === "launch" && input.text) {
                yield* enforceAllowlist(context, "app", input.text)
              }
              yield* confirm(context, [{ tool: "laptop_system", input }])
              if (!["windows", "clipboard_read", "desktops"].includes(input.action) && !(["tidy_folder", "find_duplicates"].includes(input.action) && !input.apply) && !(input.action === "volume" && input.level === undefined))
                yield* ask(context, `system ${input.action} ${input.folder ?? input.text ?? input.window ?? input.state ?? ""}`.trim())
              return { content: yield* systemAct(context.sessionID, input).pipe(Effect.mapError(failure)) }
            }).pipe(withDisplay(context.sessionID))),
        })

        editor.add({
          name: "dbus",
          description:
            "Controlled D-Bus method call (D4) gated by a strict per-profile allowlist. Blocks calls from a nested workspace that would reach the host session bus and logs every attempt.",
          input: DbusInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_dbus", input)
              yield* ask(context, `dbus ${input.service} ${input.iface}.${input.method}`)
              const ws = yield* workspaceFor(context.sessionID).pipe(Effect.mapError(failure))
              const output = yield* LaptopDbus.call(input, {
                profile: ws?.manifest.profile ?? "workspace",
                requireIsolatedBus: ws !== undefined,
                ...(ws ? { displayEnv: ws.env, workspaceID: ws.id } : {}),
                sessionID: context.sessionID,
              }).pipe(Effect.mapError(failure))
              return { content: output || "ok" }
            }),
        })

        editor.add({
          name: "batch",
          description:
            "Runs up to 20 deterministic steps (input, desktop, browser, system, screen) in one call, after one approval, instead of one model round-trip per step. Stops at the first failure.",
          input: BatchInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_batch", input)
              const runners: Record<(typeof input.steps)[number]["tool"], (value: unknown) => Effect.Effect<string, { readonly message: string }>> = {
                input: (value: unknown) =>
                  Schema.decodeUnknownEffect(InputInput)(value).pipe(Effect.flatMap((step) => inputDo(context.sessionID, step))),
                desktop: (value: unknown) => Schema.decodeUnknownEffect(DesktopInput)(value).pipe(Effect.flatMap((step) => desktopDo(context.sessionID, step))),
                browser: (value: unknown) =>
                  Schema.decodeUnknownEffect(BrowserInput)(value).pipe(
                    Effect.flatMap((step) => browserAct(context.sessionID, step)),
                  ),
                system: (value: unknown) => Schema.decodeUnknownEffect(SystemInput)(value).pipe(Effect.flatMap((step) => systemAct(context.sessionID, step))),
                screen: (value: unknown) =>
                  Schema.decodeUnknownEffect(ScreenInput)(value).pipe(
                    Effect.flatMap((step) => screenAct(context.sessionID, step)),
                  ),
              }
              yield* confirm(context, input.steps.map((step) => ({ tool: `laptop_${step.tool}`, input: step.input })))
              yield* ask(
                context,
                `batch of ${input.steps.length}: ${input.steps.map((step) => `${step.tool} ${JSON.stringify(step.input)}`).join("; ").slice(0, 500)}`,
              )
              const lines = yield* Effect.forEach(input.steps, (step, index) =>
                runners[step.tool](step.input).pipe(
                  Effect.map((result) => `${index + 1}. ${step.tool}: ${String(result).slice(0, 300)}`),
                  Effect.mapError((error) => new ToolFailure({ message: `Step ${index + 1} (${step.tool}): ${error.message}`, error })),
                ),
              )
              return { content: lines.join("\n") }
            }).pipe(withDisplay(context.sessionID)),
        })

        editor.add({
          name: "plan",
          description:
            "Plan-then-act tracker (D1): create or update this session's structured step plan before acting. Every step must declare an expectedResult so laptop_verify (E1) can check it after execution.",
          input: PlanInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_plan", input)
              const existing = yield* planFor(context.sessionID)
              if (input.action === "status") {
                return { content: existing ? LaptopPlan.format(existing) : "no plan" }
              }
              if (input.action === "create") {
                const created = LaptopPlan.create(input.task ?? "", input.steps ?? [])
                if (!created.ok) return yield* new ToolFailure({ message: created.error })
                yield* keepPlan(context.sessionID, created.plan)
                return { content: LaptopPlan.format(created.plan) }
              }
              if (!existing) return yield* new ToolFailure({ message: "Create a plan first" })
              const stepId = input.stepId ?? LaptopPlan.currentStep(existing)?.id
              if (!stepId) return yield* new ToolFailure({ message: "No active step in plan" })
              if (input.action !== "start" && input.passed && (yield* Ref.get(confirmed)).get(context.sessionID) !== stepId)
                return yield* new ToolFailure({
                  message: `Not recorded as passed: no laptop_verify has passed for ${stepId}. Check its expected result with laptop_verify first ("${existing.steps.find((step) => step.id === stepId)?.expectedResult ?? "unknown step"}"), or record passed: false with what you saw.`,
                })
              yield* Ref.update(confirmed, (map) => new Map([...map].filter(([id]) => id !== context.sessionID)))
              const updated =
                input.action === "start"
                  ? LaptopPlan.startStep(existing, stepId)
                  : LaptopPlan.recordAttempt(existing, stepId, {
                      passed: Boolean(input.passed),
                      observed: input.observed ?? "",
                      ...(input.layer ? { layer: input.layer } : {}),
                    })
              yield* keepPlan(context.sessionID, updated)
              const failed = updated.steps.find((item) => item.status === "failed")
              if ((LaptopPlan.isDone(updated) || failed) && Date.now() - Date.parse(updated.createdAt) > LONG_WORK_MS)
                yield* notifier.send({ kind: failed ? "failed" : "finished", taskID: updated.id, title: failed ? "Laptop task is stuck" : "Laptop task finished", body: failed ? `${updated.task}: ${failed.goal}` : updated.task })
              return { content: LaptopPlan.format(updated) }
            }),
        })

        const jobTool = <I>(name: string, description: string, input: Schema.Codec<I, any>, run: (input: I, deps: LaptopTasks.Deps) => Effect.Effect<string, ToolFailure>) =>
          editor.add({
            name,
            description,
            input,
            options,
            execute: (input, context) =>
              Effect.gen(function* () {
                yield* gate(context, `laptop_${name}`, input)
                const ws = yield* workspaceFor(context.sessionID).pipe(Effect.mapError(failure))
                const content = yield* run(input, {
                  plan: yield* planFor(context.sessionID),
                  budget: LaptopTriggers.evaluateBudget(yield* budgetFor(context.sessionID)),
                  sessionID: context.sessionID,
                  workspaceId: ws?.id,
                  outboxDir: path.join(ws?.stateDir ?? path.join(LaptopMacro.home(), "sessions", context.sessionID), "outbox"),
                  ask: (summary) => ask(context, summary),
                  capture: (file) => (ws ? ws.capture(file) : LaptopVision.capture(file)),
                  observe: () => observeWorld(ws),
                  sure: (summary, reason) =>
                    Effect.gen(function* () {
                      if ((yield* Permission.Unattended) !== undefined) return yield* new ToolFailure({ message: `Refused without a human present: ${summary}` })
                      yield* permission
                        .assert({ action: RISK_ACTION, resources: [`${summary} [${crypto.randomUUID()}]`], metadata: { reason, category: "undo" }, ...Permission.invocation(context) })
                        .pipe(Effect.mapError(failure))
                    }),
                  card: (card) => ask(context, `show card "${card.title}"`).pipe(Effect.andThen(showCard(card))),
                  banner: showBanner,
                  turns: () =>
                    sessions.messages({ sessionID: context.sessionID, order: "desc", limit: 60 }).pipe(
                      Effect.map((messages) =>
                        messages.toReversed().flatMap((message) => {
                          const said = message.type === "user" ? message.text : message.type === "assistant" ? SubagentCompletion.text(message) : ""
                          return said ? [{ id: message.id, role: message.type === "user" ? ("user" as const) : ("assistant" as const), text: said, at: new Date().toISOString() }] : []
                        }),
                      ),
                      Effect.orElseSucceed(() => []),
                    ),
                  run: (job) => startJob(context, job),
                  runs: (id) =>
                    Effect.forEach(
                      jobsOf(context.sessionID).filter((item) => !id || item.job.id === id),
                      (item) => item.job.status().pipe(Effect.map((status) => LaptopJobs.describe(item.job, status))),
                    ).pipe(Effect.map((lines) => lines.join("\n\n") || "no such background command")),
                  stopRun: (id) => {
                    const item = jobsOf(context.sessionID).find((entry) => entry.job.id === id)
                    return item ? item.job.stop("stopped_by_agent").pipe(Effect.as(`stopped ${id}`)) : Effect.fail(new ToolFailure({ message: `No background command ${id}` }))
                  },
                })
                return { content }
              }),
          })
        jobTool("task", "Long and repeated jobs: run a long command in the background, keep a copy of a folder and undo changes to it, note a fact, start from a template, split a long job into stages that survive a restart, record the screen, and finish with a report of what was done, what was not, and what is uncertain.", LaptopTasks.TaskInput, LaptopTasks.task)
        jobTool("outbox", "Hands files to the owner: stage them, then release them to their destination once the owner approves the list.", LaptopTasks.OutboxInput, LaptopTasks.outbox)
        jobTool("takeover", "Hands the desktop to the person for a step only they may do (sign-in, MFA, CAPTCHA), waits, then reports what changed. Never try to bypass such a step.", LaptopTasks.TakeoverInput, LaptopTasks.takeover)
        jobTool("document", "Reads, converts, renders and merges PDFs and office files directly, without opening an app.", LaptopTasks.DocumentInput, LaptopTasks.document)

        editor.add({
          name: "verify",
          description:
            "Post-action verifier (E1): checks whether an expected observable result actually happened (element present/absent, text visible, window opened/closed, file exists, screen changed, or DOM match) and classifies failures.",
          input: VerifyInput,
          options,
          execute: (input, caller) =>
            onDesk(caller, (context) => Effect.gen(function* () {
              yield* gate(context, "laptop_verify", input)
              const ws = yield* workspaceFor(context.sessionID).pipe(Effect.mapError(failure))
              const activeBrowser = (yield* Ref.get(browsers)).get(context.sessionID)?.browser
              const need = (value: string | undefined, what: string) =>
                value ? Effect.succeed(value) : Effect.fail(new ToolFailure({ message: `${input.kind} needs ${what}` }))
              const expectation: LaptopVerify.Expectation =
                input.kind === "element_present" || input.kind === "element_absent"
                  ? {
                      kind: input.kind,
                      app: yield* need(input.app, "app"),
                      role: yield* need(input.role, "role"),
                      name: yield* need(input.name, "name"),
                    }
                  : input.kind === "text_present"
                    ? { kind: "text_present", text: yield* need(input.text, "text") }
                    : input.kind === "window_opened" || input.kind === "window_closed"
                      ? { kind: input.kind, title: yield* need(input.title, "title") }
                      : input.kind === "file_exists"
                        ? { kind: "file_exists", path: yield* need(input.path, "path"), ...(input.contains ? { contains: input.contains } : {}) }
                        : input.kind === "screen_changed"
                          ? { kind: "screen_changed", beforeFrame: input.beforeFrame ?? (yield* need((yield* Ref.get(effects)).get(context.sessionID)?.before, "beforeFrame, or an action before it")) }
                          : {
                              kind: "dom_matches",
                              role: yield* need(input.role, "role"),
                              name: yield* need(input.name, "name"),
                              ...(input.value !== undefined ? { value: input.value } : {}),
                            }
              const result = yield* LaptopVerify.verify(expectation, {
                timeoutMs: input.timeoutMs ?? (input.kind === "text_present" ? 4_000 : 800),
                readTree: (app, depth) => (ws ? ws.observeTree(app, depth) : LaptopAtspi.tree(app, depth)),
                captureAfterFrame: () => {
                  const file = Global.temporary(`verify-${context.sessionID}-${Date.now().toString(36)}.png`)
                  return ws ? ws.capture(file) : LaptopVision.capture(file)
                },
                // One reading of a whole screen misses small text, so the active window is read too, with the matcher the
                // screen tool uses, and what windows and fields say of themselves counts as visible.
                readScreenText: () =>
                  Effect.gen(function* () {
                    const read = (mode: "screen" | "window") =>
                      Effect.gen(function* () {
                        const file = Global.temporary(`verify-${context.sessionID}-${mode}.png`)
                        yield* ws ? ws.capture(file, { mode }) : LaptopVision.capture(file, { mode })
                        const boxes = yield* LaptopVision.ocr(file)
                        return [boxes.map((box) => box.text).join(" "), ...(input.text && LaptopVision.ground(boxes, input.text) ? [input.text] : [])]
                      }).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []))
                    const world = yield* observeWorld(ws)
                    return [...(yield* read("window")), ...(yield* read("screen")), ...world.windows, ...Object.values(world.fields)].join("\n")
                  }),
                readWorldState: () => LaptopSystem.worldState({ workspace: ws?.id }),
                ...(activeBrowser ? { readDom: () => activeBrowser.snapshot() } : {}),
              })
              const step = LaptopPlan.currentStep((yield* planFor(context.sessionID)) ?? { steps: [] })
              if (step && context.agent === AGENT) yield* Ref.update(confirmed, (map) => (result.passed ? new Map([...map, [context.sessionID, step.id]]) : new Map([...map].filter(([id]) => id !== context.sessionID))))
              if (result.passed || !result.failureClass) return { content: JSON.stringify(result) }
              const next = LaptopVerify.decideRecovery({
                failureClass: result.failureClass,
                stepAttempts: step?.attempts ?? 0,
                ...(step ? { maxStepAttempts: step.maxAttempts } : {}),
                taskAttempts: 0,
                ...(result.dialog ? { dialog: result.dialog } : {}),
              })
              const frame = Effect.suspend(() => {
                const file = Global.temporary(`verify-${context.sessionID}-moving.png`)
                return (ws ? ws.capture(file) : LaptopVision.capture(file)).pipe(Effect.flatMap(LaptopChange.readPng))
              })
              const loading =
                input.kind !== "file_exists" &&
                LaptopChange.stillLoading(yield* Effect.forEach([0, 1, 2, 3], () => frame.pipe(Effect.delay("150 millis"))).pipe(Effect.orElseSucceed(() => [])))
              if (loading)
                return { content: JSON.stringify({ ...result, next: { action: "wait_and_retry", reason: "One small part of the screen keeps moving, as a loading sign does. Verify again with a longer timeoutMs before you try another way.", askThePerson: false } }) }
              return { content: JSON.stringify({ ...result, next: { action: next.action, reason: next.reason, askThePerson: next.escalateToHuman } }) }
            }).pipe(withDisplay(context.sessionID))),
        })

        editor.add({
          name: "doctor",
          description:
            "Read-only environment check: reports KWin version, nested desktop readiness, input drivers, capture methods, AT-SPI, /dev/uinput, /dev/kvm, portal, bwrap, snapper, voice models and groups with exact owner commands to fix failures. Never changes system files.",
          input: DoctorInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_doctor", input)
              if (input.about === "history") {
                const live = yield* workspaceFor(context.sessionID).pipe(Effect.orElseSucceed(() => undefined))
                const history = yield* LaptopDoctor.history({ voice: settings().voice, task: input.task, workspacePids: live ? [(yield* live.status()).pid] : [] })
                return { content: input.format === "json" ? JSON.stringify(history) : LaptopDoctor.formatHistory(history) }
              }
              const report = yield* LaptopDoctor.run({
                settings: settings(),
                probeNested: input.probeNested,
              })
              if (input.format === "json") return { content: JSON.stringify(report) }
              return { content: `${LaptopDoctor.formatTable(report)}\n\nOptional:\n${yield* LaptopTasks.backends}` }
            }),
        })

        editor.add({
          name: "virtual",
          description:
            "A hidden virtual desktop (Xvfb or nested KWin): start it, launch apps inside it, and every screen, input, system and desktop call then acts there while your own mouse, keyboard and screen stay free.",
          input: VirtualInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_virtual", input)
              if (input.action === "launch" && input.command) {
                yield* enforceAllowlist(context, "app", input.command)
              }
              if (input.action !== "status" && input.action !== "guest_script") yield* ask(context, `virtual desktop ${input.action} ${input.command ?? input.target ?? input.backend ?? ""}`.trim())
              return { content: yield* virtualAct(context, input).pipe(Effect.mapError(failure)) }
            }),
        })

        editor.add({
          name: "gateway",
          description:
            "Connects this Session to your phone (Telegram, Discord, Slack or WhatsApp, as configured): messages from you become tasks, approval cards and results go back. Only allow-listed senders count.",
          input: GatewayInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_gateway", input)
              if (input.action === "status")
                return { content: JSON.stringify({ ...(yield* gateway.status()), waitingForThePerson: inbox.listPending().map((item) => ({ kind: item.kind, title: item.card.title, since: new Date(item.createdAt).toISOString() })) }) }
              if (input.action === "send") {
                yield* ask(context, `send to phone: ${(input.text ?? "").slice(0, 120)}`)
                yield* gateway.notify(context.sessionID, input.text ?? "")
                return { content: JSON.stringify(yield* gateway.status()) }
              }
              if (input.action === "stop") {
                yield* gateway.stop()
                yield* closeGatewayScope
                return { content: "stopped" }
              }
              yield* ask(context, "connect this Session to your phone channels")
              yield* closeGatewayScope
              const scope = yield* Scope.make()
              yield* Ref.set(gatewayScope, scope)
              const built = yield* LaptopGateway.build(settings().gateway).pipe(Scope.provide(scope))
              if (built.transports.length === 0)
                return yield* new ToolFailure({
                  message: `No channel could start. ${built.errors.join("; ") || "Configure experimental.laptop.gateway."}`,
                })
              yield* gateway.start(context.sessionID, built.transports)
              return { content: JSON.stringify({ ...(yield* gateway.status()), errors: built.errors }) }
            }),
        })

        editor.add({
          name: "card",
          description:
            "Shows a small interactive card (checkboxes, progress bar, before/after preview, buttons) in a floating window on this computer, or sends it to your phone, and returns what you chose. Use it instead of a wall of text when you need a decision. A secret field lets the person type a password for one site: you get a handle, valid once for 15 minutes, to give laptop_browser fill as its text.",
          input: CardInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_card", input)
              yield* ask(context, `show card "${input.card.title}"`)
              const secrets = (input.card.fields ?? []).flatMap((field) => (field.type === "secret" ? [field] : []))
              if (secrets.length > 0 && input.via === "phone") return yield* new ToolFailure({ message: "A password is typed on the computer, never sent through a chat" })
              if (input.via === "phone") {
                const delivered = yield* gateway.requestCard(context.sessionID, input.card)
                return { content: delivered ? "Card sent to your phone; the reply arrives as your next message." : "No phone channel is connected." }
              }
              const answer = yield* showCard(input.card, input.timeoutSeconds)
              const credentials = Object.fromEntries(
                secrets.flatMap((field) => {
                  const value = answer.secrets?.[field.id]
                  return value ? [[field.id, broker.issue({ name: field.label, value, taskID: context.sessionID, allowedHosts: [field.host] }).id]] : []
                }),
              )
              return { content: JSON.stringify({ action: answer.action, checked: answer.checked, ...(secrets.length > 0 ? { credentials } : {}) }) }
            }),
        })

        editor.add({
          name: "recall",
          description:
            "Searches local screen and audio memory: text that was on screen and words that were spoken, stored only on this machine. Use it for questions like 'that terminal error from 20 minutes ago'.",
          input: RecallInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_recall", input)
              const config = settings()
              if (input.action === "status")
                return {
                  content: JSON.stringify({
                    enabled: config.screenMemory.enabled,
                    audio: config.screenMemory.audio,
                    ...(yield* Ref.get(recall)),
                    entries: config.screenMemory.enabled ? LaptopRecall.count(yield* memoryDb) : 0,
                    file: LaptopRecall.file(),
                  }),
                }
              if (input.action === "inspect") {
                const db = yield* memoryDb
                return { content: JSON.stringify(LaptopRecall.inspectStored(db, LaptopRecall.file())) }
              }
              if (input.action === "wipe") {
                yield* ask(context, "permanently wipe all screen and audio memory")
                const db = yield* memoryDb
                const wiped = LaptopRecall.wipeAll(db, {
                  keyPath: LaptopRecall.keyFile(),
                  evidencePath: LaptopRecall.evidenceDir(),
                })
                LaptopVision.clearCaches()
                return { content: JSON.stringify(wiped) }
              }
              yield* ask(context, `screen memory ${input.action} ${input.query ?? ""}`.trim())
              if (input.action === "pause" || input.action === "resume") {
                yield* Ref.update(recall, (current) => ({ ...current, paused: input.action === "pause" }))
                return { content: input.action === "pause" ? "paused" : "resumed" }
              }
              if (!config.screenMemory.enabled)
                return yield* new ToolFailure({ message: "Screen memory is off. Set experimental.laptop.screen_memory.enabled to turn it on." })
              const db = yield* memoryDb
              if (input.action === "capture") return { content: yield* captureNow.pipe(Effect.mapError(failure)) }
              if (input.action === "forget") return { content: `forgot ${LaptopRecall.forget(db, input.minutes ?? 10)} entries` }
              const encryptionKey = LaptopRecall.loadOrCreateKey()
              const found =
                input.action === "recent"
                  ? LaptopRecall.recent(db, input.minutes ?? 30, input.limit, Date.now(), encryptionKey)
                  : LaptopRecall.search(db, input.query ?? "", { sinceMinutes: input.minutes, kind: input.kind, limit: input.limit, encryptionKey })
              return { content: found.map(LaptopRecall.describe).join("\n").slice(0, 6000) || "nothing found" }
            }),
        })

        editor.add({
          name: "voice",
          description:
            "Local voice: listen to the microphone for a spoken command (push-to-talk), speak a sentence aloud, or start a wake-word loop that turns what you say into prompts and speaks short confirmations.",
          input: VoiceInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_voice", input)
              if (input.action === "status") return { content: JSON.stringify(yield* voice.status()) }
              yield* ask(context, `voice ${input.action} ${input.text?.slice(0, 80) ?? ""}`.trim())
              if (input.action === "stop") {
                yield* voice.stop()
                return { content: "stopped" }
              }
              if (input.action === "start") {
                yield* voice.start(context.sessionID)
                return { content: JSON.stringify(yield* voice.status()) }
              }
              if (input.action === "speak") {
                const engine = yield* LaptopVoice.say(settings().voice, input.text ?? "").pipe(Effect.mapError(failure))
                return { content: `spoke with ${engine}` }
              }
              return { content: (yield* LaptopVoice.listen(settings().voice, input.seconds ?? 6).pipe(Effect.mapError(failure))) || "(nothing heard)" }
            }),
        })

        editor.add({
          name: "demo",
          description:
            "Watch me once: record a task the person does by hand (browser clicks and typing, desktop toggles and text), then save it as a skill whose typed values are {{parameters}} you can change next time. Passwords are never recorded.",
          input: DemoInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_demo", input)
              if (input.action !== "status") yield* ask(context, `demonstration ${input.action} ${input.name ?? ""}`.trim())
              return { content: yield* demoAct(context.sessionID, input).pipe(Effect.mapError(failure)) }
            }),
        })

        editor.add({
          name: "handoff",
          description:
            "Hand a long task to your personal server when you close the laptop lid: arm it with a task, a command and the files it needs; closing the lid ships it over SSH, opening the lid brings the results back. Needs experimental.laptop.handoff.",
          input: HandoffInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_handoff", input)
              const target = handoffSettings()
              if (input.action === "status")
                return {
                  content: JSON.stringify({
                    configured: target !== undefined,
                    armed: (yield* Ref.get(armed))?.task ?? null,
                    lidClosed: yield* LaptopHandoff.lidClosed(),
                    jobs: (yield* LaptopHandoff.jobs()).map((job) => ({ id: job.id, state: job.state, exit: job.exit })),
                  }),
                }
              if (input.action === "disarm") {
                yield* Ref.set(armed, undefined)
                return { content: "disarmed" }
              }
              if (input.action === "collect") {
                yield* ask(context, "check the server for finished jobs")
                yield* collectFinished
                return { content: JSON.stringify((yield* LaptopHandoff.jobs()).map((job) => ({ id: job.id, state: job.state, exit: job.exit }))) }
              }
              if (!target) return yield* new ToolFailure({ message: "No handoff server. Set experimental.laptop.handoff.host." })
              if (!input.task || !input.command) return yield* new ToolFailure({ message: `${input.action} needs a task and a command` })
              for (const p of input.paths ?? []) {
                if (LaptopSecrets.isCredentialPath(p)) {
                  return yield* new ToolFailure({ message: `Refused: handoff path "${p}" is a credential file or directory (G8)` })
                }
                yield* enforceAllowlist(context, "folder", p)
              }
              yield* confirm(context, [{ tool: "laptop_handoff", input }])
              yield* ask(context, `handoff ${input.action} to ${target.host}: ${input.command.slice(0, 120)}`)
              const spec = { sessionID: context.sessionID, task: input.task, command: input.command, paths: input.paths ?? [], ...(input.workspace ? { workspace: true } : {}) }
              if (input.action === "arm") {
                yield* Ref.set(armed, spec)
                return { content: `armed: closing the lid will run this on ${target.host}` }
              }
              const job = yield* LaptopHandoff.push({ host: target.host, directory: target.directory, ...spec }).pipe(Effect.mapError(failure))
              return { content: `pushed ${job.id} to ${target.host}:${job.remoteDir}` }
            }),
        })

        editor.add({
          name: "macro",
          description:
            "Saves this session's successful actions as a named macro, lists macros, or replays one with zero model calls.",
          input: MacroInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_macro", input)
              if (input.action === "list")
                return {
                  content:
                    (yield* LaptopMacro.list().pipe(
                      Effect.provideService(FSUtil.Service, fsutil),
                      Effect.mapError(failure),
                    )).join("\n") || "no macros",
                }
              if (!input.name) return yield* new ToolFailure({ message: "Name the macro" })
              if (input.action === "publish") {
                const macro = yield* LaptopMacro.load(input.name).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.mapError(failure))
                if (!macro) return yield* new ToolFailure({ message: `No macro named ${input.name}` })
                const draft = LaptopSkills.publishDraft(macro)
                if (!draft.ok) return yield* new ToolFailure({ message: draft.error })
                return { content: `draft skill ${draft.record.name} written to ${draft.record.skillFile}; it is used only after admit` }
              }
              if (input.action === "distill") {
                const sources = yield* Effect.forEach(input.from ?? [], (name) =>
                  LaptopMacro.load(name).pipe(
                    Effect.provideService(FSUtil.Service, fsutil),
                    Effect.mapError(failure),
                    Effect.flatMap((macro) => (macro ? Effect.succeed(macro) : Effect.fail(new ToolFailure({ message: `No macro named ${name}` })))),
                  ),
                )
                const made = LaptopSkills.distillFromTraces({ name: input.name, traces: sources.map((macro) => macro.steps.map((step) => ({ ...step, ok: true }))) })
                if (!made.ok || !made.macro) return yield* new ToolFailure({ message: made.reason })
                const secrets = [...new Set(sources.flatMap((macro) => macro.secrets ?? []))]
                yield* LaptopMacro.save({ ...made.macro, params: { ...sources[0]?.params, ...made.macro.params }, ...(secrets.length > 0 ? { secrets } : {}) }).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.mapError(failure))
                return { content: `${made.reason}. Saved as macro ${input.name}; parameters and their first values: ${JSON.stringify(made.macro.params)}. Run it once before admit.` }
              }
              if (input.action === "admit") {
                const kept = yield* LaptopMacro.load(input.name).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.mapError(failure))
                const runs = (kept?.stats?.successes ?? 0) + (kept?.stats?.failures ?? 0)
                if (kept?.stats && runs > 0) {
                  // By hand each step is one model call; a replay needs none, but it must not fail more often.
                  const verdict = LaptopSkills.evaluateDistilledSkill({
                    baseline: { passRate: 1, avgSteps: kept.steps.length, avgModelCalls: kept.steps.length },
                    withSkill: { passRate: kept.stats.successes / runs, avgSteps: kept.steps.length, avgModelCalls: 0 },
                  })
                  if (!verdict.adopt) return yield* new ToolFailure({ message: `Not made a skill: it failed in ${kept.stats.failures} of ${runs} runs. Save a working version under a new name first.` })
                }
                yield* ask(context, `make the macro ${input.name} a skill that every session can load`)
                const admitted = LaptopSkills.admitDraft(input.name)
                if (!admitted.ok) return yield* new ToolFailure({ message: admitted.error })
                // The user's own skill folder, which every session already reads and watches.
                const target = path.join(Global.Path.config, "skills", `laptop-${path.basename(path.dirname(admitted.skillFile))}`, "SKILL.md")
                yield* Effect.promise(async () => Bun.write(target, Bun.file(admitted.skillFile)))
                return { content: `admitted as ${target}` }
              }
              if (input.action === "save") {
                const trace = (yield* Ref.get(traces)).get(context.sessionID) ?? []
                const macro = LaptopMacro.compile(input.name, trace)
                const file = yield* LaptopMacro.save(macro).pipe(
                  Effect.provideService(FSUtil.Service, fsutil),
                  Effect.mapError(failure),
                )
                return { content: `saved ${macro.steps.length} steps to ${file}` }
              }
              const macro = yield* LaptopMacro.load(input.name).pipe(
                Effect.provideService(FSUtil.Service, fsutil),
                Effect.mapError(failure),
              )
              if (!macro) return yield* new ToolFailure({ message: `No macro named ${input.name}` })
              yield* confirm(context, macro.steps)
              const keepRecord = (ran: LaptopMacro.Macro) =>
                LaptopMacro.save({ ...macro, ...(ran.status ? { status: ran.status } : {}), ...(ran.stats ? { stats: ran.stats } : {}) }).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.ignore)
              yield* ask(context, `replay macro ${input.name} (${macro.steps.length} steps)`)
              const results = yield* LaptopMacro.replayWithHeal<LaptopVision.VisionError | LaptopCdp.CdpError | LaptopRefs.StaleRef>(
                { ...macro, steps: macro.steps.map((step) => ({ ...step, ...normalizeToolCall(step.tool, step.input) })) },
                {
                  shell: (step) =>
                    sandboxFor(context.sessionID, [], [], true).pipe(
                      Effect.flatMap((sandbox) => {
                        const argv = [...(sandbox ? [...sandbox.argv, "--"] : []), "sh", "-c", String((step as { command?: string }).command ?? "")]
                        return LaptopVision.exec(argv[0]!, argv.slice(1))
                      }),
                    ),
                  laptop_browser: (step) => browserAct(context.sessionID, step as typeof BrowserInput.Type),
                  laptop_desktop: (step) => desktopAct(context.sessionID, step as typeof DesktopInput.Type),
                  laptop_input: (step) => inputAct(context.sessionID, step as typeof InputInput.Type),
                  laptop_system: (step) => systemAct(context.sessionID, step as typeof SystemInput.Type),
                },
                { values: input.params ?? {} },
              ).pipe(
                Effect.tap((report) => keepRecord(report.updatedMacro)),
                Effect.tapError((error) => keepRecord(error.updatedMacro)),
                Effect.mapError((error) => new ToolFailure({ message: `Step ${error.step + 1}: ${error.message}` })),
              )
              return { content: `replayed ${results.outputs.length} steps with no model calls` }
            }),
        })

        editor.add({
          name: "memory",
          description: "Personal memory that persists across restarts: remember, recall or forget a note.",
          input: MemoryInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_memory", input)
              const which = input.file ?? "memory"
              const value = input.action === "remember" ? input.value : undefined
              const notes = input.app
                ? input.action === "recall"
                  ? yield* LaptopMemory.recallApp(input.app)
                  : yield* LaptopMemory.rememberApp(input.app, input.key ?? "", value)
                : input.action === "recall"
                  ? yield* LaptopMemory.recall(which)
                  : yield* LaptopMemory.remember(which, input.key ?? "", value)
              const shown = input.key ? { [input.key]: notes[input.key] } : notes
              return { content: JSON.stringify(shown) }
            }).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.mapError(failure)),
        })

        editor.add({
          name: "trigger",
          description:
            "Runs the always-on daemon: triggers check a shell command on an interval and wake this session only when the check prints something.",
          input: TriggerInput,
          options,
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* gate(context, "laptop_trigger", input)
              if (input.action === "start") {
                const built = (input.triggers ?? []).map(toTrigger)
                const bad = built.find((item) => "error" in item)
                if (bad && "error" in bad) return yield* new ToolFailure({ message: bad.error })
                yield* ask(context, `start ${built.length} triggers: ${(input.triggers ?? []).map((item) => item.id).join(", ")}`)
                yield* daemon.start(
                  context.sessionID,
                  built.flatMap((item) => ("trigger" in item ? [item.trigger] : [])),
                )
              }
              if (input.action === "at_login") {
                const unit = LaptopHandoff.userServiceUnit({ ...(LaptopVision.which("opencode") ? { execStart: `${LaptopVision.which("opencode")} service start` } : {}), unitName: "opencode.service" })
                return { content: `Nothing was changed. The person can start OpenCode at login by saving this as ${unit.installPath}:\n\n${unit.content}\nand then running:\n${unit.installCommands.join("\n")}` }
              }
              if (input.action === "health") {
                const ws = yield* workspaceFor(context.sessionID).pipe(Effect.mapError(failure))
                const wsStatus = ws ? yield* ws.status() : undefined
                const plan = (yield* Ref.get(plans)).get(context.sessionID)
                const budgetState = (yield* Ref.get(budgets)).get(context.sessionID)
                const budgetVerdict = budgetState ? LaptopTriggers.evaluateBudget(budgetState) : undefined
                const inhibitors = yield* LaptopHandoff.listInhibitors()
                const activeInhibitor = inhibitors.find((entry) => entry.who === "opencode-laptop")
                const report = yield* daemon.health({
                  ...(plan
                    ? {
                        activeTask: {
                          taskID: plan.task,
                          step: plan.steps.filter((s) => s.status === "completed" || s.status === "failed").length,
                          startedAt: Date.parse(plan.createdAt) || Date.now(),
                        },
                      }
                    : {}),
                  ...(wsStatus
                    ? {
                        workspace: {
                          id: wsStatus.id,
                          backend: wsStatus.backend,
                          alive: wsStatus.alive,
                          pid: wsStatus.pid,
                        },
                      }
                    : {}),
                  ...(budgetVerdict ? { budget: budgetVerdict } : {}),
                  sleepInhibitor: activeInhibitor ? { active: true, why: activeInhibitor.why } : { active: false },
                })
                return {
                  content: input.format === "text" ? LaptopDaemon.formatHealthReport(report) : JSON.stringify(report),
                }
              }
              if (input.action === "stop") yield* daemon.stop()
              if (input.action === "restart") yield* daemon.restart()
              if (input.action === "tick") yield* daemon.tickAll()
              return { content: JSON.stringify({ ...(yield* daemon.status()), screening: yield* screeningReport }) }
            }),
        })
      })
      .pipe(Effect.orDie)

    // Mode separation (`H5.5.3`): Dev agents never see laptop tools; the laptop agent never sees the orchestration spine.
    const family = new Map<string, { readonly child: boolean; readonly ofLaptop: boolean }>()
    const familyOf = (sessionID: SessionSchema.ID) =>
      Effect.gen(function* () {
        const known = family.get(sessionID)
        if (known) return known
        const session = yield* sessions.get(sessionID)
        const parent = session.parentID ? yield* sessions.get(session.parentID) : undefined
        const found = { child: parent !== undefined, ofLaptop: parent?.agent === AGENT }
        if (family.size >= 500) family.delete(family.keys().next().value!)
        family.set(sessionID, found)
        return found
      }).pipe(Effect.orElseSucceed(() => ({ child: true, ofLaptop: false })))
    const separate = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const names = Object.keys(event.tools).filter((name) => name.startsWith(event.agent === AGENT ? "orchestration_" : "laptop_"))
        if (names.length === 0) return
        const { child, ofLaptop } = event.agent === AGENT ? { child: false, ofLaptop: false } : yield* familyOf(event.sessionID)
        const keeps = (name: string) => name === "laptop_memory" || (event.agent !== AGENT && (child ? event.agent === GOAL_VERIFIER && ofLaptop && name in LOOKS : SHARED.has(name)))
        names.filter((name) => !keeps(name)).forEach((name) => {
          delete event.tools[name]
        })
      })
    yield* ctx.session.hook("context", separate)
    yield* ctx.session.hook("compaction", separate)
    yield* ctx.session.hook("generate", separate)

    // Personal memory (feature #10): preferences and remembered facts open every Session of every agent, after the fixed prompt.
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!enabled()) return
        const boot = yield* LaptopMemory.bootContext().pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.orElseSucceed(() => ""))
        if (boot) PromptAssembler.system(event, "memory", boot)
      }),
    )

    // An order to find or open something: told what does it in one step, and held to it until a window was seen.
    yield* ctx.session.hook("prompt", (event) =>
      Effect.sync(() => {
        const text = event.prompt.text.trim()
        if (OrchestrationSkills.errand(text) === "open") return void openings.set(event.sessionID, { request: text, tried: false, seen: false, nudged: false })
        // "The second one" answers a question about an order that still stands.
        const open = openings.get(event.sessionID)
        if (open && (open.seen || text.split(/\s+/).length > 12 || OrchestrationSkills.makes(text))) openings.delete(event.sessionID)
        if (openings.size > 500) openings.delete(openings.keys().next().value!)
      }),
    )
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!enabled() || !("laptop_open" in event.tools)) return
        if (event.agent === AGENT && !("shell" in event.tools) && "execute" in event.tools)
          PromptAssembler.system(event, "kernel", 'Shell commands run inside `execute`: `return await tools.shell({ command: "..." })`. Put commands that do not depend on each other into one script.')
        const asked = (yield* sessions.messages({ sessionID: event.sessionID, order: "desc", type: "user", limit: 1 }).pipe(Effect.orElseSucceed(() => [])))[0]
        const errand = asked?.type === "user" ? OrchestrationSkills.errand(asked.text) : undefined
        if (!errand) return
        PromptAssembler.turn(
          event,
          `The person wants something on this computer ${errand === "open" ? "opened" : "found"}. laptop_find finds projects by kind (frontend-only, full-stack, backend), files and folders in one call, instead of listing folders in the shell.${errand === "open" ? " laptop_open opens it. It is done when laptop_open says a window was seen; naming the path is not enough." : ""} Read rough wording for its likely meaning. If several fit equally well, ask once with the question tool, with what you found as the options${errand === "open" ? ", and open the one they pick" : ""}. No skill, plan, test or report is needed; answer in a few lines.`,
        )
      }),
    )
    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        const open = openings.get(event.sessionID)
        if (!enabled() || !open || open.seen || open.nudged || LaptopPanic.engaged() || event.background.length > 0) return
        const last = (yield* sessions.messages({ sessionID: event.sessionID, order: "desc", type: "assistant", limit: 1 }))[0]
        const said = last?.type === "assistant" ? last.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim() : ""
        if (said.endsWith("?")) return
        openings.set(event.sessionID, { ...open, nudged: true })
        yield* ctx.session.synthetic({
          sessionID: event.sessionID,
          text: open.tried
            ? `Checked by the harness: you were asked "${open.request}", and no window was seen for it. If another way can open it, take it now with laptop_open (another app, or the folder instead of the file). Otherwise tell the person in one line that it is not open and why.`
            : `Checked by the harness: you were asked "${open.request}", and nothing was opened. Saying where it is does not open it. Open it now with laptop_open; if that is impossible, tell the person in one line that it is not open and why.`,
          description: open.tried ? "No window was seen; trying another way" : "Nothing was opened yet; going on",
          metadata: { source: "laptop-open" },
        })
      }).pipe(Effect.ignore),
    )

    // The plan outlives compaction and restarts on disk; without it in view a long job loses its place.
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (event.agent !== AGENT || !enabled()) return
        const notes = LaptopMemory.readWorkingNotes(event.sessionID).split("\n").filter((line) => line.startsWith("- ")).slice(-20)
        if (notes.length > 0) PromptAssembler.turn(event, `Your notes of this session:\n${notes.join("\n")}`)
        const plan = yield* planFor(event.sessionID)
        if (plan && !LaptopPlan.isDone(plan)) PromptAssembler.turn(event, `Your saved plan. Go on from the first open step; do not redo finished ones.\n${LaptopPlan.format(plan)}`)
      }),
    )
    // A turn that ends with open steps goes on by itself, as long as each round finished another step.
    const nudged = yield* Ref.make<ReadonlyMap<string, number>>(new Map())
    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (!enabled() || LaptopPanic.engaged() || !(yield* Ref.get(touched)).has(event.sessionID)) return
        const plan = yield* planFor(event.sessionID)
        if (!plan || LaptopPlan.isDone(plan) || plan.steps.some((step) => step.status === "failed")) return
        const done = LaptopPlan.completedCount(plan)
        if (done === 0 || (yield* Ref.get(nudged)).get(event.sessionID) === done) return
        if (LaptopTriggers.evaluateBudget(yield* budgetFor(event.sessionID)).stopped) return
        yield* Ref.update(nudged, (map) => new Map([...map, [event.sessionID, done]]))
        yield* ctx.session.synthetic({
          sessionID: event.sessionID,
          text: "Your plan still has open steps. Go on with the next one. If you wait for the person, say what you need and stop.",
          description: `Going on with the plan (${done} of ${plan.steps.length} done)`,
          metadata: { source: "laptop-plan" },
        })
      }).pipe(Effect.ignore),
    )

    // Generic tools (shell, edit, read, web) obey the kill switch, taint firewall (`G6`), and credential-file block (`G8`).
    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.gen(function* () {
        if (event.agent !== AGENT || event.tool.startsWith("laptop_")) return
        if (LaptopPanic.engaged()) return yield* new ToolFailure({ message: LaptopPanic.REFUSAL })
        const fields = (event.input ?? {}) as Record<string, unknown>
        if (event.tool === "shell" && typeof fields.command === "string") {
          const secretPath = LaptopSecrets.credentialPathInShell(fields.command)
          if (secretPath) {
            return yield* new ToolFailure({
              message: `Refused: shell command references credential path "${secretPath}" (G8)`,
            })
          }
        }
        for (const key of ["path", "filePath", "file_path", "file"]) {
          if (typeof fields[key] === "string" && LaptopSecrets.isCredentialPath(fields[key] as string)) {
            return yield* new ToolFailure({
              message: `Refused: reading or modifying credential path "${fields[key]}" is forbidden (G8)`,
            })
          }
        }
        if ((yield* Ref.get(tainted)).has(event.sessionID) && OrchestrationGuard.HIGH_IMPACT_TOOLS.has(event.tool)) {
          const markers = (yield* Ref.get(taintReasons)).get(event.sessionID) ?? []
          return yield* new ToolFailure({
            message: `${event.tool} is blocked: this session read content that looked like a prompt injection${markers.length > 0 ? ` (${markers.join(", ")})` : ""}.`,
          })
        }
      }),
    )

    // A risky action is a human decision: a broad allow becomes a question again.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action !== RISK_ACTION || event.effect !== "allow") return
        const decision = DeviceRules.evaluate({ action: event.action, resources: event.resources })
        if (!decision) return
        event.effect = decision.effect
        event.message = decision.reason
      }),
    )

    // Kill switch (`H5.5.1`): when the sentinel appears, stop the daemon, close browsers and interrupt every laptop Session.
    yield* LaptopPanic.watch(() =>
      Effect.gen(function* () {
        if (!enabled()) return
        yield* announceControl(undefined)
        yield* daemon.stop()
        for (const handle of broker.list()) broker.revokeTask(handle.taskID)
        LaptopVision.clearCaches()
        yield* Effect.forEach([...(yield* Ref.get(virtuals)).keys()], closeVirtual, { discard: true })
        const open = [...(yield* Ref.get(browsers)).values()]
        yield* Effect.forEach(open, (entry) => Scope.close(entry.scope, Exit.void), { discard: true })
        yield* Ref.set(browsers, new Map())
        yield* Effect.forEach([...(yield* Ref.get(touched))], (id) => sessions.interrupt(id as never).pipe(Effect.ignore), {
          discard: true,
        })
      }),
    ).pipe(Effect.forkScoped)

    // Shell calls the laptop agent has in flight per Session; their commands run under bubblewrap (`G1`).
    const laptopShells = yield* Ref.make<ReadonlyMap<string, number>>(new Map())
    const countShell = (sessionID: string, delta: number) =>
      Ref.update(laptopShells, (map) => new Map([...map, [sessionID, Math.max(0, (map.get(sessionID) ?? 0) + delta)]]))
    yield* ctx.tool.hook("execute.before", (event) =>
      event.agent === AGENT && event.tool === "shell" ? countShell(event.sessionID, 1) : Effect.void,
    )
    yield* ctx.shell.hook("create.before", (event) =>
      Effect.gen(function* () {
        if (!event.sessionID || ((yield* Ref.get(laptopShells)).get(event.sessionID) ?? 0) === 0) return
        const dir = path.join(LaptopMacro.home(), "sandbox", event.sessionID.replace(/[^\w.-]+/g, "_"), "bin")
        const built = yield* Effect.result(sandboxFor(event.sessionID, [], [], true))
        // This hook cannot fail the call, so an unsandboxable command gets a shell that refuses it with the reason.
        if (built._tag === "Failure") {
          event.shell = LaptopSandbox.refusingShell(dir, path.basename(event.shell), built.failure.message)
          return
        }
        const sandbox = built.success
        if (!sandbox) {
          event.env[LaptopVision.AGENT_MARKER] = String(process.pid)
          return
        }
        const reachable = [...sandbox.policy.readWrite, ...sandbox.policy.readOnly]
        if (!LaptopSandbox.within(event.cwd, reachable)) event.cwd = sandbox.policy.readWrite[0] ?? event.cwd
        const clean = LaptopVirtual.scrubEnv(event.env)
        for (const key of Object.keys(event.env)) if (!(key in clean)) delete event.env[key]
        event.env[LaptopVision.AGENT_MARKER] = String(process.pid)
        event.env.LAPTOP_WORKSPACE = sandbox.policy.readWrite[0] ?? ""
        event.shell = LaptopSandbox.shellWrapper({
          dir,
          shell: event.shell,
          bwrap: sandbox.argv[0]!,
          args: sandbox.argv.slice(1),
        })
      }),
    )

    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (event.agent !== AGENT) return
        if (event.tool === "shell") yield* countShell(event.sessionID, -1)
        const begun = (yield* Ref.get(pendingEffects)).get(event.id) ?? []
        if (begun.length > 0) {
          yield* Ref.update(pendingEffects, (map) => new Map([...map].filter((entry) => entry[0] !== event.id)))
          const outcome = event.status === "completed" ? "done" : "failed"
          yield* Effect.forEach(
            begun,
            (key) =>
              Effect.try(() => LaptopCheckpoint.endEffect(event.sessionID, key, outcome)).pipe(
                Effect.tapError((error) => Effect.logWarning("laptop side-effect result not recorded", { key, error: String(error) })),
                Effect.ignore,
              ),
            { discard: true },
          )
        }
        let detectedInjection: LaptopRisk.TaintScan | undefined
        if (event.status === "completed") {
          const scan = LaptopRisk.scanUntrusted(JSON.stringify(event.result))
          if (scan.tainted) {
            detectedInjection = scan
            yield* Ref.update(tainted, (set) => new Set([...set, event.sessionID]))
            yield* Ref.update(
              taintReasons,
              (map) => new Map([...map, [event.sessionID, [...new Set([...(map.get(event.sessionID) ?? []), ...scan.markers])]]]),
            )
          }
        }
        // A ref only means something inside this Session's snapshot, so a recorded step keeps the element's role and name.
        const given = event.input as { ref?: string } | undefined
        const known = given?.ref ? LaptopRefs.lookup(yield* tableFor(event.sessionID), given.ref) : undefined
        const input = known ? { ...given, ref: undefined, app: known.app, role: known.role, name: known.name } : event.input
        const entry: LaptopMacro.TraceEntry = { tool: event.tool, input, ok: event.status === "completed" }
        yield* Ref.update(
          traces,
          (map) => new Map([...map, [event.sessionID, [...(map.get(event.sessionID) ?? []), entry]]]),
        )
        // Update per-session budget ledger (`F4`) and write redacted tamper-evident JSONL audit entry (`F9`, `G12`).
        if (!isReadOnlyHealthCheck(event.tool, event.input)) {
          const currentBudget = yield* budgetFor(event.sessionID)
          const nextBudget = LaptopTriggers.recordBudgetUsage(currentBudget, {
            steps: 1,
            passed: event.status === "completed",
          })
          yield* Ref.update(budgets, (map) => new Map([...map, [event.sessionID, nextBudget]]))
        }
        const stepNumber = yield* Ref.modify(stepCounts, (map) => {
          const next = (map.get(event.sessionID) ?? LaptopCheckpoint.read(event.sessionID)?.stepCount ?? 0) + 1
          return [next, new Map([...map, [event.sessionID, next]])] as const
        })
        const usage = (yield* Ref.get(budgets)).get(event.sessionID)?.usage
        yield* persist(event.sessionID, (checkpoint) => ({ ...checkpoint, stepCount: stepNumber, ...(usage ? { budget: usage } : {}) }))
        const ws = (yield* Ref.get(virtuals)).get(event.sessionID)?.workspace
        const plan = yield* planFor(event.sessionID)
        const actionName = typeof (event.input as { action?: unknown } | undefined)?.action === "string"
          ? String((event.input as { action?: string }).action)
          : undefined
        yield* LaptopAudit.append({
          at: new Date().toISOString(),
          sessionID: event.sessionID,
          taskID: plan?.task ?? event.sessionID,
          stepID: `step-${stepNumber}`,
          ...(ws ? { workspaceID: ws.id } : {}),
          tool: event.tool,
          ...(actionName ? { action: actionName } : {}),
          ...(detectedInjection ? { observed: `Untrusted injection flagged: ${detectedInjection.markers.join(", ")}` } : {}),
          passed: event.status === "completed" && !detectedInjection,
          durationMs: 0,
          ...(detectedInjection
            ? { failureClass: "injection_blocked" as const }
            : event.status !== "completed"
              ? { failureClass: "error" as const }
              : {}),
        }).pipe(Effect.ignore)
      }),
    )
  }),
}
