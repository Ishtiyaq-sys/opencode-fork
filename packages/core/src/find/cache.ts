export * as FindCache from "./cache.js"

import { Clock, Duration, Effect, Schema } from "effect"
import { Integration } from "@opencode/schema/integration"
import { Credential } from "../credential.js"
import { KV } from "../kv.js"
import { FindAdapters } from "./adapters.js"

/**
 * Database-backed `/find` source cache, rate-limit backoff and offline fallback (`F12`).
 * Persists per-source query responses and backoff windows in the SQLite `KV` table so no schema migration is required.
 */

const CACHE_PREFIX = "find:cache:"
const BACKOFF_PREFIX = "find:backoff:"
export const DEFAULT_TTL_MS = 15 * 60_000
export const DEFAULT_BACKOFF_MS = 60_000

const CachedCandidate = Schema.Struct({
  kind: Schema.Literals(["skill", "mcp", "plugin", "theme", "agent", "command", "library"]),
  name: Schema.String,
  description: Schema.String,
  source: Schema.Literals(["mcp-registry", "github", "npm", "skills-sh", "smithery", "claude-marketplace", "awesome-list", "local"]),
  sourceUrl: Schema.String,
  version: Schema.optionalKey(Schema.String),
  commit: Schema.optionalKey(Schema.String),
  stars: Schema.optionalKey(Schema.Number),
  license: Schema.optionalKey(Schema.String),
  lastPush: Schema.optionalKey(Schema.String),
  archived: Schema.Boolean,
  installSpec: Schema.String,
  apiVersion: Schema.optionalKey(Schema.String),
  unsupported: Schema.optionalKey(Schema.Array(Schema.String)),
  mcp: Schema.optionalKey(
    Schema.Struct({
      package: Schema.optionalKey(Schema.Struct({ type: Schema.String, identifier: Schema.String, version: Schema.optionalKey(Schema.String) })),
      remote: Schema.optionalKey(Schema.Struct({ type: Schema.String, url: Schema.String })),
      environment: Schema.Array(Schema.String),
    }),
  ),
})

const CacheEntry = Schema.Struct({
  cachedAt: Schema.Number,
  expiresAt: Schema.Number,
  candidates: Schema.Array(CachedCandidate),
})
type CacheEntry = typeof CacheEntry.Type

const BackoffEntry = Schema.Struct({
  until: Schema.Number,
  reason: Schema.String,
})

const decodeCache = Schema.decodeUnknownOption(CacheEntry)
const decodeBackoff = Schema.decodeUnknownOption(BackoffEntry)

const cacheKey = (source: FindAdapters.SourceName, query: string) =>
  `${CACHE_PREFIX}${source}:${query.trim().toLowerCase()}`

const backoffKey = (source: FindAdapters.SourceName) => `${BACKOFF_PREFIX}${source}`

export interface CachedOutcome extends FindAdapters.SourceOutcome {
  readonly fromCache: boolean
  readonly stale: boolean
  readonly ageMs?: number
}

/** Reads an optional GitHub bearer token from the credential store without ever reading credential files. */
export const githubToken = Effect.fn("FindCache.githubToken")(function* () {
  const credentials = yield* Credential.Service
  const entries = yield* credentials.list(Integration.ID.make("github"))
  const first = entries[0]
  if (!first) return undefined
  if (first.value.type === "oauth") return first.value.access
  if (first.value.type === "key") return first.value.key
  return undefined
})

/** Wraps one adapter with SQLite KV caching, rate-limit backoff and stale-while-offline fallback. */
export const queryCached = (
  adapter: FindAdapters.Adapter,
  query: string,
  options: { readonly ttlMs?: number; readonly timeout?: Duration.Input } = {},
) =>
  Effect.gen(function* () {
    const kv = yield* KV.Service
    const now = yield* Clock.currentTimeMillis
    const key = cacheKey(adapter.source, query)
    const rawCached = yield* kv.get(key)
    const parsedCached = rawCached !== undefined ? decodeCache(rawCached) : undefined
    const cached: CacheEntry | undefined = parsedCached && parsedCached._tag === "Some" ? parsedCached.value : undefined

    if (cached && cached.expiresAt > now) {
      return {
        source: adapter.source,
        ok: true,
        candidates: cached.candidates,
        fromCache: true,
        stale: false,
        ageMs: Math.max(0, now - cached.cachedAt),
      } satisfies CachedOutcome
    }

    const rawBackoff = yield* kv.get(backoffKey(adapter.source))
    const parsedBackoff = rawBackoff !== undefined ? decodeBackoff(rawBackoff) : undefined
    const backoff = parsedBackoff && parsedBackoff._tag === "Some" ? parsedBackoff.value : undefined
    if (backoff && backoff.until > now) {
      return {
        source: adapter.source,
        ok: cached !== undefined,
        candidates: cached?.candidates ?? [],
        error: backoff.reason,
        rateLimited: true,
        retryAfterMs: backoff.until - now,
        fromCache: cached !== undefined,
        stale: cached !== undefined,
        ...(cached ? { ageMs: Math.max(0, now - cached.cachedAt) } : {}),
      } satisfies CachedOutcome
    }

    const result = yield* FindAdapters.runAll([adapter], query, { timeout: options.timeout })
    const outcome = result.outcomes[0]!
    if (outcome.ok) {
      const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
      const entry: CacheEntry = {
        cachedAt: now,
        expiresAt: now + ttlMs,
        candidates: [...outcome.candidates],
      }
      yield* kv.set(key, entry as unknown as KV.Value)
      return {
        ...outcome,
        fromCache: false,
        stale: false,
        ageMs: 0,
      } satisfies CachedOutcome
    }

    if (outcome.rateLimited) {
      const waitMs = outcome.retryAfterMs ?? DEFAULT_BACKOFF_MS
      yield* kv.set(backoffKey(adapter.source), {
        until: now + waitMs,
        reason: outcome.error ?? `${adapter.source} rate limited`,
      })
    }

    return {
      ...outcome,
      ok: cached !== undefined,
      candidates: cached?.candidates ?? [],
      fromCache: cached !== undefined,
      stale: cached !== undefined,
      ...(cached ? { ageMs: Math.max(0, now - cached.cachedAt) } : {}),
    } satisfies CachedOutcome
  })

/** Runs every adapter in parallel through the SQLite cache and backoff layer (`F2` + `F12`). */
export const searchAll = (
  adapters: ReadonlyArray<FindAdapters.Adapter>,
  query: string,
  options: { readonly ttlMs?: number; readonly timeout?: Duration.Input } = {},
) =>
  Effect.gen(function* () {
    const outcomes = yield* Effect.forEach(adapters, (adapter) => queryCached(adapter, query, options), {
      concurrency: "unbounded",
    })
    const seen = new Set<string>()
    const candidates = outcomes.flatMap((outcome) =>
      outcome.candidates.filter((candidate) => {
        const key = `${candidate.kind}:${candidate.sourceUrl.toLowerCase()}:${candidate.name.toLowerCase()}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      }),
    )
    return { candidates, outcomes }
  })
