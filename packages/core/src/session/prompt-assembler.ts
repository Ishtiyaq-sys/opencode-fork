export * as PromptAssembler from "./prompt-assembler.js"

import { createHash } from "node:crypto"
import { Message, SystemPart } from "@opencode/ai/effect"
import { Orchestration } from "@opencode/schema/orchestration"
import { Token } from "../util/token.js"

/**
 * One place that decides where plugin text lands in a model request, so the cached prefix is the same on every step.
 *
 * The system prompt is ordered by how often its parts change, the steadiest first: text that is byte-identical on every request
 * leads, text that changes with the session's state follows, and anything that changes with the user's last message is not
 * system text at all but a message placed after the history (`turn`). A part's slot, not the order plugins happen to register
 * their hooks in, fixes its position.
 */
export const ORDER = [
  /** The operating rules of a layer such as Keel: constant for the life of the process. */
  "kernel",
  /** How the main agent hands work to orchestration: constant per configuration. */
  "dispatch",
  /** When to look facts up on the web: constant per configuration. */
  "research",
  /** Remembered preferences, facts, lessons, and past run rationales: change when memory changes. */
  "memory",
  /** The rule that settles clashing skills: changes when a skill is loaded or dropped. */
  "skill-protocol",
  /** A skill restored after compaction dropped its text. */
  "skill-restore",
  /** Active mission contract, requirements, and acceptance criteria. */
  "mission",
  /** What a layer rebuilds after compaction; held until the next user message. */
  "digest",
] as const

export type Slot = (typeof ORDER)[number]

const PROVIDER_OVERHEAD_RESERVE = 512
const OBSERVATION_MASK_THRESHOLD_CHARS = 1_200
const ACTIVE_ERROR_PATTERN =
  /\b(error|exception|typeerror|referenceerror|syntaxerror|failed|failure|traceback|panic|stack\s*trace|exit\s+code\s+[1-9]|assertionerror)\b/i

const placed = new WeakMap<object, Slot>()
const added = new WeakSet<object>()

/** Maps a PromptAssembler slot to its logical hierarchical context layer (L0–L4). */
export function layerForSlot(slot: Slot | undefined): Orchestration.ContextLayer {
  if (slot === undefined || slot === "kernel" || slot === "dispatch" || slot === "research") return "L0_protected"
  if (slot === "mission") return "L1_mission"
  if (slot === "skill-protocol" || slot === "skill-restore") return "L2_skills"
  if (slot === "memory") return "L3_knowledge"
  return "L4_working"
}

export function slotOf(part: SystemPart | Message): Slot | undefined {
  return placed.get(part)
}

export function isProtectedSlot(slot: Slot | undefined): boolean {
  const layer = layerForSlot(slot)
  return layer === "L0_protected" || layer === "L1_mission" || layer === "L2_skills"
}

/** Adds system text in its slot: after every part of an earlier slot, before every part of a later one. */
export const system = (event: { system: Array<SystemPart> }, slot: Slot, text: string) => {
  const part = SystemPart.make(text)
  placed.set(part, slot)
  const rank = ORDER.indexOf(slot)
  const after = event.system.findIndex((item) => {
    const other = placed.get(item)
    return other !== undefined && ORDER.indexOf(other) > rank
  })
  event.system.splice(after === -1 ? event.system.length : after, 0, part)
}

/**
 * Adds text that belongs to the user's last message only (a lookup result for it), as a message just before that message and
 * there for every step of the turn, so the system prompt and the history before it keep their cached prefix and each step only
 * extends the one before. At the end of a step's request it kept some providers from reusing anything of the turn (measured,
 * item 5.2: 15,710 cached tokens on every step while the history grew by 12,000). The text is never stored. `slot` says
 * which layer the text belongs to, for measuring and for what may be left out when the window is short.
 */
export const turn = (event: { messages: Array<Message> }, text: string, slot?: Slot) => {
  const asked = event.messages.findLastIndex((message) => message.role === "user")
  const at = asked === -1 ? event.messages.length : asked
  const message = Message.user(text)
  added.add(message)
  if (slot) placed.set(message, slot)
  event.messages.splice(at, 0, message)
}

/** On a message with the user role that the person did not write: a harness notice, a helper's report, shell output. */
export const NOT_ASKED = "opencode.notAsked"

type Said = { readonly role: string; readonly metadata?: Readonly<Record<string, unknown>> }

/** Where the person's last request is, or the last user message when none of theirs is left; -1 without any. */
export const askedIndex = (messages: ReadonlyArray<Said>) => {
  const asked = messages.findLastIndex((message) => message.role === "user" && message.metadata?.[NOT_ASKED] !== true && !added.has(message))
  return asked === -1 ? messages.findLastIndex((message) => message.role === "user") : asked
}

