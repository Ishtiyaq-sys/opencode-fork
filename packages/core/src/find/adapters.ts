export * as FindAdapters from "./adapters.js"

import { Duration, Effect, Option, Schema } from "effect"

/**
 * Unified `/find` source adapters (`F2`): every remote catalog (Official MCP Registry, GitHub, npm,
 * skills.sh, Smithery, Claude Code marketplaces, awesome lists) produces the same `Candidate` record
 * and runs in parallel with a per-source timeout so one slow or failing source never holds up the rest.
 */

export type CandidateKind = "skill" | "mcp" | "plugin" | "theme" | "agent" | "command" | "library"

export type SourceName =
  | "mcp-registry"
  | "github"
  | "npm"
  | "skills-sh"
  | "smithery"
  | "claude-marketplace"
  | "awesome-list"
  | "local"

export interface Candidate {
  readonly kind: CandidateKind
  readonly name: string
  readonly description: string
  readonly source: SourceName
  readonly sourceUrl: string
  readonly version?: string
  readonly commit?: string
  readonly stars?: number
  readonly license?: string
  readonly lastPush?: string
  readonly archived: boolean
  readonly installSpec: string
  readonly apiVersion?: string
  readonly unsupported?: ReadonlyArray<string>
  /** What an MCP registry entry says about running it, kept so a config entry can be planned without asking again (`I3`). */
  readonly mcp?: {
    readonly package?: { readonly type: string; readonly identifier: string; readonly version?: string }
    readonly remote?: { readonly type: string; readonly url: string }
    readonly environment: ReadonlyArray<string>
  }
}

export interface SourceResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: string
}

export type Fetcher = (
  url: string,
  headers?: Readonly<Record<string, string>>,
) => Effect.Effect<SourceResponse, SourceError>

export class SourceError extends Schema.TaggedError<SourceError>()("Find.SourceError", {
  source: Schema.String,
  message: Schema.String,
  rateLimited: Schema.optionalKey(Schema.Boolean),
  retryAfterMs: Schema.optionalKey(Schema.Number),
}) {}

export interface Adapter {
  readonly source: SourceName
  readonly search: (query: string) => Effect.Effect<ReadonlyArray<Candidate>, SourceError>
}

export interface SourceOutcome {
  readonly source: SourceName
  readonly ok: boolean
  readonly candidates: ReadonlyArray<Candidate>
  readonly error?: string
  readonly rateLimited?: boolean
  readonly retryAfterMs?: number
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const asString = (value: unknown) => (typeof value === "string" ? value : undefined)
const asNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const asArray = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : [])

export const parseRetryAfterMs = (headers: Readonly<Record<string, string | undefined>>, nowMs: number) => {
  const retryAfter = headers["retry-after"] ?? headers["Retry-After"]
  if (retryAfter !== undefined) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000)
  }
  const reset = headers["x-ratelimit-reset"] ?? headers["X-RateLimit-Reset"]
  if (reset !== undefined) {
    const epochSeconds = Number(reset)
    if (Number.isFinite(epochSeconds) && epochSeconds * 1000 > nowMs) return Math.round(epochSeconds * 1000 - nowMs)
  }
  return 60_000
}

export const defaultFetcher = (source: SourceName): Fetcher => (url, headers = {}) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) })
      const body = await response.text()
      const collected: Record<string, string> = {}
      response.headers.forEach((value, key) => {
        collected[key.toLowerCase()] = value
      })
      return { status: response.status, headers: collected, body }
    },
    catch: (error) => new SourceError({ source, message: error instanceof Error ? error.message : String(error) }),
  })

