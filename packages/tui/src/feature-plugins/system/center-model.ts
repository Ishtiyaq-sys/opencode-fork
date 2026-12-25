import type {
  IntelligenceAppEntry,
  IntelligenceGithubOverview,
  IntelligenceModeState,
  IntelligenceAppRuntimeStatus,
  IntelligencePackAssessment,
  IntelligenceProjectProfile,
  IntelligenceSetupPlan,
  IntelligenceWebBinding,
} from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import type { GatewayAction } from "./gateway-actions"
// The same deep merge the server applies, so the preview shows every change the write makes.
import { EnvironmentScan } from "@opencode/core/integration/environment-scan"

/**
 * Items `2.1`–`2.5`: the command center's data model, kept pure so it can be tested without a terminal. Each section
 * turns endpoint data into rows; a row carries its inspector lines and its actions as descriptors, and the page maps
 * each action kind to a real server call or an existing screen. No action exists without a backend behind it.
 */

export type SectionID = "overview" | "apps" | "accounts" | "github" | "web" | "setup" | "gateway" | "models" | "modes" | "packs" | "more"

/** Opens the command center on a section, keeping the session the user came from so Esc returns there. */
export function openCenter(context: Plugin.Context, section?: SectionID) {
  const current = context.ui.router.current()
  const sessionID =
    current.type === "session" ? current.sessionID : current.type === "plugin" ? (current.data as { sessionID?: string } | undefined)?.sessionID : undefined
  context.ui.router.navigate({ type: "plugin", name: "center", id: "opencode.center", data: { ...(section ? { section } : {}), ...(sessionID ? { sessionID } : {}) } })
}

export const SECTIONS: ReadonlyArray<{ readonly id: SectionID; readonly label: string; readonly short: string }> = [
  { id: "overview", label: "Overview", short: "Home" },
  { id: "apps", label: "Apps", short: "Apps" },
  { id: "accounts", label: "Connections", short: "Conn" },
  { id: "github", label: "GitHub", short: "Git" },
  { id: "web", label: "Web", short: "Web" },
  { id: "setup", label: "Setup", short: "Setup" },
  { id: "gateway", label: "AI accounts", short: "AI" },
  { id: "models", label: "Models", short: "Model" },
  { id: "modes", label: "Modes", short: "Mode" },
  { id: "packs", label: "Skills & Packs", short: "Packs" },
  { id: "more", label: "Activity", short: "More" },
]

export type Action =
  | { readonly kind: "app.inspect"; readonly app: string }
  | { readonly kind: "app.category"; readonly category?: string }
  | { readonly kind: "goto"; readonly section: SectionID }
  | { readonly kind: "app.connect"; readonly app: string; readonly provider: string; readonly workspace?: boolean }
  | { readonly kind: "mcp.signin"; readonly server: string }
  | { readonly kind: "app.test" | "app.disconnect"; readonly account: string }
  | { readonly kind: "app.pin"; readonly app: string }
  | { readonly kind: "mcp.add" }
  | { readonly kind: "open"; readonly url: string }
  | { readonly kind: "github.work"; readonly issue: number }
  | { readonly kind: "github.login" | "github.token" | "github.logout" }
  | { readonly kind: "web.bind" }
  | { readonly kind: "web.login" | "web.unbind"; readonly origin: string }
  | { readonly kind: "setup.apply"; readonly ids: ReadonlyArray<string> }
  | GatewayAction
  | { readonly kind: "model.add" }
  | { readonly kind: "provider.manage" | "provider.show"; readonly id: string }
  | { readonly kind: "profile.use"; readonly name: string | null }
  | { readonly kind: "profile.save" }
  | { readonly kind: "mode.set"; readonly mode: Mode }
  | { readonly kind: "pack.apply"; readonly pack: string }
  | { readonly kind: "pack.pick" }
  | { readonly kind: "route"; readonly name: "nexus" | "why" }
  | { readonly kind: "doctor" | "wizard" }
  | { readonly kind: "command"; readonly id: string }

export interface RowAction {
  /** The key that runs it while the row is selected; the first action also runs on Enter. */
  readonly key: string
  readonly label: string
  readonly action: Action
  /** Changes something outside the harness (a remote account, a revocation): the page asks first. */
  readonly confirm?: string
}

export type Tone = "ok" | "warn" | "error" | "muted" | "base"

export interface Row {
  readonly id: string
  readonly title: string
  readonly group: string
  readonly hint?: string
  readonly tone?: Tone
  /** Inspector lines: label and value. */
  readonly detail: ReadonlyArray<readonly [string, string]>
  readonly actions: ReadonlyArray<RowAction>
}

export type Layout = "studio" | "standard" | "compact" | "mini"

/** The layout for a terminal size: studio ≥160×40, standard ≥110×30, compact ≥76 wide, else mini. */
export function layoutFor(width: number, height: number): Layout {
  if (width >= 160 && height >= 40) return "studio"
  if (width >= 110 && height >= 30) return "standard"
  if (width >= 76) return "compact"
  return "mini"
}

