export * as ResearchTool from "./research.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { optional } from "@opencode/schema/schema"
import { Duration, Effect, Option, Ref, Schema } from "effect"
import { HttpClient } from "effect/http"
import { Blackboard } from "../../orchestration/blackboard.js"
import { Research } from "../../orchestration/research.js"
import { OrchestrationRun } from "../../orchestration/run.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { ContextIntelligence } from "../../session/context-intelligence.js"
import { WebSearch } from "../../websearch.js"
import { WebFetchTool } from "./webfetch.js"

export const name = "research"

const NO_PROVIDER =
  "No web search provider is configured. Run websearch once to choose one, or set SEARXNG_URL (self-hosted SearXNG), FIRECRAWL_API_KEY, TAVILY_API_KEY or EXA_API_KEY."

export const Input = Schema.Struct({
  question: Schema.String.annotate({ description: "The question to research." }),
  queries: Schema.Array(Schema.String)
    .pipe(optional)
    .annotate({ description: "Up to 5 search queries; defaults to the question itself." }),
  maxSources: Schema.Number.pipe(optional).annotate({ description: "Pages to read (default 6, at most 12)." }),
})

const PAGE_TIMEOUT = Duration.seconds(20)

export const Plugin = {
  id: "opencode.tool.research",
  effect: Effect.fn("ResearchTool.Plugin")(function* (ctx: Context) {
    const http = yield* HttpClient.HttpClient
    const permission = yield* Permission.Service
    const websearch = yield* WebSearch.Service
    const sessions = yield* Session.Service
    const blackboard = yield* Effect.serviceOption(Blackboard.Service)
    const runState = yield* Effect.serviceOption(OrchestrationRun.State)

    // The run findings belong to: the active orchestration node's, else the root session's default run, as blackboard_write does.
    const owner = (context: { readonly sessionID: Session.ID; readonly agent: string }) =>
      Effect.gen(function* () {
        const active = Option.isSome(runState) ? (yield* Ref.get(runState.value.active)).get(context.sessionID) : undefined
        if (active) return { runID: active.ctx.runID, nodeID: active.nodeID }
        let root = context.sessionID
        for (let depth = 0; depth < 8; depth++) {
          const parent = (yield* sessions.get(root).pipe(Effect.orElseSucceed(() => undefined)))?.parentID
          if (!parent) break
          root = parent
        }
        return { runID: ContextIntelligence.defaultArtifactRunID(root), nodeID: Orchestration.NodeID.make(context.agent) }
      })

    // Without a provider every call fails, and the model has MCP search tools to use instead.
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (name in event.tools && !(yield* websearch.available())) delete event.tools[name]
      }),
    )

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: true },
          description:
            "Research a question on the web: runs searches, reads the top pages, and returns a report of passages quoted from them, each with an [n] citation, a reliability score per source, and numbers that disagree across sources. Findings are also recorded on the blackboard. Use it for questions that need several current sources; use websearch for a quick lookup.",
          input: Input,
          output: Schema.Json,
          execute: (input, context) =>
            Effect.gen(function* () {
              const question = input.question.trim()
              if (!question) return yield* new ToolFailure({ message: "question is empty" })
              const queries = (input.queries?.map((q) => q.trim()).filter(Boolean) ?? []).slice(0, 5)
              if (queries.length === 0) queries.push(question)
              const max = Math.min(12, Math.max(1, Math.floor(input.maxSources ?? 6)))
              if (!(yield* websearch.available())) return yield* new ToolFailure({ message: NO_PROVIDER })
              yield* permission.assert({ action: "websearch", resources: queries, save: ["*"], metadata: { queries }, ...Permission.invocation(context) })

              const searchErrors: string[] = []
              const results = (yield* Effect.forEach(
                queries,
                (query) =>
                  websearch.query({ query }, { sessionID: context.sessionID }).pipe(
                    Effect.catchTag("WebSearch.ProviderRequired", (error) =>
                      websearch.query({ query, providerID: WebSearch.Connected }, { sessionID: context.sessionID }).pipe(Effect.mapError(() => error)),
                    ),
                    Effect.map((r) => r.results),
                    Effect.catch((e) => {
                      if ((e as { _tag?: string })._tag === "WebSearch.ProviderRequired") return Effect.fail(new ToolFailure({ message: NO_PROVIDER }))
                      searchErrors.push(`search "${query}": ${(e as Error).message ?? String(e)}`)
                      return Effect.succeed([] as readonly WebSearch.Result[])
                    }),
                  ),
                { concurrency: 3 },
              )).flat()
              const seen = new Set<string>()
              const picked = results.filter((r) => {
                const url = r.url.split("#")[0]!
                if (seen.has(url) || !URL.canParse(url) || WebFetchTool.isPrivateHost(new URL(url).hostname)) return false
                seen.add(url)
                return true
              }).slice(0, max)
              if (picked.length === 0)
                return yield* new ToolFailure({ message: `No search results${searchErrors.length ? `: ${searchErrors.join("; ")}` : ""}` })

              const urls = picked.map((r) => r.url.split("#")[0]!)
              yield* permission.assert({ action: "webfetch", resources: urls, metadata: { urls }, ...Permission.invocation(context) })
              const check = (next: string) =>
                permission.assertNotDenied({ action: "webfetch", resources: [next], ...Permission.invocation(context) })
              const failed = [...searchErrors]
              const pages = yield* Effect.forEach(
                picked,
                (r, i) =>
                  WebFetchTool.fetchText(http, check, urls[i]!).pipe(
                    Effect.timeoutOrElse({ duration: PAGE_TIMEOUT, orElse: () => Effect.fail(new Error("timed out")) }),
                    Effect.map((text) => ({ r, url: urls[i]!, text })),
                    // A search snippet is still the source's own words when its page cannot be read.
                    Effect.catch((e) =>
                      Effect.sync(() => (failed.push(`${urls[i]}: ${(e as Error).message ?? String(e)}`), { r, url: urls[i]!, text: r.content ?? "" })),
                    ),
                  ),
                { concurrency: 4 },
              )

              const words = Research.terms(question)
              const sources: Research.Source[] = pages
                .filter((p) => p.text)
                .map((p, i) => ({ n: i + 1, url: p.url, title: p.r.title ?? p.url, text: p.text, ...(p.r.time.published ? { published: p.r.time.published } : {}) }))
              const findings = sources.flatMap((s) => Research.passages(s.text, words).map((passage) => ({ source: s.n, passage })))
              const corroborated = Research.corroboration(findings, words)
              const rated = sources.map((s) => ({ ...s, reliability: Research.reliability(s.url, s.published, corroborated.get(s.n) ?? 0) }))
              const conflicts = Research.contradictions(findings, words)

              if (Option.isSome(blackboard) && findings.length > 0) {
                const who = yield* owner(context)
                const key = question.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "question"
                yield* Effect.forEach(
                  findings,
                  (f, i) => {
                    const s = rated.find((x) => x.n === f.source)!
                    return blackboard.value
                      .write({
                        runID: who.runID,
                        authorNodeID: who.nodeID,
                        authorSessionID: context.sessionID,
                        kind: "finding",
                        scope: "research",
                        key: `${key}-${i + 1}`,
                        summary: f.passage.slice(0, 200),
                        value: { question, passage: f.passage, url: s.url, title: s.title, reliability: s.reliability.score },
                        confidence: s.reliability.score,
                        verified: false,
                      })
                      .pipe(Effect.ignore)
                  },
                  { discard: true },
                )
              }

              const report = Research.render(question, rated, findings, conflicts, failed)
              return {
                output: {
                  question,
                  sources: rated.map((s) => ({ n: s.n, url: s.url, title: s.title, reliability: s.reliability.score })),
                  findings: findings.map((f) => ({ ...f })),
                  contradictions: conflicts.map((c) => ({ term: c.term, values: c.values.map((v) => ({ ...v })) })),
                } as unknown as Schema.Json,
                content: report,
              }
            }).pipe(Effect.mapError((e) => (e instanceof ToolFailure ? e : new ToolFailure({ message: `Research failed: ${(e as Error).message ?? String(e)}`, error: e })))),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
