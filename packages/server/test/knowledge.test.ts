import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Context, Effect } from "effect"
import { KnowledgeIndex } from "@opencode/core/knowledge/index"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

it.live(
  "with knowledge_index on, the opened folder becomes an authorized source reported by status, and search answers with the retrieval notice",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-knowledge-endpoint-")))
      const global = path.join(tmp.path, "global")
      const project = path.join(tmp.path, "project")
      yield* Effect.promise(async () => {
        await fs.mkdir(global)
        await fs.mkdir(project)
        await Bun.write(path.join(global, "opencode.json"), JSON.stringify({ experimental: { knowledge_index: true } }))
        await Bun.write(path.join(project, "notes.md"), "# Notes\nThe OSPREY rollout.\n")
      })
      const { handler, context } = yield* ServerFetch.makeWithContext({
        database: { path: ":memory:" },
        config: { directory: global },
        fs: { filewatcher: false },
        models: { fetch: false },
      })
      // The server process forks the background scan loop; this in-process handler does it here.
      yield* Effect.forkScoped(Context.get(context, KnowledgeIndex.Service).run)
      const get = (route: string, query: Record<string, string> = {}) =>
        Effect.promise(async () => {
          const url = new URL(route, "http://opencode.local")
          url.searchParams.set("location[directory]", project)
          Object.entries(query).forEach((entry) => url.searchParams.set(entry[0], entry[1]))
          const response = await handler(new Request(url))
          return { status: response.status, body: await response.json() }
        })

      // Plugins load asynchronously, so the source appears once the config plugin has run for this location.
      const deadline = Date.now() + 20_000
      let status = yield* get("/api/experimental/knowledge/status")
      while (!status.body.data.sources.some((s: { kind: string }) => s.kind === "directory") && Date.now() < deadline) {
        yield* Effect.sleep("20 millis")
        status = yield* get("/api/experimental/knowledge/status")
      }
      expect(status.status).toBe(200)
      expect(status.body.data.available).toBe(true)
      expect(status.body.data.sources.find((s: { kind: string }) => s.kind === "directory")?.root).toBe(project)

      // The scheduled background scan indexes the file; search then finds it in its section.
      let search = yield* get("/api/experimental/knowledge/search", { query: "OSPREY" })
      while (search.body.data.hits.length === 0 && Date.now() < deadline) {
        yield* Effect.sleep("20 millis")
        search = yield* get("/api/experimental/knowledge/search", { query: "OSPREY" })
      }
      expect(search.status).toBe(200)
      expect(search.body.data.notice).toContain("not a verified fact")
      expect(search.body.data.hits.map((hit: { path: string; label: string }) => [hit.path, hit.label])).toEqual([["notes.md", "Notes"]])
      // Query syntax FTS5 rejects still answers, through the quoted-terms fallback.
      const malformed = yield* get("/api/experimental/knowledge/search", { query: "NEAR(" })
      expect(malformed.status).toBe(200)
    }),
  30_000,
)
