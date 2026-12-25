export * as WebBindings from "./web.js"

import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { Location } from "../location.js"
import { LaptopCdp } from "../orchestration/laptop/cdp.js"
import type { Manifest } from "../orchestration/capability-core.js"

/**
 * Item `2.4`: website bindings. A binding gives the agent one origin, in a browser profile of its own (never the
 * person's real profile), at a stated access level: `read` (open and read pages) or `interact` (also click and type).
 * Each binding is a `browser` capability, so Off, grants and audit work as for any other capability. Signing in
 * happens in that isolated profile, in a visible window the person drives.
 */

export type Access = "read" | "interact"

export interface Binding {
  readonly origin: string
  readonly access: Access
  /** Unset: every workspace may use it. */
  readonly workspace?: string
  readonly profile: string
  readonly createdAt: number
}

/** The origin of a URL the person typed, or an error. https only, except loopback for local apps. */
export function origin(raw: string): { origin: string } | { error: string } {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return { error: `${raw} is not a website address` }
  }
  if (url.username || url.password) return { error: "Leave the sign-in out of the address; sign in inside the browser window instead." }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return { error: "Only https sites (or http on localhost) can be bound." }
  return { origin: url.origin }
}

export const profileFor = (data: string, origin: string) =>
  path.join(data, "web", "profiles", createHash("sha256").update(origin).digest("hex").slice(0, 16))

/** The binding a page URL falls under for a workspace, read fresh from the machine-wide file. */
export async function lookup(data: string, url: string, workspace: string | undefined): Promise<Binding | undefined> {
  let target: string
  try {
    target = new URL(url).origin
  } catch {
    return undefined
  }
  const all = await Bun.file(path.join(data, "web", "bindings.json"))
    .json()
    .then((d: Binding[]) => (Array.isArray(d) ? d : []))
    .catch(() => [] as Binding[])
  return all.find((b) => b.origin === target && (b.workspace === undefined || b.workspace === workspace))
}

export function manifests(bindings: ReadonlyArray<Binding>, workspace: string): Manifest[] {
  return bindings
    .filter((b) => b.workspace === undefined || b.workspace === workspace)
    .map((b) => {
      const host = new URL(b.origin).host
      const ops = b.access === "interact" ? ["read", "interact"] : ["read"]
      return {
        id: `browser:${b.origin}`,
        kind: "browser",
        title: host,
        description: `${b.access === "interact" ? "Read and act on" : "Read"} ${b.origin} in an isolated browser profile`,
        operations: ops.map((o) => `browser.${host}.${o}`),
        tools: ["laptop_browser"],
        dependencies: [],
        // shortcut: no permission pattern, since denying laptop_browser for one Off site would block every site; add an origin-scoped rule when the permission policy can match URLs.
        permissions: [],
        scopes: ["network"],
        verify: "the site opens in its bound profile",
        alternatives: [],
        provider: "browser",
        ...(b.workspace ? { workspace: b.workspace } : {}),
        trust: "local",
        effects: Object.fromEntries(ops.map((o) => [`browser.${host}.${o}`, o === "read" ? "read" : "write"])),
      } satisfies Manifest
    })
}

export interface Interface {
  readonly list: () => Effect.Effect<Binding[]>
  readonly bind: (input: { readonly url: string; readonly access: Access; readonly workspace?: boolean }) => Effect.Effect<{ ok: boolean; message: string; binding?: Binding }>
  readonly unbind: (origin: string) => Effect.Effect<{ ok: boolean; message: string }>
  /** Opens the bound origin in a visible window on its own profile so the person can sign in. */
  readonly login: (origin: string) => Effect.Effect<{ ok: boolean; message: string }>
  readonly manifests: () => Effect.Effect<Manifest[]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/WebBindings") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const global = yield* Global.Service
    const file = path.join(global.data, "web", "bindings.json")
    // Read on every call, never cached: each workspace has its own service over this one machine-wide file, so a cached
    // copy written back would drop another workspace's change.
    const load = async () =>
      Bun.file(file)
        .json()
        .then((d: Binding[]) => (Array.isArray(d) ? d : []))
        .catch(() => [] as Binding[])
    const save = async (next: Binding[]) => {
      await fs.mkdir(path.dirname(file), { recursive: true })
      await Bun.write(file, JSON.stringify(next, null, 2))
    }
    const visible = (b: Binding) => b.workspace === undefined || b.workspace === location.directory

    return Service.of({
      list: () => Effect.promise(async () => (await load()).filter(visible)),
      manifests: () => Effect.promise(async () => manifests(await load(), location.directory)),
      bind: (input) =>
        Effect.promise(async () => {
          const parsed = origin(input.url)
          if ("error" in parsed) return { ok: false, message: parsed.error }
          const all = await load()
          const binding: Binding = {
            origin: parsed.origin,
            access: input.access,
            ...(input.workspace ? { workspace: location.directory } : {}),
            profile: profileFor(global.data, parsed.origin),
            createdAt: Date.now(),
          }
          await save([...all.filter((b) => b.origin !== parsed.origin), binding])
          return { ok: true, message: `Bound ${parsed.origin} (${input.access}). Sign in from the binding if the site needs it.`, binding }
        }),
      unbind: (target) =>
        Effect.promise(async () => {
          const all = await load()
          const hit = all.find((b) => b.origin === target && visible(b))
          if (!hit) return { ok: false, message: `${target} is not bound.` }
          await save(all.filter((b) => b !== hit))
          // The profile holds the site's cookies: removing the binding removes them too. The path is derived again from the
          // origin, never taken from the file, so an edited file cannot point the delete elsewhere.
          await fs.rm(profileFor(global.data, hit.origin), { recursive: true, force: true })
          return { ok: true, message: `Unbound ${target} and deleted its browser profile.` }
        }),
      login: (target) =>
        Effect.promise(async () => {
          const hit = (await load()).find((b) => b.origin === target && visible(b))
          if (!hit) return { ok: false, message: `${target} is not bound.` }
          const chrome = LaptopCdp.executable()
          if (!chrome) return { ok: false, message: "No Chrome-family browser found; set OPENCODE_LAPTOP_CHROME." }
          await fs.mkdir(hit.profile, { recursive: true })
          Bun.spawn([chrome, `--user-data-dir=${hit.profile}`, "--no-first-run", "--no-default-browser-check", hit.origin], { env: process.env, stdio: ["ignore", "ignore", "ignore"] }).unref()
          return { ok: true, message: `Opened ${hit.origin} in its own profile. Sign in there, then close the window.` }
        }),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Location.node, Global.node] })
