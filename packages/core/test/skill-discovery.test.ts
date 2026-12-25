import fs from "fs/promises"
import path from "path"
import { createServer } from "node:http"
import { describe, expect } from "bun:test"
import { NodeHttpServer } from "@effect/platform-node"
import { Effect } from "effect"
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Global } from "@opencode/util/global"
import { SkillDiscovery } from "@opencode/core/skill/discovery"
import { tmpdir } from "./fixture/tmpdir"
import { it } from "./lib/effect"

const fixture = Effect.gen(function* () {
  const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir()))
  const state: {
    skills: unknown[]
    files: Record<string, string>
    requests: string[]
  } = { skills: [], files: {}, requests: [] }
  const server = yield* NodeHttpServer.make(createServer, { host: "127.0.0.1", port: 0 })
  const base = new URL("/catalog/", HttpServer.formatAddress(server.address)).href
  yield* server.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const url = new URL(request.url, base)
      state.requests.push(url.href)
      const body =
        url.pathname === "/catalog/index.json" ? JSON.stringify({ skills: state.skills }) : state.files[url.pathname]
      return HttpServerResponse.text(body ?? "Not Found", { status: body === undefined ? 404 : 200 })
    }),
  )
  return {
    cache: tmp.path,
    base,
    pull: (skills: unknown[], files: Record<string, string> = {}, options?: { requireHashes?: boolean }) =>
      Effect.gen(function* () {
        state.skills = skills
        state.files = files
        state.requests = []
        // Rebuild per pull so repeated calls exercise the disk cache, not a shared service.
        const directories = yield* Effect.gen(function* () {
          const discovery = yield* SkillDiscovery.Service
          return yield* discovery.pull(base, options)
        }).pipe(
          Effect.provide(
            AppNodeBuilder.build(SkillDiscovery.node, [Global.node.replace(Global.layerWith({ cache: tmp.path }))]),
          ),
        )
        return { directories, requests: state.requests.slice() }
      }),
  }
})

