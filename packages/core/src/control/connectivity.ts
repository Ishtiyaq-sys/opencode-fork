export * as ControlConnectivity from "./connectivity.js"

import fs from "node:fs/promises"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import net from "node:net"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { Context, Effect, Layer, Option, Ref, Schema } from "effect"
import { parse } from "jsonc-parser"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Control } from "@opencode/schema/control"
import { Bus } from "../bus.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { ControlAudit } from "./audit.js"

/**
 * Offline mode (`§9.7`). The harness finds out, rather than assumes, whether the network answers and whether a local
 * Ollama does, and says plainly what cannot work right now. The person can also choose to work offline. Network work
 * asked for while offline is kept as deferred work and never replayed by itself: once back online each item is marked
 * ready and waits for the person to confirm or drop it, because what made sense an hour ago may not now.
 */

const stateFile = (home = OrchestrationHome.dir()) => path.join(home, "control", "connectivity.json")

const readStored = (
  home?: string,
): { readonly offlineMode: boolean; readonly deferred: ReadonlyArray<Control.DeferredWork> } => {
  const text = (() => {
    // A missing or unreadable file means online, nothing deferred.
    try {
      return readFileSync(stateFile(home), "utf8")
    } catch {
      return undefined
    }
  })()
  const parsed = (() => {
    if (!text)
      return {} as Partial<{ readonly offlineMode: boolean; readonly deferred: ReadonlyArray<Control.DeferredWork> }>
    try {
      return JSON.parse(text) as Partial<{
        readonly offlineMode: boolean
        readonly deferred: ReadonlyArray<Control.DeferredWork>
      }>
    } catch {
      return {}
    }
  })()
  return { offlineMode: parsed.offlineMode === true, deferred: Array.isArray(parsed.deferred) ? parsed.deferred : [] }
}

/** Whether the person chose to work offline: a synchronous read, for tools that run outside this service's context. */
export const offlineMode = (home?: string) => readStored(home).offlineMode

const LOCAL_RUNTIMES = new Set(["ollama", "lmstudio", "vllm"])

/**
 * Whether a model surely runs on this machine. A loopback address alone does not show that: a gateway there passes
 * requests on to the cloud, and so does Ollama for its `cloud` models.
 */
export const localModel = (input: { readonly providerID: string; readonly modelID: string; readonly baseURL: unknown }) => {
  const url = typeof input.baseURL === "string" ? URL.parse(input.baseURL) : undefined
  return (
    LOCAL_RUNTIMES.has(input.providerID) && !!url && LOOPBACK.has(url.hostname) && !/[:-]cloud$/.test(input.modelID)
  )
}

/** Keeps network work asked for in offline mode, for the person to confirm once back online. Never runs it. */
export const deferNow = (
  input: { readonly kind: string; readonly label: string },
  home?: string,
): Control.DeferredWork => {
  const stored = readStored(home)
  const item: Control.DeferredWork = {
    id: `dfr_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
    kind: input.kind,
    label: input.label.slice(0, 300),
    createdAt: Date.now(),
    status: "waiting",
  }
  mkdirSync(path.dirname(stateFile(home)), { recursive: true, mode: 0o700 })
  const temporary = `${stateFile(home)}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ ...stored, deferred: [...stored.deferred.slice(-199), item] }), {
    mode: 0o600,
  })
  renameSync(temporary, stateFile(home))
  return item
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("ControlConnectivity.NotFoundError", {
  id: Schema.String,
}) {}

