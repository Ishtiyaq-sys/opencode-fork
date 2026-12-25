import { ArchiveBundle } from "@opencode/core/archive-bundle"
import { MemoryStore } from "@opencode/core/memory/store"
import { LaptopMacro } from "@opencode/core/orchestration/laptop/macro"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const MemoryHandler = HttpApiBuilder.group(Api, "server.memory", (handlers) =>
  Effect.gen(function* () {
    const store = yield* MemoryStore.Service
    return handlers
      .handle("memory.list", (ctx) =>
        store.list(ctx.query.scope).pipe(
          Effect.map((rows) => ({
            data: rows.filter((row) => row.scope !== "store").map((row) => ({ scope: row.scope, key: row.key, value: row.value, source: row.source, timeUpdated: row.time_updated })),
          })),
        ),
      )
      .handle("memory.import", (ctx) =>
        store.importLegacy({ laptop: LaptopMacro.home(), ...(ctx.payload.repo ? { repo: ctx.payload.repo } : {}) }).pipe(Effect.map((added) => ({ added }))),
      )
  }),
)

export const SetupHandler = HttpApiBuilder.group(Api, "server.setup", (handlers) =>
  Effect.gen(function* () {
    const store = yield* MemoryStore.Service
    const pool = yield* SkillPool.Service
    const global = yield* Global.Service
    return handlers
      .handle("setup.export", () =>
        Effect.gen(function* () {
          const config = yield* Effect.promise(() => ArchiveBundle.readConfig(global.config))
          const skills = (yield* pool.list("active")).map((row) => ({ name: row.name, sha256: row.hash, ...(row.source.startsWith("http") ? { sourceUrl: row.source } : {}) }))
          const memoryNotes = (yield* store.list()).filter((row) => row.scope !== "store").map((row) => ({ key: row.key, scope: row.scope, content: row.value }))
          return ArchiveBundle.exportBundle({ config, skills, recipes: [], memoryNotes })
        }),
      )
      .handle("setup.import", (ctx) =>
        Effect.gen(function* () {
          const plan = ArchiveBundle.planImportBundle(JSON.stringify(ctx.payload))
          const memoryAdded = yield* store.add(plan.memoryNotes.map((note) => ({ scope: note.scope, key: note.key, value: note.content, source: "import" })))
          const held = new Set((yield* pool.list()).map((row) => `${row.name}:${row.hash}`))
          return {
            memoryAdded,
            skillsToScan: plan.skillsToScan.map((skill) => ({ name: skill.name, sha256: skill.sha256, ...(skill.sourceUrl ? { sourceUrl: skill.sourceUrl } : {}), installed: held.has(`${skill.name}:${skill.sha256}`) })),
            config: plan.config,
          }
        }),
      )
  }),
)
