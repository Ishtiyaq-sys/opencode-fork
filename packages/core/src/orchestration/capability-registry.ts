export * as CapabilityRegistry from "./capability-registry.js"

import { Context, Effect, Layer, Option } from "effect"
import type { Permission } from "@opencode/schema/permission"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import type * as Visual from "../artifact/visual.js"
import { Config } from "../config.js"
import { AppStore } from "../integration/app-store.js"
import { WebBindings } from "../integration/web.js"
import { Mcp } from "../mcp/index.js"
import { HarnessFirewall } from "../harness/firewall.js"
import { Plugin } from "../plugin/service.js"
import { SkillManifest } from "../skill-pool/manifest.js"
import { Skill } from "../skill.js"
import { entries, resolve, denies, ladders, modes, offManifests, toolScopes, type Entry, type Health, type Manifest, type Mode, type Resolution } from "./capability-core.js"
import { CapabilityRuntime } from "./capability-runtime.js"
import { OrchestrationData } from "./data.js"

/** The pure registry logic (no services), so low-level modules such as permission.ts can use it without import cycles. */
export * from "./capability-core.js"

// ---------- Service: the catalog over the harness's existing sources ----------

/** A native tool as the tool registry lists it. */
export interface NativeTool {
  readonly name: string
  readonly description?: string
  readonly permission?: string
  readonly namespace?: string
  readonly owner?: string
}

export interface Interface {
  /** Current Auto/On/Off switches from config. */
  readonly switches: () => Effect.Effect<Record<string, Mode>>
  /** Every capability with its mode, health and usability. Pass the tool registry's list to include native tools. */
  readonly list: (tools?: ReadonlyArray<NativeTool>) => Effect.Effect<Entry[]>
  /** Capabilities standing by behind a working primary, and what stands in for each one that does not work. Tools are only listed when a ladder is configured. */
  readonly ladders: (tools: Effect.Effect<ReadonlyArray<NativeTool>>) => Effect.Effect<ReturnType<typeof ladders>>
  readonly resolve: (operation: string) => Effect.Effect<Resolution>
  /** How retrieval and generators find runtimes, honouring Off and health. */
  readonly runtimes: (override?: { readonly whisperModel?: string }) => Effect.Effect<Visual.Runtimes>
  /** Deny rules for every Off capability, merged into each session's permission policy. */
  readonly denies: () => Effect.Effect<Permission.Ruleset>
  /** Forget cached runtime health so the next list probes again (after provisioning or an install). */
  readonly refresh: () => Effect.Effect<void>
  /** Runs a trusted recipe. Callers must have the person's approval; the registry never asks or grants. */
  readonly provision: (id: string) => Effect.Effect<string, CapabilityRuntime.ProvisionError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/CapabilityRegistry") {}

const protectedPath = (target: string) => HarnessFirewall.check({ target, operation: "write", roots: HarnessFirewall.inventory() }) !== undefined

/** Skill manifests by file and modification time, so listing a large catalog reads only what changed. */
const described = new Map<string, { readonly at: number; readonly manifest: SkillManifest.Manifest }>()
const describe = async (file: string): Promise<SkillManifest.Manifest> => {
  const at = Skill.isUri(file) ? 0 : await Bun.file(file).stat().then((info) => info.mtimeMs, () => 0)
  if (at === 0) return { requires: { skills: [], capabilities: [] }, problems: [] }
  const known = described.get(file)
  if (known?.at === at) return known.manifest
  const manifest = SkillManifest.parse(await Bun.file(file).text())
  described.set(file, { at, manifest })
  return manifest
}

const HEALTH_TTL_MS = 5 * 60_000

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const skills = yield* Skill.Service
    const mcp = yield* Mcp.Service
    const apps = yield* AppStore.Service
    const web = yield* WebBindings.Service
    const data = yield* Effect.serviceOption(OrchestrationData.Service)
    let cache: { at: number; health: Map<string, Health> } | undefined

    const switches = () => config.entries().pipe(Effect.map((entries) => modes(Config.latest(entries, "experimental") as never)))

