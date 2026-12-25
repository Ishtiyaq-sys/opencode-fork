export * as SessionUsage from "./usage.js"

import { Usage } from "@opencode/ai/effect"
import { Money } from "@opencode/schema/money"
import type { TokenUsage } from "@opencode/schema/token-usage"
import type { Model } from "@opencode/schema/model"

const finite = (value: number) => (Number.isFinite(value) ? value : 0)
const safe = (value: number | undefined) => Math.max(0, finite(value ?? 0))

export const tokens = (usage: Usage | undefined): TokenUsage.Info => ({
  input: safe(usage?.nonCachedInputTokens),
  output: safe(usage && Usage.visibleOutputTokens(usage)),
  reasoning: safe(usage?.reasoningTokens),
  cache: {
    read: safe(usage?.cacheReadInputTokens),
    write: safe(usage?.cacheWriteInputTokens),
  },
})

// Catalog pricing is the fallback for endpoints that don't report what they charged (`Usage.cost`).
export function calculateCost(costs: Model.Info["cost"], usage: TokenUsage.Info, contextTokens?: number) {
  const context = contextTokens === undefined ? usage.input + usage.cache.read + usage.cache.write : safe(contextTokens)
  const tier = costs
    .filter((cost) => cost.tier?.type === "context" && context > cost.tier.size)
    .toSorted((a, b) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0]
  const cost = tier ?? costs.find((cost) => cost.tier === undefined)
  if (!cost) return Money.USD.zero
  return Money.USD.make(
    (usage.input * finite(cost.input) +
      (usage.output + usage.reasoning) * finite(cost.output) +
      usage.cache.read * finite(cost.cache.read) +
      usage.cache.write * finite(cost.cache.write)) /
      1_000_000,
  )
}

export type Recorded = {
  readonly tokens: TokenUsage.Info
  readonly cost: Money.USD
  /** The endpoint reported no charge and the catalog has no price for the model, so `cost` is 0 for want of a price, not because it was free. */
  readonly unpriced?: true
}

/** Whether the catalog prices a step of this context size: a free model carries an explicit zero price, an unknown one none. */
export const priced = (costs: Model.Info["cost"], context: number) =>
  costs.some((cost) => cost.tier === undefined || (cost.tier.type === "context" && context > cost.tier.size))

const contextSizedTokens = (billed: TokenUsage.Info, contextTokens: number | undefined): TokenUsage.Info => {
  const prompt = billed.input + billed.cache.read + billed.cache.write
  if (contextTokens === undefined || contextTokens === prompt) return billed
  if (contextTokens > prompt) return { ...billed, input: billed.input + (contextTokens - prompt) }
  const ratio = contextTokens / prompt
  const read = Math.round(billed.cache.read * ratio)
  const write = Math.min(contextTokens - read, Math.round(billed.cache.write * ratio))
  return {
    ...billed,
    input: Math.max(0, contextTokens - read - write),
    cache: { read, write },
  }
}

export const record = (usage: Usage | undefined, costs: Model.Info["cost"]): Recorded => {
  const billed = tokens(usage)
  const contextTokens = usage?.contextTokens === undefined ? undefined : safe(usage.contextTokens)
  const provider = usage?.cost?.source === "provider"
  const context = contextTokens ?? billed.input + billed.cache.read + billed.cache.write
  return {
    tokens: contextSizedTokens(billed, contextTokens),
    // What an endpoint says it charged beats the catalog, which can't see its peak pricing, subscriptions or routing.
    // A reported zero is authoritative.
    cost: provider ? Money.USD.make(usage.cost.usd) : calculateCost(costs, billed, contextTokens),
    ...(provider || priced(costs, context) || context + billed.output + billed.reasoning === 0 ? {} : { unpriced: true as const }),
  }
}

export const add = (a: Recorded, b: Recorded): Recorded => ({
  cost: Money.USD.make(a.cost + b.cost),
  ...(a.unpriced || b.unpriced ? { unpriced: true as const } : {}),
  tokens: {
    input: a.tokens.input + b.tokens.input,
    output: a.tokens.output + b.tokens.output,
    reasoning: a.tokens.reasoning + b.tokens.reasoning,
    cache: {
      read: a.tokens.cache.read + b.tokens.cache.read,
      write: a.tokens.cache.write + b.tokens.cache.write,
    },
  },
})
