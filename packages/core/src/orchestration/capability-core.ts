import type { Permission } from "@opencode/schema/permission"

/**
 * Unified Capability Registry (`2.7`): one catalog over what the harness can already do (native tools, MCP servers,
 * skills, workload packs, external runtimes). It decides nothing about execution: the tool registry still runs tools,
 * KeelService still allocates skills, and the permission policy still gates every call. The registry describes each
 * capability, records its Auto/On/Off mode and health, resolves an operation to a usable capability (or names the gap),
 * and turns Off into permission denies so a disabled capability can never come back through fallback, Code Mode or a
 * nested agent. Activation only ever removes denies the registry itself added; it never grants a permission.
 */

export type Mode = "auto" | "on" | "off"
export type Kind = "tool" | "mcp" | "skill" | "pack" | "runtime" | "app" | "browser" | "model" | "plugin" | "computer_use"
export type SideEffect = "read" | "write" | "destructive"

export interface Manifest {
  readonly id: string
  readonly kind: Kind
  readonly title: string
  readonly description: string
  readonly version?: string
  /** Operation names this capability serves, e.g. `cad.step.geometry`, `document.pdf`. */
  readonly operations: ReadonlyArray<string>
  /** Tool permission actions this capability exposes; the unit Off is enforced on (wildcards allowed, e.g. `github_*`). */
  readonly tools: ReadonlyArray<string>
  /** Capability ids that must be usable for this one to be usable. */
  readonly dependencies: ReadonlyArray<string>
  /** What it needs on the machine: binaries on PATH or in the capabilities folder, model files, a Python module. */
  readonly runtime?: { readonly binaries?: ReadonlyArray<string>; readonly files?: ReadonlyArray<string>; readonly python?: string }
  /** Permission actions its tools ask for when used. Informational: the registry never grants them. */
  readonly permissions: ReadonlyArray<string>
  /** Resource scopes it can touch, as the existing firewall understands them (`workspace`, `network`, `temp`). */
  readonly scopes: ReadonlyArray<string>
  /** How health is verified, in words a person can check. */
  readonly verify: string
  /** Capability ids that serve the same operations, tried when this one is unusable. */
  readonly alternatives: ReadonlyArray<string>
  /** A trusted provisioning recipe id, when the harness knows how to install it. */
  readonly provision?: string
  /** Who supplies it: `native`, `mcp-registry`, `activepieces`, `browser`, `local`… (apps, MCP, browser bindings). */
  readonly provider?: string
  /** The account identity it acts as, when it acts as one (never a secret). */
  readonly account?: string
  /** Workspace it is scoped to; unset means every workspace. */
  readonly workspace?: string
  readonly trust?: "official" | "verified" | "community" | "local"
  /** Side effect of each operation; operations not listed are treated as writes. */
  readonly effects?: Readonly<Record<string, SideEffect>>
}

export interface Health {
  readonly status: "ok" | "missing" | "failed" | "unknown"
  readonly detail: string
  readonly version?: string
  readonly location?: string
}

export interface Entry {
  readonly manifest: Manifest
  readonly mode: Mode
  readonly health: Health
  /** Not off, healthy, and every dependency usable. */
  readonly usable: boolean
  /** Why it is not usable, when it is not. */
  readonly reason?: string
}

export interface Gap {
  readonly operation: string
  readonly reason: string
  /** Capabilities that would serve the operation once provisioned (never ones that are Off). */
  readonly provisionable: ReadonlyArray<{ readonly id: string; readonly recipe: string }>
}

export interface Resolution {
  readonly use?: Entry
  readonly alternatives: ReadonlyArray<Entry>
  readonly gap?: Gap
}

const UNKNOWN: Health = { status: "unknown", detail: "not checked yet" }

/** Joins manifests with their modes and health, and works out usability through dependencies (cycles count as unusable). */
export function entries(manifests: ReadonlyArray<Manifest>, modes: Readonly<Record<string, Mode>>, health: ReadonlyMap<string, Health>, protects: (path: string) => boolean = () => false): Entry[] {
  const byId = new Map(manifests.map((m) => [m.id, m]))
  const memo = new Map<string, { usable: boolean; reason?: string }>()
  const visiting = new Set<string>()
  const judge = (id: string): { usable: boolean; reason?: string } => {
    const cached = memo.get(id)
    if (cached) return cached
    const m = byId.get(id)
    if (!m) return { usable: false, reason: `needs ${id}, which is not registered` }
    if (visiting.has(id)) return { usable: false, reason: `dependency cycle through ${id}` }
    visiting.add(id)
    const h = health.get(id) ?? UNKNOWN
    const result = (() => {
      if ((modes[id] ?? "auto") === "off") return { usable: false, reason: "turned off" }
      const refused = scopeProblem(m, protects)
      if (refused) return { usable: false, reason: refused }
      if (h.status !== "ok" && h.status !== "unknown") return { usable: false, reason: h.detail }
      for (const dep of m.dependencies) {
        const d = judge(dep)
        if (!d.usable) return { usable: false, reason: `needs ${dep}, which is unusable (${d.reason})` }
      }
      return { usable: true }
    })()
    visiting.delete(id)
    memo.set(id, result)
    return result
  }
  return manifests.map((m) => {
    const j = judge(m.id)
    return { manifest: m, mode: modes[m.id] ?? "auto", health: health.get(m.id) ?? UNKNOWN, usable: j.usable, ...(j.reason ? { reason: j.reason } : {}) }
  })
}