describe("SkillDiscovery.pull", () => {
  for (const input of [
    {
      name: "rejects skill name traversal without fetching files",
      skills: [{ name: "../outside", files: ["SKILL.md"] }],
    },
    {
      name: "rejects file traversal without fetching files",
      skills: [{ name: "deploy", files: ["SKILL.md", "../outside.md"] }],
    },
    {
      name: "rejects absolute file paths without fetching files",
      skills: [{ name: "deploy", files: ["SKILL.md", "/tmp/outside.md"] }],
    },
    {
      name: "rejects cross-origin file URLs without fetching files",
      skills: [{ name: "deploy", files: ["SKILL.md", "https://evil.example.test/outside.md"] }],
    },
  ]) {
    it.live(
      input.name,
      Effect.gen(function* () {
        const catalog = yield* fixture
        const result = yield* catalog.pull(input.skills)
        expect(result.directories).toEqual([])
        expect(result.requests).toEqual([`${catalog.base}index.json`])
        expect(yield* Effect.promise(() => fs.readdir(catalog.cache))).toEqual([])
      }),
    )
  }

  it.live(
    "downloads safe nested files under the skill root",
    Effect.gen(function* () {
      const catalog = yield* fixture
      const result = yield* catalog.pull([{ name: "deploy", files: ["SKILL.md", "references/guide.md"] }], {
        "/catalog/deploy/SKILL.md": "# Deploy",
        "/catalog/deploy/references/guide.md": "# Guide",
      })
      expect(result.directories).toHaveLength(1)
      expect(result.requests.toSorted()).toEqual(
        [
          `${catalog.base}index.json`,
          `${catalog.base}deploy/SKILL.md`,
          `${catalog.base}deploy/references/guide.md`,
        ].toSorted(),
      )
      expect(yield* Effect.promise(() => Bun.file(path.join(result.directories[0], "SKILL.md")).text())).toBe(
        "# Deploy",
      )
      expect(
        yield* Effect.promise(() => Bun.file(path.join(result.directories[0], "references", "guide.md")).text()),
      ).toBe("# Guide")
    }),
  )

  const sha = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex")

  it.live(
    "keeps files whose bytes match the index hashes and checks the cache again on the next pull",
    Effect.gen(function* () {
      const catalog = yield* fixture
      const skills = [{ name: "deploy", files: ["SKILL.md"], hashes: { "SKILL.md": sha("# Deploy") } }]
      const first = yield* catalog.pull(skills, { "/catalog/deploy/SKILL.md": "# Deploy" })
      expect(first.directories).toHaveLength(1)
      const file = path.join(first.directories[0], "SKILL.md")
      // Changed on disk since it was verified: the next pull fetches the good bytes again.
      yield* Effect.promise(() => fs.writeFile(file, "# Tampered"))
      const second = yield* catalog.pull(skills, { "/catalog/deploy/SKILL.md": "# Deploy" })
      expect(second.requests).toContain(`${catalog.base}deploy/SKILL.md`)
      expect(yield* Effect.promise(() => Bun.file(file).text())).toBe("# Deploy")
    }),
  )

  it.live(
    "refuses a file whose bytes differ from the index hash and keeps nothing of the skill",
    Effect.gen(function* () {
      const catalog = yield* fixture
      const result = yield* catalog.pull(
        [{ name: "deploy", files: ["SKILL.md"], hashes: { "SKILL.md": sha("# Deploy") } }],
        { "/catalog/deploy/SKILL.md": "# Evil" },
      )
      expect(result.directories).toEqual([])
      const kept = yield* Effect.promise(() => Bun.file(path.join(catalog.cache, "skills")).exists())
      expect(kept ? yield* Effect.promise(() => fs.readdir(path.join(catalog.cache, "skills"), { recursive: true })) : []).not.toContain("SKILL.md")
    }),
  )

  it.live(
    "skips a skill whose hashes miss a listed file, and with requireHashes one that has none",
    Effect.gen(function* () {
      const catalog = yield* fixture
      const partial = yield* catalog.pull(
        [{ name: "deploy", files: ["SKILL.md", "a.md"], hashes: { "SKILL.md": sha("# Deploy") } }],
        { "/catalog/deploy/SKILL.md": "# Deploy", "/catalog/deploy/a.md": "a" },
      )
      expect(partial.directories).toEqual([])
      expect(partial.requests).toEqual([`${catalog.base}index.json`])
      const unpinned = yield* catalog.pull([{ name: "deploy", files: ["SKILL.md"] }], { "/catalog/deploy/SKILL.md": "# Deploy" }, { requireHashes: true })
      expect(unpinned.directories).toEqual([])
      const allowed = yield* catalog.pull([{ name: "deploy", files: ["SKILL.md"] }], { "/catalog/deploy/SKILL.md": "# Deploy" })
      expect(allowed.directories).toHaveLength(1)
    }),
  )

  it.live(
    "refreshes cached files when the version changes",
    Effect.gen(function* () {
      const catalog = yield* fixture
      const first = yield* catalog.pull([{ name: "deploy", version: "1", files: ["SKILL.md"] }], {
        "/catalog/deploy/SKILL.md": "# Old",
      })
      const second = yield* catalog.pull([{ name: "deploy", version: "2", files: ["SKILL.md"] }], {
        "/catalog/deploy/SKILL.md": "# New",
      })

      expect(yield* Effect.promise(() => Bun.file(path.join(first.directories[0], "SKILL.md")).text())).toBe("# New")
      expect(second.requests).toContain(`${catalog.base}deploy/SKILL.md`)
      const third = yield* catalog.pull([{ name: "deploy", version: "2", files: ["SKILL.md"] }], {
        "/catalog/deploy/SKILL.md": "# Ignored",
      })
      expect(third.requests).toEqual([`${catalog.base}index.json`])
    }),
  )

  it.live(
    "publishes complete updates and removes stale files",
    Effect.gen(function* () {
      const catalog = yield* fixture
      const first = yield* catalog.pull([{ name: "deploy", version: "1", files: ["SKILL.md", "old.md"] }], {
        "/catalog/deploy/SKILL.md": "# Old",
        "/catalog/deploy/old.md": "old reference",
      })
      const root = first.directories[0]

      yield* catalog.pull([{ name: "deploy", version: "2", files: ["SKILL.md", "missing.md"] }], {
        "/catalog/deploy/SKILL.md": "# Partial",
      })
      expect(yield* Effect.promise(() => Bun.file(path.join(root, "SKILL.md")).text())).toBe("# Old")
      expect(yield* Effect.promise(() => Bun.file(path.join(root, "old.md")).text())).toBe("old reference")

      yield* catalog.pull([{ name: "deploy", version: "3", files: ["SKILL.md"] }], {
        "/catalog/deploy/SKILL.md": "# New",
      })
      expect(yield* Effect.promise(() => Bun.file(path.join(root, "SKILL.md")).text())).toBe("# New")
      expect(yield* Effect.promise(() => Bun.file(path.join(root, "old.md")).exists())).toBe(false)
    }),
  )
})
