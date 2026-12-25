import { describe, expect, test } from "bun:test"
import { Duration, Effect, Fiber, Ref } from "effect"
import { TestClock } from "effect/testing"
import { Bus } from "@opencode/core/bus"
import { Credential } from "@opencode/core/credential"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { FindAdapters } from "@opencode/core/find/adapters"
import { FindCache } from "@opencode/core/find/cache"
import { KV } from "@opencode/core/kv"
import { Integration } from "@opencode/schema/integration"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, KV.node, Credential.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

const okJson = (body: unknown, headers: Record<string, string> = {}): FindAdapters.SourceResponse => ({
  status: 200,
  headers,
  body: JSON.stringify(body),
})

describe("F2: /find source adapters", () => {
  test("parses Official MCP Registry v0.1, GitHub, npm, Claude marketplace, awesome lists, skills.sh and Smithery into one record shape", () => {
    const mcp = FindAdapters.parseMcpRegistryPage({
      servers: [
        {
          server: {
            name: "io.github.blender/blender-mcp",
            description: "Drive Blender",
            version: "1.2.0",
            repository: { url: "https://github.com/ahujasid/blender-mcp" },
            packages: [{ identifier: "blender-mcp" }],
          },
        },
      ],
      metadata: { nextCursor: "cur_2" },
    })
    expect(mcp.nextCursor).toBe("cur_2")
    expect(mcp.candidates[0]).toMatchObject({
      kind: "mcp",
      name: "io.github.blender/blender-mcp",
      apiVersion: "v0.1",
      installSpec: "blender-mcp",
      archived: false,
    })

    const gh = FindAdapters.parseGithubRepositories({
      items: [
        {
          name: "pdf-forms",
          full_name: "acme/pdf-forms",
          description: "Fill PDFs",
          html_url: "https://github.com/acme/pdf-forms",
          stargazers_count: 2100,
          license: { spdx_id: "MIT" },
          pushed_at: "2026-12-01T00:00:00Z",
          archived: false,
          topics: ["agent-skills"],
        },
      ],
    })
    expect(gh[0]).toMatchObject({
      kind: "skill",
      name: "pdf-forms",
      stars: 2100,
      license: "MIT",
      archived: false,
    })

    const npm = FindAdapters.parseNpmSearch({
      objects: [
        {
          package: {
            name: "opencode-plugin-demo",
            description: "Demo plugin",
            version: "0.4.0",
            keywords: ["opencode-plugin"],
            links: { repository: "https://github.com/acme/opencode-plugin-demo" },
          },
        },
      ],
    })
    expect(npm[0]).toMatchObject({ kind: "plugin", name: "opencode-plugin-demo", version: "0.4.0" })

    const claude = FindAdapters.parseClaudeMarketplace(
      {
        plugins: [
          {
            name: "bundle",
            description: "Claude bundle",
            version: "1.0.0",
            skills: ["humanizer"],
            hooks: { preToolUse: "echo hi" },
          },
        ],
      },
      "https://github.com/acme/claude-market",
    )
    expect(claude[0]).toMatchObject({
      kind: "skill",
      name: "humanizer",
      unsupported: ["hooks"],
    })

    const awesome = FindAdapters.parseAwesomeList(
      "- [blender-mcp](https://github.com/ahujasid/blender-mcp) - Build 3D scenes in Blender\n- [other](https://github.com/x/y) - Unrelated",
      "blender",
    )
    expect(awesome).toHaveLength(1)
    expect(awesome[0]?.sourceUrl).toBe("https://github.com/ahujasid/blender-mcp")

    const skills = FindAdapters.parseSkillsSh([
      { name: "remotion-video", description: "Video in React", repoUrl: "https://github.com/remotion/skill", installs: 900 },
    ])
    expect(skills[0]).toMatchObject({ kind: "skill", name: "remotion-video", stars: 900 })

    expect(
      FindAdapters.parseSkillsSh({
        skills: [
          { id: "wshobson/agents/helm-chart-scaffolding", source: "wshobson/agents", skillId: "helm-chart-scaffolding", name: "helm-chart-scaffolding", installs: 13423 },
          { id: "docs.example.com/x", source: "docs.example.com", skillId: "x", name: "x", installs: 9 },
        ],
      }),
    ).toMatchObject([{ kind: "skill", name: "helm-chart-scaffolding", sourceUrl: "https://github.com/wshobson/agents", stars: 13423 }])

    const smith = FindAdapters.parseSmithery({
      servers: [{ qualifiedName: "@acme/calendar", description: "Calendar MCP", useCount: 420 }],
    })
    expect(smith[0]).toMatchObject({ kind: "mcp", name: "@acme/calendar", stars: 420 })
  })

  it.effect("paginates MCP Registry cursors, runs adapters in parallel, and reports timeouts without blocking healthy sources", () =>
    Effect.gen(function* () {
      const mcp = FindAdapters.mcpRegistry({
        fetcher: (url) =>
          Effect.succeed(
            url.includes("cursor=page2")
              ? okJson({ servers: [{ server: { name: "srv-two", description: "Page 2" } }] })
              : okJson({ servers: [{ server: { name: "srv-one", description: "Page 1" } }], metadata: { nextCursor: "page2" } }),
          ),
      })
      const slow: FindAdapters.Adapter = {
        source: "smithery",
        search: () => Effect.sleep(Duration.seconds(30)).pipe(Effect.as([])),
      }
      const fiber = yield* FindAdapters.runAll([mcp, slow], "test", { timeout: Duration.seconds(2) }).pipe(
        Effect.forkChild({ startImmediately: true }),
      )
      yield* TestClock.adjust(Duration.seconds(3))
      const result = yield* Fiber.join(fiber)
      expect(result.candidates.map((candidate) => candidate.name)).toEqual(["srv-one", "srv-two"])
      expect(result.outcomes.find((outcome) => outcome.source === "mcp-registry")?.ok).toBe(true)
      const timedOut = result.outcomes.find((outcome) => outcome.source === "smithery")
      expect(timedOut?.ok).toBe(false)
      expect(timedOut?.error).toContain("timed out")
    }),
  )
})