/** The usable capability for an operation (On before Auto, then catalog order), its usable alternatives, or the gap. */
export function resolve(all: ReadonlyArray<Entry>, operation: string): Resolution {
  const serving = all.filter((e) => e.manifest.operations.includes(operation))
  const usable = serving.filter((e) => e.usable).toSorted((a, b) => Number(b.mode === "on") - Number(a.mode === "on"))
  if (usable.length > 0) return { use: usable[0], alternatives: usable.slice(1) }
  if (serving.length === 0) return { alternatives: [], gap: { operation, reason: `No capability serves ${operation}`, provisionable: [] } }
  const provisionable = serving.flatMap((e) =>
    e.mode !== "off" && e.manifest.provision && (e.health.status === "missing" || e.health.status === "failed") ? [{ id: e.manifest.id, recipe: e.manifest.provision }] : [],
  )
  return {
    alternatives: [],
    gap: { operation, reason: serving.map((e) => `${e.manifest.id}: ${e.reason}`).join("; "), provisionable },
  }
}

/** Off capabilities as deny rules: their tools, and for a skill its `skill` resource. Denies only, never allows. */
export function denies(all: ReadonlyArray<Entry>): Permission.Ruleset {
  return all
    .filter((e) => e.mode === "off")
    .flatMap((e) => [
      ...e.manifest.tools.map((action) => ({ action, resource: "*", effect: "deny" as const })),
      ...(e.manifest.kind === "skill" ? [{ action: "skill", resource: e.manifest.id.replace(/^skill:/, ""), effect: "deny" as const }] : []),
    ])
}

const SCOPES = new Set(["temp", "workspace", "network", "context", "session", "desktop"])

/**
 * Why a manifest's declared reach is not acceptable. Declaring a scope never grants it: tools, shells and MCP servers stay under
 * the harness firewall and the permission policy whatever is written here. This keeps a capability that asks for more out of the catalog.
 */
export function scopeProblem(m: Manifest, protects: (path: string) => boolean): string | undefined {
  if (m.scopes.length === 0) return "declares no resource scope"
  for (const scope of m.scopes) {
    if (SCOPES.has(scope)) continue
    const [, access, target] = /^(read|write):(\/.+)$/.exec(scope) ?? []
    if (!access || !target) return `declares an unknown resource scope "${scope}"`
    if (access === "write" && protects(target)) return `asks to write a protected harness path (${target})`
  }
  return undefined
}

/** What a native tool reaches, from the permission it asks for; one nobody classified reaches only its session. */
export const toolScopes = (permission: string): ReadonlyArray<string> =>
  ["read", "glob", "grep", "list", "edit", "skill"].includes(permission) ? ["workspace"] : ["bash", "shell", "execute"].includes(permission) ? ["workspace", "network"] : /^(webfetch|websearch|research)$/.test(permission) ? ["network"] : ["session"]

export interface Ladder {
  readonly primary: string
  /** The alternative standing in for the primary now; absent while the primary works or when none is safe. */
  readonly use?: string
  /** Why each alternative tried was passed over. */
  readonly passed: ReadonlyArray<string>
}

/**
 * The person's fallback ladders (`experimental.capability_fallbacks`), settled from live health. While a primary works, its Auto
 * alternatives stand by and cost no prompt space. When it is Off or not healthy, the first alternative that is healthy, not Off
 * and reaches no further than the primary takes its place. An On capability is always offered; an Off one never is.
 */
