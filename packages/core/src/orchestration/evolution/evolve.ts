export * as EvolutionEvolve from "./evolve.js"

import { appendFile, mkdir, readFile } from "fs/promises"
import path from "path"
import { Effect } from "effect"
import type { EvolutionScout } from "./scout.js"
import type { EvolutionUpgrade } from "./upgrade.js"

/**
 * `V13`: `/evolve`. Takes the proposals the scout found from the harness's own failures, tries the low-risk ones through the
 * normal pipeline, and writes every proposal and what became of it to an archive. The archive is what keeps the next run from
 * repeating itself: a proposal that was tried in the last week is not tried again, and the person can read what was tried and
 * why it did or did not go in. High-risk proposals are archived as `proposed` and never tried here; a person starts those.
 */

export interface Entry {
  readonly at: number
  readonly id: string
  readonly fingerprint: string
  readonly title: string
  readonly goal: string
  readonly risk: "low" | "high"
  /** `proposed` (not tried), or the pipeline's own status, or `error` when the pipeline itself failed. */
  readonly status: "proposed" | EvolutionUpgrade.Outcome["status"] | "error"
  readonly detail?: string
}

export const RETRY_AFTER_MS = 7 * 86_400_000
const file = (home: string) => path.join(home, "archive", "evolve.jsonl")

/** Every entry, oldest first; a damaged line is skipped, not fatal. */
export const read = (home: string) =>
  Effect.promise(async () =>
    (await readFile(file(home), "utf8").catch(() => ""))
      .split("\n")
      .flatMap((line) => {
        try {
          return line.trim() ? [JSON.parse(line) as Entry] : []
        } catch {
          return []
        }
      }),
  )

const append = (home: string, entry: Entry) =>
  Effect.promise(async () => {
    await mkdir(path.dirname(file(home)), { recursive: true })
    await appendFile(file(home), `${JSON.stringify(entry)}\n`)
  })

const detail = (outcome: EvolutionUpgrade.Outcome) =>
  outcome.status === "promoted" ? outcome.version : outcome.status === "rejected" ? `${outcome.stage}: ${outcome.reasons.join(" ")}` : outcome.status === "refused" ? outcome.reasons.join(" ") : undefined

export const run = <E extends { readonly message: string }>(input: {
  readonly home: string
  readonly scan: Effect.Effect<ReadonlyArray<EvolutionScout.Proposal>>
  readonly attempt: (proposal: EvolutionScout.Proposal) => Effect.Effect<EvolutionUpgrade.Outcome, E>
  /** How many proposals to try in one go; the default is 2. */
  readonly max?: number
  readonly now?: number
}) =>
  Effect.gen(function* () {
    const now = input.now ?? Date.now()
    const archive = yield* read(input.home)
    const recent = new Set(archive.filter((entry) => now - entry.at < RETRY_AFTER_MS).map((entry) => entry.fingerprint))
    const fresh = (yield* input.scan).filter((proposal) => !recent.has(proposal.fingerprint))
    const entry = (proposal: EvolutionScout.Proposal, status: Entry["status"], why?: string): Entry => ({
      at: now,
      id: proposal.id,
      fingerprint: proposal.fingerprint,
      title: proposal.title,
      goal: proposal.goal,
      risk: proposal.risk,
      status,
      ...(why ? { detail: why } : {}),
    })
    const tried: Entry[] = []
    // High-risk first into the archive, so the person sees them; none is tried.
    for (const proposal of fresh.filter((item) => item.risk === "high")) {
      const recorded = entry(proposal, "proposed", "high risk: a person starts this one")
      yield* append(input.home, recorded)
      tried.push(recorded)
    }
    for (const proposal of fresh.filter((item) => item.risk === "low").slice(0, Math.max(1, input.max ?? 2))) {
      const recorded = yield* input.attempt(proposal).pipe(
        Effect.map((outcome) => entry(proposal, outcome.status, detail(outcome))),
        Effect.catch((error: E) => Effect.succeed(entry(proposal, "error", error.message))),
      )
      yield* append(input.home, recorded)
      tried.push(recorded)
    }
    return { entries: tried, archive: file(input.home) }
  })
