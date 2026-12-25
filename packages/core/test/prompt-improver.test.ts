import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { DateTime, Duration, Effect, Layer, Schema, Stream } from "effect"
import { App } from "@opencode/core/app"
import { Bus } from "@opencode/core/bus"
import { Command } from "@opencode/core/command"
import { Config } from "@opencode/core/config"
import { ConfigPluginSource } from "@opencode/core/config/plugin/source"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Instance } from "@opencode/core/instance"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-services"
import { Mcp } from "@opencode/core/mcp/index"
import { Plugin } from "@opencode/core/plugin"
import { PromptImproverPlugin } from "@opencode/core/plugin/prompt-improver"
import { SdkPlugins } from "@opencode/core/plugin/sdk"
import { Global } from "@opencode/util/global"
import { Npm } from "@opencode/util/npm"
import {
  IMPROVE_ONLY_HEADER,
  IMPROVE_ONLY_TEXT,
  METADATA_KEY,
  NUDGES,
  RepoCache,
  SKILL_ID,
  alwaysText,
  briefText,
  buildIndex,
  collectRepo,
  decide,
  evaluationText,
  extractSymbols,
  findRelevant,
  improveOnlyMessage,
  inject,
  keywords,
  parseSkill,
  pickNudges,
  precheck,
  prepare,
  readConventions,
  readOptions,
  renderUpdate,
  resolveImport,
  splitWords,
  summarizeRepo,
} from "@opencode/core/plugin/prompt-improver-core"
import { skillFiles, skillSource } from "@opencode/core/plugin/skill/prompt-improver/files"
import { Skill } from "@opencode/core/skill"
import { AbsolutePath } from "@opencode/schema/schema"
import { Document, Info } from "@opencode/schema/config"
import { Session } from "@opencode/schema/session"
import { SessionInbox } from "@opencode/schema/session-inbox"
import { SessionMessage } from "@opencode/schema/session-message"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { tempGlobalLayer } from "./fixture/global"
import { makeLocationServiceMap } from "./fixture/location-service-map"
import { emptyMcpLayer } from "./fixture/mcp"
import { location } from "./fixture/location"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { host } from "./plugin/host"

const SHOP_FIXTURE: Record<string, string> = {
  "AGENTS.md":
    "# Shop\n\n- Validate request bodies with zod in packages/api.\n- API errors are returned as `{ error: string }` with a 4xx status.\n",
  Makefile: "test:\n\tbun run test\n\nseed:\n\tpython scripts/seed.py\n",
  "bun.lock": "{}\n",
  "package.json":
    '{\n  "name": "shop",\n  "private": true,\n  "workspaces": ["apps/*", "packages/*"],\n  "scripts": { "test": "bun test", "lint": "eslint .", "typecheck": "tsc -b", "build": "turbo build", "dev": "turbo dev" }\n}\n',
  "apps/web/package.json":
    '{ "name": "@shop/web", "private": true, "scripts": { "dev": "vite", "test": "vitest run", "build": "vite build" } }\n',
  "apps/web/src/lib/auth.ts":
    'import type { User } from "@shop/shared"\n\nexport async function login(email: string, password: string): Promise<User> {\n  const res = await fetch("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) })\n  return res.json()\n}\n\nexport async function refreshSession(): Promise<void> {\n  await fetch("/auth/refresh", { method: "POST" })\n}\n',
  "apps/web/src/lib/cart.ts":
    'import type { CartItem } from "@shop/shared"\n\nexport async function getCart(): Promise<CartItem[]> {\n  const res = await fetch("/cart")\n  return res.json()\n}\n',
  "apps/web/src/pages/cart.tsx":
    'import { getCart } from "../lib/cart"\n\nexport default function CartPage() {\n  void getCart()\n  return null\n}\n',
  "apps/web/src/pages/login.tsx":
    'import { login } from "../lib/auth"\n\nexport default function LoginPage() {\n  return <form onSubmit={() => login("a", "b")} />\n}\n',
  "apps/web/test/login.tsx": 'import { login } from "../src/lib/auth"\ntest("login", () => expect(login).toBeDefined())\n',
  "packages/api/package.json":
    '{ "name": "@shop/api", "private": true, "scripts": { "test": "bun test", "dev": "bun --watch src/index.ts" } }\n',
  "packages/api/src/db.ts":
    "export const db = new Map<string, unknown>()\n\nexport class UserRepo {\n  async findById(id: string) {\n    return db.get(id)\n  }\n\n  async findByEmail(email: string) {\n    return db.get(email)\n  }\n}\n",
  "packages/api/src/index.ts":
    'import { authRouter } from "./routes/auth"\nimport { usersRouter } from "./routes/users"\nimport { cartRouter } from "./routes/cart"\n\nexport const routers = [authRouter, usersRouter, cartRouter]\n',
  "packages/api/src/routes/auth.ts":
    'import { Router } from "express"\nimport { UserRepo } from "../db"\n\nexport const authRouter = Router()\n\nauthRouter.post("/auth/login", async (req, res) => {\n  const user = await new UserRepo().findByEmail(req.body.email)\n  res.json(user)\n})\n\nauthRouter.post("/auth/refresh", async (_req, res) => {\n  res.status(200).end()\n})\n\nexport function issueToken(userId: string): string {\n  return `token-${userId}`\n}\n',
  "packages/api/src/routes/cart.ts":
    'import { Router } from "express"\nimport type { CartItem } from "@shop/shared"\n\nexport const cartRouter = Router()\n\nexport function calculateTotal(items: CartItem[]): number {\n  return items.reduce((sum, item) => sum + item.price * item.quantity, 0)\n}\n\ncartRouter.get("/cart", (_req, res) => {\n  res.json([])\n})\n',
  "packages/api/src/routes/users.ts":
    'import { Router } from "express"\nimport { UserRepo } from "../db"\n\nexport const usersRouter = Router()\n\nexport async function getUserById(id: string) {\n  return new UserRepo().findById(id)\n}\n\nusersRouter.get("/users/:id", async (req, res) => {\n  res.json(await getUserById(req.params.id))\n})\n',
  "packages/api/test/auth.ts":
    'import { issueToken } from "../src/routes/auth"\ntest("issueToken", () => expect(issueToken("1")).toBe("token-1"))\n',
  "packages/shared/package.json": '{ "name": "@shop/shared", "private": true }\n',
  "packages/shared/src/index.ts":
    "export interface User {\n  id: string\n  email: string\n}\n\nexport type CartItem = { id: string; price: number; quantity: number }\n",
  "scripts/seed.py":
    'from dataclasses import dataclass\n\n\n@dataclass\nclass Seeder:\n    count: int\n\n    def run(self):\n        return seed_users(self.count)\n\n\ndef seed_users(count):\n    return [f"user{i}" for i in range(count)]\n',
}