export interface BudgetInput {
  readonly mode: Orchestration.ExecutiveMode
  readonly modelContextWindow: number
  readonly outputReserve: number
  readonly mandatoryTokens: number
  readonly skillTokens: number
  readonly workingTokens: number
  readonly toolSchemaTokens?: number
  readonly softTargetTokens?: number
}

export interface BudgetPlan {
  readonly softTargetTokens: number
  readonly maxAllowedInputTokens: number
  readonly effectiveBudgetTokens: number
  readonly knowledgeBudgetTokens: number
  readonly mandatoryFloorTokens: number
  readonly exceededSoftTarget: boolean
  readonly withinModelLimit: boolean
  readonly needsExpansionOrDecomposition: boolean
}

/**
 * Model-aware context allocator. The only limit is the provider's own: the window less the reply and overhead. Within it a
 * request gets what it needs in every mode; 8,000 tokens is only the size above which /why calls a request large.
 */
export function allocateBudget(input: BudgetInput): BudgetPlan {
  const maxAllowedInputTokens = Math.max(
    1_024,
    input.modelContextWindow - input.outputReserve - PROVIDER_OVERHEAD_RESERVE - (input.toolSchemaTokens ?? 0),
  )
  // No target of our own: the room is what the model has. Relevance decides what goes in it, never a number.
  const softTarget = input.softTargetTokens ?? maxAllowedInputTokens
  const mandatoryFloorTokens = input.mandatoryTokens + input.skillTokens
  const needed = mandatoryFloorTokens + input.workingTokens
  return {
    softTargetTokens: softTarget,
    maxAllowedInputTokens,
    effectiveBudgetTokens: maxAllowedInputTokens,
    knowledgeBudgetTokens: Math.max(0, maxAllowedInputTokens - needed),
    mandatoryFloorTokens,
    exceededSoftTarget: needed > softTarget,
    withinModelLimit: needed <= maxAllowedInputTokens,
    needsExpansionOrDecomposition: mandatoryFloorTokens > maxAllowedInputTokens,
  }
}

export interface ReduceOptions {
  /** Above this size older tool results are replaced by handles. Leave it out when nothing could read a handle back. */
  readonly targetTokens?: number
  readonly maxInputTokens: number
  readonly keepRecentMessages?: number
  /** Ids of tool results already replaced in this session. They stay replaced, so each request extends the one before it. */
  readonly masked?: Set<string>
  readonly storeMasked?: (content: string, sha256: string) => void
  readonly now?: number
}

export interface ReduceResult {
  readonly tokensBefore: number
  readonly tokensAfter: number
  readonly deduplicatedCount: number
  readonly maskedObservationsCount: number
  readonly evictedOptionalCount: number
  readonly reductions: ReadonlyArray<Orchestration.ContextReductionEvent>
  readonly maskedHandles: ReadonlyArray<string>
}

function messageText(message: Message): string {
  if (typeof message.content === "string") return message.content
  if (!Array.isArray(message.content)) return JSON.stringify(message.content)
  return message.content
    .map((part) => {
      if (part.type === "text") return part.text
      if (part.type === "tool-call") return `${part.name} ${JSON.stringify(part.input)}`
      if (part.type === "reasoning") return part.text
      if (part.type === "tool-result") {
        if (part.result.type === "content") {
          return part.result.value.map((c: { readonly type: string; readonly text?: string }) => (c.type === "text" && c.text ? c.text : "")).join("\n")
        }
        return typeof part.result.value === "string" ? part.result.value : JSON.stringify(part.result.value)
      }
      return ""
    })
    .filter(Boolean)
    .join("\n")
}

export function estimateEventTokens(event: {
  readonly system: ReadonlyArray<SystemPart>
  readonly messages: ReadonlyArray<Message>
}): number {
  const sysTokens = event.system.reduce((sum, part) => sum + Token.estimate(part.text), 0)
  const msgTokens = event.messages.reduce((sum, msg) => sum + Token.estimate(messageText(msg)), 0)
  return sysTokens + msgTokens
}

function summarizeObservation(text: string): string {
  const firstLines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(" | ")
  return firstLines.slice(0, 140)
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}

/** Identifies the start of a request, to tell whether the next one still begins with it. */
export const fingerprint = (system: ReadonlyArray<SystemPart>, messages: ReadonlyArray<Message>): string =>
  sha256Hex(JSON.stringify([system.map((part) => part.text), messages.map((message) => message.content)]))

interface Observation {
  readonly id: string
  readonly at: number
  readonly text: string
  readonly placeholder: string
  readonly hash: string
  readonly saved: number
  readonly superseded: boolean
}

