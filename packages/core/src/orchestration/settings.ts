export * as OrchestrationSettings from "./settings.js"

import { Duration } from "effect"
import type { Entry } from "@opencode/schema/config"
import { Model } from "@opencode/schema/model"
import { Config } from "../config.js"
import { OrchestrationGuard } from "./guard.js"
import type { Orchestration } from "@opencode/schema/orchestration"

// `2.0B`: no internal ceiling stops progressing work. Node count, dollars and tokens are unbounded unless the user configures
// a limit (then it is enforced); depth, concurrency, the node timeout and continuations stay as safety bounds. Past the
// continuation cap a worker is judged on what it did, not stopped.
export const DEFAULT_LIMITS = {
  maxDepth: 8,
  maxTotalNodes: Number.POSITIVE_INFINITY,
  maxTotalCostUSD: 0,
  maxBranchCostUSD: 0,
  maxTotalTokens: 0,
  maxConcurrentNodes: 8,
  maxDelegationsPerLead: 32,
  maxContinuations: 12,
  nodeTimeout: Duration.minutes(60),
} as const

/** Whether a run's spend has crossed its ceiling. A ceiling of 0 (or one that is not a finite number) means none. */
export const overBudget = (spent: number, ceiling: number) => Number.isFinite(ceiling) && ceiling > 0 && spent > ceiling

export const DEFAULT_CONTEXT = {
  missionChars: 200_000,
  claimChars: 500_000,
  fitTokens: 15_000,
  summaryTokens: 16_000,
  snapshotChars: 200_000,
  roleMemoryEntries: 32,
  outputLines: 250,
} as const

export type ModelTier = Exclude<Orchestration.Tier, "inherit">

export interface Settings {
  readonly directory?: string
  readonly limits: {
    readonly maxDepth: number
    readonly maxTotalNodes: number
    readonly maxTotalCostUSD: number
    readonly maxBranchCostUSD: number
    readonly maxTotalTokens: number
    readonly maxConcurrentNodes: number
    readonly maxDelegationsPerLead: number
    readonly maxContinuations: number
    readonly nodeTimeout: Duration.Duration
  }
  /** What a node is shown, not what is kept: larger material becomes an outline or a selection plus a path to the whole. */
  readonly context: {
    readonly missionChars: number
    readonly claimChars: number
    readonly fitTokens: number
    readonly summaryTokens: number
    readonly snapshotChars: number
    readonly roleMemoryEntries: number
    readonly outputLines: number
  }
  readonly tiers: Readonly<Partial<Record<ModelTier, Model.Ref>>>
  readonly failover: Readonly<Partial<Record<ModelTier, Model.Ref>>>
  readonly redact: boolean
  readonly isolateWorkers: boolean
  readonly containerImage: string
  readonly planFirst: boolean
  /** Directories no node may read or change, and no snapshot lists (scratch, benchmark runs, temp files). */
  readonly disposable: ReadonlyArray<string>
  /** Whether a failing node may move to a stronger tier. */
  readonly escalate: boolean
  readonly dispatch: "auto" | "balanced" | "manual"
  readonly evolution: {
    readonly runner?: string
    readonly checks: ReadonlyArray<string>
    readonly watch: ReadonlyArray<string>
    readonly mergeInto?: string
    readonly auto: boolean
  }
}

export const DEFAULT_WATCH = ["effect", "playwright", "drizzle-orm", "typescript", "@modelcontextprotocol/sdk", "zod"]

