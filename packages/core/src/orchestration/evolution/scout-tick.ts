export * as ScoutTick from "./scout-tick.js"

/**
 * The scout as an automation code action (`CH-93`): no model call, state kept between ticks. Each tick takes the pains
 * in `args.pains`, drops the ones whose fingerprint it has already proposed, honors a minimum gap between ticks, and
 * hands at most `maxPerTick` new groups to a subagent as one prompt. The function is written without imports so the same
 * source can be given to the automation as its `code`; `code` below is that source.
 */
export interface Input {
  readonly state?: { readonly seen?: ReadonlyArray<string>; readonly lastRun?: number }
  readonly now: number
  readonly args?: {
    readonly pains?: ReadonlyArray<{ readonly text: string; readonly at: number }>
    readonly threshold?: number
    readonly windowMs?: number
    readonly minGapMs?: number
    readonly maxPerTick?: number
    readonly subagent?: string
  }
}

export const tick = (input: Input) => {
  const args = input.args ?? {}
  const state = { seen: [...(input.state?.seen ?? [])], lastRun: input.state?.lastRun }
  if (state.lastRun !== undefined && input.now - state.lastRun < (args.minGapMs ?? 3_600_000)) return { state }
  const window = args.windowMs ?? 7 * 86_400_000
  const groups = new Map<string, string[]>()
  for (const pain of args.pains ?? []) {
    if (input.now - pain.at > window) continue
    const key = pain.text
      .toLowerCase()
      .replace(/0x[0-9a-f]+|[0-9a-f]{8,}|\d+/g, "#")
      .replace(/\s+/g, " ")
      .trim()
    if (key === "") continue
    groups.set(key, [...(groups.get(key) ?? []), pain.text])
  }
  const fresh = [...groups.entries()]
    .filter((entry) => entry[1].length >= (args.threshold ?? 3) && !state.seen.includes(entry[0]))
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, args.maxPerTick ?? 3)
  state.lastRun = input.now
  if (fresh.length === 0) return { state }
  state.seen = [...state.seen, ...fresh.map((entry) => entry[0])].slice(-500)
  return {
    state,
    send: {
      prompt: `These failures keep happening. For each, find the root cause and propose one fix; do not change anything.\n${fresh
        .map((entry) => `- (${entry[1].length}x) ${entry[1][0].replace(/\s+/g, " ").slice(0, 160)}`)
        .join("\n")}`,
      ...(args.subagent ? { to: { subagent: args.subagent } } : {}),
    },
  }
}

/** The program an automation runs: `tick` over its `input`. */
export const code = `const tick = ${tick.toString()};\nreturn tick(input);`
