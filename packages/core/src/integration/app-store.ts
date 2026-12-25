export * as AppStore from "./app-store.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import type { Intelligence } from "@opencode/schema/intelligence"
import { Mcp as McpSchema } from "@opencode/schema/mcp"
import { Context, Effect, Layer, Schema } from "effect"
import { Location } from "../location.js"
import { Mcp } from "../mcp/index.js"
import { McpPresets } from "../mcp/presets.js"
import type { Manifest } from "../orchestration/capability-core.js"
import { ActivepiecesRuntime } from "./activepieces-runtime.js"
import { Apps } from "./apps.js"
import { GitHub } from "./github.js"
import { ProjectIntelligence } from "./project-intelligence.js"

/**
 * Item `2.2`: the unified app store over every provider: native CLIs, MCP servers and presets, and the self-hosted
 * Activepieces gateway (podman/docker, started with the server). Activepieces keeps every app sign-in; for about 60
 * major apps it runs the OAuth app itself, so a person signs in with their own account and registers nothing. The
 * harness reaches it as the `activepieces` MCP server, signed in once through the browser (OAuth), and lists
 * connections through that link. Verified accounts become `CapabilityRegistry` manifests on every turn.
 */

export interface ConnectInput {
  readonly app: string
  readonly provider?: string
  readonly workspace?: boolean
}

