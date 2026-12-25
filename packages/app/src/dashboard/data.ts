/* oxlint-disable anti-slop/no-runtime-typeof, anti-slop/require-safety-comment-for-type-assertion -- loadHealthState is the parse boundary for the saved browser state */
export type HealthState = { checks: Record<string, boolean>; compact: boolean }

export const storageKey = "opencode.project-health.v1"

export const initialHealthState: HealthState = { checks: { build: true, tests: true, review: false, docs: false }, compact: false }

export function loadHealthState(value: string | null): HealthState {
  if (!value) return initialHealthState

  try {
    const parsed: unknown = JSON.parse(value)

    if (!parsed || typeof parsed !== "object") return initialHealthState
    const candidate = parsed as Partial<HealthState>

    if (!candidate.checks || typeof candidate.checks !== "object" || typeof candidate.compact !== "boolean") return initialHealthState

    return { checks: { ...initialHealthState.checks, ...candidate.checks }, compact: candidate.compact }
  } catch { return initialHealthState }
}

export function healthReport(state: HealthState) { return Object.entries(state.checks).map(([check, complete]) => ({ check, status: complete ? "complete" : "needs-attention" })) }

export function healthCsv(state: HealthState) { return ["check,status", ...healthReport(state).map((row) => row.check + "," + row.status)].join("\n") }
