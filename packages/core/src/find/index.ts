export * as FindApi from "./index.js"

import { Effect } from "effect"
import { Credential } from "../credential.js"
import { KV } from "../kv.js"
import { FindAdapters } from "./adapters.js"
import { FindAsk } from "./ask.js"
import { FindCache } from "./cache.js"
import { FindInstall } from "./install.js"
import { FindUpdates } from "./updates.js"

/**
 * `F1`: one search across every source that needs no setup, through the cache and backoff layer. The marketplace and
 * awesome-list adapters need a URL chosen by the person, and Smithery's own API is gone (its servers are in the MCP registry), so
 * they are not part of the default search. The services are
 * passed in, so a route can take them when it is built and not on every request.
 */
export const make = (kv: KV.Interface, credentials: Credential.Interface, fetcher?: FindAdapters.Fetcher) => {
  const options = fetcher ? { fetcher } : {}
  const token = FindCache.githubToken().pipe(
    Effect.orElseSucceed(() => undefined),
    Effect.provideService(KV.Service, kv),
    Effect.provideService(Credential.Service, credentials),
  )
  /** `F6` step 1: quarantine and scan. Nothing is placed. */
  const prepare = (candidate: FindAdapters.Candidate) =>
    Effect.gen(function* () {
      const githubToken = yield* token
      return yield* FindInstall.prepare(candidate, {
        fetcher: fetcher ?? FindAdapters.defaultFetcher("github"),
        ...(githubToken ? { githubToken } : {}),
      })
    })
  return {
    search: (query: string) =>
      Effect.gen(function* () {
        const github = yield* token
        return yield* FindCache.searchAll(
          [
            FindAdapters.mcpRegistry(options),
            FindAdapters.github({ ...options, ...(github ? { token: github } : {}) }),
            FindAdapters.npm(options),
            FindAdapters.skillsSh(options),
          ],
          query,
        )
      }).pipe(Effect.provideService(KV.Service, kv), Effect.provideService(Credential.Service, credentials)),
    /** `F9`: reports only, changes nothing. */
    updates: () =>
      Effect.gen(function* () {
        const githubToken = yield* token
        return yield* FindUpdates.report({
          fetcher: fetcher ?? FindAdapters.defaultFetcher("github"),
          ...(githubToken ? { githubToken } : {}),
        })
      }),
    prepare,
    /** The prompt that answers a question about a found item from its own text. Nothing is placed. */
    ask: (candidate: FindAdapters.Candidate, question: string) =>
      FindAsk.prompt(candidate, question, { fetcher: fetcher ?? FindAdapters.defaultFetcher("github"), prepare }),
  }
}