    const runtimeHealth = Effect.gen(function* () {
      if (cache && Date.now() - cache.at < HEALTH_TTL_MS) return cache.health
      const probed = yield* Effect.forEach(CapabilityRuntime.CATALOG, (m) => CapabilityRuntime.probe(m.id).pipe(Effect.map((h) => [m.id, h] as const)), {
        concurrency: "unbounded",
      })
      cache = { at: Date.now(), health: new Map(probed) }
      return cache.health
    })

    const list: Interface["list"] = (tools) => entriesFor(tools, true)

    const entriesFor = (tools: ReadonlyArray<NativeTool> = [], probe: boolean) =>
      Effect.gen(function* () {
        const health = new Map(probe ? yield* runtimeHealth : [])
        const manifests: Manifest[] = [...CapabilityRuntime.CATALOG]
        for (const t of tools) {
          manifests.push({ id: `tool:${t.name}`, kind: "tool", title: t.name, description: t.description ?? "", operations: [`tool.${t.name}`], tools: [t.permission ?? t.name], dependencies: [], permissions: [t.permission ?? t.name], scopes: toolScopes(t.permission ?? t.name), verify: "registered in the tool registry", alternatives: [] })
          health.set(`tool:${t.name}`, { status: "ok", detail: "registered" })
        }
        for (const server of yield* mcp.servers()) {
          const id = `mcp:${server.name}`
          const s = server.status
          manifests.push({ id, kind: "mcp", title: server.title ?? server.name, description: `MCP server ${server.name}`, operations: [`mcp.${server.name}`], tools: [`${server.name.replace(/[^a-zA-Z0-9_-]/g, "_")}_*`], dependencies: [], permissions: [`${server.name}_*`], scopes: ["network"], verify: "MCP connection status", alternatives: [] })
          const st = s as { readonly status: string; readonly error?: string }
          health.set(
            id,
            st.status === "connected"
              ? { status: "ok", detail: "connected" }
              : st.status === "pending"
                ? { status: "unknown", detail: "connecting" }
                : st.status === "disabled"
                  ? { status: "missing", detail: "disabled in config" }
                  : { status: "failed", detail: st.error ? `${st.status}: ${st.error}` : st.status },
          )
        }
        for (const skill of yield* skills.list()) {
          const id = `skill:${skill.id}`
          const about = yield* Effect.promise(() => describe(skill.path))
          manifests.push({ id, kind: "skill", title: skill.name ?? skill.id, description: skill.description ?? "", operations: [`skill.${skill.id}`], tools: [], ...(about.version ? { version: about.version } : {}), dependencies: [...about.requires.skills.map((need) => `skill:${need}`), ...about.requires.capabilities], permissions: ["skill"], scopes: ["context"], verify: "listed by the skill registry", alternatives: [] })
          health.set(id, about.problems.length > 0 ? { status: "failed", detail: about.problems.join("; ") } : { status: "ok", detail: "available" })
        }
        for (const m of yield* apps.manifests()) {
          manifests.push(m.scopes.length > 0 ? m : { ...m, scopes: ["network"] })
          health.set(m.id, { status: "ok", detail: "verified account" })
        }
        for (const m of yield* web.manifests()) {
          manifests.push(m)
          health.set(m.id, { status: "ok", detail: "bound" })
        }
        const plugins = yield* Effect.serviceOption(Plugin.Service)
        for (const p of Option.isSome(plugins) ? yield* plugins.value.list() : []) {
          if (!p.id) continue
          const id = `plugin:${p.id}`
          manifests.push({ id, kind: "plugin", title: p.id, description: `Plugin ${p.id}`, operations: [`plugin.${p.id}`], tools: tools.flatMap((t) => (t.owner === p.id ? [t.name] : [])), dependencies: [], permissions: [], scopes: ["session"], verify: "plugin activation state", alternatives: [] })
          health.set(id, p.state.status === "active" ? { status: "ok", detail: "active" } : { status: "failed", detail: "message" in p.state ? String(p.state.message) : p.state.status })
        }
        const desktop = tools.filter((t) => t.namespace === "laptop")
        manifests.push({ id: "computer:laptop", kind: "computer_use", title: "Computer use", description: "See and operate an isolated desktop.", operations: ["computer.use"], tools: desktop.map((t) => t.name), dependencies: [], permissions: [...new Set(desktop.map((t) => t.permission ?? t.name))], scopes: ["desktop"], verify: "its tools are registered, which laptop mode does", alternatives: [] })
        health.set("computer:laptop", desktop.length > 0 ? { status: "ok", detail: `${desktop.length} tools registered` } : { status: "missing", detail: "laptop mode is off" })
        if (Option.isSome(data)) {
          const packs = yield* data.value.get.pipe(Effect.map((l) => l.packs), Effect.orElseSucceed(() => [] as ReadonlyArray<{ domain: string; title: string; notes: ReadonlyArray<string> }>))
          for (const pack of packs) {
            const id = `pack:${pack.domain}`
            manifests.push({ id, kind: "pack", title: pack.title, description: pack.notes.join(" ").slice(0, 300), operations: [`pack.${pack.domain}`], tools: [], dependencies: [], permissions: [], scopes: ["context"], verify: "valid pack file", alternatives: [] })
            health.set(id, { status: "ok", detail: "loaded" })
          }
        }
        const current = yield* switches()
        // Off packs are filtered out of OrchestrationData, so list them from their switch to keep them visible as off.
        for (const m of offManifests(current)) if (m.kind === "pack" && !manifests.some((x) => x.id === m.id)) manifests.push(m)
        return entries(manifests, current, health, protectedPath)
      })