const readJson = (source: SourceName, response: SourceResponse, nowMs: number) => {
  if (response.status === 429 || (response.status === 403 && response.headers["x-ratelimit-remaining"] === "0")) {
    return Effect.fail(
      new SourceError({
        source,
        message: `${source} rate limited (HTTP ${response.status})`,
        rateLimited: true,
        retryAfterMs: parseRetryAfterMs(response.headers, nowMs),
      }),
    )
  }
  if (response.status < 200 || response.status >= 300) {
    return Effect.fail(new SourceError({ source, message: `${source} returned HTTP ${response.status}` }))
  }
  const parsed = decodeJson(response.body)
  if (Option.isNone(parsed)) return Effect.fail(new SourceError({ source, message: `${source} returned invalid JSON` }))
  return Effect.succeed(parsed.value)
}

/** Parses one page of the Official MCP Registry v0.1 (`registry.modelcontextprotocol.io/v0.1/servers`). */
export const parseMcpRegistryPage = (
  payload: unknown,
): { readonly candidates: ReadonlyArray<Candidate>; readonly nextCursor?: string } => {
  if (!isRecord(payload)) return { candidates: [] }
  const servers = asArray(payload.servers)
  const candidates = servers.flatMap((raw): ReadonlyArray<Candidate> => {
    const entry = isRecord(raw) && isRecord(raw.server) ? raw.server : raw
    if (!isRecord(entry)) return []
    const name = asString(entry.name)
    if (!name) return []
    const repo = isRecord(entry.repository) ? entry.repository : {}
    const packages = asArray(entry.packages).filter(isRecord)
    const firstPkg = packages[0]
    const remote = asArray(entry.remotes).filter(isRecord).find((item) => asString(item.url) !== undefined)
    const installSpec =
      (firstPkg ? asString(firstPkg.identifier) : undefined) ??
      asString(repo.url) ??
      name
    return [
      {
        kind: "mcp",
        name,
        description: asString(entry.description) ?? "",
        source: "mcp-registry",
        sourceUrl: asString(repo.url) ?? `https://registry.modelcontextprotocol.io/v0.1/servers/${encodeURIComponent(name)}`,
        version: asString(entry.version),
        archived: entry.status === "deprecated" || entry.status === "archived",
        installSpec,
        apiVersion: "v0.1",
        mcp: {
          ...(firstPkg && asString(firstPkg.identifier) && asString(firstPkg.registryType ?? firstPkg.registry_type)
            ? {
                package: {
                  type: asString(firstPkg.registryType ?? firstPkg.registry_type)!,
                  identifier: asString(firstPkg.identifier)!,
                  ...(asString(firstPkg.version) ? { version: asString(firstPkg.version)! } : {}),
                },
              }
            : {}),
          ...(remote ? { remote: { type: asString(remote.type) ?? "streamable-http", url: asString(remote.url)! } } : {}),
          environment: (firstPkg ? asArray(firstPkg.environmentVariables) : []).filter(isRecord).flatMap((item) => (asString(item.name) ? [asString(item.name)!] : [])),
        },
      },
    ]
  })
  const metadata = isRecord(payload.metadata) ? payload.metadata : {}
  return { candidates, nextCursor: asString(metadata.nextCursor) ?? asString(payload.nextCursor) }
}

export const mcpRegistry = (options: {
  readonly fetcher?: Fetcher
  readonly baseUrl?: string
  readonly maxPages?: number
} = {}): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("mcp-registry")
  const baseUrl = options.baseUrl ?? "https://registry.modelcontextprotocol.io/v0.1/servers"
  const maxPages = options.maxPages ?? 2
  return {
    source: "mcp-registry",
    search: (query) => {
      const lookup = (term: string) =>
        Effect.gen(function* () {
          const collected: Candidate[] = []
          let cursor: string | undefined
          for (let page = 0; page < maxPages; page++) {
            const params = new URLSearchParams({ version: "latest" })
            if (term) params.set("search", term)
            if (cursor) params.set("cursor", cursor)
            const response = yield* fetcher(`${baseUrl}?${params}`, { accept: "application/json" })
            const json = yield* readJson("mcp-registry", response, Date.now())
            const parsed = parseMcpRegistryPage(json)
            collected.push(...parsed.candidates)
            if (!parsed.nextCursor) break
            cursor = parsed.nextCursor
          }
          return collected
        })
      return Effect.gen(function* () {
        const whole = yield* lookup(query.trim())
        const words = terms(query).filter((word) => word.length > 2)
        if (whole.length > 0 || words.length < 2) return whole
        // The registry matches the text as one piece of a name, so a need in several words is asked for word by word.
        const each = (yield* Effect.forEach(words, lookup, { concurrency: 4 })).flat()
        const unique = [...new Map(each.map((item) => [item.name, item])).values()]
        const most = Math.max(0, ...unique.map((item) => relevance(item, words)))
        return unique.filter((item) => relevance(item, words) === most)
      })
    },
  }
}

