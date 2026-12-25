export * as CacheReport from "./cache-report.js"

/**
 * Prompt-cache hit ratio per step, for the cache-breakpoint question (B-19): does a step that follows a batch of parallel
 * tool calls re-read the conversation at full price? A step's hit ratio is cache reads over everything the provider read
 * for it (input + cache read + cache write). Steps are one assistant message each, in order within a session.
 */
export interface Step {
  readonly session: string
  readonly tokens: { readonly input: number; readonly cache: { readonly read: number; readonly write: number } }
  /** Tool calls the model made in this message. */
  readonly tools: number
}

export interface Group {
  readonly steps: number
  readonly ratio: number | undefined
}

export interface Result {
  readonly all: Group
  /** Steps that follow a message with no tool calls or one. */
  readonly afterSingle: Group
  /** Steps that follow a message with at least `batch` tool calls. */
  readonly afterBatch: Group
  readonly batch: number
  /** True when batches look worse by more than `margin` (absolute ratio points) and both groups have at least `minSteps`. */
  readonly suspect: boolean
}

const group = (steps: ReadonlyArray<Step>): Group => {
  const total = steps.reduce((sum, step) => sum + step.tokens.input + step.tokens.cache.read + step.tokens.cache.write, 0)
  return { steps: steps.length, ratio: total === 0 ? undefined : steps.reduce((sum, step) => sum + step.tokens.cache.read, 0) / total }
}

export function report(steps: ReadonlyArray<Step>, options: { readonly batch?: number; readonly margin?: number; readonly minSteps?: number } = {}): Result {
  const batch = options.batch ?? 3
  const margin = options.margin ?? 0.15
  const minSteps = options.minSteps ?? 10
  // The first step of a session has nothing to hit, and a step after a batch is judged by the message that came before it.
  const judged = steps.flatMap((step, index) => {
    const before = steps[index - 1]
    return before && before.session === step.session ? [{ step, tools: before.tools }] : []
  })
  const afterBatch = group(judged.filter((item) => item.tools >= batch).map((item) => item.step))
  const afterSingle = group(judged.filter((item) => item.tools < batch).map((item) => item.step))
  return {
    all: group(judged.map((item) => item.step)),
    afterSingle,
    afterBatch,
    batch,
    suspect:
      afterBatch.steps >= minSteps &&
      afterSingle.steps >= minSteps &&
      afterBatch.ratio !== undefined &&
      afterSingle.ratio !== undefined &&
      afterSingle.ratio - afterBatch.ratio > margin,
  }
}