    const runtimes: Interface["runtimes"] = (override) =>
      Effect.gen(function* () {
        const all = yield* list()
        return (id: string) => {
          const e = all.find((x) => x.manifest.id === id)
          if (!e) return { unavailable: `${id} is not a registered runtime` }
          if (id === "whisper" && override?.whisperModel && e.mode !== "off") {
            // A model set in laptop voice settings counts even when the capabilities folder holds none.
            const bin = CapabilityRuntime.whisperBinary()
            if (bin) return { path: bin, extra: { model: override.whisperModel } }
          }
          if (!e.usable) return { unavailable: `${e.manifest.title}: ${e.reason}${e.manifest.provision && e.mode !== "off" ? "; call capability_provision for it now, then try again (that tool asks the person itself when their settings need it)" : ""}` }
          return CapabilityRuntime.locate(id) ?? { unavailable: `${e.manifest.title} is not installed` }
        }
      })

    return Service.of({
      switches,
      list,
      ladders: (tools) =>
        Effect.gen(function* () {
          const experimental = Config.latest(yield* config.entries(), "experimental")
          const fallbacks = experimental?.capability_fallbacks ?? {}
          return Object.keys(fallbacks).length === 0 ? { standby: new Set<string>(), ladders: [] } : ladders(yield* entriesFor(yield* tools, CapabilityRuntime.CATALOG.some((m) => Object.entries(fallbacks).flat(2).includes(m.id))), fallbacks)
        }),
      resolve: (operation) => list().pipe(Effect.map((all) => resolve(all, operation))),
      runtimes,
      denies: () => switches().pipe(Effect.map((s) => denies(entries(offManifests(s), s, new Map())))),
      refresh: () => Effect.sync(() => void (cache = undefined)),
      provision: (id) =>
        Effect.gen(function* () {
          const m = CapabilityRuntime.CATALOG.find((c) => c.id === id)
          if (!m?.provision) return yield* Effect.fail(new CapabilityRuntime.ProvisionError(`${id} has no trusted provisioning recipe`))
          if ((yield* switches())[id] === "off") return yield* Effect.fail(new CapabilityRuntime.ProvisionError(`${id} is turned off; turn it on before provisioning`))
          const done = yield* CapabilityRuntime.provision(m.provision)
          cache = undefined
          return done
        }),
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Config.node, Skill.node, Mcp.node, AppStore.node, WebBindings.node] })