const FILLER = new Set(["a", "an", "and", "for", "from", "in", "mcp", "of", "on", "or", "server", "skill", "skills", "the", "to", "tool", "with"])
export const terms = (query: string) => [
  ...new Set(query.toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((word) => word.length > 1 && !FILLER.has(word))),
]

export const relevance = (item: Pick<Candidate, "name" | "description">, words: ReadonlyArray<string>) => {
  const text = `${item.name} ${item.description}`.toLowerCase()
  return words.filter((word) => text.includes(word)).length
}

const inferGithubKind = (topics: ReadonlyArray<string>, name: string): CandidateKind => {
  const lowered = topics.map((topic) => topic.toLowerCase())
  if (lowered.some((topic) => topic.includes("mcp"))) return "mcp"
  if (lowered.some((topic) => topic.includes("opencode-plugin"))) return "plugin"
  if (lowered.some((topic) => topic.includes("theme"))) return "theme"
  if (lowered.some((topic) => topic.includes("skill")) || name.toLowerCase().includes("skill")) return "skill"
  return "mcp"
}

export const parseGithubRepositories = (payload: unknown): ReadonlyArray<Candidate> => {
  if (!isRecord(payload)) return []
  return asArray(payload.items).flatMap((item): ReadonlyArray<Candidate> => {
    if (!isRecord(item)) return []
    const fullName = asString(item.full_name) ?? asString(item.name)
    const htmlUrl = asString(item.html_url)
    if (!fullName || !htmlUrl) return []
    const topics = asArray(item.topics).flatMap((topic) => (typeof topic === "string" ? [topic] : []))
    const license = isRecord(item.license) ? asString(item.license.spdx_id) : undefined
    return [
      {
        kind: inferGithubKind(topics, fullName),
        name: asString(item.name) ?? fullName,
        description: asString(item.description) ?? "",
        source: "github",
        sourceUrl: htmlUrl,
        stars: asNumber(item.stargazers_count),
        license: license && license !== "NOASSERTION" ? license : undefined,
        lastPush: asString(item.pushed_at),
        archived: item.archived === true,
        installSpec: htmlUrl,
      },
    ]
  })
}

export const github = (options: {
  readonly fetcher?: Fetcher
  readonly token?: string
  readonly apiBase?: string
} = {}): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("github")
  const apiBase = options.apiBase ?? "https://api.github.com"
  return {
    source: "github",
    search: (query) =>
      Effect.gen(function* () {
        const text = query.trim()
        // GitHub answers nothing at all to a search that joins topics with OR, so each kind is asked for by itself.
        const searches = text
          ? [`${text} topic:mcp-server`, `${text} skill in:name,description,topics`]
          : ["topic:mcp-server", "topic:agent-skills"]
        const headers: Record<string, string> = {
          accept: "application/vnd.github+json",
          "user-agent": "opencode-find",
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
        }
        // GitHub's best match for a query; by stars only when there is none, else popular repositories that merely
        // mention a word fill the 20 places.
        const sort = text ? "" : "&sort=stars"
        const found = yield* Effect.forEach(
          searches,
          (terms) =>
            fetcher(`${apiBase}/search/repositories?q=${encodeURIComponent(terms)}${sort}&per_page=20`, headers).pipe(
              Effect.flatMap((response) => readJson("github", response, Date.now())),
              Effect.map(parseGithubRepositories),
            ),
          { concurrency: "unbounded" },
        )
        return [...new Map(found.flat().map((item) => [item.sourceUrl, item])).values()]
      }),
  }
}

