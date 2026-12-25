export * as MemoryStore from "./store.js"

import path from "path"
import { Database as Sqlite } from "bun:sqlite"
import { and, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Database } from "../database/database.js"
import { LearningExperience } from "../learning/experience.js"
import { Token } from "../util/token.js"
import { MemoryEntryTable } from "./sql.js"

/**
 * `X5`: one memory store. Laptop notes and preferences, a project's home-memory notes, learned lessons and distilled
 * heuristics are imported once into one table, each entry with its source and scope; after that the store is where memory
 * is written. The import copies and never deletes or changes the old files, and an entry that already exists is kept,
 * so a re-import cannot undo an edit.
 */

export type Entry = typeof MemoryEntryTable.$inferSelect

export interface Legacy {
  /** The laptop home that holds `MEMORY.md`, `PREFS.md` and `apps/`. */
  readonly laptop?: string
  /** A repository whose `.opencode/learning/lessons.db` and `.opencode/memory/distilled_heuristics.json` to read. */
  readonly repo?: string
}

export interface SearchQuery {
  readonly query: string
  readonly projectID?: string
  readonly sessionID?: string
  readonly scope?: string
  readonly category?: Orchestration.MemoryCategory
  readonly paths?: ReadonlyArray<string>
  readonly limit?: number
  readonly maxTokens?: number
  readonly minScore?: number
  readonly now?: number
}

export interface SearchResult {
  readonly items: ReadonlyArray<Orchestration.RetrievedKnowledgeItem>
  readonly excluded: ReadonlyArray<Orchestration.ExcludedKnowledgeItem>
  readonly conflicts: ReadonlyArray<Orchestration.MemoryConflict>
  readonly totalScanned: number
}

export interface Interface {
  readonly list: (scope?: string) => Effect.Effect<ReadonlyArray<Entry>>
  readonly get: (scope: string, key: string) => Effect.Effect<Entry | undefined>
  readonly put: (input: {
    readonly scope: string
    readonly key: string
    readonly value: string
    readonly source: string
    readonly meta?: LearningExperience.Provenance
  }) => Effect.Effect<Entry>
  /** True when an entry was removed. */
  readonly remove: (scope: string, key: string) => Effect.Effect<boolean>
  /** Copy entries that are not in the store yet; returns how many each source added. */
  readonly add: (entries: ReadonlyArray<Omit<Entry, "time_created" | "time_updated" | "meta">>) => Effect.Effect<number>
  readonly importLegacy: (input: Legacy) => Effect.Effect<Readonly<Record<string, number>>>
  /** Relevance-per-token ranked retrieval with strict project/session isolation, temporal supersession, and conflict detection. */
  readonly search: (query: SearchQuery) => Effect.Effect<SearchResult>
  /** Progressive disclosure resolution for `memory://<scope>/<key>` handles with scope isolation. */
  readonly resolveHandle: (
    handle: string,
    options?: { readonly projectID?: string; readonly sessionID?: string },
  ) => Effect.Effect<Entry | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/MemoryStore") {}

const LINE = /^- ([^:\n]+): (.*)$/
const VALUE_LIMIT = 20_000

/** `- key: value` lines of a laptop Markdown file. */
export const lines = (text: string) =>
  text.split("\n").flatMap((line) => {
    const match = LINE.exec(line)
    return match?.[1] !== undefined && match[2] !== undefined ? [{ key: match[1].trim(), value: match[2].trim() }] : []
  })

/** Everything the legacy stores hold, as store entries. Reads only. */
export const legacy = async (input: Legacy & { readonly data: string }) => {
  const read = (file: string) => Bun.file(file).text().catch(() => "")
  const laptop = input.laptop
    ? [
        ...lines(await read(path.join(input.laptop, "MEMORY.md"))).map((entry) => ({ ...entry, scope: "laptop:memory", source: "laptop" })),
        ...lines(await read(path.join(input.laptop, "PREFS.md"))).map((entry) => ({ ...entry, scope: "laptop:prefs", source: "laptop" })),
        ...(
          await Promise.all(
            (await files(path.join(input.laptop, "apps"), ".md")).map(async (file) =>
              lines(await read(file)).map((entry) => ({ ...entry, scope: `laptop:app:${path.basename(file, ".md")}`, source: "laptop" })),
            ),
          )
        ).flat(),
      ]
    : []
  // Home memory: `<data>/memory/<project id>/memory/**`, one entry per note file.
  const projects = await directories(path.join(input.data, "memory"))
  const home = (
    await Promise.all(
      projects.map(async (project) =>
        Promise.all(
          (await files(path.join(input.data, "memory", project, "memory"), "")).map(async (file) => ({
            scope: `project:${project}`,
            key: path.relative(path.join(input.data, "memory", project, "memory"), file),
            value: (await read(file)).slice(0, VALUE_LIMIT),
            source: "home-memory",
          })),
        ),
      ),
    )
  ).flat()
  const lessons = input.repo ? lessonRows(path.join(input.repo, ".opencode", "learning", "lessons.db")) : []
  const heuristics = input.repo ? heuristicRows(await read(path.join(input.repo, ".opencode", "memory", "distilled_heuristics.json"))) : []
  return [...laptop, ...home, ...lessons, ...heuristics].filter((entry) => entry.key.length > 0 && entry.value.length > 0)
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "what", "which", "when", "where", "how",
  "should", "could", "would", "into", "about", "your", "their", "there", "then", "than", "also", "just",
  "more", "some", "only", "very", "here", "been", "being", "does", "done", "make", "need", "want", "will",
])