export function ladders(all: ReadonlyArray<Entry>, fallbacks: Readonly<Record<string, ReadonlyArray<string>>>): { readonly standby: ReadonlySet<string>; readonly ladders: ReadonlyArray<Ladder> } {
  const find = (id: string) => all.find((e) => e.manifest.id === id)
  const works = (e: Entry | undefined) => e !== undefined && e.usable && e.health.status === "ok"
  const settled = Object.entries(fallbacks).map(([primary, alternatives]): Ladder => {
    const first = find(primary)
    // Without the primary there is nothing to compare reach with, so nothing may stand in for it.
    if (!first) return { primary, passed: [`${primary} is not registered`] }
    if (works(first)) return { primary, passed: [] }
    const passed: string[] = []
    for (const id of alternatives) {
      const e = find(id)
      const wider = e ? e.manifest.scopes.filter((scope) => !first.manifest.scopes.includes(scope)) : []
      if (!e) passed.push(`${id} is not registered`)
      else if (!works(e)) passed.push(`${id}: ${e.reason ?? e.health.detail}`)
      else if (wider.length > 0) passed.push(`${id} reaches further than ${primary} (${wider.join(", ")})`)
      else return { primary, use: id, passed }
    }
    return { primary, passed }
  })
  const used = new Set(settled.flatMap((ladder) => (ladder.use ? [ladder.use] : [])))
  return { ladders: settled, standby: new Set(Object.entries(fallbacks).flatMap(([primary, ids]) => (find(primary) ? ids : [])).filter((id) => !used.has(id) && find(id)?.mode === "auto")) }
}

const state = (e: Entry) => (e.mode === "off" ? "off" : e.usable ? "usable" : "unusable")

/** One compact line per capability, best matches first: what a model sees before asking for a full manifest. */
export function search(all: ReadonlyArray<Entry>, query: string, limit = 25): string[] {
  const asked = query.toLowerCase().split(/\W+/).filter((w) => w && !STOP.has(w))
  // A task names an outcome ("an invoice"), not an app: widen it to the operation families that produce it.
  const words = [...new Set([...asked, ...asked.flatMap((w) => INTENT[w] ?? [])])]
  const score = (e: Entry) => {
    const hay = `${e.manifest.id} ${e.manifest.title} ${e.manifest.description} ${e.manifest.operations.join(" ")}`.toLowerCase()
    return words.reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0)
  }
  return all
    .map((e) => [e, score(e)] as const)
    .filter(([, n]) => words.length === 0 || n > 0)
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([e]) => {
      const why = e.mode !== "off" && !e.usable ? ` (${e.reason}${e.manifest.provision ? "; installable" : ""})` : ""
      return `${e.manifest.id} · ${e.manifest.kind} · ${state(e)}${why} · ${e.manifest.title}: ${e.manifest.description}`.slice(0, 300)
    })
}

const STOP = new Set(["a", "an", "the", "for", "my", "me", "to", "of", "and", "in", "on", "with", "create", "make", "please", "this", "that", "our", "your"])
/** Outcome words → operation families that serve them. */
const INTENT: Readonly<Record<string, ReadonlyArray<string>>> = {
  invoice: ["accounting", "xlsx", "spreadsheet", "pdf", "document", "email"],
  invoices: ["accounting", "xlsx", "spreadsheet", "pdf", "document", "email"],
  budget: ["accounting", "xlsx", "spreadsheet"],
  forecast: ["xlsx", "spreadsheet", "accounting"],
  report: ["pdf", "docx", "document", "xlsx"],
  presentation: ["pptx", "slides", "document"],
  deck: ["pptx", "slides", "document"],
  slides: ["pptx", "slides"],
  email: ["email", "mail"],
  mail: ["email", "mail"],
  meeting: ["calendar", "email"],
  schedule: ["calendar"],
  issue: ["github", "linear", "jira", "issues"],
  pr: ["github", "pull"],
  deploy: ["vercel", "netlify", "deploy"],
  database: ["postgresql", "sql", "database"],
  video: ["media", "video"],
  model3d: ["cad", "stl"],
  cad: ["cad", "stl", "step"],
  website: ["browser", "web"],
  portal: ["browser", "web"],
}

/** The full manifest with live health, for an authorized caller deciding whether and how to use a capability. */
export function inspect(e: Entry): string[] {
  const m = e.manifest
  const list = (xs: ReadonlyArray<string>) => (xs.length ? xs.join(", ") : "none")
  return [
    `id: ${m.id} (${m.kind})${m.version ? ` version ${m.version}` : ""}`,
    `title: ${m.title}`,
    `description: ${m.description || "none"}`,
    `mode: ${e.mode}`,
    `health: ${e.health.status} — ${e.health.detail}${e.health.version ? ` (${e.health.version})` : ""}${e.health.location ? ` at ${e.health.location}` : ""}`,
    `usable: ${e.usable ? "yes" : `no (${e.reason})`}`,
    `operations: ${list(m.operations)}`,
    `tools: ${list(m.tools)}`,
    `dependencies: ${list(m.dependencies)}`,
    `runtime: ${m.runtime ? JSON.stringify(m.runtime) : "none"}`,
    `permissions it asks for when used: ${list(m.permissions)}`,
    `scopes: ${list(m.scopes)}`,
    `verify: ${m.verify || "none"}`,
    `alternatives: ${list(m.alternatives)}`,
    `provisioning: ${m.provision ?? "none"}`,
    ...(m.provider ? [`provider: ${m.provider}${m.trust ? ` (${m.trust})` : ""}`] : []),
    ...(m.account ? [`account: ${m.account}`] : []),
    ...(m.workspace ? [`workspace: ${m.workspace}`] : []),
    ...(m.effects ? [`side effects: ${m.operations.map((op) => `${op} (${m.effects![op] ?? "write"})`).join(", ")}`] : []),
  ]
}

