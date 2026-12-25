export * as WebSearchSearxng from "./searxng.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { Credential } from "@opencode/schema/credential"
import { Effect, Schema, Scope } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import { WebSearchMcp } from "./mcp.js"
import { WebSearchProvider } from "./provider.js"

const SearchResponse = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      title: Schema.NullOr(Schema.String).pipe(Schema.optional),
      content: Schema.NullOr(Schema.String).pipe(Schema.optional),
      publishedDate: Schema.NullOr(Schema.String).pipe(Schema.optional),
    }),
  ),
})

/** A self-hosted SearXNG's base URL: the stored key (set to the URL), else `SEARXNG_URL`. */
export const baseUrl = (credential: Credential.Value | undefined) =>
  (credential?.type === "key" ? credential.key : undefined) ?? process.env.SEARXNG_URL

/** Queries `<base>/search?format=json`; the instance must have the json format enabled in its settings. */
export const search = (http: HttpClient.HttpClient, base: string, query: string) =>
  Effect.gen(function* () {
    const url = new URL("search", base.endsWith("/") ? base : `${base}/`)
    url.searchParams.set("q", query)
    url.searchParams.set("format", "json")
    const response = yield* HttpClient.withScope(HttpClient.filterStatusOk(http))
      .execute(HttpClientRequest.get(url.toString()).pipe(HttpClientRequest.acceptJson))
      .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(SearchResponse)), WebSearchMcp.withTimeout("SearXNG web search"))
    return response.results.slice(0, 8).map((item) => {
      const published = item.publishedDate ? Date.parse(item.publishedDate) : NaN
      return {
        url: item.url,
        ...(item.title ? { title: item.title } : {}),
        ...(item.content ? { content: item.content } : {}),
        time: Number.isFinite(published) ? { published } : {},
      }
    })
  })

// shortcut: registered only when SEARXNG_URL is set, so a random provider pick never lands on an unconfigured instance; register always once integrations can mark a provider unavailable.
export const Plugin = define<HttpClient.HttpClient | Scope.Scope>({
  id: "opencode.websearch.searxng",
  effect: Effect.fn("WebSearch.searxng")(function* (ctx) {
    if (!process.env.SEARXNG_URL) return
    const http = yield* HttpClient.HttpClient
    yield* WebSearchProvider.register(ctx, {
      id: "searxng",
      name: "SearXNG",
      env: "SEARXNG_URL",
      execute: (input, credential) => {
        const base = baseUrl(credential)
        return base ? search(http, base, input.query) : Effect.fail(new Error("Set SEARXNG_URL to your SearXNG instance"))
      },
    })
  }),
})