/** The tool results a handle can stand in for: finished text, big enough to be worth it. */
function observations(messages: ReadonlyArray<Message>): ReadonlyArray<Observation> {
  const calls = new Map<string, string>()
  const latest = new Map<string, string>()
  for (const message of messages)
    for (const part of message.content)
      if (part.type === "tool-call") {
        const key = `${part.name} ${JSON.stringify(part.input)}`
        calls.set(part.id, key)
        latest.set(key, part.id)
      }
  return messages.flatMap((message, at) =>
    message.role !== "tool"
      ? []
      : message.content.flatMap((part) => {
          if (part.type !== "tool-result" || part.running) return []
          // A handle brings back text only, so a result that also holds a picture or a file stays.
          if (part.result.type === "content" && part.result.value.some((item) => item.type !== "text")) return []
          const text =
            part.result.type === "content"
              ? part.result.value.map((item) => (item.type === "text" ? item.text : "")).join("\n")
              : typeof part.result.value === "string"
                ? part.result.value
                : JSON.stringify(part.result.value)
          if (text.length < OBSERVATION_MASK_THRESHOLD_CHARS) return []
          const hash = sha256Hex(text)
          const tokens = Token.estimate(text)
          const placeholder = `[Obs:blob://${hash} elided (${tokens} tokens). Key: ${summarizeObservation(text)}. Use context_fetch("blob://${hash}") to inspect full original.]`
          const key = calls.get(part.id)
          return [{ id: part.id, at, text, placeholder, hash, saved: tokens - Token.estimate(placeholder), superseded: key !== undefined && latest.get(key) !== part.id }]
        }),
  )
}

/**
 * Context reduction that loses nothing (item 5.2). While the request fits, everything read stays as it was read. When the
 * model's real window runs short, older tool results become handles that `context_fetch` opens: first results the agent has
 * since fetched again, then the oldest, half of what can be replaced at a time, because each replacement makes the provider
 * read the rest of the conversation again. A replaced result stays replaced. What the person wrote is never touched.
 */
export function reduceContext(
  event: { system: Array<SystemPart>; messages: Array<Message> },
  options: ReduceOptions,
): ReduceResult {
  const now = options.now ?? Date.now()
  const masked = options.masked ?? new Set<string>()
  const tokensBefore = estimateEventTokens(event)
  const reductions: Array<Orchestration.ContextReductionEvent> = []
  const maskedHandles: Array<string> = []
  let evictedOptionalCount = 0

  // Stage 1: identical system parts, keeping the first in slot order.
  const seenSystem = new Set<string>()
  const nextSystem = event.system.filter((part) => {
    const key = `${placed.get(part) ?? "base"}:${part.text.trim()}`
    if (seenSystem.has(key)) return false
    seenSystem.add(key)
    return true
  })
  const deduplicatedCount = event.system.length - nextSystem.length
  event.system.splice(0, event.system.length, ...nextSystem)
  const afterDedup = estimateEventTokens(event)
  if (deduplicatedCount > 0)
    reductions.push({ stage: "dedup", tokensBefore, tokensAfter: afterDedup, itemsAffected: deduplicatedCount, at: now, detail: `Removed ${deduplicatedCount} duplicate system block(s).` })

  // Stage 2: tool results become handles.
  const found = observations(event.messages)
  const hide = found.filter((item) => masked.has(item.id))
  const target = options.targetTokens ?? Number.POSITIVE_INFINITY
  let size = afterDedup - hide.reduce((sum, item) => sum + item.saved, 0)
  if (size > target) {
    // The exchange under way and the one before it are what the agent is working from.
    const steps = event.messages.flatMap((message, index) => (message.role === "assistant" ? [index] : []))
    const tail = Math.min(steps.at(-2) ?? 0, event.messages.length - (options.keepRecentMessages ?? 0))
    const open = found
      .filter((item) => !masked.has(item.id) && item.at < tail && item.saved > 0)
      .filter((item) => !(ACTIVE_ERROR_PATTERN.test(item.text) && item.at >= tail - 3))
      .toSorted((a, b) => Number(b.superseded) - Number(a.superseded) || a.at - b.at)
    const half = open.reduce((sum, item) => sum + item.saved, 0) / 2
    let freed = 0
    for (const item of open) {
      if (freed >= half && size <= target) break
      hide.push(item)
      freed += item.saved
      size -= item.saved
    }
  }
  if (hide.length > 0) {
    const byID = new Map(hide.map((item) => [item.id, item]))
    for (const item of hide) {
      if (!masked.has(item.id)) options.storeMasked?.(item.text, item.hash)
      masked.add(item.id)
      maskedHandles.push(`blob://${item.hash}`)
    }
    event.messages.forEach((message, index) => {
      if (message.role !== "tool" || !message.content.some((part) => part.type === "tool-result" && byID.has(part.id))) return
      event.messages[index] = Message.make({
        ...message,
        content: message.content.map((part) => {
          const item = part.type === "tool-result" ? byID.get(part.id) : undefined
          return item && part.type === "tool-result" ? { ...part, result: { type: "text" as const, value: item.placeholder } } : part
        }),
      })
    })
    reductions.push({ stage: "observation_mask", tokensBefore: afterDedup, tokensAfter: estimateEventTokens(event), itemsAffected: hide.length, at: now, detail: `${hide.length} older tool result(s) replaced by handles that context_fetch opens.` })
  }
  const maskedObservationsCount = hide.length

  // Stage 3: Evict optional non-protected L3 ("memory") parts only when total tokens still exceed maxInputTokens
  const beforeEvict = estimateEventTokens(event)
  if (beforeEvict > options.maxInputTokens) {
    let remainingTokens = beforeEvict
    const trimmedSystem: Array<SystemPart> = []
    for (const part of event.system) {
      const slot = placed.get(part)
      if (slot === "memory" && remainingTokens > options.maxInputTokens) {
        evictedOptionalCount += 1
        remainingTokens = Math.max(0, remainingTokens - Token.estimate(part.text))
        continue
      }
      trimmedSystem.push(part)
    }
    const trimmedMessages = event.messages.filter((message) => {
      if (placed.get(message) !== "memory" || remainingTokens <= options.maxInputTokens) return true
      evictedOptionalCount += 1
      remainingTokens = Math.max(0, remainingTokens - Token.estimate(messageText(message)))
      return false
    })
    if (evictedOptionalCount > 0) {
      event.messages.splice(0, event.messages.length, ...trimmedMessages)
      event.system.splice(0, event.system.length, ...trimmedSystem)
      reductions.push({
        stage: "optional_evict",
        tokensBefore: beforeEvict,
        tokensAfter: estimateEventTokens(event),
        itemsAffected: evictedOptionalCount,
        at: now,
        detail: `Deferred ${evictedOptionalCount} optional L3 memory block(s) to on-demand retrieval to stay within model limit.`,
      })
    }
  }

  const tokensAfter = estimateEventTokens(event)
  return {
    tokensBefore,
    tokensAfter,
    deduplicatedCount,
    maskedObservationsCount,
    evictedOptionalCount,
    reductions,
    maskedHandles,
  }
}

