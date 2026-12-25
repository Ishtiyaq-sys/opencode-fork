export * as DeviceRules from "./device-rules.js"

import { LaptopRisk } from "../orchestration/laptop/risk.js"

/**
 * Pure device rules for the single policy point (`Y11`, `I5`).
 *
 * MCP tool calls reach `Permission.evaluateInput` through `packages/core/src/tool/mcp.ts` (`McpTool.name(server, tool)`),
 * which uses `effectiveName` in `packages/core/src/tool/runtime.ts`: the permission action is
 * `${normalizedServer}_${normalizedTool}`, where `normalizedName` replaces characters outside `[a-zA-Z0-9_-]` with `_`
 * (for example, Home Assistant's `lock.unlock` on server `home-assistant` arrives as `home-assistant_lock_unlock`, with
 * `resources` equal to `["*"]` or `["def:<sha256-prefix>"]` when `mcp_pin` is enabled).
 */

export type DeviceClass = "laptop" | "physical" | "irreversible"

export interface Input {
  readonly action: string
  readonly resources: ReadonlyArray<string>
}

export interface Decision {
  readonly effect: "ask"
  readonly reason: string
}

interface RuleEntry {
  readonly class: Exclude<DeviceClass, "laptop">
  readonly detail: string
  readonly pattern: RegExp
}

const PHYSICAL_RULES: ReadonlyArray<RuleEntry> = [
  { class: "physical", detail: "unlocks something real", pattern: /\bunlock\b/i },
  {
    class: "physical",
    detail: "opens a door, garage, gate or cover",
    pattern:
      /\b(?:open\b(?:\s+\w+){0,6}\s+(?:door|garage|gate|cover)|(?:door|garage|gate|cover)\b(?:\s+\w+){0,6}\s+open)\b/i,
  },
  { class: "physical", detail: "disarms an alarm", pattern: /\bdisarm\b/i },
  {
    class: "physical",
    detail: "turns on a camera or microphone",
    pattern:
      /\b(?:(?:camera|webcam|microphone|mic)\b(?:\s+\w+){0,6}\s+(?:on|enable|start|unmute|activate|record)|(?:turn on|power on|switch on|enable|start|unmute|activate)\b(?:\s+\w+){0,6}\s+(?:camera|webcam|microphone|mic))\b/i,
  },
  {
    class: "physical",
    detail: "powers on a relay or heater",
    pattern:
      /\b(?:(?:relay|heater)\b(?:\s+\w+){0,6}\s+(?:on|enable|activate|energize)|(?:turn on|power on|switch on|enable|activate|energize)\b(?:\s+\w+){0,6}\s+(?:relay|heater))\b/i,
  },
]

const IRREVERSIBLE_RULES: ReadonlyArray<RuleEntry> = [
  { class: "irreversible", detail: "performs a factory reset", pattern: /\bfactory reset\b/i },
  { class: "irreversible", detail: "wipes data or a device", pattern: /\bwipe\b/i },
  // Only storage and devices: a code formatter or "format as markdown" must not ask.
  { class: "irreversible", detail: "formats storage or a device", pattern: /\b(?:format\b(?:\s+\w+){0,3}\s+(?:disk|drive|device|storage|partition|volume|sd card|usb)|(?:disk|drive|device|storage|partition|volume|sd|usb)\s+format)\b/i },
  { class: "irreversible", detail: "erases data or a device", pattern: /\berase\b/i },
  { class: "irreversible", detail: "deletes all items", pattern: /\bdelete all\b/i },
  { class: "irreversible", detail: "makes a purchase", pattern: /\bpurchase\b/i },
  { class: "irreversible", detail: "sends a payment", pattern: /\b(?:send payment|payment send)\b/i },
]

const DEVICE_RULES: ReadonlyArray<RuleEntry> = [...PHYSICAL_RULES, ...IRREVERSIBLE_RULES]

const NON_DEVICE_ACTIONS: ReadonlySet<string> = new Set([
  "read",
  "edit",
  "external_directory",
  "glob",
  "grep",
  "shell",
  "webfetch",
  "websearch",
  "skill",
  "question",
  "todo",
  "subagent",
])

const LAPTOP_TOOLS: Readonly<Record<string, string>> = {
  desktop: "laptop_desktop",
  browser: "laptop_browser",
  input: "laptop_input",
  handoff: "laptop_handoff",
  system: "laptop_system",
  shell: "laptop_shell",
}

const normalize = (value: string) =>
  value
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

const laptopStep = (action: string, resource: string): LaptopRisk.Step | undefined => {
  const trimmed = resource.trim()
  if (!trimmed) return undefined
  const parts = trimmed.split(/\s+/)
  const tool = action === "laptop" ? LAPTOP_TOOLS[parts[0].toLowerCase()] : action
  if (!tool) return undefined
  const args = action === "laptop" ? parts.slice(1) : parts
  const body = args.join(" ")
  if (tool === "laptop_shell") return { tool, input: { command: body } }
  const sub = args[0]?.toLowerCase()
  const tail = args.slice(1).join(" ")
  if (tool === "laptop_input") {
    if (sub === "hotkey") return { tool, input: { action: "hotkey", keys: args[args.length - 1] ?? "" } }
    return { tool, input: { action: sub }, target: tail || body || undefined }
  }
  if (tool === "laptop_handoff") return { tool, input: { action: sub, command: tail } }
  if (tool === "laptop_system") return { tool, input: { action: sub, state: tail } }
  return { tool, input: { action: sub, name: tail }, target: tail || undefined }
}

/**
 * Classifies a permission check against laptop, physical and irreversible device rules.
 * Returns `{ effect: "ask", reason }` when confirmation is required, or `undefined` when untouched.
 */
export function evaluate(input: Input): Decision | undefined {
  const action = input.action.toLowerCase()
  if (action === "laptop_risk") return { effect: "ask", reason: "device rule: laptop, risky laptop action" }
  if (action === "laptop" || action.startsWith("laptop_")) {
    const risk = input.resources
      .map((resource) => laptopStep(action, resource))
      .filter((step): step is LaptopRisk.Step => step !== undefined)
      .map((step) => LaptopRisk.classify(step))
      .find((entry): entry is LaptopRisk.Risk => entry !== undefined)
    if (risk) return { effect: "ask", reason: `device rule: laptop (${risk.category}), ${risk.reason}` }
  }
  if (NON_DEVICE_ACTIONS.has(action)) return undefined
  const text = [input.action, ...input.resources].map(normalize).filter(Boolean).join(" ")
  const hit = DEVICE_RULES.find((rule) => rule.pattern.test(text))
  if (!hit) return undefined
  return { effect: "ask", reason: `device rule: ${hit.class}, ${hit.detail}` }
}