export const handleOf = (scope: string, key: string) => `memory://${scope}/${key}`

export function parseHandle(handle: string): { readonly scope: string; readonly key: string } | undefined {
  if (!handle.startsWith("memory://")) return undefined
  const body = handle.slice("memory://".length)
  const slash = body.indexOf("/")
  if (slash <= 0 || slash >= body.length - 1) return undefined
  return { scope: body.slice(0, slash), key: body.slice(slash + 1) }
}

const LEARNED_CATEGORY: Readonly<Record<LearningExperience.Kind, Orchestration.MemoryCategory>> = {
  implementation_pattern: "procedural",
  task_strategy: "procedural",
  tool_usage: "procedural",
  environment_fix: "project",
  user_correction: "user",
  preference: "user",
  decision: "project",
  recovery_strategy: "procedural",
  failed_approach: "failure",
  verification_technique: "procedural",
  procedure: "procedural",
  dependency_compat: "project",
  research_technique: "procedural",
  agent_allocation: "skill",
  skill_performance: "skill",
}

/** Infers the logical memory category (12-category taxonomy) from an entry's scope, key, and source. */
export function inferCategory(entry: Pick<Entry, "scope" | "key" | "source" | "value">): Orchestration.MemoryCategory {
  const learned = LearningExperience.kindOfKey(entry.key)
  if (learned) return LEARNED_CATEGORY[learned]
  if (entry.source === "lessons" || entry.scope.startsWith("lessons:") || entry.key.startsWith("lesson:")) return "failure"
  if (entry.key.startsWith("capsule:") || entry.scope.startsWith("mission:")) return "mission"
  if (entry.key.startsWith("skill:") || entry.scope.startsWith("skill:")) return "skill"
  if (entry.key.startsWith("artifact:") || entry.scope.startsWith("artifact:")) return "artifact"
  if (entry.key.startsWith("blackboard:") || entry.scope.startsWith("shared:")) return "shared"
  if (entry.key.startsWith("workflow:") || entry.source === "heuristics" || entry.key.startsWith("heuristic:")) return "procedural"
  if (entry.key.startsWith("episode:") || entry.scope.startsWith("episode:")) return "episodic"
  if (entry.scope.startsWith("session:")) return "working"
  if (entry.scope === "laptop:prefs" || entry.scope.startsWith("user:") || entry.source === "you") {
    return entry.scope.startsWith("project:") ? "project" : "user"
  }
  if (entry.scope.startsWith("project:")) return "project"
  if (entry.key.includes("superseded") || entry.key.startsWith("temporal:")) return "temporal"
  return "semantic"
}

