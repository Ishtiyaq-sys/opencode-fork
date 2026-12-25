export * as ProjectDetect from "./project-detect.js"

import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

/**
 * Project intelligence (`2.1`): a local, read-only scan of a workspace. It reads only allowlisted manifests (never `.env`
 * files, keys or credentials, never project scripts), never follows symlinks, and makes no network request. Findings carry
 * the files that support them and a confidence: `confirmed` (a manifest says so), `likely` (a strong hint such as an
 * example env key or a dependency) or `possible` (file names only). Recommendations and workload guesses are derived from
 * the findings; the Executive, `/apps`, `/setup` and `/packs` read them, and nothing here connects or installs anything.
 */

export type Confidence = "confirmed" | "likely" | "possible"
export type FindingKind =
  | "language"
  | "framework"
  | "package-manager"
  | "database"
  | "vcs"
  | "cloud"
  | "deploy"
  | "service"
  | "container"
  | "tool"
  | "test"
  | "ci"
  | "monorepo"

export interface Evidence {
  readonly file: string
  readonly detail: string
}

export interface Finding {
  readonly id: string
  readonly kind: FindingKind
  readonly name: string
  readonly confidence: Confidence
  /** Extra identity, such as `owner/repo` for a Git remote. */
  readonly detail?: string
  readonly evidence: ReadonlyArray<Evidence>
}

export type Role = "frontend" | "backend" | "database" | "library" | "cli" | "desktop" | "data" | "infra"

export interface SubProject {
  /** Relative to the root; `.` is the root itself. */
  readonly path: string
  readonly name?: string
  readonly manifest: string
  readonly roles: ReadonlyArray<Role>
  /** Paths of other sub-projects this one depends on. */
  readonly dependsOn: ReadonlyArray<string>
}

export interface Workload {
  readonly id: string
  readonly score: number
  readonly evidence: ReadonlyArray<string>
}

export interface Recommendation {
  readonly kind: "app" | "pack" | "runtime"
  readonly id: string
  readonly title: string
  readonly confidence: Confidence
  readonly reason: string
}

export interface Requirement {
  readonly tool: string
  readonly version?: string
  readonly evidence: string
}

/** Bump when manifest parsing changes, so cached parses from an older scanner are read again. */
export const PARSER = 2

export interface Profile {
  readonly root: string
  /** The PARSER that produced `parsed`. */
  readonly parser?: number
  /** Stable identity of the project: the origin remote when there is one, otherwise the real root path. */
  readonly fingerprint: string
  readonly scannedAt: number
  readonly findings: ReadonlyArray<Finding>
  readonly projects: ReadonlyArray<SubProject>
  readonly monorepo: boolean
  readonly workloads: ReadonlyArray<Workload>
  readonly recommendations: ReadonlyArray<Recommendation>
  readonly requirements: ReadonlyArray<Requirement>
  /** File counts by extension (lower case, without the dot). */
  readonly extensions: Readonly<Record<string, number>>
  readonly warnings: ReadonlyArray<string>
  /** Manifest path → `mtimeMs:size`, so the next scan re-reads only what changed. */
  readonly manifests: Readonly<Record<string, string>>
  readonly stats: { readonly files: number; readonly truncated: boolean; readonly reread: ReadonlyArray<string> }
  /** Parsed manifest facts, reused by incremental scans. Internal. */
  readonly parsed: Readonly<Record<string, Parsed>>
}

export interface Drift {
  readonly added: ReadonlyArray<string>
  readonly removed: ReadonlyArray<string>
  readonly changedManifests: ReadonlyArray<string>
}

/** What one manifest said: findings, plus the facts sub-project and requirement analysis need. */
export interface Parsed {
  readonly findings: ReadonlyArray<Finding>
  readonly packageName?: string
  readonly deps?: ReadonlyArray<string>
  readonly workspaces?: boolean
  readonly requirements?: ReadonlyArray<Requirement>
  readonly remote?: string
  readonly warning?: string
}

const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", "target", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", ".venv", "venv",
  "env", "__pycache__", ".pytest_cache", ".mypy_cache", "vendor", "coverage", ".idea", ".vscode", ".gradle", "Pods", ".terraform",
  ".direnv", ".tox", "bower_components", ".parcel-cache", ".output",
])
/** Never read, whatever the allowlist says. */
const SECRET_NAME = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|ed25519|ecdsa)|credentials(\.json)?|\.npmrc|\.pypirc|\.netrc)$/i
const EXAMPLE_ENV = /^\.env\.(example|sample|template|dist)$/i
const MAX_DEPTH = 6
// shortcut: the walk stops after this many entries and marks the profile truncated; a deeper scan of one folder can follow.
const MAX_ENTRIES = 50_000
const MAX_MANIFEST_BYTES = 512 * 1024

/** Manifest file names the scanner reads, by base name. `.git/config` and workflow files are matched by path below. */
const MANIFESTS = new Set([
  "package.json", "pyproject.toml", "requirements.txt", "Pipfile", "Cargo.toml", "go.mod", "Gemfile", "composer.json", "pom.xml",
  "build.gradle", "build.gradle.kts", "docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml", "Dockerfile",
  "vercel.json", "netlify.toml", "wrangler.toml", "wrangler.json", "fly.toml", "render.yaml", "firebase.json", "app.yaml",
  "serverless.yml", "schema.prisma", "drizzle.config.ts", "pnpm-workspace.yaml", "turbo.json", "nx.json", "lerna.json",
  "bunfig.toml", ".nvmrc", ".python-version", ".tool-versions", "deno.json", "Makefile", "flake.nix", "main.tf", "Chart.yaml",
  "playwright.config.ts", "vitest.config.ts", "jest.config.js", "jest.config.ts", "pytest.ini", "tsconfig.json", "angular.json",
  "config.toml", "mkdocs.yml", "environment.yml", "requirements-dev.txt", "tauri.conf.json", "electron-builder.yml",
])
const LOCKFILES: Record<string, string> = {
  "bun.lock": "bun", "bun.lockb": "bun", "package-lock.json": "npm", "yarn.lock": "yarn", "pnpm-lock.yaml": "pnpm",
  "uv.lock": "uv", "poetry.lock": "poetry", "Pipfile.lock": "pipenv", "Cargo.lock": "cargo", "go.sum": "go", "Gemfile.lock": "bundler",
  "composer.lock": "composer", "deno.lock": "deno",
}