export interface Interface {
  readonly list: (options?: { readonly refresh?: boolean }) => Effect.Effect<Apps.Entry[]>
  readonly connect: (input: ConnectInput) => Effect.Effect<Intelligence.AppResult>
  readonly test: (account: string) => Effect.Effect<Intelligence.AppResult>
  readonly disconnect: (account: string) => Effect.Effect<Intelligence.AppResult>
  readonly manifests: () => Effect.Effect<Manifest[]>
  readonly runtimeStatus: () => Effect.Effect<ActivepiecesRuntime.Status>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/AppStore") {}

/** The MCP server name the gateway is added under; a person's own entry with this name wins. */
export const GATEWAY = "activepieces"
/** The /apps row that installs or starts the gateway. */
export const RUNTIME_ACCOUNT = "activepieces:runtime"
const CATALOG_TTL_MS = 60 * 60_000
const MCP_STATUS: Record<string, Apps.Status> = { connected: "active", pending: "initiated", disabled: "revoked", failed: "failed", needs_auth: "expired" }
const decodeRemote = Schema.decodeUnknownSync(McpSchema.RemoteConfig)

/** Reads ap_list_connections' structured reply; a tool error becomes the thrown message. */
export function connectionsReply(result: { readonly isError: boolean; readonly structured?: unknown; readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }> }) {
  if (result.isError) throw new Error(result.content.find((c) => c.type === "text")?.text?.slice(0, 300) || "Activepieces could not list connections")
  const found = (result.structured as { connections?: unknown } | undefined)?.connections
  return (Array.isArray(found) ? found : []) as { externalId: string; displayName?: string; pieceName: string; status: string }[]
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const global = yield* Global.Service
    const mcp = yield* Mcp.Service
    const intel = yield* ProjectIntelligence.Service

    let catalogCache: { at: number; apps: Apps.ProviderApp[] } | undefined
    let last: Apps.Entry[] = []
    let gh: { at: number; auth: GitHub.Auth } | undefined
    let ghGen = GitHub.authGeneration()

    const github = async (fresh: boolean) => {
      const gen = GitHub.authGeneration()
      if (fresh || !gh || ghGen !== gen || Date.now() - gh.at > 5 * 60_000) {
        ghGen = gen
        gh = { at: Date.now(), auth: await GitHub.auth(location.directory) }
      }
      return gh
    }
    const servers = () => Effect.runPromise(mcp.servers().pipe(Effect.orElseSucceed(() => [])))

    /** Starts the gateway when installed and adds its MCP server (once; the OAuth sign-in is kept in the credential store). */
    const gateway = async () => {
      const status = await ActivepiecesRuntime.ensureRunning(global.data)
      if (status.running && !(await servers()).some((s) => s.name === GATEWAY))
        await Effect.runPromise(mcp.add(GATEWAY, decodeRemote({ type: "remote", url: `${status.origin}/mcp` })))
      return status
    }

    const catalog = async (origin: string, refresh: boolean) => {
      if (!refresh && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.apps
      const [pieces, hosted] = await Promise.all([
        fetch(`${origin}/api/v1/pieces`, { signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Activepieces pieces ${r.status}`)))),
        // The list of apps whose OAuth app Activepieces runs; offline it is empty and those apps read as "own OAuth app".
        fetch("https://secrets.activepieces.com/apps?edition=ce", { signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      ])
      catalogCache = { at: Date.now(), apps: Apps.Activepieces.apps(pieces as Parameters<typeof Apps.Activepieces.apps>[0], new Set(Object.keys(hosted ?? {}))) }
      return catalogCache.apps
    }

    const connections = async () =>
      connectionsReply(await Effect.runPromise(mcp.callTool({ server: GATEWAY, name: "ap_list_connections", args: {} })))

    const collect = async (refresh: boolean) => {
      const runtime = await ActivepiecesRuntime.status(global.data)
      // With the local gateway installed, the manual Activepieces preset and its own "activepieces" piece would merge
      // into the harness-link entry and blur it, so they stay out.
      const apps: Apps.ProviderApp[] = McpPresets.CATALOG.filter((p) => !(runtime.installed && p.id === GATEWAY)).map((p) => ({
        app: p.id,
        title: p.name,
        provider: "mcp",
        method: p.authMode === "oauth" ? "mcp-oauth" : p.authMode === "key" ? "key" : p.authMode === "none" ? "local" : "bearer",
        trust: "official",
        description: p.description,
      }))
      apps.push({ app: "github", title: "GitHub", provider: "native", method: "cli", trust: "official", description: "GitHub through the gh CLI" })

      const accounts: Apps.Account[] = []
      const hub = await github(refresh)
      if (hub.auth.ok) accounts.push({ id: "native:github", app: "github", provider: "native", status: "active", ...(hub.auth.login ? { identity: hub.auth.login } : {}), verifiedAt: hub.at })

      const listed = await servers()
      for (const server of listed) {
        const status = MCP_STATUS[server.status.status] ?? "failed"
        apps.push({ app: server.name, title: server.name === GATEWAY ? "Activepieces (harness link)" : (server.title ?? server.name), provider: "mcp", method: "mcp-oauth", trust: "local" })
        accounts.push({
          id: `mcp:${server.name}`,
          app: server.name,
          provider: "mcp",
          status,
          ...(status === "active" ? { verifiedAt: Date.now() } : {}),
          ...("error" in server.status && server.status.error ? { error: String(server.status.error) } : {}),
        })
      }

      if (runtime.running) {
        const problems: string[] = []
        apps.push(...(await catalog(runtime.origin, refresh).catch((e: unknown) => (problems.push(e instanceof Error ? e.message : String(e)), []))).filter((a) => a.app !== GATEWAY))
        // Connections are listed only once the harness is signed in to the gateway; until then /apps shows the sign-in.
        if (listed.find((s) => s.name === GATEWAY)?.status.status === "connected")
          accounts.push(...Apps.Activepieces.accounts(await connections().catch((e: unknown) => (problems.push(e instanceof Error ? e.message : String(e)), [])), Date.now()))
        if (problems.length) {
          apps.push({ app: "activepieces", title: "Activepieces", provider: "activepieces", method: "local", trust: "official", description: "Self-hosted app gateway" })
          accounts.push({ id: RUNTIME_ACCOUNT, app: "activepieces", provider: "activepieces", status: "failed", error: problems[0] })
        }
      }

      const profile = await Effect.runPromise(intel.peek())
      last = Apps.catalog({ apps, accounts, detected: profile?.recommendations ?? [], workspace: location.directory })
      return last
    }

    const fail = (message: string): Intelligence.AppResult => ({ ok: false, message })
    const guard = (run: () => Promise<Intelligence.AppResult>) =>
      Effect.promise(() => run().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e))))

    // The gateway comes up with the harness, so apps are ready without a command.
    void gateway().catch(() => undefined)

    return Service.of({
      list: (options) => Effect.promise(() => collect(options?.refresh ?? false)),
      manifests: () => Effect.promise(async () => Apps.manifests(last.length ? last : await collect(false).catch(() => []))),
      runtimeStatus: () => Effect.promise(() => ActivepiecesRuntime.status(global.data)),
      connect: (input) =>
        guard(async () => {
          const app = Apps.slug(input.app)
          const provider = input.provider ?? (app === "github" ? "native" : "activepieces")
          if (provider === "native" && app === "github") {
            const hub = await github(true)
            if (hub.auth.ok) {
              await collect(false)
              return {
                ok: true,
                message: `GitHub is already signed in as ${hub.auth.login}.`,
                account: { id: "native:github", app: "github", provider: "native", status: "active", ...(hub.auth.login ? { identity: hub.auth.login } : {}), verifiedAt: hub.at },
              }
            }
            const started = await GitHub.startDeviceLogin()
            if (!started.ok) return fail(started.message)
            return {
              ok: true,
              message: started.message,
              ...(started.verificationUri ? { redirect: started.verificationUri } : {}),
              account: { id: "native:github", app: "github", provider: "native", status: "initiated" },
            }
          }
          if (provider === "native") return fail(`Use /github to sign in to ${app} through the gh CLI.`)
          if (provider === "mcp") return fail(`Add ${app} as an MCP server from /apps (URL, command or preset).`)
          if (provider !== "activepieces") return fail(`${provider} is not a supported connect provider.`)
          const runtime = await gateway()
          if (!runtime.running) return fail(runtime.installed ? (runtime.error ?? "Activepieces is not running.") : "Install the app gateway first: select \"Activepieces gateway\" in /apps.")
          const title = last.flatMap((e) => (e.id === app ? [e.title] : []))[0] ?? app
          const linked = (await servers()).find((s) => s.name === GATEWAY)?.status.status === "connected"
          return {
            ok: true,
            // shortcut: Activepieces has no deep link to a piece's sign-in, so this opens Connections; upgrade if it gains one.
            message: `Opened Activepieces: sign up or sign in, choose New Connection → ${title}, and sign in with your account. Then press t to check.${linked ? "" : " Also sign the harness in: Activepieces (harness link) → Sign in."}`,
            redirect: `${runtime.origin}/connections`,
          }
        }),
      test: (id) =>
        guard(async () => {
          if (id === RUNTIME_ACCOUNT) {
            const before = await ActivepiecesRuntime.status(global.data)
            if (!before.installed) {
              await ActivepiecesRuntime.install(global.data)
              const failed = await ActivepiecesRuntime.up(global.data)
              if (failed) return fail(failed)
            }
            const after = await gateway()
            await collect(true)
            return after.running
              ? { ok: true, message: `Activepieces is running on ${after.origin}. Next: Activepieces (harness link) → Sign in.` }
              : fail(after.error ?? "Activepieces is not running yet; it can take a minute on first start.")
          }
          if (id === "native:github") {
            const hub = await github(true)
            await collect(false)
            return hub.auth.ok
              ? { ok: true, message: `gh is signed in as ${hub.auth.login}.`, account: { id, app: "github", provider: "native", status: "active", ...(hub.auth.login ? { identity: hub.auth.login } : {}), verifiedAt: hub.at } }
              : fail(`gh is not signed in: ${hub.auth.error}. Run gh auth login.`)
          }
          if (id.startsWith("mcp:")) {
            const name = id.slice(4)
            await Effect.runPromise(mcp.connect(name).pipe(Effect.ignore))
            const account = (await collect(false)).flatMap((e) => e.accounts).find((a) => a.id === id)
            return account?.status === "active"
              ? { ok: true, message: `${name} answered the MCP handshake.`, account }
              : { ok: false, message: `${name} is ${account?.status === "expired" ? "waiting for sign-in" : (account?.status ?? "not configured")}${account?.error ? `: ${account.error}` : ""}`, ...(account ? { account } : {}) }
          }
          if (id.startsWith("ap:")) {
            const account = (await collect(true)).flatMap((e) => e.accounts).find((a) => a.id === id)
            if (!account) return fail(`Activepieces no longer lists ${id.slice(3)}; connect the app again.`)
            return account.status === "active"
              ? { ok: true, message: `${account.label ?? account.app} is connected and Activepieces reports it active.`, account }
              : { ok: false, message: `${account.label ?? account.app} is ${account.status}; reconnect it on the Connections page.`, account }
          }
          return fail(`${id} is not a known account.`)
        }),
      disconnect: (id) =>
        guard(async () => {
          if (id === "native:github") {
            const res = await GitHub.logout(location.directory)
            await collect(false)
            return res
          }
          if (id === RUNTIME_ACCOUNT) return fail("The gateway keeps running; stop it with podman compose -p opencode-activepieces down.")
          if (id.startsWith("mcp:")) {
            await Effect.runPromise(mcp.disconnect(id.slice(4)))
            await collect(false)
            return { ok: true, message: `Disconnected ${id.slice(4)}; its config is kept.` }
          }
          if (id.startsWith("ap:")) {
            const runtime = await ActivepiecesRuntime.status(global.data)
            // The MCP link has no delete tool, so removal happens in the gateway's own page.
            return { ok: true, message: `Delete ${id.slice(3)} on the Activepieces Connections page that just opened.`, redirect: `${runtime.origin}/connections` }
          }
          return fail(`${id} is not a known account.`)
        }),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Location.node, Global.node, Mcp.node, ProjectIntelligence.node] })
