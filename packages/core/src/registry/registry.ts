export * as Registry from "./registry.js"

import { eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Database } from "../database/database.js"
import { ExtensionManifest } from "../extension-manifest.js"
import { SkillPool } from "../skill-pool/pool.js"
import { RegistryHoldTable, SkillClashTable } from "./sql.js"

/** One extension of any kind, as the owner sees it (`X2`). */
export interface Row {
  readonly kind: ExtensionManifest.Kind
  readonly name: string
  /** A skill's content hash, or an MCP server's or plugin's pinned definition hash. */
  readonly hash?: string
  readonly state: "active" | "library" | "disabled" | "draft" | "admitted" | "pinned"
}

/** Something that waits for the owner before it can load or land. */
export interface CardItem {
  readonly type: "draft" | "held-update"
  readonly name: string
  readonly detail: string
  /** What to do about it. */
  readonly action: string
}

export interface Interface {
  /** Skills from the pool, plus the MCP servers and plugins the manifest admits, in one list. */
  readonly rows: () => Effect.Effect<ReadonlyArray<Row>>
  /** Drafts and held skill updates: the things `/admit` has to show. Empty when nothing waits. */
  readonly card: () => Effect.Effect<ReadonlyArray<CardItem>>
  /** Remember an update that was held, so it is still there after a restart. */
  readonly hold: (repo: string, reasons: ReadonlyArray<string>) => Effect.Effect<void>
  readonly release: (repo: string) => Effect.Effect<void>
  /** Every stored clash verdict, by pair key (`P5`). */
  readonly verdicts: () => Effect.Effect<ReadonlyArray<{ readonly key: string; readonly clashes: ReadonlyArray<unknown> }>>
  readonly saveVerdict: (key: string, clashes: ReadonlyArray<unknown>) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Registry") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const pool = yield* SkillPool.Service

    const rows: Interface["rows"] = () =>
      Effect.gen(function* () {
        const manifest = ExtensionManifest.current()
        const skills = (yield* pool.list()).map((entry): Row => ({ kind: "skill", name: entry.name, hash: entry.hash, state: entry.state }))
        const others = (["mcp", "plugin"] as const).flatMap((kind) =>
          manifest[kind].map((name): Row => {
            const pin = manifest.pins?.[ExtensionManifest.pinKey(kind, name)]
            return { kind, name, ...(pin ? { hash: pin.sha256 } : {}), state: pin ? "pinned" : "admitted" }
          }),
        )
        return [...skills, ...others]
      })

    const holds = () => db.select().from(RegistryHoldTable).pipe(Effect.orDie)

    return Service.of({
      rows,
      card: () =>
        Effect.gen(function* () {
          const drafts = (yield* pool.list("draft")).map(
            (entry): CardItem => ({
              type: "draft",
              name: `${entry.name}@${entry.hash.slice(0, 12)}`,
              detail: `arrived from ${entry.source} and has not been reviewed`,
              action: `review it, then make it active`,
            }),
          )
          const held = (yield* holds()).map(
            (hold): CardItem => ({
              type: "held-update",
              name: hold.repo,
              detail: `update not pulled: ${hold.reasons.join("; ")}`,
              action: `read the change, then admit the update`,
            }),
          )
          return [...drafts, ...held]
        }),
      hold: (repo, reasons) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            db
              .insert(RegistryHoldTable)
              .values({ repo, reasons, time_created: now })
              .onConflictDoUpdate({ target: RegistryHoldTable.repo, set: { reasons } })
              .run(),
          ),
          Effect.orDie,
          Effect.asVoid,
        ),
      verdicts: () => db.select().from(SkillClashTable).pipe(Effect.orDie),
      saveVerdict: (key, clashes) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            db
              .insert(SkillClashTable)
              .values({ key, clashes, time_created: now })
              .onConflictDoUpdate({ target: SkillClashTable.key, set: { clashes } })
              .run(),
          ),
          Effect.orDie,
          Effect.asVoid,
        ),
      release: (repo) => db.delete(RegistryHoldTable).where(eq(RegistryHoldTable.repo, repo)).run().pipe(Effect.orDie, Effect.asVoid),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, SkillPool.node] })