/** Dependency name (or prefix ending in `/`) → finding. */
const NODE_DEPS: ReadonlyArray<readonly [string, FindingKind, string, Role?]> = [
  ["next", "framework", "next", "frontend"], ["react", "framework", "react", "frontend"], ["vue", "framework", "vue", "frontend"],
  ["nuxt", "framework", "nuxt", "frontend"], ["svelte", "framework", "svelte", "frontend"], ["@sveltejs/kit", "framework", "sveltekit", "frontend"],
  ["solid-js", "framework", "solid", "frontend"], ["astro", "framework", "astro", "frontend"], ["@angular/core", "framework", "angular", "frontend"],
  ["vite", "tool", "vite"], ["express", "framework", "express", "backend"], ["fastify", "framework", "fastify", "backend"],
  ["hono", "framework", "hono", "backend"], ["@nestjs/core", "framework", "nestjs", "backend"], ["koa", "framework", "koa", "backend"],
  ["electron", "framework", "electron", "desktop"], ["@tauri-apps/api", "framework", "tauri", "desktop"], ["effect", "framework", "effect"],
  ["pg", "database", "postgresql", "database"], ["postgres", "database", "postgresql", "database"], ["mysql2", "database", "mysql", "database"],
  ["mongodb", "database", "mongodb", "database"], ["mongoose", "database", "mongodb", "database"], ["redis", "database", "redis"],
  ["ioredis", "database", "redis"], ["better-sqlite3", "database", "sqlite"], ["sqlite3", "database", "sqlite"],
  ["@prisma/client", "tool", "prisma"], ["prisma", "tool", "prisma"], ["drizzle-orm", "tool", "drizzle"],
  ["@supabase/supabase-js", "service", "supabase"], ["firebase", "service", "firebase"], ["firebase-admin", "service", "firebase"],
  ["stripe", "service", "stripe"], ["@stripe/stripe-js", "service", "stripe"], ["@sentry/", "service", "sentry"],
  ["@slack/", "service", "slack"], ["@linear/sdk", "service", "linear"], ["@notionhq/client", "service", "notion"],
  ["openai", "service", "openai"], ["@anthropic-ai/sdk", "service", "anthropic"], ["googleapis", "service", "google"],
  ["@octokit/", "service", "github"], ["resend", "service", "resend"], ["twilio", "service", "twilio"], ["@vercel/", "deploy", "vercel"],
  ["@aws-sdk/", "cloud", "aws"], ["aws-sdk", "cloud", "aws"], ["@google-cloud/", "cloud", "gcp"], ["@azure/", "cloud", "azure"],
  ["@cloudflare/workers-types", "deploy", "cloudflare"], ["shopify-api-node", "service", "shopify"], ["@shopify/", "service", "shopify"],
  ["@hubspot/api-client", "service", "hubspot"], ["jsforce", "service", "salesforce"], ["@figma/", "service", "figma"],
  ["vitest", "test", "vitest"], ["jest", "test", "jest"], ["mocha", "test", "mocha"], ["@playwright/test", "test", "playwright"],
  ["cypress", "test", "cypress"], ["typescript", "language", "typescript"], ["commander", "tool", "cli", "cli"], ["yargs", "tool", "cli", "cli"],
  ["exceljs", "tool", "exceljs"], ["pptxgenjs", "tool", "pptxgenjs"], ["remotion", "tool", "remotion"],
]
const PY_DEPS: ReadonlyArray<readonly [string, FindingKind, string, Role?]> = [
  ["django", "framework", "django", "backend"], ["flask", "framework", "flask", "backend"], ["fastapi", "framework", "fastapi", "backend"],
  ["streamlit", "framework", "streamlit", "frontend"], ["pandas", "tool", "pandas", "data"], ["numpy", "tool", "numpy", "data"],
  ["polars", "tool", "polars", "data"], ["torch", "tool", "pytorch", "data"], ["tensorflow", "tool", "tensorflow", "data"],
  ["scikit-learn", "tool", "scikit-learn", "data"], ["jupyter", "tool", "jupyter", "data"], ["openpyxl", "tool", "openpyxl"],
  ["psycopg", "database", "postgresql", "database"], ["psycopg2", "database", "postgresql", "database"], ["psycopg2-binary", "database", "postgresql", "database"],
  ["asyncpg", "database", "postgresql", "database"], ["pymysql", "database", "mysql"], ["pymongo", "database", "mongodb"], ["redis", "database", "redis"],
  ["sqlalchemy", "tool", "sqlalchemy"], ["supabase", "service", "supabase"], ["stripe", "service", "stripe"], ["boto3", "cloud", "aws"],
  ["google-cloud-", "cloud", "gcp"], ["openai", "service", "openai"], ["anthropic", "service", "anthropic"], ["sentry-sdk", "service", "sentry"],
  ["pytest", "test", "pytest"], ["cadquery", "tool", "cadquery"], ["typer", "tool", "cli", "cli"], ["click", "tool", "cli", "cli"],
]
const COMPOSE_IMAGES: ReadonlyArray<readonly [RegExp, FindingKind, string]> = [
  [/^(postgres|postgis\/postgis|supabase\/postgres|bitnami\/postgresql)/, "database", "postgresql"], [/^(mysql|mariadb)/, "database", "mysql"],
  [/^(mongo)/, "database", "mongodb"], [/^(redis|valkey)/, "database", "redis"], [/^(elasticsearch|opensearch)/, "database", "elasticsearch"],
  [/^(rabbitmq)/, "service", "rabbitmq"], [/^(minio)/, "service", "minio"], [/^(clickhouse)/, "database", "clickhouse"],
  [/^(activepieces)/, "service", "activepieces"], [/^(searxng)/, "service", "searxng"], [/^(ollama)/, "service", "ollama"],
]
/** Example env key prefix → service; only key names are read, never values. */
const ENV_KEYS: ReadonlyArray<readonly [RegExp, FindingKind, string]> = [
  [/^STRIPE_/, "service", "stripe"], [/^SUPABASE_/, "service", "supabase"], [/^SENTRY_/, "service", "sentry"], [/^SLACK_/, "service", "slack"],
  [/^OPENAI_/, "service", "openai"], [/^ANTHROPIC_/, "service", "anthropic"], [/^GITHUB_/, "service", "github"], [/^VERCEL_/, "deploy", "vercel"],
  [/^AWS_/, "cloud", "aws"], [/^(GOOGLE_|GCP_)/, "cloud", "gcp"], [/^AZURE_/, "cloud", "azure"], [/^RESEND_/, "service", "resend"],
  [/^TWILIO_/, "service", "twilio"], [/^NOTION_/, "service", "notion"], [/^LINEAR_/, "service", "linear"], [/^SHOPIFY_/, "service", "shopify"],
  [/^HUBSPOT_/, "service", "hubspot"], [/^(DATABASE_URL|POSTGRES_|PG)/, "database", "postgresql"], [/^MONGO/, "database", "mongodb"],
  [/^REDIS_/, "database", "redis"], [/^FIGMA_/, "service", "figma"], [/^GMAIL_|^SMTP_/, "service", "email"], [/^CLOUDFLARE_/, "deploy", "cloudflare"],
]
const LANG_EXT: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", py: "python", rs: "rust",
  go: "go", java: "java", kt: "kotlin", rb: "ruby", php: "php", cs: "csharp", swift: "swift", c: "c", cpp: "cpp", cc: "cpp", h: "c",
  scala: "scala", dart: "dart", ex: "elixir", lua: "lua", r: "r", jl: "julia", sql: "sql", sh: "shell", zig: "zig",
}