export interface Interface {
  readonly status: Effect.Effect<Control.Connectivity>
  /** Probes the network and Ollama now, records a change, and returns the result. */
  readonly check: Effect.Effect<Control.Connectivity>
  readonly setOffline: (offline: boolean) => Effect.Effect<Control.Connectivity>
  /** Whether network work may run now (online and not in offline mode). */
  readonly allowed: Effect.Effect<boolean>
  /** Keeps network work for later; returns its id. */
  readonly defer: (input: { readonly kind: string; readonly label: string }) => Effect.Effect<Control.DeferredWork>
  readonly decide: (input: Control.DeferredDecision) => Effect.Effect<Control.DeferredWork, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlConnectivity") {}

export interface Probe {
  /** Whether the network answers (any HTTP answer counts; a refusal or timeout does not). */
  readonly network: () => Promise<boolean>
  /** The models a local Ollama lists, or undefined when it does not answer. */
  readonly ollama: () => Promise<ReadonlyArray<string> | undefined>
  readonly ollamaURL: string
  /** The proxy web requests go through (host and port only), if one is configured. */
  readonly proxy?: () => string | undefined
  /** Configured providers on this computer, other than that Ollama, that answer. */
  readonly local?: () => Promise<ReadonlyArray<string>>
}

/** Providers in the global config whose `baseURL` is on this computer, as `[name, url]`. */
export const configuredLocal = async (directory = Global.Path.config) => {
  const found = new Map<string, string>()
  for (const name of ["config.json", "opencode.json", "opencode.jsonc"]) {
    const text = await fs.readFile(path.join(directory, name), "utf8").catch(() => undefined)
    const config = text ? (parse(text) as { readonly provider?: Record<string, { readonly options?: { readonly baseURL?: unknown } }> } | undefined) : undefined
    for (const [id, provider] of Object.entries(config?.provider ?? {})) {
      const value = provider?.options?.baseURL
      const url = typeof value === "string" ? URL.parse(value) : undefined
      if (url && LOOPBACK.has(url.hostname)) found.set(id, url.href)
    }
  }
  return [...found]
}

export const ollamaURL = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  env.OLLAMA_HOST
    ? `http://${env.OLLAMA_HOST.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
    : "http://127.0.0.1:11434"

const timed = (url: string, init: RequestInit = {}, ms = 4000) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(ms) })

type Env = Record<string, string | undefined>
const PROXIES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]
const CERTIFICATES = ["SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "GIT_SSL_CAINFO", "PIP_CERT", "AWS_CA_BUNDLE"]
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"])

const proxyURL = (value: string | undefined) => (value ? (URL.parse(value) ?? undefined) : undefined)

const refuses = (url: URL) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect({ host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80) })
    const settle = (refused: boolean) => {
      socket.destroy()
      resolve(refused)
    }
    socket.setTimeout(1000, () => settle(false))
    socket.once("connect", () => settle(false))
    socket.once("error", (error: NodeJS.ErrnoException) => settle(error.code === "ECONNREFUSED"))
  })

/**
 * The background server outlives the tool that started it, and with it that tool's temporary proxy. Removes local
 * proxies from `env` only when a certificate file set beside them is gone and every one of them refuses connections:
 * a proxy the person runs on purpose is never bypassed, even while it is stopped.
 */
export const dropDeadProxy = async (env: Env = process.env) => {
  const missing = CERTIFICATES.filter((name) => env[name] && !existsSync(env[name]))
  const local = PROXIES.flatMap((name) => {
    const url = proxyURL(env[name])
    return url && LOOPBACK.has(url.hostname) ? [{ name, url }] : []
  })
  if (missing.length === 0 || local.length === 0) return false
  if (!(await Promise.all(local.map((item) => refuses(item.url)))).every(Boolean)) return false
  for (const name of [...missing, ...local.map((item) => item.name)]) delete env[name]
  return true
}

export const liveProbe = (env: Env = process.env): Probe => {
  const ollama = ollamaURL(env)
  const target = env.OPENCODE_CONNECTIVITY_URL ?? "https://models.dev/api.json"
  return {
    ollamaURL: ollama,
    proxy: () => proxyURL(env.HTTPS_PROXY ?? env.https_proxy)?.host,
    network: async () => {
      const answers = () =>
        timed(target, { method: "HEAD" }).then(
          () => true,
          () => false,
        )
      return (await answers()) || ((await dropDeadProxy(env)) && (await answers()))
    },
    // Any HTTP answer counts: the server runs. Whether it runs its models itself or passes them on is not visible here.
    local: async () => {
      const others = (await configuredLocal()).filter(([, url]) => URL.parse(url)?.origin !== URL.parse(ollama)?.origin)
      const answering = await Promise.all(
        others.map(([id, url]) =>
          timed(url, {}, 2000).then(
            () => id,
            () => undefined,
          ),
        ),
      )
      return answering.filter((id) => id !== undefined)
    },
    ollama: () =>
      timed(`${ollama}/api/tags`, {}, 2000).then(
        async (response) =>
          response.ok
            ? (
                ((await response.json()) as { readonly models?: ReadonlyArray<{ readonly name?: string }> }).models ??
                []
              )
                .map((item) => String(item.name ?? ""))
                .filter(Boolean)
            : undefined,
        () => undefined,
      ),
  }
}

/** How the blocker begins when nothing on this computer can answer. */
export const NO_MODEL = "no model can answer"

/** What cannot work right now, in plain words. */
export const blockers = (input: {
  readonly online: boolean
  readonly offlineMode: boolean
  readonly ollama: boolean
  readonly models: number
  readonly proxy?: string
  /** Configured providers on this computer that answer. */
  readonly local?: ReadonlyArray<string>
}) => {
  const offline = !input.online || input.offlineMode
  if (!offline) return []
  const why = input.offlineMode
    ? "you chose to work offline"
    : input.proxy
      ? `the network does not answer through the configured proxy ${input.proxy}`
      : "the network does not answer"
  return [
    `cloud models, web search, web fetch, remote MCP servers and connector sync wait: ${why}`,
    ...(input.ollama && input.models > 0 ? [`local Ollama models still work (${input.models} available)`] : []),
    ...(input.local?.length
      ? [`${input.local.join(", ")} on this computer still answers; it works offline if it runs its models itself`]
      : []),
    ...(input.ollama && input.models > 0
      ? []
      : input.ollama
        ? ["Ollama answers but lists no model: pull one (ollama pull <model>) to keep working"]
        : input.local?.length
          ? []
          : [`${NO_MODEL}: start Ollama with a pulled model, or reconnect`]),
  ]
}

interface Stored {
  readonly offlineMode: boolean
  readonly deferred: ReadonlyArray<Control.DeferredWork>
}

export const makeLayer = (options: { readonly probe?: Probe; readonly home?: () => string } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const audit = yield* Effect.serviceOption(ControlAudit.Service)
      const probe = options.probe ?? liveProbe()
      const home = options.home ?? OrchestrationHome.dir
      const file = () => path.join(home(), "control", "connectivity.json")
      const load = Effect.promise(async (): Promise<Stored> => {
        const text = await fs.readFile(file(), "utf8").catch(() => undefined)
        const parsed = text
          ? await Promise.resolve()
              .then(() => JSON.parse(text) as Partial<Stored>)
              .catch(() => ({}) as Partial<Stored>)
          : {}
        return {
          offlineMode: parsed.offlineMode === true,
          deferred: Array.isArray(parsed.deferred) ? parsed.deferred : [],
        }
      })
      const store = (value: Stored) =>
        Effect.promise(async () => {
          await fs.mkdir(path.dirname(file()), { recursive: true, mode: 0o700 })
          await fs.writeFile(`${file()}.tmp`, JSON.stringify(value), { mode: 0o600 })
          await fs.rename(`${file()}.tmp`, file())
        })
      const state = yield* Ref.make<Control.Connectivity>({
        online: true,
        offlineMode: false,
        ollama: { reachable: false, models: [], url: probe.ollamaURL },
        checkedAt: 0,
        blockers: [],
        deferred: [],
      })
      const record = (action: string, detail: string) =>
        Option.isSome(audit) ? audit.value.append(action, detail).pipe(Effect.ignoreCause) : Effect.void

      const check = Effect.gen(function* () {
        const saved = yield* load
        const proxy = probe.proxy?.()
        // In offline mode the network is not probed at all: the person asked for no network traffic.
        const [online, models, local] = yield* Effect.promise(() =>
          Promise.all([
            saved.offlineMode ? Promise.resolve(false) : probe.network(),
            probe.ollama(),
            probe.local?.() ?? Promise.resolve([]),
          ]),
        )
        if (proxy && !probe.proxy?.())
          yield* Effect.logWarning("dropped a proxy left behind by the tool that started this server", { proxy })
        const before = yield* Ref.get(state)
        // Back online: deferred work becomes ready to confirm, never runs by itself.
        const offline = !online || saved.offlineMode
        const deferred = offline
          ? saved.deferred
          : saved.deferred.map((item) => (item.status === "waiting" ? { ...item, status: "ready" as const } : item))
        if (deferred.some((item, index) => item !== saved.deferred[index])) yield* store({ ...saved, deferred })
        const next: Control.Connectivity = {
          online,
          offlineMode: saved.offlineMode,
          ollama: { reachable: models !== undefined, models: [...(models ?? [])], url: probe.ollamaURL },
          checkedAt: Date.now(),
          blockers: blockers({
            online,
            offlineMode: saved.offlineMode,
            ollama: models !== undefined,
            models: models?.length ?? 0,
            proxy: probe.proxy?.(),
            local,
          }),
          deferred: deferred.filter((item) => item.status === "waiting" || item.status === "ready"),
        }
        yield* Ref.set(state, next)
        const changed =
          before.checkedAt === 0 ||
          before.online !== next.online ||
          before.offlineMode !== next.offlineMode ||
          before.ollama.reachable !== next.ollama.reachable
        if (changed) {
          yield* bus
            .publish(Control.Event.ConnectivityChanged, {
              online: next.online,
              offlineMode: next.offlineMode,
              ollama: next.ollama.reachable,
            })
            .pipe(Effect.ignore)
          if (before.checkedAt !== 0)
            yield* record(
              "connectivity.changed",
              `${next.online ? "online" : "offline"}${next.offlineMode ? " (offline mode)" : ""}; Ollama ${next.ollama.reachable ? "answers" : "does not answer"}`,
            )
        }
        return next
      })

      const setOffline = (offline: boolean) =>
        Effect.gen(function* () {
          const saved = yield* load
          yield* store({ ...saved, offlineMode: offline })
          yield* record("connectivity.mode", offline ? "offline mode on" : "offline mode off")
          return yield* check
        })

      const allowed = Effect.gen(function* () {
        const current = yield* Ref.get(state)
        const saved = yield* load
        return !saved.offlineMode && (current.checkedAt === 0 || current.online)
      })

      const defer = (input: { readonly kind: string; readonly label: string }) =>
        Effect.gen(function* () {
          const saved = yield* load
          const item: Control.DeferredWork = {
            id: `dfr_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
            kind: input.kind,
            label: input.label.slice(0, 300),
            createdAt: Date.now(),
            status: "waiting",
          }
          yield* store({ ...saved, deferred: [...saved.deferred.slice(-199), item] })
          yield* Ref.update(state, (current) => ({ ...current, deferred: [...current.deferred, item] }))
          return item
        })

      const decide = (input: Control.DeferredDecision) =>
        Effect.gen(function* () {
          const saved = yield* load
          const item = saved.deferred.find((entry) => entry.id === input.id)
          if (!item) return yield* new NotFoundError({ id: input.id })
          const decided: Control.DeferredWork = {
            ...item,
            status: input.decision === "confirm" ? "confirmed" : "dropped",
          }
          yield* store({ ...saved, deferred: saved.deferred.map((entry) => (entry.id === input.id ? decided : entry)) })
          yield* Ref.update(state, (current) => ({
            ...current,
            deferred: current.deferred.filter((entry) => entry.id !== input.id),
          }))
          yield* record("deferred.decided", `${item.kind}: ${item.label} (${decided.status})`)
          return decided
        })

      return Service.of({
        status: Effect.gen(function* () {
          const current = yield* Ref.get(state)
          return current.checkedAt === 0 ? yield* check : current
        }),
        check,
        setOffline,
        allowed,
        defer,
        decide,
      })
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({ service: Service, layer, deps: [Bus.node, ControlAudit.node] })
