import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { LayerNodePlatform } from "@opencode/util/effect/app-node-platform"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Permission } from "@opencode/core/permission"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { WebSearch } from "@opencode/core/websearch"
import { Research } from "@opencode/core/orchestration/research"
import { WebSearchSearxng } from "@opencode/core/plugin/websearch/searxng"
import { ResearchTool } from "@opencode/core/tool/plugin/research"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity, toolNodeReplacements } from "./lib/tool"

const Q = "How tall is the Eiffel Tower in metres"
const words = Research.terms(Q)

describe("Research (pure)", () => {
  test("terms drop stop words and short words", () => {
    expect(words).toEqual(["tall", "eiffel", "tower", "metres"])
  })

  test("passages keep only sentences naming question terms, best first, in page order", () => {
    const text =
      "Paris is a city in France with many museums and cafes. The Eiffel Tower is 330 metres tall since its antenna was added. Tickets can be bought online in advance for most days. The tower was the tallest structure until 1930."
    expect(Research.passages(text, words)).toEqual([
      "The Eiffel Tower is 330 metres tall since its antenna was added.",
      "The tower was the tallest structure until 1930.",
    ])
    expect(Research.passages("Nothing relevant here at all, only weather and food news today.", words)).toEqual([])
  })

  test("reliability is transparent: https, domain kind, date, corroboration", () => {
    expect(Research.reliability("https://en.wikipedia.org/wiki/Eiffel_Tower", Date.now(), 1)).toEqual({
      score: 0.85,
      reasons: ["https", "reference or official domain", "dated", "corroborated by 1"],
    })
    expect(Research.reliability("http://www.reddit.com/r/paris", undefined, 0)).toEqual({ score: 0.05, reasons: ["social or forum site"] })
  })

  test("contradictions flag a term with different numbers across sources, never years or one source", () => {
    const findings = [
      { source: 1, passage: "The Eiffel Tower is 330 metres tall today." },
      { source: 2, passage: "The Eiffel Tower stands 324 metres tall without antennas." },
      { source: 3, passage: "The Eiffel Tower opened in 1889 to the public." },
    ]
    expect(Research.contradictions(findings, words)).toEqual([
      { term: "eiffel", values: [{ value: "330", source: 1 }, { value: "324", source: 2 }] },
      { term: "tower", values: [{ value: "330", source: 1 }, { value: "324", source: 2 }] },
    ])
    expect(Research.contradictions(findings.slice(0, 1), words)).toEqual([])
    expect(Research.corroboration(findings, words).get(1)).toBe(1)
  })

  test("render cites every finding and lists sources and contradictions", () => {
    const report = Research.render(
      Q,
      [{ n: 1, url: "https://a.example", title: "A", text: "", reliability: { score: 0.4, reasons: ["https", "general site"] } }],
      [{ source: 1, passage: "The Eiffel Tower is 330 metres tall." }],
      [],
      ["https://b.example: timed out"],
    )
    expect(report).toContain('- "The Eiffel Tower is 330 metres tall." [1]')
    expect(report).toContain("[1] A — https://a.example (reliability 0.4: https, general site)")
    expect(report).toContain("## Not read\n- https://b.example: timed out")
  })
})

describe("SearXNG provider", () => {
  test("queries <base>/search?format=json and maps results", async () => {
    let seen = ""
    const server = Bun.serve({
      port: 0,
      fetch: (req) => {
        seen = req.url
        return Response.json({ results: [{ url: "https://a.example", title: "A", content: "snippet", publishedDate: "2026-01-02" }, { url: "https://b.example" }] })
      },
    })
    try {
      const results = await Effect.runPromise(
        Effect.gen(function* () {
          return yield* WebSearchSearxng.search(yield* HttpClient.HttpClient, `http://localhost:${server.port}/searx`, "eiffel tower")
        }).pipe(Effect.provide(FetchHttpClient.layer)),
      )
      expect(new URL(seen).pathname).toBe("/searx/search")
      expect(new URL(seen).searchParams.get("format")).toBe("json")
      expect(new URL(seen).searchParams.get("q")).toBe("eiffel tower")
      expect(results).toEqual([
        { url: "https://a.example", title: "A", content: "snippet", time: { published: Date.parse("2026-01-02") } },
        { url: "https://b.example", time: {} },
      ])
      expect(WebSearchSearxng.baseUrl({ type: "key", key: "http://s" } as never)).toBe("http://s")
    } finally {
      server.stop(true)
    }
  })
})