/** Workloads recognised from file types and names. Extension matches count once per file. */
const WORKLOAD_EXT: Record<string, ReadonlyArray<string>> = {
  finance: ["xlsx", "xls", "ods", "qbo", "ofx", "qif"],
  business: ["pptx", "ppt", "odp", "key", "docx"],
  documents: ["docx", "doc", "odt", "pdf", "rtf", "pages"],
  research: ["bib", "tex", "ris", "enw"],
  "data-science": ["ipynb", "parquet", "feather", "h5", "hdf5", "arrow", "rds", "dta", "sav"],
  cad: ["stl", "step", "stp", "iges", "igs", "obj", "blend", "scad", "dxf", "dwg", "fcstd", "3mf", "f3d", "sldprt"],
  media: ["mp4", "mov", "mkv", "webm", "avi", "wav", "mp3", "flac", "aac", "m4a", "srt", "vtt", "prproj", "aep"],
  design: ["fig", "sketch", "psd", "ai", "xd", "svg", "afdesign", "indd"],
}
const WORKLOAD_NAMES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(budget|invoice|ledger|balance|revenue|forecast|p&l|profit|expense|financ|payroll|tax|sales)/i, "finance"],
  [/(contract|agreement|nda|terms|lease|policy|clause|legal)/i, "legal"],
  [/(paper|thesis|dissertation|literature|journal|preprint|arxiv)/i, "research"],
  [/(syllabus|assignment|lecture|homework|exam|course|quiz|study)/i, "education"],
  [/(campaign|brand|marketing|newsletter|seo|social|adcopy|ad-)/i, "marketing"],
  [/(report|proposal|strategy|pitch|deck|plan|memo)/i, "business"],
  [/(inventory|product|catalog|sku|orders)/i, "ecommerce"],
]

const ENGINE_RUNTIMES = new Set(["node", "bun", "deno", "npm", "pnpm", "yarn"])

const RUNTIMES_FOR: Record<string, ReadonlyArray<readonly [string, string]>> = {
  finance: [["openpyxl", "spreadsheet reading and generation (openpyxl)"]],
  business: [["pandoc", "Word and PowerPoint generation"]],
  documents: [["typst", "PDF generation"], ["pandoc", "Word and PowerPoint generation"]],
  research: [["typst", "PDF reports"]],
  cad: [["openscad", "STL generation and inspection"], ["cad", "STEP inspection (OpenCascade)"]],
  media: [["ffmpeg", "video and audio processing"], ["whisper", "speech to text"]],
}

/** Finding id → app the /apps store can connect. Keeps names the catalog uses. */
const APP_FOR: Record<string, string> = {
  "vcs:github": "github", "vcs:gitlab": "gitlab", "vcs:bitbucket": "bitbucket", "service:supabase": "supabase", "deploy:vercel": "vercel",
  "deploy:netlify": "netlify", "deploy:cloudflare": "cloudflare", "database:postgresql": "postgresql", "database:mysql": "mysql",
  "database:mongodb": "mongodb", "service:stripe": "stripe", "service:sentry": "sentry", "service:slack": "slack", "service:linear": "linear",
  "service:notion": "notion", "service:firebase": "firebase", "service:shopify": "shopify", "service:hubspot": "hubspot",
  "service:salesforce": "salesforce", "service:figma": "figma", "service:email": "gmail", "service:activepieces": "activepieces",
  "cloud:aws": "aws", "cloud:gcp": "google-cloud", "cloud:azure": "azure",
}

const RANK: Record<Confidence, number> = { confirmed: 0, likely: 1, possible: 2 }
const stronger = (a: Confidence, b: Confidence): Confidence => (RANK[a] <= RANK[b] ? a : b)

const finding = (kind: FindingKind, name: string, confidence: Confidence, file: string, detail: string, extra?: string): Finding => ({
  id: `${kind}:${name}`,
  kind,
  name,
  confidence,
  ...(extra ? { detail: extra } : {}),
  evidence: [{ file, detail }],
})

const depFindings = (table: typeof NODE_DEPS, deps: ReadonlyArray<string>, file: string) =>
  deps.flatMap((dep) => {
    const hit = table.find(([name]) => (name.endsWith("/") || name.endsWith("-") ? dep.startsWith(name) : dep === name))
    return hit ? [finding(hit[1], hit[2], "confirmed", file, `depends on ${dep}`)] : []
  })

