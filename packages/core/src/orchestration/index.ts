export * as OrchestrationIndex from "./index.js"

import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"

/**
 * The long-term feature memory: `<git common dir>/opencode-agent/INDEX.json` records every completed orchestration run with
 * the files and symbols it touched, why, and what it learned, so a worker can ask "why does this exist?" by symbol or path
 * instead of reading git logs. Like the other memory files it lives beside the repository, never in its history.
 */

export const MAX_ENTRIES = 500

export interface Entry {
  readonly runID: string
  readonly at: number
  readonly mission: string
  readonly rationale: string
  readonly files: ReadonlyArray<string>
  readonly symbols: ReadonlyArray<string>
  readonly lessons: ReadonlyArray<string>
}

const file = (memory: string) => path.join(memory, "INDEX.json")

const load = async (memory: string): Promise<ReadonlyArray<Entry>> => {
  const text = await fs.readFile(file(memory), "utf8").catch(() => undefined)
  if (text === undefined) return []
  try {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) ? (parsed as ReadonlyArray<Entry>) : []
  } catch {
    // A torn or hand-edited file must not stop a run; the next record starts the index again.
    return []
  }
}

/** Names declared on the added lines of a zero-context diff: functions, classes, constants, types, interfaces, enums. */
export const symbolsOf = (diff: string) => [
  ...new Set(
    diff
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .flatMap((line) => {
        const name = /^\+\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/.exec(line)?.[1]
        return name ? [name] : []
      }),
  ),
]

/** Appends one run, newest last, keeping the newest MAX_ENTRIES live and archiving the rest. Written whole and renamed, so a crash never leaves half a file. */
export const record = (memory: string | undefined, entry: Entry) =>
  memory === undefined
    ? Effect.void
    : Effect.promise(async () => {
        await fs.mkdir(memory, { recursive: true })
        const all = [...(await load(memory)).filter((item) => item.runID !== entry.runID), entry]
        const next = all.slice(-MAX_ENTRIES)
        // Older runs leave the live index but are kept, one JSON object per line, so nothing is lost for good (`CH-19`).
        const older = all.slice(0, all.length - next.length)
        if (older.length > 0)
          await fs.appendFile(path.join(memory, "INDEX.archive.jsonl"), older.map((item) => `${JSON.stringify(item)}\n`).join(""))
        const temp = `${file(memory)}.${process.pid}`
        await fs.writeFile(temp, `${JSON.stringify(next, null, 2)}\n`)
        await fs.rename(temp, file(memory))
      }).pipe(Effect.orElseSucceed(() => undefined))

/** Runs that touched a symbol or a path (case-insensitive, substring), newest first. */
export const lookup = (memory: string | undefined, query: string, limit = 5) =>
  memory === undefined || query.trim() === ""
    ? Effect.succeed([] as ReadonlyArray<Entry>)
    : Effect.promise(async () => {
        const wanted = query.trim().toLowerCase()
        return (await load(memory))
          .filter((item) => [...item.symbols, ...item.files].some((name) => name.toLowerCase().includes(wanted)))
          .toReversed()
          .slice(0, limit)
      }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Entry>))

export interface SearchHit {
  readonly entry: Entry
  readonly handle: string
  readonly score: number
  readonly reason: string
}

export const handleOf = (runID: string) => `index://${runID}`

const INDEX_STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "have", "into", "about", "in", "on", "of", "to"])

function indexTokens(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((token) => token.length >= 2 && !INDEX_STOP.has(token)),
    ),
  ]
}

/** Retrieves one past run record by runID (for `index://<runID>` progressive disclosure). */
export const get = (memory: string | undefined, runID: string) =>
  memory === undefined || runID.trim() === ""
    ? Effect.succeed(undefined as Entry | undefined)
    : Effect.promise(async () => (await load(memory)).find((item) => item.runID === runID)).pipe(
        Effect.orElseSucceed(() => undefined as Entry | undefined),
      )

/**
 * Multi-field relevance search across `mission`, `rationale`, `lessons`, `files`, and `symbols`
 * with recency decay and relevance cutoff.
 */
export const search = (
  memory: string | undefined,
  query: string,
  options?: {
    readonly paths?: ReadonlyArray<string>
    readonly limit?: number
    readonly minScore?: number
    readonly now?: number
  },
): Effect.Effect<ReadonlyArray<SearchHit>> =>
  memory === undefined || (query.trim() === "" && (options?.paths?.length ?? 0) === 0)
    ? Effect.succeed([])
    : Effect.promise(async () => {
        const now = options?.now ?? Date.now()
        const limit = options?.limit ?? 5
        const minScore = options?.minScore ?? 0.25
        const qTokens = indexTokens(query)
        const qPaths = (options?.paths ?? []).map((p) => p.toLowerCase())
        const entries = await load(memory)

        const scored = entries.flatMap((entry) => {
          const textBlob = [entry.mission, entry.rationale, ...entry.lessons].join(" ").toLowerCase()
          const fileSymbolBlob = [...entry.files, ...entry.symbols].join(" ").toLowerCase()
          const textHits = qTokens.filter((token) => textBlob.includes(token))
          const symbolFileHits = qTokens.filter((token) => fileSymbolBlob.includes(token))
          const pathMatch = qPaths.some((p) => entry.files.some((f) => f.toLowerCase().includes(p) || p.includes(f.toLowerCase())))
          if (textHits.length === 0 && symbolFileHits.length === 0 && !pathMatch) return []

          const denom = Math.max(1, Math.min(qTokens.length, 6))
          const lexical = textHits.length / denom + (symbolFileHits.length / denom) * 0.65 + (pathMatch ? 0.5 : 0)
          const ageDays = Math.max(0, (now - entry.at) / 86_400_000)
          const recency = 0.15 * Math.exp(-ageDays / 30)
          const score = Number((lexical + recency).toFixed(4))
          if (score < minScore) return []

          const matched = [...new Set([...symbolFileHits, ...textHits])].slice(0, 4)
          return [
            {
              entry,
              handle: handleOf(entry.runID),
              score,
              reason: pathMatch
                ? `path overlap & matched ${matched.join(", ") || "mission"}`
                : `matched ${matched.join(", ")}`,
            },
          ]
        })

        return scored.toSorted((a, b) => b.score - a.score || b.entry.at - a.entry.at).slice(0, limit)
      }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<SearchHit>))
