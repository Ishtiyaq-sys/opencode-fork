export * as Apps from "./apps.js"

import type { Manifest, SideEffect } from "../orchestration/capability-core.js"
import type { ProjectDetect } from "./project-detect.js"

/**
 * Item `2.2`: the app store's catalog and connection lifecycle, as pure functions. Providers (native/CLI, the official
 * MCP registry, Activepieces) each report the apps they can connect and the accounts already connected; this
 * module groups them into one entry per app (keeping every provider and account distinct), decides what may be called
 * connected, and turns verified accounts into capability manifests. It never connects, stores a credential or calls
 * a provider: adapters do that, and the permission policy still gates every call.
 */

export type Category =
  | "development" | "productivity" | "communication" | "business" | "finance" | "research" | "design" | "database"
  | "deployment" | "project-management" | "media" | "automation" | "ai" | "other"

export interface Action {
  readonly slug: string
  readonly title: string
  readonly effect: SideEffect
}

export interface ProviderApp {
  readonly app: string
  readonly title: string
  readonly provider: string
  readonly method: "oauth" | "device" | "key" | "local" | "cli" | "mcp-oauth" | "bearer"
  readonly trust: "official" | "verified" | "community" | "local"
  readonly category?: Category
  readonly description?: string
  readonly actions?: ReadonlyArray<Action>
}

export type Status = "initiated" | "authorized" | "active" | "expired" | "failed" | "revoked"

export interface Account {
  readonly id: string
  readonly app: string
  readonly provider: string
  readonly status: Status
  readonly label?: string
  /** Who the account signs in as (an email or login), from a real identity check; never a secret. */
  readonly identity?: string
  /** Unset: every workspace may use it. */
  readonly workspace?: string
  /** When a real health or identity check last passed. Connected needs one. */
  readonly verifiedAt?: number
  readonly error?: string
}

export interface Entry {
  readonly id: string
  readonly title: string
  readonly category: Category
  readonly description?: string
  readonly providers: ReadonlyArray<ProviderApp>
  readonly accounts: ReadonlyArray<Account>
  readonly detected?: { readonly confidence: ProjectDetect.Confidence; readonly reason: string }
  /** `connected`: an active account passed a real check. `needs-attention`: an account exists but is not verified or is broken. */
  readonly state: "connected" | "needs-attention" | "available"
}

const PROVIDER_RANK: Record<string, number> = { native: 0, "mcp-registry": 1, mcp: 1, activepieces: 2, browser: 4 }
const rank = (p: string) => PROVIDER_RANK[p] ?? 5

/** Provider slugs that name the same app differently. */
const ALIASES: Record<string, string> = {
  googledrive: "google-drive", googlecalendar: "google-calendar", googlesheets: "google-sheets", googledocs: "google-docs",
  outlook: "microsoft-outlook", microsoftteams: "microsoft-teams", postgres: "postgresql", one_drive: "onedrive",
}
export const slug = (raw: string) => {
  const s = raw.toLowerCase().replace(/[\s_]+/g, "-")
  return ALIASES[s.replace(/-/g, "")] ?? ALIASES[s] ?? s
}

const CATEGORY_OF: Record<string, Category> = {
  github: "development", gitlab: "development", bitbucket: "development", sentry: "development",
  gmail: "communication", slack: "communication", "microsoft-teams": "communication", "microsoft-outlook": "communication", discord: "communication",
  notion: "productivity", "google-drive": "productivity", "google-calendar": "productivity", "google-docs": "productivity", "google-sheets": "productivity", dropbox: "productivity", onedrive: "productivity",
  hubspot: "business", salesforce: "business", shopify: "business", stripe: "finance", quickbooks: "finance", xero: "finance",
  figma: "design", canva: "design", vercel: "deployment", netlify: "deployment", cloudflare: "deployment", aws: "deployment", "google-cloud": "deployment", azure: "deployment",
  postgresql: "database", mysql: "database", mongodb: "database", supabase: "database", firebase: "database",
  linear: "project-management", jira: "project-management", trello: "project-management", asana: "project-management",
  activepieces: "automation", elevenlabs: "media", youtube: "media",
}
export const categoryOf = (app: string, hint?: Category): Category => CATEGORY_OF[app] ?? hint ?? "other"