export const parseNpmSearch = (payload: unknown): ReadonlyArray<Candidate> => {
  if (!isRecord(payload)) return []
  return asArray(payload.objects).flatMap((entry): ReadonlyArray<Candidate> => {
    const pkg = isRecord(entry) && isRecord(entry.package) ? entry.package : undefined
    if (!pkg) return []
    const name = asString(pkg.name)
    if (!name) return []
    const links = isRecord(pkg.links) ? pkg.links : {}
    const keywords = asArray(pkg.keywords).flatMap((word) => (typeof word === "string" ? [word.toLowerCase()] : []))
    // npm does not say what a package is for. Only one that calls itself a plugin or an MCP server is set up as one.
    const kind: CandidateKind =
      keywords.includes("opencode-plugin") || /opencode-(?:.*-)?plugin/.test(name)
        ? "plugin"
        : /\bmcp\b|model context protocol|modelcontextprotocol/i.test([name, asString(pkg.description), ...keywords].join(" "))
          ? "mcp"
          : "library"
    return [
      {
        kind,
        name,
        description: asString(pkg.description) ?? "",
        source: "npm",
        sourceUrl: asString(links.repository)?.replace(/^git\+(?=https?:)/, "").replace(/^(?:git\+)?(?:ssh|git):\/\/(?:git@)?/, "https://").replace(/\.git$/, "") ?? asString(links.npm) ?? `https://www.npmjs.com/package/${name}`,
        version: asString(pkg.version),
        ...(kind === "mcp" ? { mcp: { package: { type: "npm", identifier: name, version: asString(pkg.version) }, environment: [] } } : {}),
        lastPush: asString(pkg.date),
        archived: false,
        installSpec: name,
      },
    ]
  })
}

export const npm = (options: { readonly fetcher?: Fetcher; readonly registryUrl?: string } = {}): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("npm")
  const registryUrl = options.registryUrl ?? "https://registry.npmjs.org/-/v1/search"
  return {
    source: "npm",
    search: (query) =>
      Effect.gen(function* () {
        const text = query.trim() ? `${query.trim()} opencode OR mcp` : "opencode-plugin"
        const response = yield* fetcher(`${registryUrl}?text=${encodeURIComponent(text)}&size=20`, {
          accept: "application/json",
        })
        const json = yield* readJson("npm", response, Date.now())
        return parseNpmSearch(json)
      }),
  }
}

/** Parses a Claude Code `.claude-plugin/marketplace.json` document into supported opencode candidate records. */
export const parseClaudeMarketplace = (payload: unknown, repoUrl: string): ReadonlyArray<Candidate> => {
  if (!isRecord(payload)) return []
  const plugins = asArray(payload.plugins)
  return plugins.flatMap((plugin): ReadonlyArray<Candidate> => {
    if (!isRecord(plugin)) return []
    const baseName = asString(plugin.name)
    if (!baseName) return []
    const description = asString(plugin.description) ?? ""
    const source = asString(plugin.source) ?? repoUrl
    const unsupported = [
      ...(plugin.hooks ? ["hooks"] : []),
      ...(plugin.lspServers ? ["lspServers"] : []),
    ]
    const parts: Candidate[] = []
    const pushParts = (kind: CandidateKind, list: unknown) => {
      for (const item of asArray(list)) {
        const partName = typeof item === "string" ? item : isRecord(item) ? asString(item.name) : undefined
        if (!partName) continue
        parts.push({
          kind,
          name: partName,
          description,
          source: "claude-marketplace",
          sourceUrl: repoUrl,
          version: asString(plugin.version),
          archived: false,
          installSpec: `${source}#${partName}`,
          ...(unsupported.length > 0 ? { unsupported } : {}),
        })
      }
    }
    pushParts("skill", plugin.skills)
    pushParts("command", plugin.commands)
    pushParts("agent", plugin.agents)
    pushParts("mcp", plugin.mcpServers)
    if (parts.length > 0) return parts
    return [
      {
        kind: "skill",
        name: baseName,
        description,
        source: "claude-marketplace",
        sourceUrl: repoUrl,
        version: asString(plugin.version),
        archived: false,
        installSpec: source,
        ...(unsupported.length > 0 ? { unsupported } : {}),
      },
    ]
  })
}

