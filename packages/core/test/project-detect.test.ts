import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProjectDetect } from "@opencode/core/integration/project-detect"

const roots: string[] = []
const fixture = (files: Record<string, string>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pd-"))
  roots.push(root)
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), body)
  }
  return root
}
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

const find = (p: ProjectDetect.Profile, id: string) => p.findings.find((f) => f.id === id)

describe("ProjectDetect.scan", () => {
  test("detects a Bun/Next web app with Supabase, Prisma, Vercel, GitHub and Stripe without reading secrets", async () => {
    const root = fixture({
      "package.json": JSON.stringify({
        name: "shop",
        dependencies: { next: "15.0.0", react: "19.0.0", "@supabase/supabase-js": "2.0.0", "@prisma/client": "6.0.0" },
        devDependencies: { vitest: "2.0.0" },
        engines: { node: ">=20" },
      }),
      "bun.lock": "{}",
      "vercel.json": "{}",
      "prisma/schema.prisma": 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n',
      "supabase/config.toml": 'project_id = "shop"\n',
      ".git/config": '[remote "origin"]\n\turl = git@github.com:acme/shop.git\n',
      ".env.example": "STRIPE_SECRET_KEY=placeholder-value\nDATABASE_URL=\n",
      ".env": "STRIPE_SECRET_KEY=SUPERSECRET123\n",
      "src/app/page.tsx": "export default function Page() {}",
    })
    const profile = await ProjectDetect.scan(root)
    expect(find(profile, "framework:next")?.confidence).toBe("confirmed")
    expect(find(profile, "package-manager:bun")?.confidence).toBe("confirmed")
    expect(find(profile, "deploy:vercel")?.confidence).toBe("confirmed")
    expect(find(profile, "database:postgresql")?.evidence.some((e) => e.file === "prisma/schema.prisma")).toBe(true)
    expect(find(profile, "service:supabase")?.confidence).toBe("confirmed")
    expect(find(profile, "vcs:github")?.detail).toBe("acme/shop")
    // Only an example env key names Stripe, so it is likely, not confirmed.
    expect(find(profile, "service:stripe")?.confidence).toBe("likely")
    expect(find(profile, "test:vitest")).toBeDefined()
    expect(find(profile, "language:typescript")).toBeDefined()
    expect(profile.requirements).toContainEqual(expect.objectContaining({ tool: "node", version: ">=20" }))
    expect(profile.recommendations.find((r) => r.kind === "app" && r.id === "github")?.confidence).toBe("confirmed")
    expect(profile.workloads[0]?.id).toBe("web")
    expect(JSON.stringify(profile)).not.toContain("SUPERSECRET123")
    expect(JSON.stringify(profile)).not.toContain("placeholder-value")
  })

  test("detects a Python uv project with FastAPI, pandas, pytest and compose services", async () => {
    const root = fixture({
      "pyproject.toml": '[project]\nname = "api"\nrequires-python = ">=3.12"\ndependencies = ["fastapi>=0.110", "pandas", "sqlalchemy"]\n[dependency-groups]\ndev = ["pytest"]\n',
      "uv.lock": "",
      "docker-compose.yml": "services:\n  db:\n    image: postgres:16\n  cache:\n    image: redis:7-alpine\n",
      "app/main.py": "import fastapi",
    })
    const profile = await ProjectDetect.scan(root)
    expect(find(profile, "package-manager:uv")).toBeDefined()
    expect(find(profile, "framework:fastapi")?.confidence).toBe("confirmed")
    expect(find(profile, "test:pytest")).toBeDefined()
    expect(find(profile, "container:compose")).toBeDefined()
    expect(find(profile, "database:postgresql")?.evidence.some((e) => e.file === "docker-compose.yml")).toBe(true)
    expect(find(profile, "database:redis")).toBeDefined()
    expect(profile.requirements).toContainEqual(expect.objectContaining({ tool: "python", version: ">=3.12" }))
    expect(profile.requirements).toContainEqual(expect.objectContaining({ tool: "docker" }))
  })

  test("splits a monorepo into sub-projects with roles and internal dependencies, ignoring node_modules", async () => {
    const root = fixture({
      "package.json": JSON.stringify({ name: "acme", private: true, workspaces: ["packages/*"] }),
      "packages/web/package.json": JSON.stringify({ name: "@acme/web", dependencies: { react: "19", "@acme/api": "workspace:*" } }),
      "packages/api/package.json": JSON.stringify({ name: "@acme/api", dependencies: { hono: "4" } }),
      "node_modules/next/package.json": JSON.stringify({ name: "next", dependencies: { react: "19" } }),
    })
    const profile = await ProjectDetect.scan(root)
    expect(profile.monorepo).toBe(true)
    const web = profile.projects.find((p) => p.path === "packages/web")
    const api = profile.projects.find((p) => p.path === "packages/api")
    expect(web?.roles).toContain("frontend")
    expect(api?.roles).toContain("backend")
    expect(web?.dependsOn).toEqual(["packages/api"])
    expect(profile.projects.some((p) => p.path.includes("node_modules"))).toBe(false)
  })

  test("recognises non-programming workloads from file types and names", async () => {
    const root = fixture({
      "finance/budget-2025.xlsx": "x",
      "finance/sales.csv": "a,b",
      "board/deck.pptx": "x",
      "papers/attention.pdf": "x",
      "papers/refs.bib": "@article{}",
      "cad/bracket.stl": "solid",
      "video/promo.mp4": "x",
      "legal/NDA-agreement.docx": "x",
    })
    const profile = await ProjectDetect.scan(root)
    const ids = profile.workloads.map((w) => w.id)
    for (const id of ["finance", "business", "research", "cad", "media", "legal"]) expect(ids).toContain(id)
    expect(ids).not.toContain("software")
    expect(profile.recommendations.some((r) => r.kind === "pack" && r.id === "finance")).toBe(true)
    expect(profile.recommendations.some((r) => r.kind === "runtime" && r.id === "openscad")).toBe(true)
  })

  test("reads only runtimes from engines and suggests runtimes only for strong workloads", async () => {
    const root = fixture({
      "package.json": JSON.stringify({ name: "ext", engines: { vscode: "^1.90.0", node: ">=20" } }),
      ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/f${i}.ts`, "export {}"])),
      "media/demo.mp4": "",
    })
    const profile = await ProjectDetect.scan(root)
    expect(profile.requirements.map((r) => r.tool)).toEqual(["node"])
    expect(profile.recommendations.filter((r) => r.kind === "runtime").map((r) => r.id)).not.toContain("whisper")
  })

  test("does not follow symlinks out of the workspace and tolerates a broken manifest", async () => {
    const outside = fixture({ "package.json": JSON.stringify({ dependencies: { express: "4" } }) })
    const root = fixture({ "package.json": "{ not json" })
    fs.symlinkSync(outside, path.join(root, "linked"))
    const profile = await ProjectDetect.scan(root)
    expect(find(profile, "framework:express")).toBeUndefined()
    expect(profile.warnings.some((w) => w.includes("package.json"))).toBe(true)
  })

  test("respects root .gitignore folders, skips nested repositories and does not read lockfiles", async () => {
    const root = fixture({
      ".gitignore": "# local\nscratch/\n/generated\n*.log\n",
      "package.json": JSON.stringify({ name: "root" }),
      "bun.lock": "x".repeat(600 * 1024),
      "scratch/package.json": JSON.stringify({ dependencies: { express: "4" } }),
      "generated/package.json": JSON.stringify({ dependencies: { fastify: "4" } }),
      "vendor-repo/.git/config": "[core]\n",
      "vendor-repo/package.json": JSON.stringify({ dependencies: { koa: "2" } }),
    })
    const profile = await ProjectDetect.scan(root)
    expect(find(profile, "framework:express")).toBeUndefined()
    expect(find(profile, "framework:fastify")).toBeUndefined()
    expect(find(profile, "framework:koa")).toBeUndefined()
    expect(find(profile, "package-manager:bun")).toBeDefined()
    expect(profile.warnings).toEqual([])
    expect(profile.projects.map((p) => p.path)).toEqual(["."])
  })

  test("makes no network request while scanning", async () => {
    const root = fixture({ "package.json": JSON.stringify({ dependencies: { next: "15" } }) })
    const original = globalThis.fetch
    let called = false
    globalThis.fetch = (() => {
      called = true
      throw new Error("network used")
    }) as unknown as typeof fetch
    try {
      await ProjectDetect.scan(root)
    } finally {
      globalThis.fetch = original
    }
    expect(called).toBe(false)
  })
})

describe("ProjectDetect incremental scan and drift", () => {
  test("re-reads only changed manifests, keeps the fingerprint, and reports the drift", async () => {
    const root = fixture({
      ".git/config": '[remote "origin"]\n\turl = https://github.com/acme/app.git\n',
      "package.json": JSON.stringify({ dependencies: { react: "19" } }),
      "pyproject.toml": '[project]\nname = "x"\ndependencies = ["flask"]\n',
    })
    const first = await ProjectDetect.scan(root)
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "19", stripe: "17" } }))
    // Make sure the mtime moves even on coarse filesystems.
    const later = new Date(Date.now() + 5000)
    fs.utimesSync(path.join(root, "package.json"), later, later)
    const second = await ProjectDetect.scan(root, { previous: first })
    expect(second.fingerprint).toBe(first.fingerprint)
    expect(second.stats.reread).toEqual(["package.json"])
    const drift = ProjectDetect.drift(first, second)
    expect(drift.changedManifests).toEqual(["package.json"])
    expect(drift.added).toContain("service:stripe")
    expect(drift.removed).toEqual([])
    // A profile from an older parser is read again in full.
    const third = await ProjectDetect.scan(root, { previous: { ...second, parser: undefined } })
    expect(third.stats.reread.toSorted()).toEqual([".git/config", "package.json", "pyproject.toml"])
  })
})