function writeShopFixture(root: string) {
  for (const [rel, body] of Object.entries(SHOP_FIXTURE)) {
    const abs = path.join(root, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, body)
  }
}

const defaults = readOptions(undefined)

describe("decide", () => {
  test("evaluates ordinary prompts", () => {
    expect(decide("fix the bug", defaults)).toBe("evaluate")
    expect(decide("  Refactor getUserById in src/api/users.ts", defaults)).toBe("evaluate")
  })
  test("bypass prefix", () => {
    expect(decide("*fix the bug", defaults)).toBe("bypass")
    expect(decide("   * fix", defaults)).toBe("bypass")
    expect(decide("!fix", readOptions({ bypassPrefix: "!" }))).toBe("bypass")
    expect(decide("*fix", readOptions({ bypass_prefix: false }))).toBe("evaluate")
  })
  test("skips empty, slash and machine text", () => {
    expect(decide("", defaults)).toBe("skip")
    expect(decide("   \n", defaults)).toBe("skip")
    expect(decide("/review", defaults)).toBe("skip")
    expect(decide("<system-reminder>x</system-reminder>", defaults)).toBe("skip")
    expect(decide('<background-result kind="subagent">', defaults)).toBe("skip")
  })
  test("modes", () => {
    expect(decide("fix the bug", readOptions({ mode: "always" }))).toBe("always")
    expect(decide("fix the bug", readOptions({ mode: "off" }))).toBe("skip")
    expect(decide("*fix the bug", readOptions({ mode: "always" }))).toBe("bypass")
  })
  test("the /improve message is recognised, even with mode off", () => {
    expect(decide(improveOnlyMessage("fix the bug"), defaults)).toBe("improve-only")
    expect(decide(improveOnlyMessage("fix the bug"), readOptions({ mode: "off" }))).toBe("improve-only")
  })
})

describe("readOptions", () => {
  test("defaults", () => {
    expect(defaults).toEqual({
      mode: "vague",
      confirmImproved: false,
      repoMap: true,
      repoMapMaxChars: 2500,
      command: "improve",
      bypassPrefix: "*",
      skipSubagents: true,
      registerSkill: true,
      enabled: true,
      precheck: true,
      relevant: true,
      relevantMaxFiles: 6,
      conventions: true,
      nudges: { approach: true, readability: true, decisions: true },
    })
  })
  test("supports boolean, camelCase, snake_case and validates bad values", () => {
    expect(readOptions(false).enabled).toBe(false)
    expect(readOptions(true).enabled).toBe(true)
    expect(
      readOptions({
        bypassPrefix: "",
        skipSubagents: false,
        enabled: false,
        mode: "sometimes",
        repoMapMaxChars: 10,
        command: "bad name!",
      }),
    ).toMatchObject({
      bypassPrefix: "*",
      skipSubagents: false,
      enabled: false,
      mode: "vague",
      repoMapMaxChars: 2500,
      command: "improve",
    })
    expect(
      readOptions({
        mode: "always",
        confirm_improved: true,
        repo_map: false,
        command: false,
        repo_map_max_chars: 4000.7,
        relevant_max_files: 12,
        skip_subagents: false,
        register_skill: false,
      }),
    ).toMatchObject({
      mode: "always",
      confirmImproved: true,
      repoMap: false,
      command: false,
      repoMapMaxChars: 4000,
      relevantMaxFiles: 12,
      skipSubagents: false,
      registerSkill: false,
    })
    expect(readOptions({ command: "better-prompt" }).command).toBe("better-prompt")
  })
})

describe("texts", () => {
  test("evaluation keeps the wrapper and improved-prompt step", () => {
    const text = evaluationText()
    expect(text).toContain("go ahead and do not mention this")
    expect(text).toContain("ask 1-3 questions in one call")
    expect(text).toContain("**Improved prompt**")
    expect(text).toContain("Done when:")
    expect(text).toContain("carry out the improved prompt straight away")
    expect(evaluationText(true)).toContain("Run improved prompt (Recommended)")
  })
  test("always and improve-only", () => {
    expect(alwaysText()).toContain("Before acting on the user's message")
    expect(IMPROVE_ONLY_TEXT).toContain("Do NOT carry it out")
  })
  test("improveOnlyMessage", () => {
    expect(improveOnlyMessage("  fix login  ")).toBe(`${IMPROVE_ONLY_HEADER}\n\nfix login`)
    expect(improveOnlyMessage("")).toContain("no draft given")
  })
})

