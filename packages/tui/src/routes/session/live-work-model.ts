import type { SessionMessageInfo } from "@opencode/client"
import type { AgentRole } from "../../ui/visual-language"
import { firstToolArgument } from "../../feature-plugins/system/floor"

/**
 * Pure models for live session view additions (`U6`):
 * - Inline subagent chips
 * - Live tool rows (running elapsed vs collapsed result size)
 * - Slim step strip (steps, tokens, cost for current turn)
 * - Factual end-of-run receipt (files changed, tests observed in tool output, spend)
 */

export type ChipState = "working" | "waiting" | "finished" | "passed" | "failed" | "stopped"

export interface SubagentChipState {
  readonly callID: string
  readonly childSessionID: string
  readonly role: AgentRole
  readonly name: string
  readonly state: ChipState
  readonly activeTool?: string
}

export interface ToolPartLike {
  readonly id: string
  readonly name: string
  readonly state:
    | { readonly status: "streaming"; readonly input: string }
    | { readonly status: "running"; readonly input: Record<string, unknown>; readonly metadata?: Record<string, unknown> }
    | {
        readonly status: "completed"
        readonly input: Record<string, unknown>
        readonly content: readonly { readonly type: string; readonly text?: string }[]
        readonly metadata?: Record<string, unknown>
      }
    | {
        readonly status: "error"
        readonly input: Record<string, unknown>
        readonly error: { readonly message: string }
        readonly metadata?: Record<string, unknown>
      }
}

export interface StepStripSummary {
  readonly steps: number
  /** New input across the turn's steps, cache writes included. */
  readonly input: number
  /** Output, reasoning included. */
  readonly output: number
  /** Input read back from the provider's cache: each step re-reads the history, so this grows with every step. */
  readonly cached: number
  readonly cost: number
  /** A step ran on a model with no known price, so `cost` leaves part of the turn out. */
  readonly unpriced: boolean
}

export interface RunReceiptSummary {
  readonly fileCount: number
  readonly files: readonly string[]
  readonly testResult?: string
  readonly spend: number
}

const SUBAGENT_TOOLS = new Set(["subagent", "task", "invoke_subagent", "orchestration_run"])
const FILE_MUTATION_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "file_edit"])

function inferChipRole(name: string): AgentRole {
  const lower = name.toLowerCase()
  if (lower.includes("verifier") || lower.includes("judge") || lower.includes("review")) return "judge"
  if (lower.includes("scout") || lower.includes("explore") || lower.includes("research")) return "scout"
  if (lower.includes("lead")) return "lead"
  return "builder"
}

export function extractSubagentChips(
  messages: readonly SessionMessageInfo[],
  lookupChild?: (childSessionID: string) => {
    readonly status?: "running" | "idle"
    readonly activeTool?: string
    readonly blocked?: boolean
    /** How its last run ended; the tool call itself succeeds as soon as the subagent starts. */
    readonly outcome?: "succeeded" | "failed" | "interrupted"
  },
): SubagentChipState[] {
  const chips: SubagentChipState[] = []
  const seen = new Set<string>()
  for (const message of messages) {
    if (message.type !== "assistant") continue
    for (const part of message.content) {
      if (part.type !== "tool") continue
      const normalized = part.name.toLowerCase()
      if (!SUBAGENT_TOOLS.has(normalized)) continue
      if (part.state.status === "streaming") continue
      const meta = part.state.metadata ?? {}
      const childSessionID =
        typeof meta.sessionID === "string"
          ? meta.sessionID
          : typeof meta.childSessionID === "string"
            ? meta.childSessionID
            : undefined
      if (!childSessionID || seen.has(childSessionID)) continue
      seen.add(childSessionID)
      const input = part.state.input
      const rawName =
        (typeof input.description === "string" && input.description.trim()) ||
        (typeof input.role === "string" && input.role.trim()) ||
        (typeof input.subagent_type === "string" && input.subagent_type.trim()) ||
        (typeof meta.title === "string" && meta.title.trim()) ||
        part.name
      const live = lookupChild?.(childSessionID)
      const state: ChipState = live?.blocked
        ? "waiting"
        : part.state.status === "running" || live?.status === "running"
          ? "working"
          : part.state.status === "error" || live?.outcome === "failed"
            ? "failed"
            : live?.outcome === "interrupted"
              ? "stopped"
              : normalized === "orchestration_run"
                ? "passed"
                : "finished"
      chips.push({
        callID: part.id,
        childSessionID,
        role: inferChipRole(rawName),
        name: rawName.slice(0, 60),
        state,
        ...(live?.activeTool ? { activeTool: live.activeTool } : {}),
      })
    }
  }
  return chips
}

export function formatByteSize(bytes: number): string {
  const safe = Math.max(0, Math.round(bytes))
  if (safe < 1_024) return `${safe}B`
  if (safe < 1_024 * 1_024) return `${(safe / 1_024).toFixed(1)}KB`
  return `${(safe / (1_024 * 1_024)).toFixed(1)}MB`
}