/** Strict scope isolation: prevents cross-project and cross-session memory leakage and excludes internal markers. */
export function isScopeVisible(
  scope: string,
  context: { readonly projectID?: string; readonly sessionID?: string; readonly scope?: string },
): boolean {
  if (scope === "store" || scope.startsWith("executive:")) return false
  // Enforce project and session ownership BEFORE applying caller's optional scope filter.
  if (scope.startsWith("project:")) {
    if (context.projectID === undefined || scope !== `project:${context.projectID}`) return false
  }
  if (scope.startsWith("session:")) {
    if (context.sessionID === undefined || scope !== `session:${context.sessionID}`) return false
  }
  if (context.scope !== undefined) return scope === context.scope
  return true
}

function tokenize(text: string): ReadonlyArray<string> {
  return [
    ...new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((word) => word.length >= 2 && !STOP_WORDS.has(word)),
    ),
  ]
}

const DIRECTIVE_OPPOSITES: ReadonlyArray<readonly [RegExp, RegExp, string]> = [
  [/\bbun\b/i, /\bnpm\b/i, "package-manager"],
  [/\byarn\b/i, /\bnpm\b/i, "package-manager"],
  [/\bpnpm\b/i, /\bnpm\b/i, "package-manager"],
  [/\btabs\b/i, /\bspaces\b/i, "indentation"],
  [/\bnever\b/i, /\balways\b/i, "directive-polarity"],
]

/** Detects conflicting memories sharing a normalized key or opposing directives across scopes. */
export function detectConflicts(entries: ReadonlyArray<Entry>): ReadonlyArray<Orchestration.MemoryConflict> {
  const byKey = new Map<string, Array<Entry>>()
  entries.forEach((entry) => {
    const norm = entry.key.trim().toLowerCase()
    const bucket = byKey.get(norm)
    if (bucket) {
      bucket.push(entry)
      return
    }
    byKey.set(norm, [entry])
  })

  const conflicts: Array<Orchestration.MemoryConflict> = []
  byKey.forEach((group, normKey) => {
    if (group.length < 2) return
    const uniqueValues = new Set(group.map((entry) => entry.value.trim().toLowerCase()))
    if (uniqueValues.size < 2) return
    const sorted = group.toSorted((a, b) => b.time_updated - a.time_updated)
    const directiveMatch = DIRECTIVE_OPPOSITES.find(
      ([left, right]) =>
        sorted.some((item) => left.test(item.value)) && sorted.some((item) => right.test(item.value)),
    )
    const hint =
      sorted[0]!.scope.startsWith("project:") && sorted.some((item) => item.scope === "global")
        ? `Project-scoped entry (${sorted[0]!.scope}) takes precedence over global entry unless overridden by current user prompt.`
        : `Multiple conflicting entries exist for "${normKey}"${directiveMatch ? ` (${directiveMatch[2]})` : ""}; prefer the newest user-confirmed record.`
    conflicts.push({
      id: `conflict:${normKey}`,
      topic: normKey,
      entries: sorted.map((item) => ({
        handle: handleOf(item.scope, item.key),
        scope: item.scope,
        value: item.value.slice(0, 240),
        observedAt: item.time_updated,
        verified: item.source === "you",
      })),
      resolutionHint: hint,
    })
  })
  return conflicts
}

