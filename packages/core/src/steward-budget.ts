export * as StewardBudget from "./steward-budget.js"

/**
 * Limits for an unattended pull-request watch (`CH-64`), the same shape as the console watches: at most 5 wakes in 10
 * minutes and 20 since the last person prompt, and at most `MAX_ATTEMPTS` fixes for one failure. State is plain data so
 * a caller stores it wherever it keeps watch state; every function returns the next state and never mutates.
 */
export const WINDOW_MS = 10 * 60_000
export const WINDOW_WAKES = 5
export const PROMPT_WAKES = 20
export const MAX_ATTEMPTS = 3
/** The automation floor for code actions (`MIN_CODE_INTERVAL` in `automation.ts`). */
export const MIN_INTERVAL_MS = 15_000
const MAX_INTERVAL_MS = 5 * 60_000

export interface State {
  /** Wake times inside the window, newest last. */
  readonly recent: ReadonlyArray<number>
  /** Wakes since the last person prompt. */
  readonly sincePrompt: number
  /** Attempts per failure signature, such as `ci:test:a.test.ts`. */
  readonly attempts: Readonly<Record<string, number>>
}

export const empty: State = { recent: [], sincePrompt: 0, attempts: {} }

export type Decision =
  | { readonly ok: true; readonly state: State }
  | { readonly ok: false; readonly reason: string; readonly notify: boolean }

/** A person prompted: the since-prompt count and every attempt count start over. */
export const prompted = (state: State): State => ({ ...state, sincePrompt: 0, attempts: {} })

/** Whether a wake may happen now. `signature` names the failure it would work on, when there is one. */
export const wake = (state: State, now: number, signature?: string): Decision => {
  const recent = state.recent.filter((time) => now - time < WINDOW_MS)
  if (recent.length >= WINDOW_WAKES)
    return { ok: false, reason: `${WINDOW_WAKES} wakes in the last 10 minutes`, notify: false }
  if (state.sincePrompt >= PROMPT_WAKES)
    return { ok: false, reason: `${PROMPT_WAKES} wakes since the last prompt`, notify: state.sincePrompt === PROMPT_WAKES }
  const tried = signature === undefined ? 0 : (state.attempts[signature] ?? 0)
  if (tried >= MAX_ATTEMPTS)
    return { ok: false, reason: `${tried} attempts already made on ${signature}`, notify: tried === MAX_ATTEMPTS }
  return {
    ok: true,
    state: {
      recent: [...recent, now],
      sincePrompt: state.sincePrompt + 1,
      attempts: signature === undefined ? state.attempts : { ...state.attempts, [signature]: tried + 1 },
    },
  }
}

/**
 * The next poll delay: a fraction of how long CI usually takes, stretched when little API quota is left, never under
 * the automation floor or over 5 minutes.
 */
export const pollInterval = (input: { readonly ciMs?: number; readonly remaining?: number; readonly limit?: number }) => {
  const base = input.ciMs === undefined ? 60_000 : input.ciMs / 4
  const scarce =
    input.remaining !== undefined && input.limit !== undefined && input.limit > 0 && input.remaining / input.limit < 0.1
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, scarce ? base * 4 : base))
}

/** The notice for a person when a watch stops itself. */
export const exhausted = (reason: string) =>
  `The pull-request watch stopped on its own: ${reason}. It will not act again until you send a prompt.`
