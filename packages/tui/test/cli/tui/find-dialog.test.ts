import { expect, test } from "bun:test"
import { describe, order, parseDeepCandidates, shouldAutoWebSearch, unreached } from "../../../src/feature-plugins/system/find"

const base = {
  kind: "mcp",
  name: "sqlite",
  description: "",
  source: "npm",
  sourceUrl: "https://x",
  archived: false,
  installSpec: "npx sqlite",
} as const

test("a result row shows its source, stars and archived state, and skips what the source did not give", () => {
  expect(describe({ ...base, stars: 12, description: "Query a database" })).toBe("npm · ★12 · Query a database")
  expect(describe({ ...base, archived: true })).toBe("npm · archived")
})

test("an installed result says so first", () => {
  expect(describe({ ...base, standing: "installed" })).toBe("installed · npm")
  expect(describe({ ...base, standing: "new" })).toBe("npm")
})

test("sources that did not answer are listed, with rate limiting named", () => {
  const outcome = { fromCache: false, stale: false }
  expect(
    unreached({
      candidates: [],
      outcomes: [
        { source: "npm", ok: true, ...outcome },
        { source: "github", ok: false, rateLimited: true, ...outcome },
        { source: "smithery", ok: false, ...outcome },
      ],
    }),
  ).toEqual(["github (rate limited)", "smithery"])
})

test("results group by kind, then put usable items before archived and installed ones, then the most starred", () => {
  const item = (kind: "skill" | "mcp" | "plugin", name: string, extra: object = {}) => ({
    ...base,
    kind,
    name,
    ...extra,
  })
  const sorted = order([
    item("plugin", "p"),
    item("mcp", "archived", { archived: true, stars: 900 }),
    item("skill", "installed", { standing: "installed", stars: 500 }),
    item("skill", "few", { stars: 2 }),
    item("skill", "many", { stars: 80 }),
    item("mcp", "fine", { stars: 1 }),
  ])
  expect(sorted.map((entry) => entry.name)).toEqual(["many", "few", "installed", "fine", "archived", "p"])
})

test("inside a kind, what matches the query comes before what only has more stars", () => {
  const item = (name: string, description: string, stars: number) => ({ ...base, kind: "mcp" as const, name, description, stars })
  const sorted = order(
    [
      item("XHS-Downloader", "A XiaoHongShu downloader", 9000),
      item("context-mode", "Keeps context small", 4000),
      item("mcp-sqlite", "Query a SQLite database", 40),
      item("db-tools", "Postgres and SQLite helpers", 300),
    ],
    "sqlite",
  )
  expect(sorted.map((entry) => entry.name)).toEqual(["mcp-sqlite", "db-tools", "XHS-Downloader", "context-mode"])
})

test("parseDeepCandidates extracts valid web results, normalizes GitHub SKILL.md links, and deduplicates", () => {
  const raw = [
    "- claude-skill-video-to-website | skill | https://github.com/Nisse-hash/claude-skill-video-to-website | Turns a video into an animated website.",
    "2. threejs-animation | skill | `https://github.com/iart-ai/webgl-animation-skills/blob/main/skills/threejs-animation/SKILL.md` | Animated 3D HTML scenes.",
    "* notion-mcp | mcp | [repo](https://github.com/makenotion/notion-mcp-server/) | Official Notion MCP server.",
    "duplicate | skill | https://github.com/Nisse-hash/claude-skill-video-to-website/ | Duplicate URL should be dropped.",
    "bad-proto | skill | javascript:alert(1) | Unsafe protocol must be ignored.",
    "bad-kind | unknown | https://github.com/foo/bar | Unsupported kind must be ignored.",
    "Not a candidate line at all",
  ].join("\n")

  const parsed = parseDeepCandidates(raw)
  expect(parsed).toHaveLength(3)
  expect(parsed[0]).toMatchObject({
    name: "claude-skill-video-to-website",
    kind: "skill",
    source: "github",
    sourceUrl: "https://github.com/Nisse-hash/claude-skill-video-to-website",
    description: "Turns a video into an animated website.",
    fromWeb: true,
  })
  expect(parsed[1]).toMatchObject({
    name: "threejs-animation",
    kind: "skill",
    source: "github",
    sourceUrl: "https://github.com/iart-ai/webgl-animation-skills/tree/main/skills/threejs-animation",
    fromWeb: true,
  })
  expect(parsed[2]).toMatchObject({
    name: "notion-mcp",
    kind: "mcp",
    source: "github",
    sourceUrl: "https://github.com/makenotion/notion-mcp-server",
    fromWeb: true,
  })
  expect(describe(parsed[0]!)).toBe("web · github · Turns a video into an animated website.")
})

test("shouldAutoWebSearch triggers when registries return nothing or miss a natural-language skill query", () => {
  expect(shouldAutoWebSearch("notion", [])).toBe(true)
  expect(shouldAutoWebSearch("notion", [{ kind: "mcp" }])).toBe(false)
  expect(shouldAutoWebSearch("github skill for converting a video into website", [{ kind: "mcp" }])).toBe(true)
  expect(shouldAutoWebSearch("github skill for converting a video into website", [{ kind: "skill" }])).toBe(false)
})