const VISIBLE = (account: Account, workspace: string | undefined) => account.workspace === undefined || account.workspace === workspace

export function catalog(input: {
  readonly apps: ReadonlyArray<ProviderApp>
  readonly accounts: ReadonlyArray<Account>
  readonly detected: ReadonlyArray<ProjectDetect.Recommendation>
  readonly workspace?: string
}): Entry[] {
  const ids = new Set([...input.apps.map((a) => slug(a.app)), ...input.detected.filter((r) => r.kind === "app").map((r) => slug(r.id))])
  const entries = [...ids].map((id): Entry => {
    const providers = input.apps.filter((a) => slug(a.app) === id).toSorted((a, b) => rank(a.provider) - rank(b.provider))
    const accounts = input.accounts.filter((a) => slug(a.app) === id && VISIBLE(a, input.workspace))
    const hit = input.detected.find((r) => r.kind === "app" && slug(r.id) === id)
    const live = accounts.filter((a) => a.status !== "revoked")
    return {
      id,
      title: providers[0]?.title ?? hit?.title ?? id,
      category: categoryOf(id, providers.find((p) => p.category)?.category),
      ...(providers.find((p) => p.description) ? { description: providers.find((p) => p.description)!.description } : {}),
      providers,
      accounts,
      ...(hit ? { detected: { confidence: hit.confidence, reason: hit.reason } } : {}),
      state: live.some((a) => a.status === "active" && a.verifiedAt !== undefined) ? "connected" : live.length ? "needs-attention" : "available",
    }
  })
  const order = { connected: 0, "needs-attention": 1, available: 2 }
  const conf = { confirmed: 0, likely: 1, possible: 2 }
  return entries.toSorted(
    (a, b) =>
      order[a.state] - order[b.state] ||
      (a.detected ? conf[a.detected.confidence] : 3) - (b.detected ? conf[b.detected.confidence] : 3) ||
      a.title.localeCompare(b.title),
  )
}

type Event = "authorized" | "verified" | "expired" | "refreshed" | "failed" | "revoked" | "reconnect"
const NEXT: Record<Status, Partial<Record<Event, Status>>> = {
  initiated: { authorized: "authorized", failed: "failed", revoked: "revoked" },
  authorized: { verified: "active", failed: "failed", revoked: "revoked" },
  active: { expired: "expired", failed: "failed", revoked: "revoked", verified: "active" },
  expired: { refreshed: "authorized", reconnect: "initiated", revoked: "revoked", failed: "failed" },
  failed: { reconnect: "initiated", refreshed: "authorized", revoked: "revoked" },
  revoked: { reconnect: "initiated" },
}
/** The connection lifecycle. Undefined means the event is not valid from that status. */
export const transition = (status: Status, event: Event): Status | undefined => NEXT[status][event]

/** One capability per verified active account, so grants, revocation and audit stay per account. */
export function manifests(entries: ReadonlyArray<Entry>): Manifest[] {
  return entries.flatMap((entry) =>
    entry.accounts
      .filter((a) => a.status === "active" && a.verifiedAt !== undefined)
      .map((account): Manifest => {
        const provider = entry.providers.find((p) => p.provider === account.provider)
        const actions = provider?.actions ?? []
        return {
          id: `app:${entry.id}:${account.provider}:${account.id}`,
          kind: "app",
          title: `${entry.title}${account.label ? ` (${account.label})` : ""}`,
          description: entry.description ?? `${entry.title} through ${account.provider}`,
          operations: actions.length ? actions.map((a) => `app.${entry.id}.${a.slug}`) : [`app.${entry.id}`],
          // Activepieces actions run through the gateway's MCP tools (ap_run_action and friends) on the `activepieces` server.
          tools: account.provider === "activepieces" ? ["activepieces_*"] : [`${entry.id}_*`],
          dependencies: [],
          permissions: account.provider === "activepieces" ? ["activepieces_*"] : [`${entry.id}_*`],
          scopes: ["network"],
          verify: "identity check on connect and on reconnect",
          alternatives: [],
          provider: account.provider,
          ...(account.identity ? { account: account.identity } : {}),
          ...(account.workspace ? { workspace: account.workspace } : {}),
          ...(provider ? { trust: provider.trust } : {}),
          ...(actions.length ? { effects: Object.fromEntries(actions.map((a) => [`app.${entry.id}.${a.slug}`, a.effect])) } : {}),
        }
      }),
  )
}