export function formatToolRowText(part: ToolPartLike, elapsedSeconds?: number): string {
  if (part.state.status === "streaming") {
    const secs = elapsedSeconds !== undefined ? ` · ${Math.max(0, Math.floor(elapsedSeconds))}s` : ""
    return `${part.name}${secs}`
  }
  const arg = firstToolArgument(part.state.input)
  const head = arg ? `${part.name} ${arg}` : part.name
  if (part.state.status === "running") {
    const secs = Math.max(0, Math.floor(elapsedSeconds ?? 0))
    return `${head} · ${secs}s`
  }
  if (part.state.status === "error") {
    return `${head} · error`
  }
  const size = part.state.content.reduce((sum, item) => {
    if (item.type === "text" && typeof item.text === "string") return sum + Buffer.byteLength(item.text, "utf8")
    return sum
  }, 0)
  return `${head} · ${formatByteSize(size)}`
}

function currentTurnMessages(messages: readonly SessionMessageInfo[]): readonly SessionMessageInfo[] {
  const lastUser = messages.findLastIndex((msg) => msg.type === "user")
  return lastUser === -1 ? messages : messages.slice(lastUser + 1)
}

export function computeStepStrip(messages: readonly SessionMessageInfo[]): StepStripSummary {
  const turn = currentTurnMessages(messages)
  let steps = 0
  let input = 0
  let output = 0
  let cached = 0
  let cost = 0
  let unpriced = false
  for (const msg of turn) {
    if (msg.type !== "assistant") continue
    steps += 1
    if (msg.unpriced) unpriced = true
    const t = msg.tokens
    if (t) {
      input += (t.input ?? 0) + (t.cache?.write ?? 0)
      output += (t.output ?? 0) + (t.reasoning ?? 0)
      cached += t.cache?.read ?? 0
    }
    if (typeof msg.cost === "number" && Number.isFinite(msg.cost)) cost += msg.cost
  }
  return { steps, input, output, cached, cost, unpriced }
}

export function formatCompactTokens(tokens: number): string {
  if (tokens < 1_000) return `${tokens}`
  if (tokens < 1_000_000) return `${(tokens / 1_000).toFixed(1)}k`
  return `${(tokens / 1_000_000).toFixed(2)}M`
}

function extractTestSummary(output: string): string | undefined {
  const bunMatch = /(\d+)\s+pass(?:\s*\n\s*(\d+)\s+fail)?/i.exec(output)
  if (bunMatch) {
    const passed = Number(bunMatch[1])
    const failed = bunMatch[2] ? Number(bunMatch[2]) : 0
    return failed > 0 ? `${passed} pass, ${failed} fail` : `${passed} pass, 0 fail`
  }
  const pytestMatch = /(\d+)\s+passed(?:,\s*(\d+)\s+failed)?/i.exec(output)
  if (pytestMatch) {
    const passed = Number(pytestMatch[1])
    const failed = pytestMatch[2] ? Number(pytestMatch[2]) : 0
    return failed > 0 ? `${passed} passed, ${failed} failed` : `${passed} passed`
  }
  return undefined
}

/**
 * Builds a strictly factual end-of-run receipt from the current turn's completed tool calls and assistant spend.
 * Never invents file counts or test results that do not appear in the data.
 */
export function computeRunReceipt(messages: readonly SessionMessageInfo[]): RunReceiptSummary | undefined {
  const turn = currentTurnMessages(messages)
  const files = new Set<string>()
  let testResult: string | undefined
  let spend = 0

  for (const msg of turn) {
    if (msg.type !== "assistant") continue
    if (typeof msg.cost === "number" && Number.isFinite(msg.cost)) spend += msg.cost
    for (const part of msg.content) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      const tool = part.name.toLowerCase()
      const input = part.state.input
      if (FILE_MUTATION_TOOLS.has(tool)) {
        for (const key of ["filePath", "path", "file", "target"]) {
          const val = input[key]
          if (typeof val === "string" && val.trim()) files.add(val.trim())
        }
        if (Array.isArray(input.files)) {
          for (const item of input.files) {
            if (typeof item === "string" && item.trim()) files.add(item.trim())
          }
        }
      }
      if (tool === "shell" || tool === "bash" || tool.includes("test")) {
        const command = typeof input.command === "string" ? input.command.toLowerCase() : ""
        if (command.includes("test") || command.includes("vitest") || command.includes("pytest") || tool.includes("test")) {
          const text = part.state.content
            .flatMap((c) => (c.type === "text" && typeof c.text === "string" ? [c.text] : []))
            .join("\n")
          const summary = extractTestSummary(text)
          if (summary) testResult = summary
        }
      }
    }
  }

  const allFiles = [...files]
  if (allFiles.length === 0 && !testResult && spend === 0) return undefined
  return {
    fileCount: allFiles.length,
    files: allFiles.slice(0, 5),
    ...(testResult ? { testResult } : {}),
    spend,
  }
}