describe("inject", () => {
  const flagged = {
    role: "user",
    content: [{ type: "text", text: "fix the bug" }],
    metadata: { [METADATA_KEY]: { evaluate: true, decision: "evaluate" } },
  }
  const bypassed = {
    role: "user",
    content: [{ type: "text", text: "*go" }],
    metadata: { [METADATA_KEY]: { evaluate: false, decision: "bypass" } },
  }
  const plain = { role: "user", content: [{ type: "text", text: "hi" }] }
  const assistant = { role: "assistant", content: [{ type: "text", text: "ok" }] }
  const textOf = (m: { content: ReadonlyArray<{ text: string }> }) => m.content[0].text

  test("adds a system update right after each flagged user message", () => {
    const vague = { ...flagged, metadata: { [METADATA_KEY]: { evaluate: true, decision: "evaluate", hint: "HINT" } } }
    const out = inject([vague, assistant, bypassed, assistant, plain, vague])
    expect(out.map((m) => m.role)).toEqual([
      "user",
      "system",
      "assistant",
      "user",
      "assistant",
      "user",
      "user",
      "system",
    ])
    expect(textOf(out[1] as { content: ReadonlyArray<{ text: string }> })).toBe(`${evaluationText()}\n\nHINT`)
    expect(inject([flagged])).toEqual([flagged])
  })
  test("never touches the user's own message", () => {
    const before = JSON.stringify(flagged)
    const out = inject([flagged])
    expect(out[0]).toBe(flagged)
    expect(JSON.stringify(flagged)).toBe(before)
  })
  test("is stable across calls so the request prefix stays identical", () => {
    expect(JSON.stringify(inject([flagged, assistant]))).toBe(JSON.stringify(inject([flagged, assistant])))
  })
  test("picks the text for each decision", () => {
    const always = {
      ...flagged,
      metadata: { [METADATA_KEY]: { evaluate: true, decision: "always", confirm: true } },
    }
    const only = {
      ...flagged,
      metadata: { [METADATA_KEY]: { evaluate: true, decision: "improve-only" } },
    }
    const out = inject([always, assistant, only])
    expect(textOf(out[1] as { content: ReadonlyArray<{ text: string }> })).toBe(alwaysText(true))
    expect(textOf(out[4] as { content: ReadonlyArray<{ text: string }> })).toBe(IMPROVE_ONLY_TEXT)
  })
  test("shows the repo map once until it changes, and the changes line every time", () => {
    const repo = (hash: string, changes?: string) => ({
      ...flagged,
      metadata: {
        [METADATA_KEY]: { evaluate: true, decision: "evaluate", repo: { structure: `MAP ${hash}`, hash, changes } },
      },
    })
    const out = inject([
      repo("a", "Uncommitted changes right now: x.ts (M)"),
      assistant,
      repo("a"),
      assistant,
      repo("b"),
    ])
    const first = textOf(out[1] as { content: ReadonlyArray<{ text: string }> })
    const third = textOf(out[6] as { content: ReadonlyArray<{ text: string }> })
    expect(first).toContain("MAP a")
    expect(first).toContain("Uncommitted changes right now: x.ts (M)")
    expect(out.map((m) => m.role)).toEqual(["user", "system", "assistant", "user", "assistant", "user", "system"])
    expect(third).toContain("MAP b")
  })
})

describe("summarizeRepo", () => {
  const files = [
    "package.json",
    "pnpm-workspace.yaml",
    "README.md",
    "apps/web/package.json",
    "apps/web/src/pages/login.tsx",
    "apps/web/src/pages/home.tsx",
    "apps/web/src/lib/auth.ts",
    "apps/web/test/login.test.tsx",
    "packages/api/package.json",
    "packages/api/src/routes/users.ts",
    "packages/api/src/routes/auth.ts",
    "packages/api/src/db.ts",
    "packages/api/src/routes/auth.spec.ts",
    "node_modules/x/index.js",
    "scripts/seed.py",
  ]
  const summary = summarizeRepo({
    root: "/r",
    files,
    recent: ["packages/api/src/routes/auth.ts"],
    changed: ["apps/web/src/lib/auth.ts (M)"],
  })

  test("lists manifests, packages, layout, tests and recent files", () => {
    expect(summary.structure).toContain("14 files")
    expect(summary.structure).toContain("Manifests and docs: package.json, pnpm-workspace.yaml, README.md")
    expect(summary.structure).toContain("Packages: apps/web (5), packages/api (5)")
    expect(summary.structure).toContain("- apps/ 5 files: web/ 5")
    expect(summary.structure).toContain("Tests: 2 files")
    expect(summary.structure).toContain("Recently committed: packages/api/src/routes/auth.ts")
    expect(summary.structure).not.toContain("node_modules")
    expect(summary.changes).toBe("Uncommitted changes right now: apps/web/src/lib/auth.ts (M)")
  })
  test("hash is stable and ignores uncommitted changes", () => {
    const again = summarizeRepo({
      root: "/r",
      files,
      recent: ["packages/api/src/routes/auth.ts"],
      changed: ["other.ts (M)"],
    })
    expect(again.hash).toBe(summary.hash)
    expect(summarizeRepo({ root: "/r", files: [...files, "apps/web/src/new.ts"] }).hash).not.toBe(summary.hash)
  })
  test("stays under the size cap", () => {
    const many = Array.from({ length: 3000 }, (_, i) => `pkg${i % 40}/src/mod${i}/file${i}.ts`)
    const small = summarizeRepo({ root: "/r", files: many }, 400)
    expect(small.structure.length).toBeLessThanOrEqual(420)
    expect(small.structure).toContain("map trimmed")
  })
})