function scoreEntry(
  entry: Entry,
  queryTokens: ReadonlyArray<string>,
  queryPaths: ReadonlyArray<string>,
  query: SearchQuery,
  now: number,
): { readonly score: number; readonly reason: string } {
  const haystack = `${entry.key} ${entry.value} ${entry.scope}`.toLowerCase()
  const entryTokens = new Set(tokenize(haystack))
  const directHits = queryTokens.filter((token) => entryTokens.has(token) || haystack.includes(token))
  const tokenCoverage = queryTokens.length === 0 ? 0.5 : directHits.length / Math.max(1, Math.min(queryTokens.length, 6))
  const pathHit = queryPaths.some((p) => haystack.includes(p.toLowerCase())) ? 0.45 : 0

  // Scope affinity: session > project > user/prefs > global/lessons
  const scopeBoost =
    query.sessionID && entry.scope === `session:${query.sessionID}`
      ? 0.35
      : query.projectID && entry.scope === `project:${query.projectID}`
        ? 0.3
        : entry.scope === "laptop:prefs" || entry.source === "you"
          ? 0.25
          : 0.05

  // User-confirmed provenance weight
  const provenanceBoost = entry.source === "you" ? 0.25 : entry.source === "lessons" ? 0.12 : 0.05

  // Smooth recency decay (30-day half-life)
  const ageDays = Math.max(0, (now - entry.time_updated) / 86_400_000)
  const recency = 0.15 * Math.exp(-ageDays / 30)

  const lexical = tokenCoverage * 1.1 + pathHit
  // When a query is supplied, require at least some lexical/path relevance or explicit key match (avoid unrelated noise)
  if (queryTokens.length > 0 && lexical === 0) {
    const keyTokens = tokenize(entry.key)
    const semanticTopicHit =
      keyTokens.some((kt) => query.query.toLowerCase().includes(kt)) ||
      (entry.key.includes("pkg") && /\b(package\s+manager|bun|npm|yarn|pnpm|scripts?)\b/i.test(query.query)) ||
      (entry.key.includes("manager") && /\b(package\s+manager|bun|npm|yarn|pnpm)\b/i.test(query.query))
    if (!semanticTopicHit) return { score: 0, reason: "no lexical or topical overlap with active query" }
    return {
      score: Number((0.45 + scopeBoost + provenanceBoost + recency).toFixed(4)),
      reason: `topical key match (${entry.key}) in ${entry.scope}`,
    }
  }

  const total = lexical + scopeBoost + provenanceBoost + recency
  const reasonParts = [
    directHits.length > 0 ? `matched ${directHits.slice(0, 3).join(", ")}` : "scope/recency match",
    entry.source === "you" ? "user-confirmed" : entry.source,
    entry.scope,
  ]
  return { score: Number(total.toFixed(4)), reason: reasonParts.join(" · ") }
}

