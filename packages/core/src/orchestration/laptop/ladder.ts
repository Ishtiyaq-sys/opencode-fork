export * as LaptopLadder from "./ladder.js"

import { Effect } from "effect"

/**
 * Control layers ordered cheapest-first (`H4`, `D2`):
 * - `L1`: shell / CLI (zero vision tokens, fast, deterministic)
 * - `L1.5`: app APIs, typed app adapters (`D3`), D-Bus (`D4`), or MCP tools
 * - `L2`: accessibility tree (AT-SPI) or browser DOM (CDP)
 * - `L3`: vision (screenshot + OCR / grounder) + pointer/keyboard (last resort)
 */
export type Layer = "L1" | "L1.5" | "L2" | "L3"

export const LAYER_COST_RANK: Readonly<Record<Layer, number>> = {
  L1: 0,
  "L1.5": 1,
  L2: 2,
  L3: 3,
}

export const LAYER_DESCRIPTION: Readonly<Record<Layer, string>> = {
  L1: "Shell / CLI",
  "L1.5": "App API / Adapter / D-Bus / MCP",
  L2: "Accessibility Tree / Browser DOM",
  L3: "Vision + Pointer / Keyboard",
}

export interface Attempt<A> {
  readonly layer: Layer
  readonly label?: string
  /** Whether this layer produces an independently verifiable outcome (`D2`). Defaults to true. */
  readonly verifiable?: boolean
  readonly run: Effect.Effect<A, { readonly message: string }>
}

export interface FallbackRecord {
  readonly layer: Layer
  readonly label?: string
  readonly reason: string
}

export interface LayerDecision {
  readonly task?: string
  readonly stepId?: string
  readonly chosenLayer: Layer
  readonly label?: string
  readonly reason: string
  readonly fallbacks: ReadonlyArray<FallbackRecord>
  readonly durationMs: number
}

export interface Outcome<A> {
  readonly layer: Layer
  readonly value: A
  /** Why each earlier layer was skipped, in order. */
  readonly fallbacks: ReadonlyArray<FallbackRecord>
  /** Structured layer-selection record suitable for audit logging (`D2`, `F9`). */
  readonly decision: LayerDecision
}

/** Sorts candidate attempts so the cheapest verifiable layer always runs first (`D2`). */
export const sortCheapestFirst = <A>(attempts: ReadonlyArray<Attempt<A>>): ReadonlyArray<Attempt<A>> =>
  attempts.toSorted((a, b) => {
    const verA = a.verifiable === false ? 1 : 0
    const verB = b.verifiable === false ? 1 : 0
    if (verA !== verB) return verA - verB
    return LAYER_COST_RANK[a.layer] - LAYER_COST_RANK[b.layer]
  })

/**
 * The hybrid 4-layer control ladder (`H4`, `D2`):
 * `L1` (shell/CLI) -> `L1.5` (app adapters/D-Bus/MCP) -> `L2` (AT-SPI/DOM) -> `L3` (vision/pixels).
 * Automatically prefers the cheapest verifiable layer and records which layer succeeded and why earlier layers fell back.
 */
export const climb = <A>(
  attempts: ReadonlyArray<Attempt<A>>,
  meta: { readonly task?: string; readonly stepId?: string; readonly sort?: boolean } = {},
): Effect.Effect<Outcome<A>, { readonly message: string; readonly fallbacks: ReadonlyArray<FallbackRecord> }> => {
  const ordered = meta.sort === false ? attempts : sortCheapestFirst(attempts)
  const startedAt = Date.now()
  const step = (
    index: number,
    fallbacks: ReadonlyArray<FallbackRecord>,
  ): Effect.Effect<Outcome<A>, { readonly message: string; readonly fallbacks: ReadonlyArray<FallbackRecord> }> => {
    const attempt = ordered[index]
    if (!attempt) return Effect.fail({ message: "Every control layer failed", fallbacks })
    return attempt.run.pipe(
      Effect.map((value): Outcome<A> => {
        const reason =
          fallbacks.length === 0
            ? `Succeeded directly via ${attempt.layer} (${LAYER_DESCRIPTION[attempt.layer]}${attempt.label ? `: ${attempt.label}` : ""})`
            : `Succeeded via ${attempt.layer} (${LAYER_DESCRIPTION[attempt.layer]}${attempt.label ? `: ${attempt.label}` : ""}) after ${fallbacks.length} fallback(s)`
        return {
          layer: attempt.layer,
          value,
          fallbacks,
          decision: {
            ...(meta.task ? { task: meta.task } : {}),
            ...(meta.stepId ? { stepId: meta.stepId } : {}),
            chosenLayer: attempt.layer,
            ...(attempt.label ? { label: attempt.label } : {}),
            reason,
            fallbacks,
            durationMs: Math.max(0, Date.now() - startedAt),
          },
        }
      }),
      Effect.catch((error) =>
        step(index + 1, [
          ...fallbacks,
          { layer: attempt.layer, ...(attempt.label ? { label: attempt.label } : {}), reason: error.message },
        ]),
      ),
    )
  }
  return step(0, [])
}