export const claudeMarketplace = (options: {
  readonly fetcher?: Fetcher
  readonly manifestUrl: string
  readonly repoUrl: string
}): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("claude-marketplace")
  return {
    source: "claude-marketplace",
    search: (query) =>
      Effect.gen(function* () {
        const response = yield* fetcher(options.manifestUrl, { accept: "application/json" })
        const json = yield* readJson("claude-marketplace", response, Date.now())
        const words = query.toLowerCase().split(/\s+/).filter(Boolean)
        return parseClaudeMarketplace(json, options.repoUrl).filter((candidate) => {
          const hay = `${candidate.name} ${candidate.description}`.toLowerCase()
          return words.every((word) => hay.includes(word))
        })
      }),
  }
}

const AWESOME_LINK = /-\s+\[([^\]]+)\]\((https:\/\/github\.com\/[^\s)]+)\)(?:\s*[-–—:]\s*([^\n]+))?/g

/** Extracts GitHub repository leads from an awesome-list README; leads are never installed directly. */
export const parseAwesomeList = (markdown: string, query: string): ReadonlyArray<Candidate> => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const results: Candidate[] = []
  for (const match of markdown.matchAll(AWESOME_LINK)) {
    const name = match[1]?.trim()
    const sourceUrl = match[2]?.trim()
    const description = match[3]?.trim() ?? ""
    if (!name || !sourceUrl) continue
    const hay = `${name} ${description}`.toLowerCase()
    if (!words.every((word) => hay.includes(word))) continue
    results.push({
      kind: hay.includes("skill") ? "skill" : "mcp",
      name,
      description,
      source: "awesome-list",
      sourceUrl,
      archived: false,
      installSpec: sourceUrl,
    })
  }
  return results
}

export const awesomeList = (options: { readonly fetcher?: Fetcher; readonly readmeUrl: string }): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("awesome-list")
  return {
    source: "awesome-list",
    search: (query) =>
      Effect.gen(function* () {
        const response = yield* fetcher(options.readmeUrl, { accept: "text/plain" })
        if (response.status < 200 || response.status >= 300) {
          return yield* new SourceError({
            source: "awesome-list",
            message: `awesome-list returned HTTP ${response.status}`,
          })
        }
        return parseAwesomeList(response.body, query)
      }),
  }
}

export const parseSkillsSh = (payload: unknown): ReadonlyArray<Candidate> => {
  const list = Array.isArray(payload) ? payload : isRecord(payload) ? asArray(payload.skills) : []
  return list.flatMap((item): ReadonlyArray<Candidate> => {
    if (!isRecord(item)) return []
    const name = asString(item.name) ?? asString(item.slug)
    const repository = asString(item.source)
    const sourceUrl =
      asString(item.repoUrl) ??
      asString(item.url) ??
      (repository && /^[\w.-]+\/[\w.-]+$/.test(repository) ? `https://github.com/${repository}` : undefined)
    if (!name || !sourceUrl) return []
    return [
      {
        kind: "skill",
        name,
        description: asString(item.description) ?? repository ?? "",
        source: "skills-sh",
        sourceUrl,
        stars: asNumber(item.installs) ?? asNumber(item.stars),
        license: asString(item.license),
        archived: item.archived === true,
        installSpec: asString(item.installSpec) ?? sourceUrl,
      },
    ]
  })
}

