export * as Learn from "./learn.js"

/**
 * The deterministic parts of learn mode (X4): when a quiz card is next due, which areas of a repository a person writes by
 * hand and which they only ever delegate, and a seeded bug for a debugging drill. Pure; `scripts/learn.ts` owns the files,
 * the SQLite store and git.
 */
export interface Card {
  /** SM-2 ease factor, never below 1.3. */
  readonly ease: number
  /** Days until the next review. */
  readonly interval: number
  /** Consecutive successful reviews. */
  readonly reps: number
}

export const fresh: Card = { ease: 2.5, interval: 0, reps: 0 }
const DAY = 86_400_000

/** The next state after a review graded 0 (blackout) to 5 (perfect). A grade under 3 starts the card over tomorrow. */
export const review = (card: Card, grade: number): Card => {
  const q = Math.min(5, Math.max(0, Math.round(grade)))
  const ease = Math.max(1.3, card.ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  if (q < 3) return { ease, interval: 1, reps: 0 }
  const reps = card.reps + 1
  return { ease, reps, interval: reps === 1 ? 1 : reps === 2 ? 6 : Math.round(card.interval * ease) }
}

export const dueAt = (reviewedAt: number, card: Card) => reviewedAt + card.interval * DAY

/** One commit as `git log --numstat --format=@@%H|%ae|%B@@END` yields it, already split. */
export interface Commit {
  readonly author: string
  readonly message: string
  readonly files: ReadonlyArray<string>
}

export interface Area {
  readonly area: string
  /** Commits by the person with no AI co-author trailer. */
  readonly byHand: number
  /** Commits by the person that name an AI co-author. */
  readonly delegated: number
}

const AI_TRAILER = /^co-authored-by:.*\b(claude|copilot|gpt|openai|anthropic|gemini|cursor|codex)\b/im

/** The area of a path: its first two directories (`packages/core`), or the first when it is shallower. */
export const areaOf = (file: string) => file.split("/").slice(0, file.split("/").length > 2 ? 2 : 1).join("/")

/** Counts, per area, the person's commits written by hand against those they delegated. Most delegated first. */
export const skillMap = (commits: ReadonlyArray<Commit>, author: string): ReadonlyArray<Area> => {
  const areas = new Map<string, { byHand: number; delegated: number }>()
  for (const commit of commits.filter((item) => item.author.toLowerCase() === author.toLowerCase())) {
    const delegated = AI_TRAILER.test(commit.message)
    for (const area of new Set(commit.files.map(areaOf))) {
      const entry = areas.get(area) ?? { byHand: 0, delegated: 0 }
      areas.set(area, delegated ? { ...entry, delegated: entry.delegated + 1 } : { ...entry, byHand: entry.byHand + 1 })
    }
  }
  return [...areas.entries()]
    .map(([area, counts]) => ({ area, ...counts }))
    .toSorted((a, b) => b.delegated - b.byHand - (a.delegated - a.byHand) || a.area.localeCompare(b.area))
}

/** Splits the output of `git log --numstat --format=%x01%ae|%B%x02` into commits. */
export const parseLog = (output: string): ReadonlyArray<Commit> =>
  output.split("\u0001").flatMap((chunk) => {
    const [head, stats = ""] = chunk.split("\u0002")
    const author = head.split("|")[0]
    if (!author.includes("@")) return []
    const files = stats.split("\n").flatMap((line) => {
      const columns = line.split("\t")
      return columns.length === 3 && /^\d+$|^-$/.test(columns[0]) ? [columns[2].replace(/.*=> |[{}]/g, "")] : []
    })
    return [{ author, message: head.slice(author.length + 1), files }]
  })

/** A bug that can be planted by swapping one token, so a drill has something to find and a test to prove it. */
const SWAPS: ReadonlyArray<readonly [RegExp, string]> = [
  [/ === /, " !== "],
  [/ !== /, " === "],
  [/ <= /, " < "],
  [/ >= /, " > "],
  [/ < /, " <= "],
  [/ > /, " >= "],
  [/ && /, " || "],
  [/ \|\| /, " && "],
  [/ \+ /, " - "],
  [/ - /, " + "],
]

export interface Plant {
  readonly line: number
  readonly before: string
  readonly after: string
}

/** Every line where one swap can be planted, skipping comments and imports. Deterministic, so a seed picks the same site. */
export const sites = (source: string): ReadonlyArray<Plant & { readonly swap: number }> =>
  source.split("\n").flatMap((text, index) => {
    const code = text.trim()
    if (code === "" || /^(\/\/|#|\*|\/\*|import |export \* |from )/.test(code)) return []
    return SWAPS.flatMap(([pattern, replacement], swap) =>
      pattern.test(text) ? [{ line: index + 1, before: text, after: text.replace(pattern, replacement), swap }] : [],
    )
  })

export const plant = (source: string, site: Plant) =>
  source
    .split("\n")
    .map((text, index) => (index + 1 === site.line ? site.after : text))
    .join("\n")
