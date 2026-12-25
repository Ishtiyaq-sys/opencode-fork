export * as HarnessRollback from "./rollback.js"

import fs from "fs/promises"
import path from "path"
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { migrations } from "../database/migration.gen.js"
import { HarnessVersion } from "../harness-version.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { HarnessVersions } from "./record.js"

export interface Preview {
  readonly id: string
  readonly ok: boolean
  readonly commit?: string
  readonly files?: number
  readonly config: ReadonlyArray<string>
  /** Why this rollback cannot run, when it cannot. */
  readonly problems: ReadonlyArray<string>
}

export interface Applied {
  readonly id: string
  readonly ok: boolean
  readonly commit?: string
  readonly restored?: number
  /** The version record the rollback created; history is never rewritten. */
  readonly recorded?: string
  readonly problems: ReadonlyArray<string>
}

export interface Status {
  /** The newest recorded version, which is what the harness is running. */
  readonly running?: string
  /** The last version marked known good (`V6`), the one a safe boot restores. */
  readonly knownGood?: string
  /** Set when three crashes in a row made the supervisor restore the known-good version; the crash is for the person to read. */
  readonly safeBoot?: { readonly at: number; readonly version: string; readonly exit: number; readonly crash: string }
}

export interface Interface {
  readonly status: () => Effect.Effect<Status>
  /** What a rollback to `id` would use and whether it can run. `factory` means the oldest captured version. Changes nothing. */
  readonly preview: (id: string) => Effect.Effect<Preview>
  /**
   * `V5`: put the version's config and home back and make its code the live slot. The running server keeps the old code
   * until it restarts. Sessions, memory and chain folders are never touched.
   */
  readonly apply: (id: string) => Effect.Effect<Applied>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/HarnessRollback") {}


export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const versions = yield* HarnessVersions.Service
    const home = OrchestrationHome.dir()
    const root = path.join(home, "versions")
    // shortcut: the repository is the one this code runs from; a packaged install has none and cannot roll back code.
    const repo = () => Bun.$`git -C ${import.meta.dir} rev-parse --show-toplevel`.quiet().nothrow().text().then((text) => text.trim())
    // The newest migration this build knows; a version recorded at an older schema cannot read a database migrated past it.
    const schemaVersion = migrations.at(-1)!.id.slice(0, 14)

    const real = (id: string) =>
      id === "factory" ? Effect.promise(() => HarnessVersion.factoryID(root)).pipe(Effect.map((found) => found ?? "hv_0000")) : Effect.succeed(id)

    const service: Interface = {
      status: () =>
        Effect.gen(function* () {
          const running = (yield* versions.history(1))[0]?.id
          const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf8").then((text) => JSON.parse(text) as Record<string, unknown>, () => undefined))
          const good = yield* read(path.join(root, "KNOWN_GOOD"))
          const boot = yield* read(path.join(home, "safe-boot.json"))
          return {
            ...(running === undefined ? {} : { running }),
            ...(typeof good?.id === "string" ? { knownGood: good.id } : {}),
            ...(boot ? { safeBoot: { at: Number(boot.at), version: String(boot.version), exit: Number(boot.exit), crash: String(boot.crash) } } : {}),
          }
        }),
      preview: (requested) =>
        Effect.gen(function* () {
          const id = yield* real(requested)
          // A version /evolve released lives in the release inventory, with its own compatibility checks.
          const entry = (yield* versions.history(500)).find((item) => item.id === id)
          if (entry?.made_by === "/evolve" && entry.snapshot?.startsWith("rel_"))
            return { id, ok: false, config: [], problems: [`${id} is the /evolve release ${entry.snapshot}: roll back to it from /evolve history (Evolution Studio, 9), which checks it can read today's data`] }
          const verified = yield* Effect.promise(async () => HarnessVersion.verify(root, id, await repo()))
          if (!verified.ok) return { id, ok: false, config: [], problems: verified.problems }
          const state = yield* Effect.promise(async () => JSON.parse(await fs.readFile(path.join(root, id, "state.json"), "utf8")) as HarnessVersion.State)
          const blocked =
            state.schemaVersion < schemaVersion
              ? [`the database is at schema ${schemaVersion}, newer than ${id} (${state.schemaVersion}); that code cannot read it`]
              : []
          return {
            id,
            ok: blocked.length === 0,
            commit: verified.manifest.commit,
            files: Object.keys(verified.manifest.files).length,
            config: Object.values(verified.manifest.config),
            problems: blocked,
          }
        }),
      apply: (requested) =>
        Effect.gen(function* () {
          const id = yield* real(requested)
          const result = yield* Effect.promise(async () =>
            HarnessVersion.rollback({
              id,
              root,
              repo: await repo(),
              home,
              schemaVersion,
              activate: async ({ ref }) => {
                const code = await Bun.spawn(["bun", path.join(home, "revive.ts"), "activate", await repo(), ref, `rollback to ${id}`], {
                  env: { ...process.env, OPENCODE_HARNESS_HOME: home },
                  stdout: "ignore",
                  stderr: "ignore",
                }).exited
                if (code !== 0) throw new Error(`revive.ts activate exited ${code}`)
              },
            }),
          )
          if (!result.ok) return { id, ok: false, problems: result.problems }
          const recorded = yield* versions.record({
            kind: "rollback",
            what: `Rolled back to ${id}`,
            why: "rollback",
            madeBy: "you",
            snapshot: id,
          })
          return { id, ok: true, commit: result.commit, restored: result.restored, recorded: recorded.id, problems: [] }
        }),
    }
    return Service.of(service)
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [HarnessVersions.node] })