describe("collectRepo", () => {
  test("reads a git repo, including untracked and changed files", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pi-repo-"))
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir, stdio: "pipe" })
      git("init", "-q")
      mkdirSync(path.join(dir, "src"))
      writeFileSync(path.join(dir, "package.json"), "{}")
      writeFileSync(path.join(dir, "src/a.ts"), "export const a = 1\n")
      writeFileSync(path.join(dir, ".gitignore"), "dist\n")
      git("add", ".")
      git("commit", "-q", "-m", "init")
      writeFileSync(path.join(dir, "src/a.ts"), "export const a = 2\n")
      writeFileSync(path.join(dir, "src/b.ts"), "")
      mkdirSync(path.join(dir, "dist"))
      writeFileSync(path.join(dir, "dist/out.js"), "")
      const facts = await collectRepo(path.join(dir, "src"))
      expect([...facts.files].sort()).toEqual([".gitignore", "package.json", "src/a.ts", "src/b.ts"])
      expect(facts.changed).toContain("src/a.ts (M)")
      expect(facts.changed).toContain("src/b.ts (??)")
      expect(facts.recent).toContain("src/a.ts")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test("a copied folder and old bulk files do not crowd out the project", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "prompt-improver-large-"))
    try {
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir })
      const put = (file: string) => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
        writeFileSync(path.join(dir, file), "export const a = 1\n")
      }
      git("init", "-q")
      for (const i of Array(6001).keys()) put(`archive/runs/f${i}.ts`)
      put("packages/zeta/checkout.ts")
      git("add", "-A")
      git("commit", "-qm", "first")
      writeFileSync(path.join(dir, "packages/zeta/checkout.ts"), "export const a = 2\n")
      git("commit", "-qam", "second")
      for (const i of Array(9).keys()) put(`copy/archive/runs/f${i}.ts`)
      put("fresh/new.ts")
      const { files } = await collectRepo(dir)
      expect(files[0]).toBe("packages/zeta/checkout.ts")
      expect(files).toContain("fresh/new.ts")
      expect(files.some((file) => file.startsWith("copy/"))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
  test("falls back to a directory walk outside git", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pi-walk-"))
    try {
      mkdirSync(path.join(dir, "lib"))
      mkdirSync(path.join(dir, "node_modules/x"), { recursive: true })
      writeFileSync(path.join(dir, "lib/m.py"), "")
      writeFileSync(path.join(dir, "node_modules/x/i.js"), "")
      writeFileSync(path.join(dir, "README.md"), "")
      const facts = await collectRepo(dir)
      expect([...facts.files].sort()).toEqual(["README.md", "lib/m.py"])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("parseSkill", () => {
  test("parses front matter and preserves the bundled SKILL.md body", () => {
    const parsed = parseSkill(skillSource)
    expect(parsed.name).toBe(SKILL_ID)
    expect(parsed.description).toContain("Turns vague prompts")
    expect(parsed.content.trimStart().startsWith("# Prompt Improver Skill")).toBe(true)
    expect(parseSkill("# Plain skill").content).toBe("# Plain skill")
  })
})

describe("v3 indexing, conventions, precheck, nudges & evals", () => {
  let shop = ""
  const cache = new RepoCache(60_000, { git: false })
  const context = () => cache.get(shop, defaults).then((c) => c!)

  beforeAll(() => {
    shop = mkdtempSync(path.join(tmpdir(), "pi-shop-"))
    writeShopFixture(shop)
  })

  afterAll(() => {
    if (shop) rmSync(shop, { recursive: true, force: true })
  })

  test("splits identifiers and paths into stems and drops stopwords", () => {
    expect(splitWords("getUserById")).toEqual(["get", "user", "by", "id"])
    expect(splitWords("packages/api/src/routes/users.ts")).toEqual([
      "package",
      "api",
      "src",
      "route",
      "user",
      "ts",
    ])
    expect(splitWords("HTTPServer seed_users")).toEqual(["http", "server", "seed", "user"])
    expect(keywords("please fix the login bug")).toEqual(["login"])
    expect(keywords("the seed script crashes")).toEqual(["seed", "script", "crash"])
  })

  test("extracts TypeScript, Python, Go, Rust symbols and routes", () => {
    const src = [
      'import { a } from "./a"',
      'import type { B } from "@shop/shared"',
      "export async function login(email: string) {}",
      "export class AuthService {",
      "  async refresh(token: string): Promise<void> {",
      "  }",
      "}",
      "export interface User { id: string }",
      "export const handler = async (req) => {}",
      'authRouter.post("/auth/login", async (req, res) => {})',
      'app.get("/health", (_req, res) => res.end())',
      "if (x) {",
    ].join("\n")
    const { symbols, imports } = extractSymbols("src/auth.ts", src)
    expect(symbols.map((s) => `${s.kind} ${s.name} ${s.line}`)).toEqual([
      "function login 3",
      "class AuthService 4",
      "method refresh 5",
      "type User 8",
      "function handler 9",
      "route POST /auth/login 10",
      "route GET /health 11",
    ])
    expect(imports).toEqual(["./a", "@shop/shared"])

    const py = extractSymbols(
      "app/main.py",
      '@app.get("/items/{id}")\ndef read_item(id):\n    pass\nclass Repo:\n    def find(self):\n        pass\n    def __init__(self):\n        pass\nfrom .db import x\nimport os',
    )
    expect(py.symbols.map((s) => `${s.kind} ${s.name}`)).toEqual([
      "route GET /items/{id}",
      "function read_item",
      "class Repo",
      "method find",
    ])
    expect(py.imports).toEqual([".db", "os"])
    expect(extractSymbols("main.go", "func (s *Server) Start() error {\ntype Config struct {").symbols.map((s) => s.name)).toEqual([
      "Start",
      "Config",
    ])
    expect(extractSymbols("lib.rs", "pub async fn run() {}\npub struct Engine;").symbols.map((s) => s.name)).toEqual([
      "run",
      "Engine",
    ])
    expect(extractSymbols("notes.txt", "function x() {}").symbols).toEqual([])
  })

  test("resolves imports and builds importer index", () => {
    const files = new Set([
      "apps/web/src/lib/auth.ts",
      "packages/shared/src/index.ts",
      "app/db.py",
      "app/models/__init__.py",
    ])
    const packages = new Map([["@shop/shared", "packages/shared"]])
    expect(resolveImport("apps/web/src/pages/login.tsx", "../lib/auth", files, packages)).toBe(
      "apps/web/src/lib/auth.ts",
    )
    expect(resolveImport("apps/web/src/pages/login.tsx", "../lib/auth.js", files, packages)).toBe(
      "apps/web/src/lib/auth.ts",
    )
    expect(resolveImport("apps/web/src/lib/auth.ts", "@shop/shared", files, packages)).toBe(
      "packages/shared/src/index.ts",
    )
    expect(resolveImport("app/main.py", ".db", files, packages)).toBe("app/db.py")
    expect(resolveImport("app/main.py", "app.models", files, packages)).toBe("app/models/__init__.py")
    expect(resolveImport("app/main.py", "react", files, packages)).toBeUndefined()

    const parsed = new Map([
      ["a.ts", { symbols: [], imports: ["./b"] }],
      ["b.ts", { symbols: [{ name: "B", kind: "class" as const, line: 1 }], imports: [] }],
    ])
    const index = buildIndex(["a.ts", "b.ts"], parsed, new Map(), ["b.ts"])
    expect(index.importers.get("b.ts")).toEqual(["a.ts"])
    expect(index.names.has("B")).toBe(true)
    expect(index.lowerNames.has("b")).toBe(true)
    expect(index.changed.has("b.ts")).toBe(true)
  })

  test("reads conventions and rules files", async () => {
    const { facts, summary } = await context()
    expect(facts.commands).toContain("test: `bun run test`")
    expect(facts.commands).toContain("typecheck: `bun run typecheck`")
    expect(facts.commands).toContain("test: `make test`")
    expect(facts.commands?.some((c) => c.includes("packages/api (test)"))).toBe(true)
    expect(facts.commands?.some((c) => c.includes("dev"))).toBe(false)
    expect(facts.rules).toEqual(["AGENTS.md"])
    expect(summary.structure).toContain("Commands (use them in Done when): test: `bun run test`")
    expect(summary.structure).toContain("Rules files (read them for Constraints): AGENTS.md")

    const read = async (f: string) =>
      ({
        "package.json": '{"scripts":{"test":"vitest","lint":"eslint ."}}',
        "pyproject.toml": "[tool.ruff]\n[tool.pytest.ini_options]",
      })[f]
    const multi = await readConventions(
      ["package.json", "pnpm-lock.yaml", "pyproject.toml", "Cargo.toml", "go.mod", "CONTRIBUTING.md"],
      read,
    )
    expect(multi.commands).toEqual([
      "test: `pnpm run test`",
      "lint: `pnpm run lint`",
      "test: `pytest`",
      "lint: `ruff check .`",
      "test: `cargo test`",
      "lint: `cargo clippy`",
      "test: `go test ./...`",
      "lint: `go vet ./...`",
    ])
    expect(multi.rules).toEqual(["CONTRIBUTING.md"])
  })

  test("ranks relevant files, symbols, tests, and importers", async () => {
    const { index } = await context()
    const list = findRelevant("fix the login bug", index)
    const files = list.map((r) => r.file)
    expect(files).toContain("apps/web/src/pages/login.tsx")
    expect(files).toContain("apps/web/src/lib/auth.ts")
    expect(files).toContain("packages/api/src/routes/auth.ts")
    const api = list.find((r) => r.file === "packages/api/src/routes/auth.ts")!
    expect(api.symbols.map((s) => s.name)).toContain("POST /auth/login")
    expect(api.tests).toEqual(["packages/api/test/auth.ts"])
    expect(api.usedBy).toEqual(["packages/api/src/index.ts"])
    const web = list.find((r) => r.file === "apps/web/src/lib/auth.ts")!
    expect(web.tests).toEqual(["apps/web/test/login.tsx"])
    expect(web.usedBy).toEqual(["apps/web/src/pages/login.tsx"])
    expect(findRelevant("why does calculateTotal round wrong", index)[0].file).toBe("packages/api/src/routes/cart.ts")
    expect(findRelevant("user cart auth login seed", index, 2)).toHaveLength(2)
    expect(findRelevant("please fix it", index)).toEqual([])
  })

  test("precheck identifies clear, vague, and unsure prompts", async () => {
    const { index } = await context()
    expect(precheck("Refactor getUserById in packages/api/src/routes/users.ts to async", index).level).toBe("clear")
    expect(precheck("why does `issueToken` return a plain string", index).level).toBe("clear")
    expect(precheck("fix the bug", index)).toEqual({
      level: "vague",
      reasons: ["only 3 words", "names no file, symbol or error", "refers to something without saying which"],
    })
    expect(precheck("Login is broken", index).level).toBe("vague")
    expect(precheck("Login page on mobile safari looks broken today", index).level).not.toBe("clear")
    expect(precheck("fix the crash in src/nothing/here.ts please now", index).level).not.toBe("clear")
    expect(precheck("update the readme in docs/setup.md with install steps").level).toBe("clear")
    expect(precheck("convert this to async/await everywhere in the codebase").level).not.toBe("clear")
  })

  test("nudges match keywords and respect disables", () => {
    expect(pickNudges("refactor the auth module", defaults.nudges)).toEqual(["approach"])
    expect(pickNudges("write a summary of the API", defaults.nudges)).toEqual(["readability"])
    expect(pickNudges("which cache should we use", defaults.nudges)).toEqual(["decisions"])
    expect(pickNudges("fix typo", defaults.nudges)).toEqual([])
    expect(pickNudges("/review refactor", defaults.nudges)).toEqual([])
    expect(pickNudges("refactor and compare", readOptions({ nudges: { approach: false } }).nudges)).toEqual([
      "readability",
    ])
    expect(pickNudges("refactor and compare", readOptions({ nudges: false }).nudges)).toEqual([])
    expect(NUDGES.decisions.text).toContain("question tool")
    expect(NUDGES.approach.text).toContain("explore subagent")
  })

  test("prepare end-to-end across modes, subagents, follow-ups, and eval cases", async () => {
    const env = { directory: shop, cache, firstPrompt: true }
    const mark = (await prepare("fix the login bug", defaults, env))!
    expect(mark.decision).toBe("evaluate")
    expect(mark.hint).toContain("Pre-check")
    expect(mark.relevant).toContain("packages/api/src/routes/auth.ts | POST /auth/login L6")
    expect(mark.repo?.structure).toContain("Commands (use them in Done when)")
    const rendered = renderUpdate(mark).text
    expect(rendered.startsWith(evaluationText(false))).toBe(true)
    expect(rendered.indexOf("Likely relevant")).toBeLessThan(rendered.indexOf("Repo map"))
    expect(rendered).not.toMatch(/[<>]/)

    expect((await prepare("fix the login bug", defaults, { ...env, firstPrompt: false }))!.hint).toBeUndefined()

    const plain = (await prepare("why does `issueToken` return a plain string", defaults, env))!
    expect(plain).toMatchObject({ evaluate: false, decision: "clear" })

    // A question gets an answer: no evaluation text and no repo map.
    expect(await prepare("whats 18% of 2350", defaults, env)).toEqual({ evaluate: false, decision: "clear" })

    const nudged = (await prepare("Refactor getUserById in packages/api/src/routes/users.ts to async", defaults, env))!
    expect(nudged).toMatchObject({ evaluate: true, decision: "clear", nudges: ["approach"] })
    expect(renderUpdate(nudged).text).toBe(NUDGES.approach.text)

    const precheckOff = (await prepare("why does `issueToken` return a plain string", readOptions({ precheck: false }), env))!
    expect(precheckOff.decision).toBe("evaluate")

    const always = (await prepare("Refactor getUserById to async", readOptions({ mode: "always" }), env))!
    expect(always.decision).toBe("always")
    expect(always.relevant).toContain("packages/api/src/routes/users.ts")

    const only = (await prepare(improveOnlyMessage("refactor the cart total"), defaults, env))!
    expect(only.decision).toBe("improve-only")
    expect(only.nudges).toBeUndefined()
    expect(only.relevant).toContain("packages/api/src/routes/cart.ts")

    expect(await prepare("*fix it", defaults, env)).toEqual({ evaluate: false, decision: "bypass" })
    expect(await prepare("/review", defaults, env)).toBeUndefined()
    expect(await prepare("fix it", defaults, { ...env, child: true })).toBeUndefined()

    const evalCases: Array<{ prompt: string; level: string; files?: string[] }> = [
      { prompt: "fix the login bug", level: "vague", files: ["apps/web/src/pages/login.tsx", "apps/web/src/lib/auth.ts", "packages/api/src/routes/auth.ts"] },
      { prompt: "make the cart total faster", level: "unsure", files: ["packages/api/src/routes/cart.ts"] },
      { prompt: "add a test for token refresh", level: "unsure", files: ["packages/api/src/routes/auth.ts", "apps/web/src/lib/auth.ts"] },
      { prompt: "the seed script crashes", level: "unsure", files: ["scripts/seed.py"] },
      { prompt: "users endpoint returns 500", level: "unsure", files: ["packages/api/src/routes/users.ts"] },
      { prompt: "Refactor getUserById in packages/api/src/routes/users.ts to use async/await", level: "clear" },
      { prompt: "Rename the User interface in packages/shared to Account and update every import", level: "clear" },
      {
        prompt:
          "The checkout page shows a blank screen after I click pay, and the console says 'Cannot read properties of undefined (reading price)' when the cart has a removed item",
        level: "unsure",
        files: ["apps/web/src/pages/cart.tsx"],
      },
    ]
    for (const c of evalCases) {
      const m = await prepare(c.prompt, defaults, env)
      expect(m?.precheck?.level).toBe(c.level as never)
      for (const file of c.files ?? []) expect(m?.relevant ?? "").toContain(file)
    }

    for (const said of ["hi", "yes", "1", "continue", "ok thanks"]) expect(await prepare(said, defaults, env)).toEqual({ evaluate: false, decision: "clear" })
    expect((await prepare("write a poem about winter mountains", defaults, env))!.evaluate).toBe(false)
    const several = (await prepare("add a discount to the cart total on the cart page", defaults, env))!
    expect(several).toMatchObject({ evaluate: true, brief: true })
    expect(renderUpdate(several).text.startsWith(briefText())).toBe(true)
    expect((await prepare("add a discount to the cart total", defaults, { ...env, directory: process.env.HOME! }))!.evaluate).toBe(false)

    const facts = await collectRepo(shop, { git: false, exclude: [path.join(shop, "packages")] })
    expect(facts.files.some((f) => f.startsWith("packages/"))).toBe(false)
    expect(facts.files).toContain("apps/web/src/lib/auth.ts")
  })
})

describe("PromptImproverPlugin integration", () => {
  const repoDir = mkdtempSync(path.join(tmpdir(), "pi-plugin-"))
  writeShopFixture(repoDir)
  const dirPath = AbsolutePath.make(repoDir)

  const it = testEffect(
    AppNodeBuilder.build(LayerNode.group([Skill.node, Command.node, Mcp.node, Bus.node]), [
      Mcp.node.replace(emptyMcpLayer),
      Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(location({ directory: dirPath })))),
    ]),
  )

  const configLayer = (promptImprover?: boolean | Record<string, unknown>) =>
    Layer.succeed(
      Config.Service,
      Config.Service.of({
        entries: () =>
          Effect.succeed([
            new Document({
              type: "document",
              info: new Info({
                experimental: promptImprover === undefined ? undefined : { prompt_improver: promptImprover as never },
              }),
            }),
          ]),
        changes: () => Stream.never,
      }),
    )

  afterAll(() => {
    rmSync(repoDir, { recursive: true, force: true })
  })

  it.effect("registers skill + /improve command and evaluates vague prompts by default", () =>
    Effect.gen(function* () {
      const skill = yield* Skill.Service
      const command = yield* Command.Service
      const hooks: Record<string, (event: never) => Effect.Effect<void, unknown>> = {}
      const sentPrompts: Array<{ text: string }> = []
      const synthetics: Array<{ text: string; resume?: boolean }> = []
      const store = new Map<string, Schema.Json>()

      yield* PromptImproverPlugin.Plugin.effect(
        host({
          location: location({ directory: dirPath }),
          storage: {
            get: (key) => Effect.sync(() => store.get(key)),
            set: (key, value) => Effect.sync(() => void store.set(key, value)),
            remove: (key) => Effect.sync(() => void store.delete(key)),
            scan: () =>
              Effect.sync(() => ({
                entries: [...store.entries()].map(([key, value]) => ({ key, value })),
                truncated: false,
              })),
          },
          skill: {
            list: () => Effect.die(new Error("unused skill.list")),
            transform: skill.transform,
            reload: skill.reload,
          },
          command: {
            list: () => Effect.die(new Error("unused command.list")),
            transform: command.transform,
            reload: command.reload,
          },
          session: {
            get: ({ sessionID }) =>
              Effect.succeed({
                id: sessionID,
                location: { directory: dirPath },
              } as never),
            context: () => Effect.succeed([]),
            synthetic: (input) =>
              Effect.sync(() => {
                synthetics.push({ text: input.text, resume: input.resume })
                return SessionInbox.Synthetic.make({
                  id: SessionMessage.ID.make("msg_syn"),
                  sessionID: input.sessionID,
                  time: { created: DateTime.makeUnsafe(0) },
                  type: "synthetic",
                  payload: { text: input.text },
                  delivery: "queue",
                })
              }),
            prompt: (input) =>
              Effect.sync(() => {
                sentPrompts.push({ text: input.text })
                return SessionInbox.User.make({
                  id: SessionMessage.ID.make("msg_improve"),
                  sessionID: input.sessionID,
                  time: { created: DateTime.makeUnsafe(0) },
                  type: "user",
                  payload: { text: input.text },
                  delivery: input.delivery ?? "steer",
                })
              }),
            hook: ((name: string, fn: (event: never) => Effect.Effect<void, unknown>) =>
              Effect.sync(() => {
                hooks[name] = fn
              })) as never,
          },
        }),
      ).pipe(Effect.provide(configLayer(undefined)))

      const skills = yield* skill.list()
      expect(skills).toContainEqual(
        expect.objectContaining({
          id: "prompt-improver",
          name: "prompt-improver",
          autoinvoke: true,
          path: "skill://prompt-improver/SKILL.md",
        }),
      )
      expect(Object.keys(skillFiles).sort()).toEqual([
        "references/examples.md",
        "references/question-patterns.md",
        "references/repo-research.md",
        "references/research-strategies.md",
      ])

      const cmds = yield* command.list()
      expect(cmds).toContainEqual(expect.objectContaining({ name: "improve" }))
      expect(cmds).toContainEqual(expect.objectContaining({ name: "prompt-improver" }))

      // Run /improve command
      const sessionID = Session.ID.make("ses_improve_test")
      yield* command.execute({
        name: "improve",
        invocation: {
          sessionID,
          prompt: { text: "fix the login bug" },
          delivery: "steer",
        },
      })
      expect(sentPrompts).toEqual([{ text: improveOnlyMessage("fix the login bug") }])

      // Prompt hook stamps metadata for vague prompt, skips clear & bypass prompts
      const vagueEvent: {
        sessionID: Session.ID
        messageID: SessionMessage.ID
        prompt: { text: string }
        metadata?: Record<string, unknown>
        delivery: "steer"
      } = {
        sessionID,
        messageID: SessionMessage.ID.make("msg_1"),
        prompt: { text: "fix the login bug" },
        delivery: "steer",
      }
      yield* hooks.prompt(vagueEvent as never)
      expect(vagueEvent.metadata?.[METADATA_KEY]).toMatchObject({ evaluate: true, decision: "evaluate" })

      const clearEvent: typeof vagueEvent = {
        sessionID,
        messageID: SessionMessage.ID.make("msg_2"),
        prompt: { text: "Refactor getUserById in packages/api/src/routes/users.ts to async" },
        delivery: "steer",
      }
      yield* hooks.prompt(clearEvent as never)
      expect(clearEvent.metadata?.[METADATA_KEY]).toMatchObject({ evaluate: true, decision: "clear", nudges: ["approach"] })

      const bypassEvent: typeof vagueEvent = {
        sessionID,
        messageID: SessionMessage.ID.make("msg_3"),
        prompt: { text: "*fix the login bug" },
        delivery: "steer",
      }
      yield* hooks.prompt(bypassEvent as never)
      expect(bypassEvent.metadata?.[METADATA_KEY]).toEqual({ evaluate: false, decision: "bypass" })

      // Context hook injects system update right after flagged user message
      const ctxEvent: {
        messages: Array<{
          role: string
          content: Array<{ type: string; text: string }>
          metadata?: Record<string, unknown>
        }>
      } = {
        messages: [
          {
            role: "user",
            content: [{ type: "text", text: "fix the login bug" }],
            metadata: vagueEvent.metadata,
          },
        ],
      }
      yield* hooks.context(ctxEvent as never)
      expect(ctxEvent.messages).toHaveLength(2)
      expect(ctxEvent.messages[1].role).toBe("system")
      expect((ctxEvent.messages[1] as { content: Array<{ text: string }> }).content[0].text).toContain(
        "PROMPT EVALUATION (prompt-improver plugin)",
      )
      expect((ctxEvent.messages[1] as { content: Array<{ text: string }> }).content[0].text).toContain(
        "packages/api/src/routes/auth.ts",
      )

      // /prompt-improver toggles OFF and ON without triggering an LLM turn
      yield* command.execute({
        name: "prompt-improver",
        invocation: { sessionID, prompt: { text: "" }, delivery: "steer" },
      })
      expect(synthetics.at(-1)).toEqual({
        text: "Prompt improver disabled. Run /prompt-improver on to re-enable.",
        resume: false,
      })

      const disabledEvent: typeof vagueEvent = {
        sessionID,
        messageID: SessionMessage.ID.make("msg_disabled"),
        prompt: { text: "fix the login bug" },
        delivery: "steer",
      }
      yield* hooks.prompt(disabledEvent as never)
      expect(disabledEvent.metadata).toBeUndefined()

      yield* command.execute({
        name: "prompt-improver",
        invocation: { sessionID, prompt: { text: "status" }, delivery: "steer" },
      })
      expect(synthetics.at(-1)?.text).toBe("Prompt improver is OFF.")

      yield* command.execute({
        name: "prompt-improver",
        invocation: { sessionID, prompt: { text: "on" }, delivery: "steer" },
      })
      expect(synthetics.at(-1)?.text).toBe("Prompt improver enabled (mode: vague).")

      const reenabledEvent: typeof vagueEvent = {
        sessionID,
        messageID: SessionMessage.ID.make("msg_reenabled"),
        prompt: { text: "fix the login bug" },
        delivery: "steer",
      }
      yield* hooks.prompt(reenabledEvent as never)
      expect(reenabledEvent.metadata?.[METADATA_KEY]).toMatchObject({ evaluate: true, decision: "evaluate" })
    }),
  )

  it.effect("respects experimental.prompt_improver: false to opt out cleanly", () =>
    Effect.gen(function* () {
      const skill = yield* Skill.Service
      const command = yield* Command.Service
      const hooks: Record<string, (event: never) => Effect.Effect<void, unknown>> = {}

      yield* PromptImproverPlugin.Plugin.effect(
        host({
          location: location({ directory: dirPath }),
          storage: {
            get: () => Effect.undefined,
            set: () => Effect.void,
            remove: () => Effect.void,
            scan: () => Effect.succeed({ entries: [], truncated: false }),
          },
          skill: {
            list: () => Effect.die(new Error("unused")),
            transform: skill.transform,
            reload: skill.reload,
          },
          command: {
            list: () => Effect.die(new Error("unused")),
            transform: command.transform,
            reload: command.reload,
          },
          session: {
            hook: ((name: string, fn: (event: never) => Effect.Effect<void, unknown>) =>
              Effect.sync(() => {
                hooks[name] = fn
              })) as never,
          },
        }),
      ).pipe(Effect.provide(configLayer(false)))

      const event: {
        sessionID: Session.ID
        messageID: SessionMessage.ID
        prompt: { text: string }
        metadata?: Record<string, unknown>
        delivery: "steer"
      } = {
        sessionID: Session.ID.make("ses_off"),
        messageID: SessionMessage.ID.make("msg_off"),
        prompt: { text: "fix the bug" },
        delivery: "steer",
      }
      yield* hooks.prompt(event as never)
      expect(event.metadata).toBeUndefined()
    }),
  )

  it.effect("preserves custom user prompt-improver skill when already registered", () =>
    Effect.gen(function* () {
      const skill = yield* Skill.Service
      const command = yield* Command.Service
      const customID = Skill.ID.make(SKILL_ID)

      yield* skill.transform((editor) => {
        editor.add(
          Skill.Info.make({
            id: customID,
            name: Skill.Name.make("custom-improver"),
            description: "User override",
            autoinvoke: false,
            path: AbsolutePath.make("/custom/prompt-improver/SKILL.md"),
            content: "# Custom prompt improver",
          }),
        )
      })

      yield* PromptImproverPlugin.Plugin.effect(
        host({
          location: location({ directory: dirPath }),
          storage: {
            get: () => Effect.undefined,
            set: () => Effect.void,
            remove: () => Effect.void,
            scan: () => Effect.succeed({ entries: [], truncated: false }),
          },
          skill: {
            list: () => Effect.die(new Error("unused")),
            transform: skill.transform,
            reload: skill.reload,
          },
          command: {
            list: () => Effect.die(new Error("unused")),
            transform: command.transform,
            reload: command.reload,
          },
          session: { hook: (() => Effect.void) as never },
        }),
      ).pipe(Effect.provide(configLayer(undefined)))

      const skills = yield* skill.list()
      const registered = skills.find((s) => s.id === customID)
      expect(registered?.name).toBe(Skill.Name.make("custom-improver"))
      expect(registered?.content).toBe("# Custom prompt improver")
    }),
  )
})

describe("PluginInternal default activation (including release channel)", () => {
  const unexpected = (pkg: string) =>
    Effect.fail(new Npm.InstallFailedError({ add: [pkg], dir: "", cause: new Error(`Unexpected Npm call: ${pkg}`) }))

  const instances = Layer.effect(
    LocationServiceMap.Service,
    Effect.gen(function* () {
      const map = yield* makeLocationServiceMap(
        (ref: Location.Ref) => Instance.layer(ref, { discovery: false, replacements: bindings }),
        { idleTimeToLive: Duration.infinity },
      )
      const bindings: LayerNode.Replacements = [
        App.node.replace(App.configured({ channel: "release" })),
        Global.node.replace(tempGlobalLayer),
        offlineModels,
        ConfigPluginSource.node.replace(
          Layer.succeed(
            ConfigPluginSource.Service,
            ConfigPluginSource.Service.of({ operations: () => Effect.succeed([]), changes: () => Stream.never }),
          ),
        ),
        Npm.node.replace(
          Layer.succeed(
            Npm.Service,
            Npm.Service.of({
              add: unexpected,
              resolve: (name) => Effect.succeed({ directory: "", name }),
              check: () => Effect.succeed(false),
              update: unexpected,
              follows: () => Effect.succeed(false),
              reject: () => Effect.succeed(false),
              which: () => Effect.undefined,
            }),
          ),
        ),
        LocationServiceMap.node.replace(Layer.succeed(LocationServiceMap.Service, map)),
        Instance.node.replace(
          Layer.succeed(Instance.Service, { provide: (session) => Effect.provide(map.get(session.location)) }),
        ),
      ]
      return map
    }),
  )

  const itInstance = testEffect(
    AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, SdkPlugins.node, LocationServiceMap.node]), [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      LocationServiceMap.node.replace(instances),
    ]),
  )

  itInstance.live("loads opencode.prompt.improver, skill, and /improve command by default on release channel", () =>
    Effect.gen(function* () {
      const directory = yield* tmpdirScoped()
      const locations = yield* LocationServiceMap.Service
      const result = yield* Effect.gen(function* () {
        const plugins = yield* Plugin.Service
        const skillSvc = yield* Skill.Service
        const cmdSvc = yield* Command.Service
        yield* plugins.awaitActivation
        const activePlugins = yield* plugins.list()
        const skills = yield* skillSvc.list()
        const commands = yield* cmdSvc.list()
        return { activePlugins, skills, commands }
      }).pipe(
        Effect.scoped,
        Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory.path) }))),
      )

      expect(result.activePlugins.some((p) => p.id === "opencode.prompt.improver")).toBe(true)
      expect(result.skills.some((s) => s.id === "prompt-improver")).toBe(true)
      expect(result.commands.some((c) => c.name === "improve")).toBe(true)
      expect(result.commands.some((c) => c.name === "prompt-improver")).toBe(true)
    }).pipe(Effect.provideService(Flag.Overrides, undefined)),
  )
})