const rolesFrom = (table: typeof NODE_DEPS, deps: ReadonlyArray<string>) =>
  deps.flatMap((dep) => {
    const hit = table.find(([name]) => (name.endsWith("/") || name.endsWith("-") ? dep.startsWith(name) : dep === name))
    return hit?.[3] ? [hit[3]] : []
  })

const pyDeps = (text: string) =>
  [...text.matchAll(/["']?([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:[<>=!~;].*?)?["']?\s*(?:,|$)/gm)].map((m) => m[1]!.toLowerCase())

/** Parses one allowlisted manifest. Pure apart from the read; any parse failure becomes a warning, never an exception. */
export async function parseManifest(root: string, rel: string): Promise<Parsed> {
  const base = path.basename(rel)
  // A lockfile's presence is the evidence; its content (often megabytes) is never read.
  if (base in LOCKFILES) return { findings: [finding("package-manager", LOCKFILES[base]!, "confirmed", rel, "lockfile present")] }
  const text = await fs.readFile(path.join(root, rel), "utf8").catch(() => undefined)
  if (text === undefined) return { findings: [], warning: `${rel}: unreadable` }
  if (rel === ".git/config") {
    const url = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(text)?.[1] ?? /url\s*=\s*(\S+)/.exec(text)?.[1]
    if (!url) return { findings: [finding("vcs", "git", "confirmed", rel, "git repository")] }
    const m = /(github\.com|gitlab\.com|bitbucket\.org)[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url)
    const host = m ? ({ "github.com": "github", "gitlab.com": "gitlab", "bitbucket.org": "bitbucket" } as const)[m[1] as "github.com"] : undefined
    // The URL can carry a token (https://user:token@host); only host and owner/repo are kept.
    return {
      remote: m ? `${m[1]}/${m[2]}/${m[3]}` : url.replace(/\/\/[^@/]*@/, "//"),
      findings: [
        finding("vcs", "git", "confirmed", rel, "git repository"),
        ...(host ? [finding("vcs", host, "confirmed", rel, "origin remote", `${m![2]}/${m![3]}`)] : []),
      ],
    }
  }
  if (rel.startsWith(".github/workflows/")) return { findings: [finding("ci", "github-actions", "confirmed", rel, "workflow file")] }
  if (rel.startsWith(".gitlab-ci")) return { findings: [finding("ci", "gitlab-ci", "confirmed", rel, "pipeline file")] }
  if (EXAMPLE_ENV.test(base)) {
    const keys = [...text.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/gm)].map((m) => m[1]!)
    return {
      findings: keys.flatMap((key) => {
        const hit = ENV_KEYS.find(([re]) => re.test(key))
        return hit ? [finding(hit[1], hit[2], "likely", rel, `example env key ${key}`)] : []
      }),
    }
  }
  switch (base) {
    case "package.json": {
      const pkg = (() => {
        try {
          return JSON.parse(text) as Record<string, unknown>
        } catch {
          return undefined
        }
      })()
      if (!pkg || typeof pkg !== "object") return { findings: [], warning: `${rel}: not valid JSON` }
      const deps = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((k) =>
        pkg[k] && typeof pkg[k] === "object" ? Object.keys(pkg[k] as object) : [],
      )
      const engines = (pkg.engines ?? {}) as Record<string, unknown>
      // engines also names hosts such as `vscode` (an extension's editor version); only runtimes are requirements.
      const requirements: Requirement[] = Object.entries(engines).flatMap(([tool, version]) =>
        typeof version === "string" && ENGINE_RUNTIMES.has(tool) ? [{ tool, version, evidence: `${rel} engines` }] : [],
      )
      const pm = typeof pkg.packageManager === "string" ? /^([a-z]+)@/.exec(pkg.packageManager)?.[1] : undefined
      const workspaces = Array.isArray(pkg.workspaces) || (typeof pkg.workspaces === "object" && pkg.workspaces !== null)
      return {
        packageName: typeof pkg.name === "string" ? pkg.name : undefined,
        deps,
        workspaces,
        requirements: [...requirements, ...(pm ? [{ tool: pm, version: String(pkg.packageManager).split("@")[1], evidence: `${rel} packageManager` }] : [])],
        findings: [
          ...depFindings(NODE_DEPS, deps, rel),
          ...(pm ? [finding("package-manager", pm, "confirmed", rel, "packageManager field")] : []),
          ...(workspaces ? [finding("monorepo", "workspaces", "confirmed", rel, "workspaces field")] : []),
          ...(deps.includes("typescript") ? [] : [finding("language", "javascript", "likely", rel, "package.json")]),
        ],
      }
    }
    case "pyproject.toml":
    case "requirements.txt":
    case "requirements-dev.txt":
    case "Pipfile":
    case "environment.yml": {
      // Only dependency lists are scanned: from pyproject, the [project] dependencies and dependency groups.
      const scope =
        base === "pyproject.toml"
          ? [...text.matchAll(/(?:dependencies|dev|test|requires)\s*=\s*\[([\s\S]*?)\]/g)].map((m) => m[1]).join("\n") +
            "\n" +
            [...text.matchAll(/^\[tool\.poetry\.(?:dev-)?dependencies\]\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm)].map((m) => m[1]!.replace(/\s*=.*$/gm, "")).join("\n")
          : text.replace(/^\s*#.*$/gm, "").replace(/^\s*-\s*/gm, "")
      const deps = pyDeps(scope.replace(/,/g, "\n"))
      const py = /requires-python\s*=\s*["']([^"']+)["']/.exec(text)?.[1]
      return {
        packageName: /^\s*name\s*=\s*["']([^"']+)["']/m.exec(text)?.[1],
        deps,
        requirements: py ? [{ tool: "python", version: py, evidence: `${rel} requires-python` }] : [],
        findings: [finding("language", "python", "confirmed", rel, base), ...depFindings(PY_DEPS, deps, rel)],
      }
    }
    case ".python-version":
      return { findings: [], requirements: [{ tool: "python", version: text.trim(), evidence: rel }] }
    case ".nvmrc":
      return { findings: [], requirements: [{ tool: "node", version: text.trim(), evidence: rel }] }
    case ".tool-versions":
      return {
        findings: [],
        requirements: text.split("\n").flatMap((line) => {
          const [tool, version] = line.trim().split(/\s+/)
          return tool && version && !tool.startsWith("#") ? [{ tool: tool === "nodejs" ? "node" : tool, version, evidence: rel }] : []
        }),
      }
    case "Cargo.toml":
      return { findings: [finding("language", "rust", "confirmed", rel, "Cargo.toml"), ...(/^\[workspace\]/m.test(text) ? [finding("monorepo", "cargo-workspace", "confirmed", rel, "[workspace]")] : [])], packageName: /^\s*name\s*=\s*"([^"]+)"/m.exec(text)?.[1], workspaces: /^\[workspace\]/m.test(text), requirements: [{ tool: "cargo", evidence: rel }] }
    case "go.mod":
      return { findings: [finding("language", "go", "confirmed", rel, "go.mod")], packageName: /^module\s+(\S+)/m.exec(text)?.[1], requirements: [{ tool: "go", version: /^go\s+(\S+)/m.exec(text)?.[1], evidence: rel }] }
    case "Gemfile":
      return { findings: [finding("language", "ruby", "confirmed", rel, "Gemfile"), ...(/['"]rails['"]/.test(text) ? [finding("framework", "rails", "confirmed", rel, "gem rails")] : [])] }
    case "composer.json":
      return { findings: [finding("language", "php", "confirmed", rel, "composer.json"), ...(/laravel\/framework/.test(text) ? [finding("framework", "laravel", "confirmed", rel, "laravel/framework")] : [])] }
    case "pom.xml":
    case "build.gradle":
    case "build.gradle.kts":
      return { findings: [finding("language", base.endsWith("kts") ? "kotlin" : "java", "confirmed", rel, base), ...(/spring-boot/.test(text) ? [finding("framework", "spring-boot", "confirmed", rel, "spring-boot")] : [])] }
    case "docker-compose.yml":
    case "docker-compose.yaml":
    case "compose.yml":
    case "compose.yaml": {
      const images = [...text.matchAll(/^\s*image:\s*["']?([^\s"']+)/gm)].map((m) => m[1]!.replace(/^docker\.io\//, "").replace(/^library\//, ""))
      return {
        requirements: [{ tool: "docker", evidence: rel }],
        findings: [
          finding("container", "compose", "confirmed", rel, `${images.length} service image(s)`),
          ...images.flatMap((image) => {
            const hit = COMPOSE_IMAGES.find(([re]) => re.test(image))
            return hit ? [finding(hit[1], hit[2], "confirmed", rel, `service image ${image}`)] : []
          }),
        ],
      }
    }
    case "Dockerfile":
      return { findings: [finding("container", "docker", "confirmed", rel, "Dockerfile")], requirements: [{ tool: "docker", evidence: rel }] }
    case "vercel.json":
      return { findings: [finding("deploy", "vercel", "confirmed", rel, "vercel.json")] }
    case "netlify.toml":
      return { findings: [finding("deploy", "netlify", "confirmed", rel, "netlify.toml")] }
    case "wrangler.toml":
    case "wrangler.json":
      return { findings: [finding("deploy", "cloudflare", "confirmed", rel, base)] }
    case "fly.toml":
      return { findings: [finding("deploy", "fly", "confirmed", rel, "fly.toml")] }
    case "render.yaml":
      return { findings: [finding("deploy", "render", "confirmed", rel, "render.yaml")] }
    case "firebase.json":
      return { findings: [finding("service", "firebase", "confirmed", rel, "firebase.json")] }
    case "app.yaml":
      return /runtime:/.test(text) ? { findings: [finding("cloud", "gcp", "likely", rel, "App Engine app.yaml")] } : { findings: [] }
    case "serverless.yml":
      return { findings: [finding("deploy", "serverless", "confirmed", rel, "serverless.yml"), ...(/provider:\s*\n\s*name:\s*aws/.test(text) ? [finding("cloud", "aws", "confirmed", rel, "provider aws")] : [])] }
    case "main.tf":
      return { findings: [finding("tool", "terraform", "confirmed", rel, "main.tf"), ...[...text.matchAll(/provider\s+"(aws|google|azurerm)"/g)].map((m) => finding("cloud", { aws: "aws", google: "gcp", azurerm: "azure" }[m[1] as "aws"], "confirmed", rel, `terraform provider ${m[1]}`))], requirements: [{ tool: "terraform", evidence: rel }] }
    case "Chart.yaml":
      return { findings: [finding("tool", "helm", "confirmed", rel, "Chart.yaml")] }
    case "schema.prisma": {
      const provider = /datasource\s+\w+\s*\{[^}]*provider\s*=\s*"([^"]+)"/.exec(text)?.[1]
      const db = provider === "postgresql" || provider === "postgres" ? "postgresql" : provider === "mysql" ? "mysql" : provider === "sqlite" ? "sqlite" : provider === "mongodb" ? "mongodb" : undefined
      return { findings: [finding("tool", "prisma", "confirmed", rel, "schema.prisma"), ...(db ? [finding("database", db, "confirmed", rel, `prisma datasource ${provider}`)] : [])] }
    }
    case "drizzle.config.ts":
      return { findings: [finding("tool", "drizzle", "confirmed", rel, "drizzle.config.ts")] }
    case "config.toml":
      return rel === "supabase/config.toml" || rel.endsWith("/supabase/config.toml")
        ? { findings: [finding("service", "supabase", "confirmed", rel, "supabase config"), finding("database", "postgresql", "confirmed", rel, "supabase uses Postgres")], requirements: [{ tool: "supabase", evidence: rel }] }
        : { findings: [] }
    case "pnpm-workspace.yaml":
      return { findings: [finding("monorepo", "pnpm-workspace", "confirmed", rel, "pnpm-workspace.yaml"), finding("package-manager", "pnpm", "confirmed", rel, "pnpm workspace")], workspaces: true }
    case "turbo.json":
      return { findings: [finding("monorepo", "turborepo", "confirmed", rel, "turbo.json")], workspaces: true }
    case "nx.json":
      return { findings: [finding("monorepo", "nx", "confirmed", rel, "nx.json")], workspaces: true }
    case "lerna.json":
      return { findings: [finding("monorepo", "lerna", "confirmed", rel, "lerna.json")], workspaces: true }
    case "bunfig.toml":
      return { findings: [finding("package-manager", "bun", "likely", rel, "bunfig.toml"), ...(/\[test\]/.test(text) ? [finding("test", "bun", "confirmed", rel, "[test] in bunfig")] : [])], requirements: [{ tool: "bun", evidence: rel }] }
    case "deno.json":
      return { findings: [finding("language", "typescript", "confirmed", rel, "deno.json"), finding("package-manager", "deno", "confirmed", rel, "deno.json")], requirements: [{ tool: "deno", evidence: rel }] }
    case "tsconfig.json":
      return { findings: [finding("language", "typescript", "confirmed", rel, "tsconfig.json")] }
    case "playwright.config.ts":
      return { findings: [finding("test", "playwright", "confirmed", rel, base)], requirements: [{ tool: "playwright", evidence: rel }] }
    case "vitest.config.ts":
      return { findings: [finding("test", "vitest", "confirmed", rel, base)] }
    case "jest.config.js":
    case "jest.config.ts":
      return { findings: [finding("test", "jest", "confirmed", rel, base)] }
    case "pytest.ini":
      return { findings: [finding("test", "pytest", "confirmed", rel, base)] }
    case "angular.json":
      return { findings: [finding("framework", "angular", "confirmed", rel, base)] }
    case "Makefile":
      return { findings: [finding("tool", "make", "confirmed", rel, "Makefile")], requirements: [{ tool: "make", evidence: rel }] }
    case "flake.nix":
      return { findings: [finding("tool", "nix", "confirmed", rel, "flake.nix")] }
    case "mkdocs.yml":
      return { findings: [finding("tool", "mkdocs", "confirmed", rel, "mkdocs.yml")] }
    case "tauri.conf.json":
      return { findings: [finding("framework", "tauri", "confirmed", rel, base)] }
    case "electron-builder.yml":
      return { findings: [finding("framework", "electron", "confirmed", rel, base)] }
    default:
      return { findings: [] }
  }
}

/** Whether a relative path is a manifest the scanner may read. Secrets are excluded before this is asked. */
const isManifest = (rel: string, base: string) =>
  MANIFESTS.has(base) ||
  base in LOCKFILES ||
  EXAMPLE_ENV.test(base) ||
  rel === ".git/config" ||
  /^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel) ||
  rel === ".gitlab-ci.yml" ||
  base.endsWith(".prisma")

function merge(findings: ReadonlyArray<Finding>): Finding[] {
  const byId = new Map<string, Finding>()
  for (const f of findings) {
    const prev = byId.get(f.id)
    if (!prev) {
      byId.set(f.id, f)
      continue
    }
    const evidence = [...prev.evidence, ...f.evidence.filter((e) => !prev.evidence.some((p) => p.file === e.file && p.detail === e.detail))]
    byId.set(f.id, { ...prev, confidence: stronger(prev.confidence, f.confidence), detail: prev.detail ?? f.detail, evidence: evidence.slice(0, 8) })
  }
  return [...byId.values()].toSorted((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.id.localeCompare(b.id))
}

export interface ScanOptions {
  readonly previous?: Profile
  readonly maxDepth?: number
}

/** Scans `root`. With `previous`, manifests whose size and mtime are unchanged are not read again. */
export async function scan(root: string, options: ScanOptions = {}): Promise<Profile> {
  const real = await fs.realpath(root)
  const maxDepth = options.maxDepth ?? MAX_DEPTH
  const extensions: Record<string, number> = {}
  const manifests: Record<string, string> = {}
  const nameHits: Array<readonly [string, string]> = []
  const warnings: string[] = []
  let files = 0
  let truncated = false
  const ignored = await gitignore(real)

  const walk = async (rel: string, depth: number): Promise<void> => {
    if (truncated) return
    const dir = path.join(real, rel)
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") warnings.push(`${rel || "."}: ${error.code ?? "unreadable"}`)
      return []
    })
    for (const entry of entries) {
      if (++files > MAX_ENTRIES) {
        truncated = true
        return
      }
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      // Dirent never follows links, so a symlink is neither a file nor a directory here and is skipped.
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (entry.name === ".git") {
          const stat = await fs.stat(path.join(dir, ".git", "config")).catch(() => undefined)
          if (stat?.isFile()) manifests[`${childRel}/config`] = `${stat.mtimeMs}:${stat.size}`
          continue
        }
        if (entry.name === ".github" && depth === 0) {
          const wf = await fs.readdir(path.join(dir, ".github", "workflows"), { withFileTypes: true }).catch(() => [])
          for (const w of wf) {
            const wrel = `.github/workflows/${w.name}`
            if (!w.isFile() || !isManifest(wrel, w.name)) continue
            const stat = await fs.stat(path.join(real, wrel)).catch(() => undefined)
            if (stat) manifests[wrel] = `${stat.mtimeMs}:${stat.size}`
          }
          continue
        }
        if (IGNORED_DIRS.has(entry.name) || depth >= maxDepth || ignored(childRel, entry.name, true)) continue
        // A folder with its own repository is a separate project, not part of this one.
        if (await fs.stat(path.join(dir, entry.name, ".git")).then(() => true, () => false)) continue
        await walk(childRel, depth + 1)
        continue
      }
      if (!entry.isFile() || ignored(childRel, entry.name, false)) continue
      const ext = entry.name.includes(".") ? entry.name.slice(entry.name.lastIndexOf(".") + 1).toLowerCase() : ""
      if (ext) extensions[ext] = (extensions[ext] ?? 0) + 1
      for (const [re, workload] of WORKLOAD_NAMES) if (re.test(entry.name)) nameHits.push([workload, childRel])
      if (SECRET_NAME.test(entry.name) && !EXAMPLE_ENV.test(entry.name)) continue
      if (!isManifest(childRel, entry.name)) continue
      const stat = await fs.stat(path.join(real, childRel)).catch(() => undefined)
      if (!stat) continue
      if (stat.size > MAX_MANIFEST_BYTES && !(entry.name in LOCKFILES)) {
        warnings.push(`${childRel}: larger than ${MAX_MANIFEST_BYTES} bytes, not read`)
        continue
      }
      manifests[childRel] = `${stat.mtimeMs}:${stat.size}`
    }
  }
  await walk("", 0)

  const reread: string[] = []
  const parsed: Record<string, Parsed> = {}
  await Promise.all(
    Object.entries(manifests).map(async ([rel, stamp]) => {
      const prev = options.previous
      if (prev?.parser === PARSER && prev.manifests[rel] === stamp && prev.parsed[rel]) {
        parsed[rel] = prev.parsed[rel]
        return
      }
      reread.push(rel)
      parsed[rel] = await parseManifest(real, rel)
    }),
  )
  for (const p of Object.values(parsed)) if (p.warning) warnings.push(p.warning)

  const langFindings = Object.entries(extensions).flatMap(([ext, count]) => {
    const lang = LANG_EXT[ext]
    return lang && count > 0 ? [finding("language", lang, count >= 3 ? "confirmed" : "likely", `*.${ext}`, `${count} file(s)`)] : []
  })
  const findings = merge([...Object.values(parsed).flatMap((p) => p.findings), ...langFindings])

  // Sub-projects: every folder holding a package manifest.
  const projectManifests = Object.keys(parsed).filter((rel) => /(^|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod)$/.test(rel))
  const byName = new Map(projectManifests.flatMap((rel) => (parsed[rel]?.packageName ? [[parsed[rel]!.packageName!, path.posix.dirname(rel)] as const] : [])))
  const projects: SubProject[] = projectManifests
    .map((rel) => {
      const p = parsed[rel]!
      const dir = path.posix.dirname(rel)
      const deps = p.deps ?? []
      const table = rel.endsWith("package.json") ? NODE_DEPS : PY_DEPS
      const roles = new Set<Role>(rolesFrom(table, deps))
      if (roles.size === 0 && !p.workspaces) roles.add("library")
      return {
        path: dir,
        ...(p.packageName ? { name: p.packageName } : {}),
        manifest: rel,
        roles: [...roles].toSorted(),
        dependsOn: deps.flatMap((d) => {
          const target = byName.get(d)
          return target && target !== dir ? [target] : []
        }).toSorted(),
      }
    })
    .reduce<SubProject[]>((acc, p) => {
      const prev = acc.find((x) => x.path === p.path)
      if (!prev) return [...acc, p]
      const roles = [...new Set([...prev.roles.filter((r) => r !== "library"), ...p.roles.filter((r) => r !== "library")])]
      return acc.map((x) => (x === prev ? { ...prev, roles: roles.length ? roles.toSorted() : ["library"], dependsOn: [...new Set([...prev.dependsOn, ...p.dependsOn])].toSorted() } : x))
    }, [])
    .toSorted((a, b) => a.path.localeCompare(b.path))
  const monorepo = findings.some((f) => f.kind === "monorepo") || projects.filter((p) => p.path !== ".").length > 1

  const requirements = dedupeRequirements(Object.values(parsed).flatMap((p) => p.requirements ?? []))
  const workloads = scoreWorkloads(findings, extensions, nameHits)
  const remote = Object.values(parsed).find((p) => p.remote)?.remote
  return {
    root: real,
    parser: PARSER,
    fingerprint: createHash("sha256").update(remote ? `remote:${remote}` : `path:${real}`).digest("hex").slice(0, 16),
    scannedAt: Date.now(),
    findings,
    projects,
    monorepo,
    workloads,
    recommendations: recommend(findings, workloads),
    requirements,
    extensions,
    warnings,
    manifests,
    stats: { files: Math.min(files, MAX_ENTRIES), truncated, reread: reread.toSorted() },
    parsed,
  }
}

/**
 * The root `.gitignore`, reduced to what a walk needs: plain names and `dir/` patterns, `/anchored` paths, and `*.ext`
 * suffixes. Negations and deeper globs are ignored (the file is scanned rather than skipped), which errs toward reading.
 */
async function gitignore(root: string) {
  const text = await fs.readFile(path.join(root, ".gitignore"), "utf8").catch(() => "")
  const rules = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("!"))
  const names = new Set<string>()
  const anchored = new Set<string>()
  const suffixes: string[] = []
  for (const rule of rules) {
    const dirOnly = rule.endsWith("/")
    const body = rule.replace(/\/+$/, "")
    if (/^\*\.[^*/?[]+$/.test(body)) suffixes.push(body.slice(1))
    else if (/[*?[]/.test(body)) continue
    else if (body.startsWith("/") || body.includes("/")) anchored.add(body.replace(/^\//, "") + (dirOnly ? "/" : ""))
    else names.add(body + (dirOnly ? "/" : ""))
  }
  return (rel: string, name: string, dir: boolean) =>
    names.has(name) ||
    (dir && names.has(`${name}/`)) ||
    anchored.has(rel) ||
    (dir && anchored.has(`${rel}/`)) ||
    (!dir && suffixes.some((s) => name.endsWith(s)))
}

function dedupeRequirements(list: ReadonlyArray<Requirement>): Requirement[] {
  const seen = new Map<string, Requirement>()
  for (const r of list) {
    const prev = seen.get(r.tool)
    if (!prev || (!prev.version && r.version)) seen.set(r.tool, r)
  }
  return [...seen.values()].toSorted((a, b) => a.tool.localeCompare(b.tool))
}

function scoreWorkloads(findings: ReadonlyArray<Finding>, extensions: Readonly<Record<string, number>>, nameHits: ReadonlyArray<readonly [string, string]>): Workload[] {
  const score = new Map<string, { score: number; evidence: string[] }>()
  const add = (id: string, n: number, why: string) => {
    const cur = score.get(id) ?? { score: 0, evidence: [] }
    cur.score += n
    if (cur.evidence.length < 6) cur.evidence.push(why)
    score.set(id, cur)
  }
  const code = Object.entries(extensions).reduce((sum, [ext, n]) => sum + (LANG_EXT[ext] && ext !== "sql" && ext !== "sh" ? n : 0), 0)
  const manifests = findings.filter((f) => f.kind === "language" && f.confidence === "confirmed" && !f.evidence[0]?.file.startsWith("*.")).length
  if (code > 0 || manifests > 0) add("software", code + manifests * 5, `${code} source file(s)`)
  const frontend = findings.filter((f) => f.kind === "framework" && ["next", "react", "vue", "nuxt", "svelte", "sveltekit", "solid", "astro", "angular"].includes(f.name))
  if (frontend.length) add("web", 10 + code + manifests * 5, `frameworks: ${frontend.map((f) => f.name).join(", ")}`)
  const ops = findings.filter((f) => ["container", "ci", "deploy"].includes(f.kind) || ["terraform", "helm"].includes(f.name))
  if (ops.length) add("devops", ops.length * 4, ops.map((f) => f.name).join(", "))
  const data = findings.filter((f) => ["pandas", "numpy", "polars", "pytorch", "tensorflow", "scikit-learn", "jupyter"].includes(f.name))
  if (data.length) add("data-science", data.length * 4, data.map((f) => f.name).join(", "))
  for (const [id, exts] of Object.entries(WORKLOAD_EXT)) {
    const n = exts.reduce((sum, ext) => sum + (extensions[ext] ?? 0), 0)
    if (n > 0) add(id, n * 3, `${n} ${exts.filter((e) => extensions[e]).map((e) => `.${e}`).join("/")} file(s)`)
  }
  if ((extensions.csv ?? 0) > 0) add("data-science", extensions.csv!, `${extensions.csv} .csv file(s)`)
  if ((extensions.pdf ?? 0) > 0 && ((extensions.bib ?? 0) > 0 || (extensions.tex ?? 0) > 0)) add("research", extensions.pdf! * 2, "PDFs with a bibliography")
  for (const [id, file] of nameHits) add(id, 4, file)
  return [...score.entries()]
    .map(([id, v]) => ({ id, score: v.score, evidence: v.evidence }))
    .toSorted((a, b) => b.score - a.score || a.id.localeCompare(b.id))
}

const TITLES: Record<string, string> = { github: "GitHub", gitlab: "GitLab", postgresql: "PostgreSQL", mongodb: "MongoDB", mysql: "MySQL", aws: "AWS", "google-cloud": "Google Cloud", gmail: "Gmail", hubspot: "HubSpot" }
const title = (id: string) => TITLES[id] ?? id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " ")

function recommend(findings: ReadonlyArray<Finding>, workloads: ReadonlyArray<Workload>): Recommendation[] {
  const apps = new Map<string, Recommendation>()
  for (const f of findings) {
    const app = APP_FOR[f.id]
    if (!app) continue
    const prev = apps.get(app)
    const confidence = prev ? stronger(prev.confidence, f.confidence) : f.confidence
    apps.set(app, { kind: "app", id: app, title: title(app), confidence, reason: `${f.evidence[0]?.detail ?? f.name} (${f.evidence[0]?.file ?? "?"})` })
  }
  const top = workloads[0]?.score ?? 0
  const strong = workloads.filter((w) => w.score >= Math.max(3, top * 0.15))
  const packs = strong
    .map((w): Recommendation => ({ kind: "pack", id: w.id, title: title(w.id), confidence: w.score >= top * 0.5 ? "likely" : "possible", reason: w.evidence.join("; ") }))
  const runtimes = new Map<string, Recommendation>()
  for (const w of strong) for (const [id, why] of RUNTIMES_FOR[w.id] ?? []) if (!runtimes.has(id)) runtimes.set(id, { kind: "runtime", id, title: id, confidence: "possible", reason: `${why} for ${w.id} files` })
  return [...[...apps.values()].toSorted((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.id.localeCompare(b.id)), ...packs, ...runtimes.values()]
}

/** What changed between two scans of the same project. */
export function drift(before: Profile, after: Profile): Drift {
  const a = new Set(before.findings.map((f) => f.id))
  const b = new Set(after.findings.map((f) => f.id))
  const paths = new Set([...Object.keys(before.manifests), ...Object.keys(after.manifests)])
  return {
    added: [...b].filter((id) => !a.has(id)).toSorted(),
    removed: [...a].filter((id) => !b.has(id)).toSorted(),
    changedManifests: [...paths].filter((p) => before.manifests[p] !== after.manifests[p]).toSorted(),
  }
}

/** A few lines for a prompt or a status row: the stack, the workloads and the strongest app hints. */
export function summary(profile: Profile): string {
  const names = (kind: FindingKind) => profile.findings.filter((f) => f.kind === kind && f.confidence !== "possible").map((f) => f.name)
  const parts = [
    ["languages", names("language")],
    ["frameworks", names("framework")],
    ["package managers", names("package-manager")],
    ["databases", names("database")],
    ["services", [...names("service"), ...names("deploy"), ...names("cloud")]],
    ["tests", names("test")],
  ] as const
  const lines = parts.filter(([, v]) => v.length).map(([k, v]) => `${k}: ${[...new Set(v)].join(", ")}`)
  const repo = profile.findings.find((f) => f.id === "vcs:github" || f.id === "vcs:gitlab")
  if (repo?.detail) lines.push(`repository: ${repo.name} ${repo.detail}`)
  if (profile.monorepo) {
    const shown = profile.projects.slice(0, 12).map((p) => (p.roles.length ? `${p.path} (${p.roles.join("/")})` : p.path))
    lines.push(`monorepo: ${shown.join(", ")}${profile.projects.length > 12 ? `, +${profile.projects.length - 12} more` : ""}`)
  }
  if (profile.workloads.length) lines.push(`workloads: ${profile.workloads.slice(0, 4).map((w) => w.id).join(", ")}`)
  return lines.join("\n")
}
