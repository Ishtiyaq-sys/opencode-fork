export * as OrchestrationData from "./data.js"

import { existsSync } from "fs"
import os from "os"
import path from "path"
import { Context, Effect, Layer, Ref, Schema } from "effect"
import { makeGlobalNode, makeLocationNode } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Config } from "../config.js"
import { Flag } from "../flag.js"
import { OrchestrationHome } from "./home.js"
import { OrchestrationPacks } from "./packs.js"
import * as CapabilityRegistry from "./capability-core.js"
import { OrchestrationRegistry } from "./registry.js"
import { OrchestrationSettings } from "./settings.js"
import { OrchestrationRouter } from "./router.js"
import { OrchestrationTasks } from "./tasks.js"

export class DirectoryNotSetError extends Schema.TaggedError<DirectoryNotSetError>()(
  "OrchestrationData.DirectoryNotSetError",
  { message: Schema.String },
) {}

export class ReadError extends Schema.TaggedError<ReadError>()("OrchestrationData.ReadError", {
  path: Schema.String,
  message: Schema.String,
}) {}

export interface Loaded {
  readonly registry: OrchestrationRegistry.Registry
  readonly tasks: OrchestrationTasks.Index
  readonly router: OrchestrationRouter.Router
  /** Domain packs found beside the registry (`H6.4`); empty when there is no `packs/` folder. */
  readonly packs: ReadonlyArray<OrchestrationPacks.Pack>
}

export type LoadError =
  | DirectoryNotSetError
  | ReadError
  | OrchestrationRegistry.FlagDisabledError
  | OrchestrationRegistry.ParseError
  | OrchestrationRegistry.IntegrityError
  | OrchestrationTasks.ParseError

export interface Interface {
  readonly get: Effect.Effect<Loaded, LoadError>
}

/**
 * Directory holding AGENT_REGISTRY.tsv and MAP_occupation_task_dwa.tsv, injected by a Layer (tests). `null` means nothing was
 * injected: only then do the settings and the ambient `OPENCODE_ORCHESTRATION_DIR` decide. An injected value, even
 * `undefined` ("no directory"), is never overridden by the environment.
 */
export const Directory = Context.Reference<string | undefined | null>("@opencode/OrchestrationData/Directory", {
  defaultValue: () => null,
})

export class Service extends Context.Service<Service, Interface>()("@opencode/OrchestrationData") {}

export interface CacheInterface {
  /** Parses the registry and task map of a directory once per process; only successes are kept, so a fix is retried. */
  readonly load: (
    directory: string,
  ) => Effect.Effect<
    Loaded,
    ReadError | OrchestrationRegistry.ParseError | OrchestrationRegistry.IntegrityError | OrchestrationTasks.ParseError
  >
}

export class Cache extends Context.Service<Cache, CacheInterface>()("@opencode/OrchestrationData/Cache") {}

export const cacheLayer = Layer.effect(
  Cache,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const loadedRef = yield* Ref.make<ReadonlyMap<string, Loaded>>(new Map())
    const readText = (filepath: string) =>
      fs
        .readFileString(filepath)
        .pipe(Effect.mapError((error) => new ReadError({ path: filepath, message: error.message })))
    return Cache.of({
      load: (directory) =>
        Effect.gen(function* () {
          const cached = (yield* Ref.get(loadedRef)).get(directory)
          if (cached) return cached
          const registry = yield* OrchestrationRegistry.parse(yield* readText(path.join(directory, REGISTRY_FILENAME)))
          const tasks = yield* OrchestrationTasks.parse(yield* readText(path.join(directory, TASKS_FILENAME)))
          const packs = yield* OrchestrationPacks.load(directory).pipe(
            Effect.provideService(FSUtil.Service, fs),
            Effect.orElseSucceed(() => [] as ReadonlyArray<OrchestrationPacks.Pack>),
          )
          const loaded: Loaded = { registry, tasks, router: OrchestrationRouter.make(registry, tasks), packs }
          // Two first loads may race and both parse; the data is identical, so the later write is harmless.
          yield* Ref.update(loadedRef, (map) => new Map([...map, [directory, loaded]]))
          return loaded
        }),
    })
  }),
)

export const cacheNode = makeGlobalNode({ service: Cache, layer: cacheLayer, deps: [FSUtil.node] })

export const layer: Layer.Layer<Service, never, Cache | Flag.Service | Config.Service> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const cache = yield* Cache
    const flags = yield* Flag.Service
    const config = yield* Config.Service
    const layerDirectory = yield* Directory

    return Service.of({
      get: Effect.gen(function* () {
        const entries = yield* config.entries()
        const configured = OrchestrationSettings.read(entries).directory
        // Read once when the layer was built: `get` runs in the caller's context, which never carries the injected value.
        const directory = (layerDirectory === null ? (configured ?? process.env.OPENCODE_ORCHESTRATION_DIR ?? installed()) : (layerDirectory ?? configured))?.trim()
        if (!directory) {
          return yield* new DirectoryNotSetError({
            message:
              "Run scripts/install-harness.sh again, or set experimental.orchestration.directory or OPENCODE_ORCHESTRATION_DIR to the directory containing AGENT_REGISTRY.tsv and MAP_occupation_task_dwa.tsv",
          })
        }
        if (!(yield* flags.enabled("orchestration"))) {
          return yield* new OrchestrationRegistry.FlagDisabledError({ key: "orchestration" })
        }
        const loaded = yield* cache.load(directory)
        // A pack switched off in the capability registry is never applied to a node.
        const off = CapabilityRegistry.modes(Config.latest(entries, "experimental") as never)
        const packs = loaded.packs.filter((pack) => off[`pack:${pack.domain}`] !== "off")
        return packs.length === loaded.packs.length ? loaded : { ...loaded, packs }
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [cacheNode, Flag.node, Config.node],
})

/** The list `scripts/install-harness.sh` puts in the harness home; a profile without one of its own uses the account's. */
const installed = () =>
  [OrchestrationHome.dir(), path.join(os.homedir(), ".opencode-harness")]
    .map((home) => path.join(home, "agents"))
    .find((directory) => existsSync(path.join(directory, REGISTRY_FILENAME)))

const REGISTRY_FILENAME = "AGENT_REGISTRY.tsv"
const TASKS_FILENAME = "MAP_occupation_task_dwa.tsv"