const MODES = new Set<string>(["auto", "on", "off"])

/** Modes from `experimental.capabilities`; values other than auto/on/off are ignored, never guessed. */
export function modes(experimental: { readonly capabilities?: Readonly<Record<string, string>> } | undefined): Record<string, Mode> {
  return Object.fromEntries(Object.entries(experimental?.capabilities ?? {}).filter(([, v]) => MODES.has(v))) as Record<string, Mode>
}

/** Manifests implied by Off switches alone, so enforcement never depends on a source being reachable. */
export function offManifests(switches: Readonly<Record<string, Mode>>): Manifest[] {
  return Object.entries(switches)
    .filter(([, m]) => m === "off")
    .flatMap(([id]): Manifest[] => {
      const [prefix, ...rest] = id.split(":")
      const name = rest.join(":")
      const base = { id, title: id, description: "", operations: [], dependencies: [], permissions: [], scopes: [], verify: "", alternatives: [] }
      // Tools and MCP servers are enforced by hiding exact tool ids (see hiddenTools), not by permission patterns:
      // a tool's permission can be shared (write/edit/patch all ask "edit") and `my_*` would also catch server `my_db`.
      if (prefix === "tool" && name) return [{ ...base, kind: "tool", tools: [] }]
      if (prefix === "mcp" && name) return [{ ...base, kind: "mcp", tools: [] }]
      if (prefix === "skill" && name) return [{ ...base, kind: "skill", tools: [] }]
      if (prefix === "plugin" && name) return [{ ...base, kind: "plugin", tools: [] }]
      if (prefix === "computer" && name) return [{ ...base, kind: "computer_use", tools: [] }]
      if (prefix === "pack" && name) return [{ ...base, kind: "pack", tools: [] }]
      return []
    })
}

/** The plugin that registered a tool, carried on the tool itself, so each folder's registry answers for its own tools. */
const OWNER = Symbol("tool owner")
export const owned = <T extends object>(tool: T, plugin: string): T => ({ ...tool, [OWNER]: plugin })
export const ownerOf = (tool: { readonly id: string; readonly [OWNER]?: string }) => tool[OWNER]

/** Ids of registered tools an Off switch removes: `tool:<id>` exactly, or every tool of an Off MCP server, plugin or computer-use namespace. */
export function hiddenTools(switches: Readonly<Record<string, Mode>>, tools: ReadonlyArray<{ readonly id: string; readonly namespace?: string; readonly owner?: string }>): Set<string> {
  const offServers = new Set(Object.entries(switches).flatMap(([id, m]) => (m === "off" && id.startsWith("mcp:") ? [id.slice(4).replace(/[^a-zA-Z0-9_-]/g, "_")] : [])))
  return new Set(tools.filter((t) => switches[`tool:${t.id}`] === "off" || switches[`plugin:${t.owner}`] === "off" || (t.namespace !== undefined && switches[`computer:${t.namespace}`] === "off") || (t.namespace !== undefined && offServers.has(t.namespace.replaceAll(".", "_")))).map((t) => t.id))
}


// Operation words too generic to name a capability on their own.
const GENERIC = new Set(["render", "export", "geometry", "preview", "pages", "text", "frames", "probe", "extract", "convert", "confine", "sandbox", "audio", "video"])

/**
 * One-line hints for a worker whose task names an operation that only an unusable, not-Off runtime serves, so it asks for
 * provisioning (or picks another route) instead of failing on a missing binary. Matches whole words of operation names.
 */
export function gapHints(all: ReadonlyArray<Entry>, task: string, limit = 3): string[] {
  const text = task.toLowerCase()
  return all
    .filter((e) => e.manifest.kind === "runtime" && e.mode !== "off" && !e.usable)
    .filter((e) => {
      const words = new Set(e.manifest.operations.flatMap((op) => op.split(".")).filter((w) => w.length >= 3 && !GENERIC.has(w)))
      return [...words].some((w) => new RegExp(`\\b${w}\\b`).test(text))
    })
    .slice(0, limit)
    .map((e) => `Capability gap: ${e.manifest.title} is unusable (${e.reason})${e.manifest.provision ? "; capability_provision can install it after the person approves" : ""}.`)
}
