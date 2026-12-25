export * as LearningShare from "./share.js"

import type { MemoryStore } from "../memory/store.js"
import { LearningExperience } from "./experience.js"

/**
 * What one project taught and every project may use. Knowledge about one repository misleads in another, so an item is shared
 * only in general form and only on proof: verified in two projects, or reused with success in one (then as a candidate).
 * Decisions, and anything tied to paths, never leave their project. Shared items stay advisory, and one that runs carried
 * into failures is held back like any other (`LearningExperience.harmful`).
 */
export const SCOPE = "global"
const PROVEN_USES = 2
const LOCAL: ReadonlySet<LearningExperience.Kind> = new Set(["decision", "agent_allocation"])

/** The lesson without where it was learned: paths, quoted missions and long numbers name one project's work. */
export const general = (text: string) =>
  text
    .replace(/(?:~|\.{1,2})?(?:\/[\w.@+-]+){2,}\/?/g, "<path>")
    .replace(/\s*(?:\bof|\bin|:)\s*"[^"]{12,}"/g, "")
    .replace(/\b[0-9a-f]{12,}\b/gi, "<id>")
    .replace(/\s+/g, " ")
    .trim()

export interface Shared {
  readonly key: string
  readonly value: string
  readonly meta: LearningExperience.Provenance
  readonly source: string
}

export const propose = (entries: ReadonlyArray<MemoryStore.Entry>, now: number): { readonly put: ReadonlyArray<Shared>; readonly remove: ReadonlyArray<string> } => {
  const learned = entries.filter((entry) => LearningExperience.kindOfKey(entry.key) !== undefined && entry.meta)
  const current = new Map(learned.filter((entry) => entry.scope === SCOPE).map((entry) => [entry.key, entry]))
  const groups = Map.groupBy(learned.filter((entry) => entry.scope.startsWith("project:")), (entry) => entry.key)
  const put = [...groups].flatMap(([key, group]): ReadonlyArray<Shared> => {
    const kind = LearningExperience.kindOfKey(key)!
    const held = current.get(key)
    if (LOCAL.has(kind) || held?.meta?.trust === "confirmed") return []
    const proven = group.filter(
      (entry) => ["verified", "confirmed"].includes(entry.meta!.trust) && !entry.meta!.applicability.paths?.length && !LearningExperience.harmful(entry.meta!),
    )
    const reused = proven.some((entry) => entry.meta!.successes >= PROVEN_USES && entry.meta!.failures === 0)
    if (proven.length < 2 && !reused) return []
    const newest = proven.toSorted((a, b) => b.time_updated - a.time_updated)[0]!
    const value = general(newest.value)
    if (value.length < 20) return []
    const trust = proven.length > 1 ? "verified" : "observed"
    if (held?.value === value && held.meta?.trust === trust) return []
    return [
      {
        key,
        value,
        source: `${LearningExperience.SOURCE_PREFIX}${trust}`,
        meta: {
          kind,
          trust,
          origin: "execution",
          context: `${trust === "verified" ? "verified" : "reused with success"} in ${proven.length} project${proven.length === 1 ? "" : "s"}`,
          applicability: newest.meta!.applicability,
          evidence: [...new Set(proven.flatMap((entry) => entry.meta!.evidence))].slice(0, 20),
          refs: proven.map((entry) => entry.scope),
          observedAt: now,
          uses: held?.meta?.uses ?? 0,
          successes: held?.meta?.successes ?? 0,
          failures: held?.meta?.failures ?? 0,
        },
      },
    ]
  })
  // Derived items go when no project backs them any more, as after a project was forgotten.
  const remove = [...current.values()].flatMap((entry) => (entry.meta!.trust !== "confirmed" && !entry.meta!.refs.some((scope) => groups.get(entry.key)?.some((item) => item.scope === scope)) ? [entry.key] : []))
  return { put, remove }
}