/** Merges `experimental.orchestration` objects across config layers so project overrides inherit global defaults like `directory`. */
export const read = (entries: readonly Entry[]): Settings => {
  const objects = entries.flatMap((entry) =>
    entry.type === "document" && typeof entry.info.experimental?.orchestration === "object"
      ? [entry.info.experimental.orchestration]
      : [],
  )
  const profile = Config.modelProfile(entries)
  const automatic = Config.automaticModel(entries)
  const pick = <T>(select: (item: (typeof objects)[number]) => T | undefined): T | undefined => {
    const match = objects.findLast((item) => select(item) !== undefined)
    return match ? select(match) : undefined
  }
  const directory = pick((item) => item.directory?.trim() || undefined)
  const runner = pick((item) => item.evolution?.runner)
  const mergeInto = pick((item) => item.evolution?.merge_into)
  return {
    ...(directory ? { directory } : {}),
    limits: {
      maxDepth: pick((item) => item.limits?.max_depth) ?? DEFAULT_LIMITS.maxDepth,
      maxTotalNodes: pick((item) => item.limits?.max_total_nodes) ?? DEFAULT_LIMITS.maxTotalNodes,
      maxTotalCostUSD: pick((item) => item.limits?.max_total_cost_usd) ?? DEFAULT_LIMITS.maxTotalCostUSD,
      maxBranchCostUSD: pick((item) => item.limits?.max_branch_cost_usd) ?? DEFAULT_LIMITS.maxBranchCostUSD,
      maxTotalTokens: pick((item) => item.limits?.max_total_tokens) ?? DEFAULT_LIMITS.maxTotalTokens,
      maxConcurrentNodes: pick((item) => item.limits?.max_concurrent_nodes) ?? DEFAULT_LIMITS.maxConcurrentNodes,
      maxDelegationsPerLead: pick((item) => item.limits?.max_delegations_per_lead) ?? DEFAULT_LIMITS.maxDelegationsPerLead,
      maxContinuations: pick((item) => item.limits?.max_continuations) ?? DEFAULT_LIMITS.maxContinuations,
      nodeTimeout: pick((item) => item.limits?.node_timeout) ?? DEFAULT_LIMITS.nodeTimeout,
    },
    context: {
      missionChars: pick((item) => item.context?.mission_chars) ?? DEFAULT_CONTEXT.missionChars,
      claimChars: pick((item) => item.context?.claim_chars) ?? DEFAULT_CONTEXT.claimChars,
      fitTokens: pick((item) => item.context?.fit_tokens) ?? DEFAULT_CONTEXT.fitTokens,
      summaryTokens: pick((item) => item.context?.summary_tokens) ?? DEFAULT_CONTEXT.summaryTokens,
      snapshotChars: pick((item) => item.context?.snapshot_chars) ?? DEFAULT_CONTEXT.snapshotChars,
      roleMemoryEntries: pick((item) => item.context?.role_memory_entries) ?? DEFAULT_CONTEXT.roleMemoryEntries,
      outputLines: pick((item) => item.context?.output_lines) ?? DEFAULT_CONTEXT.outputLines,
    },
    tiers: Object.assign({}, ...objects.map((item) => refs(item.tiers)), refs(profile?.tiers)),
    // Moving work to another model is the person's to allow (`experimental.auto_model`).
    failover: automatic ? Object.assign({}, ...objects.map((item) => refs(item.failover)), refs(profile?.failover)) : {},
    escalate: automatic,
    redact: pick((item) => item.redact) ?? true,
    isolateWorkers: pick((item) => item.isolate_workers) ?? false,
    containerImage: pick((item) => item.container_image) ?? "docker.io/oven/bun:1",
    planFirst: pick((item) => item.plan_first) ?? false,
    disposable: pick((item) => item.disposable) ?? OrchestrationGuard.DEFAULT_DISPOSABLE,
    // Every mode keeps the main agent's own tools. `balanced` also tells it when a request was judged to need a run.
    dispatch: pick((item) => item.dispatch) ?? "balanced",
    evolution: {
      ...(runner ? { runner } : {}),
      checks: pick((item) => item.evolution?.checks) ?? ["bun typecheck", "bun test"],
      watch: pick((item) => item.evolution?.watch) ?? DEFAULT_WATCH,
      auto: pick((item) => item.evolution?.auto) ?? false,
      ...(mergeInto ? { mergeInto } : {}),
    },
  }
}

/** The settings with only the tier and failover models that can be used now, and the names of those that cannot. */
export const available = (settings: Settings, models: ReadonlyArray<{ readonly providerID: string; readonly id: string }>) => {
  const usable = (ref: Model.Ref) => models.some((model) => model.providerID === ref.providerID && model.id === ref.id)
  const keep = (refs: Settings["tiers"]): Settings["tiers"] => Object.fromEntries(Object.entries(refs).filter(([, ref]) => usable(ref)))
  return {
    settings: { ...settings, tiers: keep(settings.tiers), failover: keep(settings.failover) },
    missing: [
      ...new Set([...Object.values(settings.tiers), ...Object.values(settings.failover)].flatMap((ref) => (usable(ref) ? [] : [`${ref.providerID}/${ref.id}`]))),
    ],
  }
}

type Selections = {
  readonly [K in ModelTier]?: { readonly providerID: string; readonly model: string; readonly variant?: string }
}

function refs(selections: Selections | undefined): Partial<Record<ModelTier, Model.Ref>> {
  if (!selections) return {}
  return Object.fromEntries(
    TIERS.flatMap((tier) => {
      const selection = selections[tier]
      if (!selection) return []
      return [
        [
          tier,
          Model.Ref.parse(
            `${selection.providerID}/${selection.model}${selection.variant ? `#${selection.variant}` : ""}`,
          ),
        ],
      ]
    }),
  )
}

const TIERS: ReadonlyArray<ModelTier> = ["frontier", "mid", "cheap"]
