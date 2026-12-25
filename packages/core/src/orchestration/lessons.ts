export * as OrchestrationLessons from "./lessons.js"

import { EvolutionFingerprint } from "./evolution/fingerprint.js"

/**
 * Lesson pruning (`H6.3`). Lessons are the harness's memory of what went wrong; left alone they pile up, contradict the
 * code they were written about, and crowd the prompt. `plan` names which to drop and why, deterministically, so the rules are
 * testable and every removal is explainable. Nothing is lost for good: the caller archives the text in git first.
 */

export interface Lesson {
  readonly id: string
  readonly nodeID: string
  readonly paths: ReadonlyArray<string>
  readonly text: string
  readonly at: number
}

export const MAX_AGE_DAYS = 60
export const MAX_PER_SCOPE = 20

export type Reason = "stale-path" | "duplicate" | "expired" | "over-cap"

export interface Removal {
  readonly id: string
  readonly reason: Reason
}

/**
 * Which lessons to remove, in the order the rules apply:
 *  - stale-path: it names paths and none of them exist any more (the architecture moved on);
 *  - duplicate: the same lesson (by fingerprint) in the same scope, keeping the newest;
 *  - expired: older than `maxAgeDays`;
 *  - over-cap: more than `maxPerScope` in one node or path scope, keeping the newest.
 */
export const plan = (
  lessons: ReadonlyArray<Lesson>,
  options: {
    readonly now: number
    readonly exists: (path: string) => boolean
    readonly maxAgeDays?: number
    readonly maxPerScope?: number
  },
): ReadonlyArray<Removal> => {
  const maxAge = (options.maxAgeDays ?? MAX_AGE_DAYS) * 86_400_000
  const cap = options.maxPerScope ?? MAX_PER_SCOPE
  const removed = new Map<string, Reason>()
  const drop = (lesson: Lesson, reason: Reason) => {
    if (!removed.has(lesson.id)) removed.set(lesson.id, reason)
  }
  const newestFirst = lessons.toSorted((a, b) => b.at - a.at)

  newestFirst.filter((lesson) => lesson.paths.length > 0 && lesson.paths.every((item) => !options.exists(item))).forEach((lesson) => drop(lesson, "stale-path"))

  const scopeOf = (lesson: Lesson) => `${lesson.nodeID}|${[...lesson.paths].toSorted().join(",")}|${EvolutionFingerprint.fingerprint(lesson.text)}`
  const seen = new Set<string>()
  newestFirst.forEach((lesson) => {
    const key = scopeOf(lesson)
    if (seen.has(key)) drop(lesson, "duplicate")
    seen.add(key)
  })

  newestFirst.filter((lesson) => options.now - lesson.at > maxAge).forEach((lesson) => drop(lesson, "expired"))

  const survivors = newestFirst.filter((lesson) => !removed.has(lesson.id))
  const perScope = new Map<string, number>()
  survivors.forEach((lesson) => {
    const scopes = [`node:${lesson.nodeID}`, ...lesson.paths.map((item) => `path:${item}`)]
    if (scopes.some((scope) => (perScope.get(scope) ?? 0) >= cap)) return drop(lesson, "over-cap")
    scopes.forEach((scope) => perScope.set(scope, (perScope.get(scope) ?? 0) + 1))
  })
  return [...removed].map(([id, reason]) => ({ id, reason }))
}

export const handleOf = (id: string) => `lesson://${id}`

export interface RankedLesson {
  readonly lesson: Lesson
  readonly handle: string
  readonly score: number
  readonly reason: string
}

export interface ExcludedLesson {
  readonly id: string
  readonly handle: string
  readonly reason: Reason | "irrelevant" | "limit"
}

export interface RankResult {
  readonly selected: ReadonlyArray<RankedLesson>
  readonly excluded: ReadonlyArray<ExcludedLesson>
}

const LESSON_STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "have", "into", "about", "when", "not"])

function lessonTokens(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((token) => token.length >= 2 && !LESSON_STOP.has(token)),
    ),
  ]
}

/**
 * Deterministic lesson relevance ranker: filters stale paths, duplicates, and expired lessons first via `plan`,
 * then ranks surviving lessons by query/path/node relevance and recency.
 */
export function rank(
  lessons: ReadonlyArray<Lesson>,
  options: {
    readonly query?: string
    readonly nodeID?: string
    readonly paths?: ReadonlyArray<string>
    readonly exists?: (path: string) => boolean
    readonly limit?: number
    readonly minScore?: number
    readonly now?: number
    readonly maxAgeDays?: number
  },
): RankResult {
  const now = options.now ?? Date.now()
  const limit = options.limit ?? 8
  const minScore = options.minScore ?? 0.25
  const removals = plan(lessons, {
    now,
    exists: options.exists ?? (() => true),
    maxAgeDays: options.maxAgeDays,
  })
  const removedMap = new Map(removals.map((r) => [r.id, r.reason]))
  const excluded: Array<ExcludedLesson> = removals.map((r) => ({
    id: r.id,
    handle: handleOf(r.id),
    reason: r.reason,
  }))

  const qTokens = lessonTokens(options.query ?? "")
  const qPaths = (options.paths ?? []).map((p) => p.toLowerCase())

  const scored: Array<RankedLesson> = []
  for (const lesson of lessons) {
    if (removedMap.has(lesson.id)) continue
    const textLower = lesson.text.toLowerCase()
    const pathHit = qPaths.some((p) =>
      lesson.paths.some((lp) => lp.toLowerCase() === p || lp.toLowerCase().includes(p) || p.includes(lp.toLowerCase())),
    )
    const nodeHit = options.nodeID !== undefined && lesson.nodeID === options.nodeID
    const tokenHits = qTokens.filter((token) => textLower.includes(token))
    const denom = Math.max(1, Math.min(qTokens.length, 6))
    const lexical = qTokens.length > 0 ? tokenHits.length / denom : 0
    const ageDays = Math.max(0, (now - lesson.at) / 86_400_000)
    const recency = 0.12 * Math.exp(-ageDays / 30)

    const score = Number((lexical * 1.1 + (pathHit ? 0.55 : 0) + (nodeHit ? 0.3 : 0) + recency).toFixed(4))
    if ((qTokens.length > 0 || qPaths.length > 0 || options.nodeID !== undefined) && !pathHit && !nodeHit && tokenHits.length === 0) {
      excluded.push({ id: lesson.id, handle: handleOf(lesson.id), reason: "irrelevant" })
      continue
    }
    if (score < minScore) {
      excluded.push({ id: lesson.id, handle: handleOf(lesson.id), reason: "irrelevant" })
      continue
    }
    const reasons = [
      ...(pathHit ? ["path match"] : []),
      ...(nodeHit ? [`role ${lesson.nodeID}`] : []),
      ...(tokenHits.length > 0 ? [`matched ${tokenHits.slice(0, 3).join(", ")}`] : []),
    ]
    scored.push({
      lesson,
      handle: handleOf(lesson.id),
      score,
      reason: reasons.join(" · ") || "recent verified lesson",
    })
  }

  const ordered = scored.toSorted((a, b) => b.score - a.score || b.lesson.at - a.lesson.at)
  const selected = ordered.slice(0, limit)
  ordered.slice(limit).forEach((item) => {
    excluded.push({ id: item.lesson.id, handle: item.handle, reason: "limit" })
  })
  return { selected, excluded }
}