export const skillsSh = (options: { readonly fetcher?: Fetcher; readonly indexUrl?: string } = {}): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("skills-sh")
  const indexUrl = options.indexUrl ?? "https://skills.sh/api/search"
  return {
    source: "skills-sh",
    search: (query) =>
      Effect.gen(function* () {
        const response = yield* fetcher(`${indexUrl}?q=${encodeURIComponent(query.trim())}`, {
          accept: "application/json",
        })
        const json = yield* readJson("skills-sh", response, Date.now())
        return parseSkillsSh(json)
      }),
  }
}

export const parseSmithery = (payload: unknown): ReadonlyArray<Candidate> => {
  const list = Array.isArray(payload) ? payload : isRecord(payload) ? asArray(payload.servers) : []
  return list.flatMap((item): ReadonlyArray<Candidate> => {
    if (!isRecord(item)) return []
    const name = asString(item.qualifiedName) ?? asString(item.displayName) ?? asString(item.name)
    if (!name) return []
    const sourceUrl = asString(item.homepage) ?? asString(item.url) ?? `https://smithery.ai/server/${name}`
    return [
      {
        kind: "mcp",
        name,
        description: asString(item.description) ?? "",
        source: "smithery",
        sourceUrl,
        stars: asNumber(item.useCount),
        archived: false,
        installSpec: asString(item.qualifiedName) ?? name,
      },
    ]
  })
}

export const smithery = (options: { readonly fetcher?: Fetcher; readonly apiUrl?: string } = {}): Adapter => {
  const fetcher = options.fetcher ?? defaultFetcher("smithery")
  const apiUrl = options.apiUrl ?? "https://registry.smithery.ai/servers"
  return {
    source: "smithery",
    search: (query) =>
      Effect.gen(function* () {
        const response = yield* fetcher(`${apiUrl}?q=${encodeURIComponent(query.trim())}`, {
          accept: "application/json",
        })
        const json = yield* readJson("smithery", response, Date.now())
        return parseSmithery(json)
      }),
  }
}

/** Runs every adapter in parallel with a per-source timeout; a slow or failing source is reported, never awaited forever. */
export const runAll = (
  adapters: ReadonlyArray<Adapter>,
  query: string,
  options: { readonly timeout?: Duration.Input } = {},
): Effect.Effect<{
  readonly candidates: ReadonlyArray<Candidate>
  readonly outcomes: ReadonlyArray<SourceOutcome>
}> =>
  Effect.gen(function* () {
    const limit = Duration.fromInputUnsafe(options.timeout ?? Duration.seconds(8))
    const outcomes = yield* Effect.forEach(
      adapters,
      (adapter) =>
        adapter.search(query).pipe(
          Effect.timeoutOption(limit),
          Effect.map((result): SourceOutcome =>
            Option.isNone(result)
              ? { source: adapter.source, ok: false, candidates: [], error: `${adapter.source} timed out` }
              : { source: adapter.source, ok: true, candidates: result.value },
          ),
          Effect.catch((error): Effect.Effect<SourceOutcome> =>
            Effect.succeed({
              source: adapter.source,
              ok: false,
              candidates: [],
              error: error.message,
              rateLimited: error.rateLimited,
              retryAfterMs: error.retryAfterMs,
            }),
          ),
        ),
      { concurrency: "unbounded" },
    )
    const seen = new Set<string>()
    const candidates = outcomes.flatMap((outcome) =>
      outcome.candidates.filter((candidate) => {
        const key = `${candidate.kind}:${candidate.sourceUrl.toLowerCase()}:${candidate.name.toLowerCase()}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      }),
    )
    return { candidates, outcomes }
  })