/** Computes per-layer token breakdown (L0–L5) for ContextDiagnostics. */
export function measureLayers(
  event: { readonly system: ReadonlyArray<SystemPart>; readonly messages: ReadonlyArray<Message> },
  budget: BudgetPlan,
  externalHandleCount = 0,
): ReadonlyArray<Orchestration.ContextAllocationBucket> {
  const counts: Record<Orchestration.ContextLayer, { tokens: number; items: number }> = {
    L0_protected: { tokens: 0, items: 0 },
    L1_mission: { tokens: 0, items: 0 },
    L2_skills: { tokens: 0, items: 0 },
    L3_knowledge: { tokens: 0, items: 0 },
    L4_working: { tokens: 0, items: 0 },
    L5_external: { tokens: 0, items: externalHandleCount },
  }
  event.system.forEach((part) => {
    const layer = layerForSlot(placed.get(part))
    counts[layer].tokens += Token.estimate(part.text)
    counts[layer].items += 1
  })
  event.messages.forEach((msg) => {
    const slot = placed.get(msg)
    const layer = slot ? layerForSlot(slot) : "L4_working"
    counts[layer].tokens += Token.estimate(messageText(msg))
    counts[layer].items += 1
  })
  const labels: Readonly<Record<Orchestration.ContextLayer, { label: string; softBudget: number; protected: boolean }>> = {
    L0_protected: { label: "Protected instructions", softBudget: 3_000, protected: true },
    L1_mission: { label: "Mission contract", softBudget: 1_500, protected: true },
    L2_skills: { label: "Active skills", softBudget: Math.max(2_000, counts.L2_skills.tokens), protected: true },
    L3_knowledge: { label: "Memory and lessons", softBudget: budget.knowledgeBudgetTokens, protected: false },
    L4_working: { label: "Working context", softBudget: Math.max(2_000, budget.effectiveBudgetTokens - budget.mandatoryFloorTokens), protected: false },
    L5_external: { label: "External handles", softBudget: 0, protected: false },
  }
  return (Object.keys(labels) as Array<Orchestration.ContextLayer>).map((layer) => ({
    layer,
    label: labels[layer].label,
    tokens: counts[layer].tokens,
    softBudget: labels[layer].softBudget,
    protected: labels[layer].protected,
    itemsCount: counts[layer].items,
    truncated: !labels[layer].protected && labels[layer].softBudget > 0 && counts[layer].tokens > labels[layer].softBudget,
  }))
}
