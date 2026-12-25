export * as EvolutionScout from "./scout.js"

import { EvolutionFingerprint } from "./fingerprint.js"

/**
 * The upgrade scout (`H1.3.3`, Pillar 3): it turns evidence into upgrade proposals and never changes anything itself.
 * The pain-driven trigger reads the lessons the harness has already recorded and proposes a fix once the same trouble has
 * happened often enough.
 */

export interface Pain {
  readonly text: string
  readonly at: number
}

export interface Proposal {
  readonly id: string
  readonly trigger: "pain" | "radar" | "manual"
  readonly title: string
  readonly goal: string
  readonly risk: "low" | "high"
  readonly evidence: ReadonlyArray<string>
  readonly fingerprint: string
}

export const PAIN_THRESHOLD = 3
export const PAIN_WINDOW_MS = 7 * 86_400_000
export const WEEK_MS = 7 * 86_400_000

/** Areas whose change can break the harness itself or touch the machine: a human approves these. */
const CORE = /\b(runner|session execution|memory format|openlaptop|os driver|supervisor|permission|firewall|kill ?switch|tree runner|ledger|vault)\b/i

export const riskOf = (text: string): "low" | "high" => (CORE.test(text) ? "high" : "low")

const EVIDENCE_CHARS = 2000

/** Evidence keeps the whole failure text; only past a generous bound is it cut, and the cut says how much was left out. */
const whole = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim()
  return flat.length <= EVIDENCE_CHARS ? flat : `${flat.slice(0, EVIDENCE_CHARS)} … (${flat.length - EVIDENCE_CHARS} more characters)`
}

/** Groups pains by fingerprint; any group of `threshold` or more inside the window becomes a proposal, most frequent first. */
export const cluster = (
  pains: ReadonlyArray<Pain>,
  options: { readonly now: number; readonly threshold?: number; readonly windowMs?: number },
): ReadonlyArray<Proposal> => {
  const recent = pains.filter((pain) => options.now - pain.at <= (options.windowMs ?? PAIN_WINDOW_MS))
  const groups = Map.groupBy(recent, (pain) => EvolutionFingerprint.fingerprint(pain.text))
  return [...groups.entries()]
    .filter((entry) => entry[1].length >= (options.threshold ?? PAIN_THRESHOLD) && EvolutionFingerprint.normalize(entry[1][0]!.text).length > 0)
    .toSorted((a, b) => b[1].length - a[1].length)
    .map(([fingerprint, items]) => {
      const sample = items[0]!.text.replace(/\s+/g, " ").slice(0, 160)
      return {
        id: `pain-${fingerprint}`,
        trigger: "pain" as const,
        title: `Fix a recurring failure (${items.length}x this week)`,
        goal: `Find the root cause of this recurring failure and fix it in the harness: ${sample}`,
        risk: riskOf(sample),
        evidence: items.slice(0, 5).map((item) => `${new Date(item.at).toISOString()}: ${whole(item.text)}`),
        fingerprint,
      }
    })
}

/** Whether a weekly scan is due, given when it last ran. */
export const due = (lastRun: number | undefined, now: number, every = WEEK_MS) => lastRun === undefined || now - lastRun >= every