describe("F12: /find cache, rate-limit backoff, offline fallback and auth store token", () => {
  it.effect("serves fresh cache hits, backs off on 429 rate limits, and falls back to stale cache with age when offline", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0)
      const mode = yield* Ref.make<"ok" | "rate-limit" | "offline">("ok")
      const adapter = FindAdapters.github({
        fetcher: () =>
          Ref.update(calls, (n) => n + 1).pipe(
            Effect.andThen(Ref.get(mode)),
            Effect.flatMap((current) => {
              if (current === "rate-limit") {
                return Effect.succeed({ status: 429, headers: { "retry-after": "120" }, body: "" })
              }
              if (current === "offline") {
                return Effect.fail(new FindAdapters.SourceError({ source: "github", message: "network unreachable" }))
              }
              return Effect.succeed(
                okJson({
                  items: [
                    {
                      name: "demo-skill",
                      full_name: "acme/demo-skill",
                      description: "Demo",
                      html_url: "https://github.com/acme/demo-skill",
                      topics: ["agent-skills"],
                    },
                  ],
                }),
              )
            }),
          ),
      })

      // 1. Cold query hits adapter and caches result.
      const first = yield* FindCache.queryCached(adapter, "demo", { ttlMs: 60_000 })
      expect(first.ok).toBe(true)
      expect(first.fromCache).toBe(false)
      expect(first.candidates).toHaveLength(1)
      expect(yield* Ref.get(calls)).toBe(2)

      // 2. Within TTL, returns from cache without another network call.
      yield* TestClock.adjust(Duration.seconds(20))
      const second = yield* FindCache.queryCached(adapter, "demo", { ttlMs: 60_000 })
      expect(second.fromCache).toBe(true)
      expect(second.stale).toBe(false)
      expect(second.ageMs).toBe(20_000)
      expect(yield* Ref.get(calls)).toBe(2)

      // 3. Past TTL, 429 triggers backoff and serves stale cached result with its age.
      yield* TestClock.adjust(Duration.seconds(50))
      yield* Ref.set(mode, "rate-limit")
      const limited = yield* FindCache.queryCached(adapter, "demo", { ttlMs: 60_000 })
      expect(limited.ok).toBe(true)
      expect(limited.rateLimited).toBe(true)
      expect(limited.stale).toBe(true)
      expect(limited.ageMs).toBe(70_000)
      const limitedCalls = yield* Ref.get(calls)

      // 4. During the 120s backoff window, adapter is skipped completely.
      yield* TestClock.adjust(Duration.seconds(30))
      const skipped = yield* FindCache.queryCached(adapter, "demo", { ttlMs: 60_000 })
      expect(skipped.rateLimited).toBe(true)
      expect(skipped.stale).toBe(true)
      expect(skipped.ageMs).toBe(100_000)
      expect(yield* Ref.get(calls)).toBe(limitedCalls)

      // 5. After backoff ends, offline error still falls back to cached results with their age.
      yield* TestClock.adjust(Duration.seconds(100))
      yield* Ref.set(mode, "offline")
      const offline = yield* FindCache.queryCached(adapter, "demo", { ttlMs: 60_000 })
      expect(offline.ok).toBe(true)
      expect(offline.fromCache).toBe(true)
      expect(offline.stale).toBe(true)
      expect(offline.ageMs).toBe(200_000)
      expect(offline.candidates[0]?.name).toBe("demo-skill")
    }),
  )

  it.effect("reads the GitHub token from Credential.Service and passes it only as an Authorization header", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      expect(yield* FindCache.githubToken()).toBeUndefined()
      yield* credentials.create({
        integrationID: Integration.ID.make("github"),
        label: "gh",
        value: { type: "key", key: "ghp_test_token_123" },
      })
      const token = yield* FindCache.githubToken()
      expect(token).toBe("ghp_test_token_123")

      const seenHeaders = yield* Ref.make<Readonly<Record<string, string>>>({})
      const adapter = FindAdapters.github({
        token,
        fetcher: (_url, headers) =>
          Ref.set(seenHeaders, headers ?? {}).pipe(Effect.as(okJson({ items: [] }))),
      })
      yield* FindCache.searchAll([adapter], "skills")
      expect((yield* Ref.get(seenHeaders)).authorization).toBe("Bearer ghp_test_token_123")
    }),
  )
})