const AP_CATEGORY: Record<string, Category> = {
  ARTIFICIAL_INTELLIGENCE: "ai", UNIVERSAL_AI: "ai", COMMUNICATION: "communication", CUSTOMER_SUPPORT: "communication",
  DEVELOPER_TOOLS: "development", PRODUCTIVITY: "productivity", CONTENT_AND_FILES: "productivity", FORMS_AND_SURVEYS: "productivity",
  ACCOUNTING: "finance", PAYMENT_PROCESSING: "finance", MARKETING: "business", SALES_AND_CRM: "business", COMMERCE: "business",
  BUSINESS_INTELLIGENCE: "business", HUMAN_RESOURCES: "business", CORE: "automation",
}
const apSlug = (piece: string) => slug(piece.replace(/^@activepieces\/piece-/, ""))

/** Activepieces (self-hosted gateway) pieces and connections → catalog records. */
export const Activepieces = {
  slug: apSlug,
  /** `hosted`: pieces whose OAuth app Activepieces runs, so a person signs in with no OAuth app of their own. */
  apps: (
    pieces: ReadonlyArray<{ readonly name: string; readonly displayName: string; readonly description?: string; readonly categories?: ReadonlyArray<string>; readonly actions?: number; readonly auth?: unknown }>,
    hosted: ReadonlySet<string>,
  ): ProviderApp[] =>
    // shortcut: pieces with no sign-in (http, delay, code…) are tools, not apps, so they stay out of the catalog; agents still reach them.
    pieces.flatMap((p) => {
      const auth = Array.isArray(p.auth) ? p.auth[0] : p.auth
      const type = auth && typeof auth === "object" && "type" in auth ? String(auth.type) : undefined
      if (!type) return []
      const oauth = type === "OAUTH2"
      const category = p.categories?.map((c) => AP_CATEGORY[c]).find((c) => c !== undefined)
      const own = oauth && !hosted.has(p.name)
      return [{
        app: apSlug(p.name),
        title: p.displayName,
        provider: "activepieces",
        method: oauth ? "oauth" : "key",
        trust: "verified",
        ...(category ? { category } : {}),
        description: `${p.description ? `${p.description} · ` : ""}${oauth ? (own ? "browser sign-in (needs your own OAuth app)" : "browser sign-in with your account") : "API key or credentials"}${p.actions ? ` · ${p.actions} actions` : ""}`,
      } satisfies ProviderApp]
    }),
  accounts: (items: ReadonlyArray<{ readonly externalId: string; readonly displayName?: string; readonly pieceName: string; readonly status: string }>, now: number): Account[] =>
    items.map((c) => {
      const status = ({ ACTIVE: "active", ERROR: "failed", MISSING: "revoked" } as const)[c.status] ?? "failed"
      return {
        id: `ap:${c.externalId}`,
        app: apSlug(c.pieceName),
        provider: "activepieces",
        status,
        ...(c.displayName ? { label: c.displayName } : {}),
        // Listed by the gateway over the signed-in MCP link, which refreshes tokens and reports ACTIVE only when they work.
        ...(status === "active" ? { verifiedAt: now } : {}),
      }
    }),
}