/** Pure relevance-per-token ranker with strict isolation, supersession, conflict detection, and budget stopping. */
export function rankEntries(entries: ReadonlyArray<Entry>, query: SearchQuery): SearchResult {
  const now = query.now ?? Date.now()
  const visible = entries.filter((entry) => isScopeVisible(entry.scope, query))
  const categoryFiltered =
    query.category === undefined ? visible : visible.filter((entry) => inferCategory(entry) === query.category)

  const conflicts = detectConflicts(categoryFiltered)
  const conflictByHandle = new Map<string, string>()
  const supersededHandles = new Set<string>()
  conflicts.forEach((conflict) => {
    const winner = conflict.entries[0]
    conflict.entries.forEach((item, index) => {
      conflictByHandle.set(item.handle, conflict.id)
      // Lower-precedence global entry is marked superseded when a matching project entry exists.
      if (index > 0 && winner && winner.scope.startsWith("project:") && item.scope === "global") {
        supersededHandles.add(item.handle)
      }
    })
  })

  const queryTokens = tokenize(query.query)
  const queryPaths = query.paths ?? []
  const minScore = query.minScore ?? (queryTokens.length > 0 ? 0.35 : 0.05)
  const maxTokens = query.maxTokens ?? 1_800
  const limit = query.limit ?? 12

  const scored = categoryFiltered.map((entry) => {
    const handle = handleOf(entry.scope, entry.key)
    const category = inferCategory(entry)
    const tokenCost = Math.max(1, Token.estimate(`${entry.key}: ${entry.value}`))
    const evaluated = scoreEntry(entry, queryTokens, queryPaths, query, now)
    const superseded = supersededHandles.has(handle)
    const effectiveScore = superseded ? evaluated.score * 0.45 : evaluated.score
    const relevancePerToken = Number(((effectiveScore / Math.max(8, tokenCost)) * 100).toFixed(4))
    return {
      entry,
      handle,
      category,
      tokenCost,
      score: effectiveScore,
      relevancePerToken,
      superseded,
      conflictWith: conflictByHandle.get(handle),
      reason: superseded ? `${evaluated.reason} (superseded by project scope)` : evaluated.reason,
    }
  })

  const excluded: Array<Orchestration.ExcludedKnowledgeItem> = []
  const candidates = scored
    .filter((item) => {
      // `§7.5` negative transfer: runs that carried this learned item ended badly more often than well.
      if (item.entry.meta && LearningExperience.harmful(item.entry.meta)) {
        excluded.push({
          handle: item.handle,
          category: item.category,
          title: item.entry.key,
          reason: `held back: runs that carried it failed ${item.entry.meta.failures} of ${item.entry.meta.uses} times (negative transfer)`,
          tokenCost: item.tokenCost,
        })
        return false
      }
      if (item.score < minScore) {
        excluded.push({
          handle: item.handle,
          category: item.category,
          title: item.entry.key,
          reason: item.score === 0 ? "irrelevant to current query" : `below relevance cutoff (${item.score})`,
          tokenCost: item.tokenCost,
        })
        return false
      }
      return true
    })
    .toSorted((a, b) => b.score - a.score || b.relevancePerToken - a.relevancePerToken || b.entry.time_updated - a.entry.time_updated)

  const selected: Array<Orchestration.RetrievedKnowledgeItem> = []
  const seenValues = new Set<string>()
  let usedTokens = 0

  for (const item of candidates) {
    const fingerprint = item.entry.value.trim().toLowerCase().replace(/\s+/g, " ")
    if (seenValues.has(fingerprint)) {
      excluded.push({
        handle: item.handle,
        category: item.category,
        title: item.entry.key,
        reason: "duplicate content",
        tokenCost: item.tokenCost,
      })
      continue
    }
    if (selected.length >= limit) {
      excluded.push({
        handle: item.handle,
        category: item.category,
        title: item.entry.key,
        reason: "retrieval limit reached (available via context_fetch)",
        tokenCost: item.tokenCost,
      })
      continue
    }
    if (usedTokens + item.tokenCost > maxTokens && selected.length > 0) {
      excluded.push({
        handle: item.handle,
        category: item.category,
        title: item.entry.key,
        reason: "token budget reached (available via context_fetch)",
        tokenCost: item.tokenCost,
      })
      continue
    }
    seenValues.add(fingerprint)
    usedTokens += item.tokenCost
    selected.push({
      id: `${item.entry.scope}:${item.entry.key}`,
      handle: item.handle,
      category: item.category,
      source: item.entry.source,
      scope: item.entry.scope,
      title: item.entry.key,
      summary: item.entry.value,
      score: item.score,
      tokenCost: item.tokenCost,
      relevancePerToken: item.relevancePerToken,
      // A learned entry counts as verified only when the person confirmed it or verification evidence backs it.
      verified: item.entry.source === "you" || ["verified", "confirmed"].includes(LearningExperience.trustOfSource(item.entry.source) ?? ""),
      provenance: `${item.entry.source} (${item.entry.scope})`,
      observedAt: item.entry.time_updated,
      ...(item.superseded ? { superseded: true } : {}),
      ...(item.conflictWith ? { conflictWith: item.conflictWith } : {}),
      reason: item.reason,
    })
  }

  return {
    items: selected,
    excluded,
    conflicts,
    totalScanned: visible.length,
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const global = yield* Global.Service
    const find = (scope: string, key: string) =>
      db.select().from(MemoryEntryTable).where(and(eq(MemoryEntryTable.scope, scope), eq(MemoryEntryTable.key, key))).get().pipe(Effect.orDie)
    const add: Interface["add"] = (entries) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const before = (yield* db.select().from(MemoryEntryTable).all().pipe(Effect.orDie)).length
        for (const entry of entries)
          yield* db
            .insert(MemoryEntryTable)
            .values({ ...entry, value: entry.value.slice(0, VALUE_LIMIT), time_created: now, time_updated: now })
            .onConflictDoNothing()
            .run()
            .pipe(Effect.orDie)
        return (yield* db.select().from(MemoryEntryTable).all().pipe(Effect.orDie)).length - before
      })
    const service: Interface = {
      list: (scope) =>
        (scope === undefined
          ? db.select().from(MemoryEntryTable).all()
          : db.select().from(MemoryEntryTable).where(eq(MemoryEntryTable.scope, scope)).all()
        ).pipe(Effect.orDie),
      get: (scope, key) => find(scope, key),
      put: (input) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          const value = input.value.replace(/\s*\n\s*/g, input.scope.startsWith("laptop:") ? " " : "\n").slice(0, VALUE_LIMIT)
          yield* db
            .insert(MemoryEntryTable)
            .values({ ...input, value, meta: input.meta ?? null, time_created: now, time_updated: now })
            .onConflictDoUpdate({
              target: [MemoryEntryTable.scope, MemoryEntryTable.key],
              set: { value, source: input.source, ...(input.meta ? { meta: input.meta } : {}), time_updated: now },
            })
            .run()
            .pipe(Effect.orDie)
          return (yield* find(input.scope, input.key))!
        }),
      remove: (scope, key) =>
        Effect.gen(function* () {
          if (!(yield* find(scope, key))) return false
          yield* db.delete(MemoryEntryTable).where(and(eq(MemoryEntryTable.scope, scope), eq(MemoryEntryTable.key, key))).run().pipe(Effect.orDie)
          return true
        }),
      add,
      importLegacy: (input) =>
        Effect.gen(function* () {
          // Each source is imported once per origin; a marker row remembers it, so an entry removed later is not brought back.
          const origin = (source: string) => (source === "laptop" ? input.laptop : source === "home-memory" ? global.data : input.repo) ?? ""
          const entries = yield* Effect.promise(() => legacy({ ...input, data: global.data }))
          const counts: Record<string, number> = {}
          for (const [source, group] of Map.groupBy(entries, (entry) => entry.source)) {
            const marker = `imported:${source}:${origin(source)}`
            if (yield* find("store", marker)) continue
            counts[source] = yield* add(group)
            yield* add([{ scope: "store", key: marker, value: String(counts[source]), source: "store" }])
          }
          return counts
        }),
      search: (query) =>
        Effect.gen(function* () {
          const now = query.now ?? (yield* Clock.currentTimeMillis)
          const rows = yield* (query.scope === undefined
            ? db.select().from(MemoryEntryTable).all()
            : db.select().from(MemoryEntryTable).where(eq(MemoryEntryTable.scope, query.scope)).all()
          ).pipe(Effect.orDie)
          return rankEntries(rows, { ...query, now })
        }),
      resolveHandle: (handle, options) =>
        Effect.gen(function* () {
          const parsed = parseHandle(handle)
          if (!parsed) return undefined
          if (!isScopeVisible(parsed.scope, { projectID: options?.projectID, sessionID: options?.sessionID })) {
            return undefined
          }
          return yield* find(parsed.scope, parsed.key)
        }),
    }
    return Service.of(service)
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Global.node] })