// Literal public addresses, so webfetch's DNS check never waits on a resolver in tests.
const pages: Record<string, string> = {
  "https://203.0.113.1/one": "<html><body><p>The Eiffel Tower is 330 metres tall including antennas.</p><script>bad()</script></body></html>",
  "https://203.0.113.2/two": "<html><body><p>Officially the Eiffel Tower is 324 metres tall without its antennas.</p></body></html>",
}
let available = true
const asserted: Permission.AssertInput[] = []
const http = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        pages[request.url] ? new Response(pages[request.url], { headers: { "content-type": "text/html" } }) : new Response("gone", { status: 404 }),
      ),
    ),
  ),
)
const websearch = Layer.succeed(WebSearch.Service, {
  available: () => Effect.succeed(available),
  query: () =>
    Effect.succeed(
      new WebSearch.Response({
        providerID: WebSearch.ID.make("fake"),
        results: [
          { url: "https://203.0.113.1/one", title: "A", time: {} },
          { url: "https://203.0.113.1/one#dup", title: "A again", time: {} },
          { url: "http://127.0.0.1/admin", title: "private", time: {} },
          { url: "https://203.0.113.2/two", title: "B", time: {} },
          { url: "https://203.0.113.3/missing", title: "C", content: "The Eiffel Tower is about 330 metres tall says this snippet.", time: {} },
        ],
      }),
    ),
} as unknown as WebSearch.Interface)
const sessions = Layer.succeed(Session.Service, { get: () => Effect.succeed(undefined) } as unknown as Session.Interface)
const researchNode = makeLocationNode({
  name: "test/research-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(ResearchTool.Plugin)),
  deps: [Tool.node, Permission.node, LayerNodePlatform.httpClient, WebSearch.node, Session.node],
})
const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Tool.node, researchNode]), [
    ...toolNodeReplacements(permissionLayer({ assert: (input) => Effect.sync(() => asserted.push(input)) })),
    LayerNodePlatform.httpClient.replace(http),
    WebSearch.node.replace(websearch),
    Session.node.replace(sessions),
  ]),
)
const call = (input: typeof ResearchTool.Input.Type) => ({
  sessionID: Session.ID.make("ses_research"),
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-research", name: "research", input },
})

describe("research tool", () => {
  it.effect("searches, reads pages, cites quoted passages and flags the disagreement", () =>
    Effect.gen(function* () {
      const registry = yield* Tool.Service
      const result = (yield* executeTool(registry, call({ question: Q }))) as unknown as { status: string; content: { text: string }[] }
      expect(result.status).toBe("completed")
      const text = result.content[0]!.text
      expect(text).toContain('- "The Eiffel Tower is 330 metres tall including antennas." [1]')
      expect(text).toContain('- "Officially the Eiffel Tower is 324 metres tall without its antennas." [2]')
      // The unreadable page falls back to the search snippet, and the failure is reported.
      expect(text).toContain("[3]")
      expect(text).toContain("https://203.0.113.3/missing: ")
      expect(text).toMatch(/- eiffel: 330 \[1\] vs 324 \[2\]/)
      expect(text).not.toContain("127.0.0.1")
      expect(text).not.toContain("bad()")
      expect(asserted.map((a) => a.action)).toEqual(["websearch", "webfetch"])
      expect(asserted[1]!.resources).toEqual(["https://203.0.113.1/one", "https://203.0.113.2/two", "https://203.0.113.3/missing"])
    }),
  )

  it.effect("fails with setup instructions when no search provider is configured", () =>
    Effect.gen(function* () {
      available = false
      const result = yield* executeTool(yield* Tool.Service, call({ question: Q }))
      available = true
      expect(JSON.stringify(result)).toContain("SEARXNG_URL")
    }),
  )
})