/** Case-insensitive match on every word of the query against title, group, hint and detail. */
export function filterRows(rows: ReadonlyArray<Row>, query: string): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return [...rows]
  const matches = rows.filter((r) => {
    const text = [r.title, r.group, r.hint ?? "", ...r.detail.map(([a, b]) => `${a} ${b}`)].join(" ").toLowerCase()
    return words.every((w) => w === "major:true" ? r.group === "Email & major apps" : w.startsWith("category:")
      ? r.detail.some(([key, value]) => key === "Category" && value === w.slice(9))
      : text.includes(w))
  })
  if (!words.some((w) => w.startsWith("category:"))) return matches
  return [{
    id: "all-categories",
    title: "← All app categories",
    group: "Browse",
    detail: [["Browse", "Return to email, productivity, development and all other app categories."]],
    actions: [{ key: "enter", label: "All categories", action: { kind: "app.category" } }],
  }, ...matches]
}

/** Generated client numbers may arrive as "Infinity"/"NaN" strings; read them as numbers. */
const num = (v: number | string | undefined) => (v === undefined ? undefined : Number(v))
const ago = (raw: number | string | undefined, now: number) => {
  const at = num(raw)
  if (!at || !Number.isFinite(at)) return "never"
  const s = Math.max(0, Math.round((now - at) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

export function overviewRows(input: {
  readonly project?: IntelligenceProjectProfile | null
  readonly apps?: ReadonlyArray<IntelligenceAppEntry>
  readonly github?: IntelligenceGithubOverview
  readonly setup?: IntelligenceSetupPlan
  readonly mode?: IntelligenceModeState
}): Row[] {
  const rows: Row[] = []
  const p = input.project
  rows.push({
    id: "project",
    title: p ? p.root.split("/").pop() || p.root : "Project not scanned yet",
    group: "Workspace",
    hint: p ? `${p.stats.files} files${p.monorepo ? " · monorepo" : ""}` : undefined,
    detail: p ? [["Root", p.root], ...p.summary.split("\n").filter(Boolean).map((l): readonly [string, string] => ["", l])] : [["", "Press f to scan."]],
    actions: [],
  })
  if (p?.workloads.length)
    rows.push({
      id: "workloads",
      title: `Workloads: ${p.workloads.map((w) => w.id).join(", ")}`,
      group: "Workspace",
      detail: p.workloads.map((w): readonly [string, string] => [w.id, w.evidence.slice(0, 3).join("; ")]),
      actions: [{ key: "enter", label: "Packs for these", action: { kind: "goto", section: "packs" } }],
    })
  if (p?.drift)
    rows.push({ id: "drift", title: "Changed since your last visit", group: "Workspace", tone: "warn", detail: Object.entries(p.drift).map(([k, v]): readonly [string, string] => [k, JSON.stringify(v)]), actions: [] })
  if (input.mode)
    rows.push({
      id: "mode",
      title: `Mode: ${input.mode.preference}${input.mode.current ? ` (latest decision ${input.mode.current})` : ""}`,
      group: "Execution",
      detail: [["Preference", input.mode.preference], ["Latest decision", input.mode.current ?? "none yet"], ["Why", input.mode.history.at(-1)?.summary ?? "no decision yet"]],
      actions: [{ key: "enter", label: "Change mode", action: { kind: "goto", section: "modes" } }],
    })
  if (input.apps) {
    const connected = input.apps.filter((a) => a.state === "connected")
    const attention = input.apps.filter((a) => a.state === "needs-attention")
    const suggested = input.apps.filter((a) => a.detected && a.state !== "connected")
    rows.push({
      id: "apps",
      title: `${connected.length} connected app${connected.length === 1 ? "" : "s"}${attention.length ? ` · ${attention.length} need attention` : ""}${suggested.length ? ` · ${suggested.length} suggested` : ""}`,
      group: "Connections",
      tone: attention.length ? "warn" : connected.length ? "ok" : "muted",
      detail: [
        ["Connected", connected.map((a) => a.title).join(", ") || "none"],
        ["Needs attention", attention.map((a) => a.title).join(", ") || "none"],
        ["Suggested by the scan", suggested.map((a) => a.title).join(", ") || "none"],
      ],
      actions: [{ key: "enter", label: "Open apps", action: { kind: "goto", section: "apps" } }],
    })
  }
  if (input.github)
    rows.push({
      id: "github",
      title: input.github.auth.ok
        ? `GitHub: ${input.github.auth.login}${input.github.repo ? ` · ${input.github.repo.name}` : ""} · ${input.github.pulls.filter((p) => p.verdict === "ci_failed" || p.verdict === "conflict").length} PRs need work`
        : "GitHub: gh not signed in",
      group: "Connections",
      tone: input.github.auth.ok ? "ok" : "warn",
      detail: [["Open issues", String(input.github.issues.length)], ["Open PRs", String(input.github.pulls.length)], ["Failing runs", String(input.github.runs.filter((r) => r.conclusion === "failure").length)]],
      actions: [{ key: "enter", label: "Open GitHub", action: { kind: "goto", section: "github" } }],
    })
  if (input.setup) {
    const missing = input.setup.machine.tools.filter((t) => !t.found)
    rows.push({
      id: "setup",
      title: `Environment: ${input.setup.machine.tools.length - missing.length}/${input.setup.machine.tools.length} tools · ${input.setup.proposals.length} proposal${input.setup.proposals.length === 1 ? "" : "s"}`,
      group: "Environment",
      tone: input.setup.proposals.length ? "warn" : "ok",
      detail: [
        ["Platform", `${input.setup.machine.platform} ${input.setup.machine.arch}`],
        ["Missing tools", missing.map((t) => t.id).join(", ") || "none"],
        ["Local models", input.setup.machine.servers.map((s) => `${s.name} ${s.up ? "up" : "down"}`).join(", ")],
      ],
      actions: [{ key: "enter", label: "Open setup", action: { kind: "goto", section: "setup" } }],
    })
  }
  return rows
}

export function appRows(entries: ReadonlyArray<IntelligenceAppEntry>, pinned: ReadonlyArray<string>, now = Date.now(), runtime?: IntelligenceAppRuntimeStatus): Row[] {
  const major = new Set(["gmail", "microsoft-outlook", "google-drive", "google-calendar", "google-docs", "google-sheets", "github", "notion", "slack", "microsoft-teams", "dropbox", "onedrive", "figma", "hubspot", "salesforce", "shopify"])
  const rows = entries.map((e): Row => {
    const live = e.accounts.find((a) => a.status !== "revoked")
    const pin = pinned.includes(e.id)
    const primary = e.providers[0]?.provider
    return {
      id: e.id,
      title: `${pin ? "★ " : ""}${e.title}`,
      group: pin ? "Pinned" : major.has(e.id) ? "Email & major apps" : e.state === "connected" ? "Connected" : e.state === "needs-attention" ? "Needs attention" : e.detected ? "Detected in this project" : `Available · ${e.category}`,
      hint: e.state === "connected" ? `${live?.identity ?? live?.provider ?? ""}` : e.detected ? e.detected.confidence : e.providers.map((p) => p.provider).join("/"),
      tone: e.state === "connected" ? "ok" : e.state === "needs-attention" ? "warn" : "base",
      detail: [
        ["About", e.description ?? "no description from the provider"],
        ["Category", e.category],
        ...(e.detected ? [["Detected", `${e.detected.confidence}: ${e.detected.reason}`] as const] : []),
        ...e.providers.map((p): readonly [string, string] => [`Via ${p.provider}`, `${p.method} sign-in · ${p.trust}`]),
        ...e.accounts.map((a): readonly [string, string] => [`Account ${a.id}`, `${a.status}${a.identity ? ` as ${a.identity}` : ""}${a.workspace ? " · this workspace only" : ""} · verified ${ago(a.verifiedAt, now)}${a.error ? ` · ${a.error}` : ""}`]),
        [
          "Agent use",
          primary === "activepieces"
            ? "via the activepieces server's tools (ap_research_pieces, ap_list_connections, ap_run_action) under your permission rules"
            : primary === "native"
              ? "through the CLI under your shell permission rules"
              : "the server's tools follow your permission rules",
        ],
        ["Data goes to", primary === "activepieces" ? "the app, through your local Activepieces gateway" : primary === "native" ? "the app, through its CLI" : "the MCP server"],
      ],
      actions: [
        { key: "enter", label: `Open ${e.title}`, action: { kind: "app.inspect", app: e.id } },
        ...(live ? [{ key: "t", label: "Test connection", action: { kind: "app.test", account: live.id } } as const] : []),
        ...e.providers.map((p, i): RowAction => ({
          key: i === 0 ? "c" : String(i + 1),
          label: `${live ? "Reconnect" : "Connect"} via ${p.provider}`,
          action: p.provider === "mcp" && !live ? { kind: "mcp.add" } : { kind: "app.connect", app: e.id, provider: p.provider },
        })),
        // A remote MCP server waiting for OAuth (the Activepieces harness link among them) signs in through the browser.
        ...(e.accounts.some((a) => a.provider === "mcp" && a.status === "expired")
          ? [{ key: "s", label: "Sign in (opens the browser)", action: { kind: "mcp.signin", server: e.id } } as const]
          : []),
        ...(live ? [{ key: "d", label: "Disconnect", action: { kind: "app.disconnect", account: live.id }, confirm: `Disconnect ${e.title} (${live.id})?` } as const] : []),
        { key: "p", label: pin ? "Unpin" : "Pin", action: { kind: "app.pin", app: e.id } },
      ],
    }
  })
  const order = (r: Row) => (r.group === "Pinned" ? 0 : r.group === "Connected" ? 1 : r.group === "Needs attention" ? 2 : r.group.startsWith("Detected") ? 3 : 4)
  const runtimeRow: Row[] = runtime
    ? [{
        id: "activepieces-runtime",
        title: `Activepieces gateway · ${runtime.running ? "running" : runtime.installed ? "stopped" : "not installed"}`,
        group: "Add",
        hint: runtime.running ? `:${runtime.port}` : runtime.installed ? "down" : "install",
        tone: runtime.running ? "ok" : runtime.installed ? "error" : "warn",
        detail: [
          ["What", "Self-hosted app gateway (podman/docker). Sign in to Gmail, Slack, Notion, GitHub and ~60 more with your own account; 780+ apps in all."],
          ["Status", runtime.running ? "healthy, started with the harness" : runtime.error ?? (runtime.installed ? "stopped" : "not installed")],
          ["Address", runtime.origin],
          ["Data", runtime.dataDir],
          ...(runtime.version ? [["Version", runtime.version] as const] : []),
        ],
        actions: runtime.running
          ? [{ key: "enter", label: "Open Activepieces", action: { kind: "open", url: runtime.origin } }]
          : [{ key: "enter", label: runtime.installed ? "Start gateway" : "Install and start gateway", action: { kind: "app.test", account: "activepieces:runtime" } }],
      }]
    : []
  const categories = [...new Set(entries.map((e) => e.category))].toSorted().map((category): Row => {
    const apps = entries.filter((e) => e.category === category)
    return {
      id: `category:${category}`,
      title: `${category === "communication" ? "Email & communication" : category.replace(/-/g, " ")} · ${apps.length} apps`,
      group: "Browse apps by category",
      detail: [
        ["Apps", apps.map((e) => e.title).join(", ")],
        ["Connect", "Press Enter to browse this category, select an app and press c to connect. Esc returns to all categories."],
      ],
      actions: [{ key: "enter", label: "Browse category", action: { kind: "app.category", category } }],
    }
  })
  const featured = rows.filter((row) => row.group === "Pinned" || row.group === "Email & major apps").toSorted((a, b) => Number(b.group === "Pinned") - Number(a.group === "Pinned") || a.title.localeCompare(b.title))
  return [
    ...featured,
    ...categories,
    ...runtimeRow,
    { id: "mcp-add", title: "Add an MCP server…", group: "Add", detail: [["", "By URL, command or preset (Activepieces, Home Assistant)."]], actions: [{ key: "enter", label: "Add", action: { kind: "mcp.add" } }] },
    ...rows.filter((row) => row.group !== "Pinned" && row.group !== "Email & major apps").toSorted((a, b) => order(a) - order(b) || a.group.localeCompare(b.group)),
  ]
}

export function accountRows(entries: ReadonlyArray<IntelligenceAppEntry>, now = Date.now()): Row[] {
  // A revoked account (or an MCP server disabled in config) is no longer a connection.
  const accounts = entries.flatMap((e) =>
    e.accounts.filter((a) => a.status !== "revoked").map((a): Row => ({
      id: a.id,
      title: `${e.title}${a.identity ? ` · ${a.identity}` : ""}`,
      group: `${a.provider}${a.workspace ? " · this workspace" : ""}`,
      hint: a.status,
      tone: a.status === "active" && a.verifiedAt ? "ok" : a.status === "failed" || a.status === "expired" ? "error" : "warn",
      detail: [
        ["App", e.title],
        ["Provider", a.provider],
        ["Status", a.status],
        ["Identity", a.identity ?? "unknown until a check passes"],
        ["Scope", a.workspace ?? "every workspace"],
        ["Last verified", ago(a.verifiedAt, now)],
        ["Read", "allowed by default"],
        ["Write", "asks first (permission rules)"],
        ["Delete", "asks first, never auto-approved"],
        ...(a.error ? [["Error", a.error] as const] : []),
      ],
      actions: [
        { key: "t", label: "Test connection", action: { kind: "app.test", account: a.id } },
        { key: "r", label: "Reconnect", action: { kind: "app.connect", app: e.id, provider: a.provider } },
        { key: "d", label: "Disconnect", action: { kind: "app.disconnect", account: a.id }, confirm: `Disconnect ${e.title} (${a.id})?` },
      ],
    })),
  ).toSorted((a, b) => a.group.localeCompare(b.group) || a.title.localeCompare(b.title))
  return [
    {
      id: "connect-app",
      title: `Connect an app · ${entries.filter((e) => e.providers.length).length} supported apps`,
      group: "Connect",
      detail: [
        ["Apps", "Browse all supported apps, including email, productivity and developer services."],
        ["Search", "Open Apps and press / to find Gmail, Outlook, Notion, Slack or another provider."],
        ["Sign in", "Select an app and press c to connect. OAuth opens your browser; some providers require one-time client credentials or an API key."],
        ["Connections", "The accounts below include public services that need no sign-in."],
      ],
      actions: [{ key: "enter", label: "Browse apps and connect", action: { kind: "goto", section: "apps" } }],
    },
    {
      id: "connect-website",
      title: "Connect a website in the browser…",
      group: "Connect",
      detail: [["Web", "Open Web to bind a website and sign in through the browser."]],
      actions: [{ key: "enter", label: "Open Web", action: { kind: "goto", section: "web" } }],
    },
    ...accounts,
  ]
}

export function githubRows(o: IntelligenceGithubOverview): Row[] {
  if (!o.auth.ok)
    return [{
      id: "auth",
      title: "gh is not signed in",
      group: "Account",
      tone: "warn",
      detail: [["Error", o.auth.error ?? "unknown"], ["Sign in", "Press Enter for browser sign-in, or t for a token"]],
      actions: [
        { key: "enter", label: "Sign in with GitHub", action: { kind: "github.login" } },
        { key: "t", label: "Sign in with token", action: { kind: "github.token" } },
      ],
    }]
  return [
    {
      id: "repo",
      title: o.repo ? `${o.repo.name}${o.repo.private ? " (private)" : ""}` : "Not a GitHub repository",
      group: `Signed in as ${o.auth.login}`,
      detail: o.repo ? [["URL", o.repo.url], ["Default branch", o.repo.defaultBranch ?? "?"]] : [["", "The workspace has no GitHub remote gh can see."]],
      actions: [
        ...(o.repo ? [{ key: "o", label: "Open on GitHub", action: { kind: "open" as const, url: o.repo.url } }] : []),
        { key: "x", label: "Sign out", action: { kind: "github.logout" }, confirm: `Sign out of GitHub (${o.auth.login ?? "current account"})?` },
      ],
    },
    ...o.pulls.map((p): Row => ({
      id: `pr-${p.number}`,
      title: `#${p.number} ${p.title}`,
      group: "Pull requests",
      hint: p.verdict,
      tone: p.verdict === "ci_failed" || p.verdict === "conflict" ? "error" : p.verdict === "ready" ? "ok" : "base",
      detail: [["Branch", p.branch], ["Author", p.author ?? "?"], ["Steward", p.verdict], ...(p.failing.length ? [["Failing", p.failing.join(", ")] as const] : []), ["Draft", p.draft ? "yes" : "no"]],
      actions: [{ key: "o", label: "Open on GitHub", action: { kind: "open", url: p.url } }],
    })),
    ...o.issues.map((i): Row => ({
      id: `issue-${i.number}`,
      title: `#${i.number} ${i.title}`,
      group: "Issues",
      hint: i.labels.join(", "),
      detail: [["Labels", i.labels.join(", ") || "none"], ["Updated", i.updatedAt ?? "?"], ["Work on it", "sends a task contract (goal, acceptance, terms) to this session"]],
      actions: [
        { key: "enter", label: "Work on it in this session", action: { kind: "github.work", issue: Number(i.number) } },
        { key: "o", label: "Open on GitHub", action: { kind: "open", url: i.url } },
      ],
    })),
    ...o.runs.map((r): Row => ({
      id: `run-${r.id}`,
      title: `${r.name}: ${r.conclusion ?? r.status}`,
      group: "CI runs",
      hint: r.branch,
      tone: r.conclusion === "failure" ? "error" : r.conclusion === "success" ? "ok" : "muted",
      detail: [["Status", r.status], ["Conclusion", r.conclusion ?? "running"], ["Branch", r.branch ?? "?"]],
      actions: [{ key: "o", label: "Open run", action: { kind: "open", url: r.url } }],
    })),
    ...o.errors.map((e, i): Row => ({ id: `err-${i}`, title: e, group: "Errors", tone: "error", detail: [], actions: [] })),
  ]
}

export function webRows(bindings: ReadonlyArray<IntelligenceWebBinding>): Row[] {
  return [
    { id: "bind", title: "Bind a website…", group: "Add", detail: [["", "https sites, or http on localhost. Each site gets its own browser profile, never your real one."]], actions: [{ key: "enter", label: "Bind", action: { kind: "web.bind" } }] },
    ...bindings.map((b): Row => ({
      id: b.origin,
      title: b.origin,
      group: b.workspace ? "This workspace" : "All workspaces",
      hint: b.access,
      detail: [
        ["Access", b.access === "interact" ? "read, click and type" : "read pages only"],
        ["Profile", b.profile],
        ["Used on", `${b.origin} only; the agent's browser uses this profile there and leaves it elsewhere`],
        ["Bound", new Date(b.createdAt).toLocaleString()],
      ],
      actions: [
        { key: "l", label: "Sign in (visible window)", action: { kind: "web.login", origin: b.origin } },
        { key: "u", label: "Unbind and delete profile", action: { kind: "web.unbind", origin: b.origin }, confirm: `Unbind ${b.origin} and delete its cookies?` },
      ],
    })),
  ]
}

export function setupRows(plan: IntelligenceSetupPlan): Row[] {
  const patches = plan.proposals.filter((p) => p.patch)
  return [
    ...(patches.length
      ? [{
          id: "apply-all",
          title: `Apply ${patches.length} config change${patches.length === 1 ? "" : "s"} together`,
          group: "Apply",
          tone: "warn" as const,
          detail: [["Preview", JSON.stringify(EnvironmentScan.merge(patches as never, patches.map((p) => p.id)))], ["How", "one config write: all land or none"]],
          actions: [{ key: "a", label: "Apply all", action: { kind: "setup.apply", ids: patches.map((p) => p.id) } }],
        } satisfies Row]
      : []),
    ...plan.proposals.map((p): Row => ({
      id: p.id,
      title: p.title,
      group: p.patch ? "Proposed config changes" : "Run these yourself",
      tone: "warn",
      detail: [["Why", p.reason], ...(p.patch ? [["Preview", JSON.stringify(p.patch)] as const] : []), ...(p.command ? [["Command", p.command] as const] : [])],
      actions: p.patch ? [{ key: "a", label: "Apply this", action: { kind: "setup.apply", ids: [p.id] } }] : [],
    })),
    ...plan.machine.tools.map((t): Row => ({
      id: `tool-${t.id}`,
      title: `${t.found ? "✓" : "·"} ${t.id}`,
      group: "Tools on this machine",
      hint: t.version,
      tone: t.found ? "ok" : "muted",
      detail: [["Found", t.found ? "yes" : "no"], ["Version", t.version ?? "?"], ["Path", t.path ?? "-"]],
      actions: [],
    })),
    { id: "keys", title: plan.machine.keys.join(", ") || "none", group: "Provider keys set (names only)", detail: [["", "Values are never read into the UI."]], actions: [] },
    { id: "wizard", title: "Theme, safety and workload wizard…", group: "More", detail: [], actions: [{ key: "enter", label: "Open", action: { kind: "wizard" } }] },
  ]
}

type ModelChoice = string | { readonly providerID: string; readonly model: string; readonly variant?: string }
type TierChoice = { readonly frontier?: ModelChoice; readonly mid?: ModelChoice; readonly cheap?: ModelChoice }
export interface ModelProfile {
  readonly model?: ModelChoice
  readonly tiers?: TierChoice
  readonly failover?: TierChoice
  readonly fallback_model?: string
}
interface ConfigLayer {
  readonly model?: ModelChoice
  readonly experimental?: {
    readonly model_profiles?: Readonly<Record<string, ModelProfile>>
    readonly model_profile?: string
    readonly fallback_model?: string
    readonly orchestration?: boolean | { readonly tiers?: TierChoice; readonly failover?: TierChoice }
  }
}

/** The saved model profiles, the one in use, and what the config picks without a profile (saved as a new one). */
export function modelProfiles(layers: ReadonlyArray<ConfigLayer>) {
  const orchestration = layers.flatMap((layer) => (typeof layer.experimental?.orchestration === "object" ? [layer.experimental.orchestration] : []))
  const tiers: TierChoice = Object.assign({}, ...orchestration.map((item) => item.tiers))
  const failover: TierChoice = Object.assign({}, ...orchestration.map((item) => item.failover))
  const model = layers.findLast((layer) => layer.model !== undefined)?.model
  const fallback = layers.findLast((layer) => layer.experimental?.fallback_model !== undefined)?.experimental?.fallback_model
  const profiles: Record<string, ModelProfile> = Object.assign({}, ...layers.map((layer) => layer.experimental?.model_profiles))
  const current: ModelProfile = {
    ...(model ? { model } : {}),
    ...(Object.keys(tiers).length > 0 ? { tiers } : {}),
    ...(Object.keys(failover).length > 0 ? { failover } : {}),
    ...(fallback ? { fallback_model: fallback } : {}),
  }
  return { profiles, active: layers.findLast((layer) => layer.experimental?.model_profile !== undefined)?.experimental?.model_profile, current }
}

const modelText = (choice: ModelChoice) => (typeof choice === "string" ? choice : `${choice.providerID}/${choice.model}${choice.variant ? `#${choice.variant}` : ""}`)

function profileRows(input: ReturnType<typeof modelProfiles>): Row[] {
  return [
    ...Object.entries(input.profiles).map(([name, profile]): Row => ({
      id: `profile-${name}`,
      title: name,
      group: "Profiles",
      hint: name === input.active ? "in use" : undefined,
      tone: name === input.active ? "ok" : undefined,
      detail: [
        ...(profile.model ? [["New sessions", modelText(profile.model)] as const] : []),
        ...Object.entries(profile.tiers ?? {}).map(([tier, choice]) => [`Orchestration ${tier}`, modelText(choice)] as const),
        ...Object.entries(profile.failover ?? {}).map(([tier, choice]) => [`If ${tier} fails`, modelText(choice)] as const),
        ...(profile.fallback_model ? [["After repeated errors", profile.fallback_model] as const] : []),
      ],
      actions: [name === input.active ? { key: "u", label: "Stop using", action: { kind: "profile.use", name: null } } : { key: "u", label: "Use", action: { kind: "profile.use", name } }],
    })),
    {
      id: "profile-save",
      title: "Save the configured models as a profile…",
      group: "Profiles",
      detail: [["", "Keeps the default model, the orchestration tiers and the fallbacks under a name, so you can switch between sets."]],
      actions: [{ key: "enter", label: "Save", action: { kind: "profile.save" } }],
    },
  ]
}

export interface ConfiguredProvider {
  readonly id: string
  readonly name?: string
  readonly models: ReadonlyArray<string>
  readonly baseURL?: string
  /** Models of it that can be picked now. */
  readonly listed: number
  /** Comes with a signed-in account, so there is nothing to edit in the config. */
  readonly account: boolean
  /** Left out by the person's own `enabled_providers` or `disabled_providers`. */
  readonly hidden: boolean
  /** Switched off where the provider is defined, such as models an account's plan does not include. */
  readonly off?: number
}

export function modelRows(
  plan: IntelligenceSetupPlan,
  providers: ReadonlyArray<ConfiguredProvider>,
  profiles: ReturnType<typeof modelProfiles> = modelProfiles([]),
): Row[] {
  return [
    ...profileRows(profiles),
    ...providers
      .filter((p) => p.hidden)
      .map((p): Row => ({
        id: `hidden-${p.id}`,
        title: `${p.name ?? p.id}: connected, but its models are hidden`,
        group: "Needs you",
        hint: `${p.models.length - (p.off ?? 0)} models`,
        tone: "warn",
        detail: [["Why", "Your config lists the providers to show (enabled_providers), and this one is not in it."], ["Fix", "Adds it to that list. Nothing else changes."]],
        actions: [{ key: "enter", label: "Show its models", action: { kind: "provider.show", id: p.id } }],
      })),
    { id: "gateway", title: "Sign in to AI accounts (OmniRoute)…", group: "Add", detail: [["", "Set up and signed in from here; the models of every account you add appear in /models by themselves."]], actions: [{ key: "enter", label: "Open", action: { kind: "goto", section: "gateway" } }] },
    { id: "add", title: "Add a model endpoint…", group: "Add", detail: [["", "Any OpenAI-compatible URL; its key goes to the credential store."]], actions: [{ key: "enter", label: "Add", action: { kind: "model.add" } }] },
    ...plan.machine.servers.map((s): Row => {
      const proposal = plan.proposals.find((p) => p.id === `model:${s.id}`)
      return {
        id: s.id,
        title: `${s.name}: ${s.up ? `${s.models.length} model${s.models.length === 1 ? "" : "s"}` : "not running"}`,
        group: "Local servers",
        hint: s.latencyMs !== undefined ? `${s.latencyMs} ms` : undefined,
        tone: s.up ? "ok" : "muted",
        detail: [["Base URL", s.baseURL], ["Probe", s.up ? `model list answered in ${s.latencyMs} ms` : "no answer"], ...s.models.slice(0, 12).map((m): readonly [string, string] => ["Model", m])],
        actions: proposal ? [{ key: "a", label: `Use ${s.name}'s models`, action: { kind: "setup.apply", ids: [proposal.id] } }] : [],
      }
    }),
    ...providers.map((p): Row => ({
      id: `provider-${p.id}`,
      title: p.name ?? p.id,
      group: "Configured providers",
      hint: p.hidden ? "hidden" : `${p.listed} model${p.listed === 1 ? "" : "s"}`,
      ...(p.hidden ? { tone: "warn" as const } : {}),
      detail: [["Id", p.id], ...(p.account ? [["From", "your signed-in account; its models update by themselves"] as const] : []),
        ...(p.off ? [["Switched off", `${p.off} models${p.account ? ", by the account or its plan" : ""}`] as const] : []), ...(p.baseURL ? [["Base URL", p.baseURL] as const] : []), ...p.models.slice(0, 12).map((m): readonly [string, string] => ["Model", m])],
      actions: p.hidden
        ? [{ key: "enter", label: "Show its models", action: { kind: "provider.show", id: p.id } }]
        : p.id === "omniroute"
          ? [{ key: "enter", label: "Accounts and models", action: { kind: "goto", section: "gateway" } }, { key: "e", label: "Edit…", action: { kind: "provider.manage", id: p.id } }]
          : p.account
            ? [{ key: "enter", label: "Account…", action: { kind: "command", id: "provider.connect" } }]
            : [{ key: "enter", label: "Key, models, price…", action: { kind: "provider.manage", id: p.id } }],
    })),
  ]
}

export const MODES = ["auto", "direct", "specialized", "orchestrated", "quality_first"] as const
export type Mode = (typeof MODES)[number]
const MODE_HELP: Record<Mode, string> = {
  auto: "The Executive picks per prompt from its size, domain and risk.",
  direct: "One agent answers directly. Fastest; for small, clear tasks.",
  specialized: "One agent with the domain's specialist skills and tools.",
  orchestrated: "A planned DAG of specialists with handoffs and checks.",
  quality_first: "Orchestrated with extra review and verification before done.",
}

export function modeRows(state: IntelligenceModeState | undefined): Row[] {
  if (!state) return [{ id: "none", title: "Open a session to set its mode", group: "Mode", tone: "muted", detail: [], actions: [] }]
  return [
    ...MODES.map((mode): Row => ({
      id: mode,
      title: `${state.preference === mode ? "●" : "○"} ${mode}`,
      group: "Execution mode",
      hint: state.current === mode ? "latest decision" : undefined,
      tone: state.preference === mode ? "ok" : "base",
      detail: [["What it does", MODE_HELP[mode]], ["Requested", state.preference], ["Effective (latest)", state.current ?? "none yet"], ["Scope", "this session; later prompts only"]],
      actions: [{ key: "enter", label: `Use ${mode}`, action: { kind: "mode.set", mode } }],
    })),
    ...state.history.toReversed().map((h, i): Row => ({
      id: `h-${i}`,
      title: `${h.mode}: ${h.objective}`,
      group: "Decisions (newest first)",
      tone: "muted",
      detail: [["Mode", h.mode], ["Why", h.summary], ["At", new Date(h.at).toLocaleTimeString()]],
      actions: [{ key: "y", label: "Full rationale (/why)", action: { kind: "route", name: "why" } }],
    })),
  ]
}

export function packRows(packs: ReadonlyArray<IntelligencePackAssessment>): Row[] {
  return packs.map((p): Row => {
    const missing = p.requires.filter((r) => !r.usable)
    return {
      id: p.name,
      title: `${p.name}${p.version ? ` ${p.version}` : ""}`,
      group: p.detected ? "Fits this project" : "Other packs",
      hint: p.ready ? "ready" : "skills to activate",
      tone: missing.length ? "warn" : p.ready ? "ok" : "base",
      detail: [
        ["Version", p.version ?? "unversioned"],
        ["Skills", p.ready ? "all active" : "some need activating"],
        ...(p.detected ? [["Fits", `${p.detected.workload}: ${p.detected.reason}`] as const] : []),
        ...p.requires.map((r): readonly [string, string] => [r.usable ? "✓ needs" : "✗ needs", `${r.id}${r.reason ? ` (${r.reason})` : ""}`]),
      ],
      actions: [{ key: "enter", label: `Apply ${p.name}`, action: { kind: "pack.apply", pack: p.name } }, { key: "c", label: "Compare all packs…", action: { kind: "pack.pick" } }, ...(missing.length ? [{ key: "s", label: "Fix in setup", action: { kind: "goto", section: "setup" } } as const] : [])],
    }
  })
}

export const MORE_ROWS: ReadonlyArray<Row> = [
  { id: "needs", title: "Needs you: blocked approvals", group: "Needs you", detail: [["", "Tool calls waiting for your answer (alt+y allow, alt+n deny)."]], actions: [{ key: "enter", label: "Open", action: { kind: "command", id: "blocks.answer" } }] },
  { id: "nexus", title: "Nexus workflow studio", group: "Orchestration", detail: [["", "The live task DAG, specialists, handoffs and artifacts."]], actions: [{ key: "enter", label: "Open", action: { kind: "route", name: "nexus" } }] },
  { id: "why", title: "Why: the Executive's decision", group: "Orchestration", detail: [["", "Mode, assumptions, allocation and evidence; steer it live."]], actions: [{ key: "enter", label: "Open", action: { kind: "route", name: "why" } }] },
  { id: "floor", title: "Agent floor", group: "Orchestration", detail: [["", "Every agent in the chain, live."]], actions: [{ key: "enter", label: "Open", action: { kind: "command", id: "orchestration.floor" } }] },
  { id: "report", title: "Report on the last turn", group: "Activity", detail: [["", "What ran, what it cost, what changed."]], actions: [{ key: "enter", label: "Open", action: { kind: "command", id: "run.report" } }] },
  { id: "changes", title: "Changes and undo", group: "Activity", detail: [["", "Every file change this session, with undo."]], actions: [{ key: "enter", label: "Open", action: { kind: "command", id: "session.changes" } }] },
  { id: "replay", title: "Replay a run", group: "Activity", detail: [["", "Step through a finished run."]], actions: [{ key: "enter", label: "Open", action: { kind: "command", id: "orchestration.replay" } }] },
  { id: "stats", title: "Usage statistics", group: "Activity", detail: [["", "Tokens and cost over time."]], actions: [{ key: "enter", label: "Open", action: { kind: "command", id: "stats.open" } }] },
  { id: "doctor", title: "Doctor: harness health checks", group: "Health", detail: [["", "MCP, skills, plugins, orchestration diagnostics."]], actions: [{ key: "enter", label: "Open", action: { kind: "doctor" } }] },
]