async function files(dir: string, extension: string): Promise<string[]> {
  const entries = await Array.fromAsync(new Bun.Glob(extension ? `*${extension}` : "**/*").scan({ cwd: dir, onlyFiles: true })).catch(() => [] as string[])
  return entries.toSorted().map((entry) => path.join(dir, entry))
}

async function directories(dir: string) {
  const { readdir } = await import("fs/promises")
  return readdir(dir, { withFileTypes: true }).then(
    (entries) => entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name),
    () => [] as string[],
  )
}

function lessonRows(file: string) {
  if (!Bun.file(file).size) return []
  const db = new Sqlite(file, { readonly: true })
  const rows = db
    .query<{ fingerprint_hash: string; scope: string; lesson: string; remedy_command: string | null }, []>(
      "SELECT fingerprint_hash, scope, lesson, remedy_command FROM learned_lessons",
    )
    .all()
  db.close()
  return rows.map((row) => ({
    scope: row.scope === "global" ? "global" : `lessons:${row.scope}`,
    key: `lesson:${row.fingerprint_hash}`,
    value: row.remedy_command ? `${row.lesson}\nRemedy: ${row.remedy_command}` : row.lesson,
    source: "lessons",
  }))
}

function heuristicRows(text: string) {
  if (!text.trim()) return []
  const parsed: unknown = JSON.parse(text)
  const items = Array.isArray(parsed) ? parsed.map((item, index) => [String(index), item] as const) : Object.entries(parsed as Record<string, unknown>)
  return items.map(([key, item]) => ({
    scope: "global",
    key: `heuristic:${typeof item === "object" && item !== null && "ruleId" in item ? String(item.ruleId) : key}`,
    value: typeof item === "string" ? item : JSON.stringify(item),
    source: "heuristics",
  }))
}