test("an npm package is called an MCP server or a plugin only when it says so, and its page opens in a browser", () => {
  const entry = (name: string, keywords: string[] = [], description = "", repository?: string) => ({ package: { name, keywords, description, version: "1.0.0", links: { repository } } })
  const found = FindAdapters.parseNpmSearch({
    objects: [
      entry("@langfuse/opencode-observability-plugin"),
      entry("notify", ["opencode-plugin"], "", "git+https://gitlab.com/a/notify.git"),
      entry("opencode-mcp"),
      entry("@x/server", [], "A Model Context Protocol server"),
      entry("@opencode/sdk", [], "In-process OpenCode host"),
      entry("vite-plugin-opencode"),
    ],
  })
  expect(found.map((item) => item.kind)).toEqual(["plugin", "plugin", "mcp", "mcp", "library", "library"])
  expect(found[1]!.sourceUrl).toBe("https://gitlab.com/a/notify")
})

test("an npm MCP server can be planned, and its repository opens in a browser", () => {
  const [server] = FindAdapters.parseNpmSearch({
    objects: [{ package: { name: "@acme/notes-mcp", version: "1.2.0", links: { repository: "git+ssh://git@github.com/acme/notes-mcp.git" } } }],
  })
  expect(server).toMatchObject({ kind: "mcp", sourceUrl: "https://github.com/acme/notes-mcp", mcp: { package: { type: "npm", identifier: "@acme/notes-mcp", version: "1.2.0" } } })
})

test("a need in several words reaches the MCP registry word by word when the whole phrase finds nothing", async () => {
  const names: Record<string, string[]> = { kubernetes: ["a/kubernetes", "b/kubernetes-helm"], helm: ["b/kubernetes-helm"] }
  const adapter = FindAdapters.mcpRegistry({
    fetcher: (url) =>
      Effect.succeed({ status: 200, headers: {}, body: JSON.stringify({ servers: (names[new URL(url).searchParams.get("search")!] ?? []).map((name) => ({ server: { name } })) }) }),
  })
  expect((await Effect.runPromise(adapter.search("kubernetes helm"))).map((item) => item.name)).toEqual(["b/kubernetes-helm"])
})
