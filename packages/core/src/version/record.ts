export * as HarnessVersions from "./record.js"

import { desc, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Semaphore } from "effect"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { SessionID } from "@opencode/schema/session-id"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { IdentityStamp } from "../identity-stamp.js"
import { HarnessVersionTable } from "./sql.js"

export type Entry = typeof HarnessVersionTable.$inferSelect
export type Kind = Entry["kind"]

export interface Interface {
  /** Give a change the next version id, link it to the one before, and publish it. Concurrent records get distinct, ordered ids. */
  readonly record: (input: {
    readonly sessionID?: string
    readonly kind: Kind
    readonly what: string
    readonly why: string
    readonly madeBy: string
    readonly snapshot?: string
    readonly status?: Entry["status"]
    readonly scoreBefore?: number
    readonly scoreAfter?: number
  }) => Effect.Effect<Entry>
  /** `V3`: records `hv_0000`, the state a factory rollback returns to, at the commit the owner picked. Does nothing when a version already exists. */
  readonly baseline: (commit: string, madeBy: string) => Effect.Effect<Entry | undefined>
  readonly setStatus: (id: string, status: Entry["status"], scoreAfter?: number) => Effect.Effect<boolean>
  /** Newest first. */
  readonly history: (limit: number) => Effect.Effect<ReadonlyArray<Entry>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/HarnessVersions") {}

export const id = (number: number) => `hv_${String(number).padStart(4, "0")}`

/** The text of `UPGRADE_HISTORY.md`, generated from the records, oldest first. It is a view; nothing edits it. */
export const markdown = (entries: ReadonlyArray<Entry>) =>
  [
    "# Harness upgrade history",
    "",
    "Generated from the version records. Do not edit.",
    "",
    "| Version | Parent | Kind | What | Why | By | Status | Score |",
    "|---|---|---|---|---|---|---|---|",
    ...entries
      .toSorted((a, b) => a.id.localeCompare(b.id))
      .map((entry) =>
        [
          entry.id,
          entry.parent ?? "",
          entry.kind,
          entry.what,
          entry.why,
          entry.made_by,
          entry.status.replace("_", " "),
          entry.score_before === null && entry.score_after === null ? "" : `${entry.score_before ?? "?"} → ${entry.score_after ?? "?"}`,
        ]
          .map((cell) => String(cell).replaceAll("|", "\\|").replaceAll("\n", " "))
          .join(" | ")
          .replace(/^/, "| ")
          .replace(/$/, " |"),
      ),
    "",
  ].join("\n")

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const stamp = yield* IdentityStamp.Service
    // One writer at a time, so two changes at once cannot take the same number.
    const lock = yield* Semaphore.make(1)
    const service: Interface = {
      baseline: (commit, madeBy) =>
        Effect.gen(function* () {
          if ((yield* service.history(1)).length > 0) return undefined
          return yield* service.record({
            kind: "code",
            what: `Factory baseline at ${commit}`,
            why: "hv_0000: the state /rollback factory returns to",
            madeBy,
            snapshot: commit,
          })
        }),
      record: (input) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const latest = (yield* db.select().from(HarnessVersionTable).orderBy(desc(HarnessVersionTable.id)).limit(1).pipe(Effect.orDie))[0]
            const row = {
              id: id(latest ? Number(latest.id.slice(3)) + 1 : 0),
              parent: latest?.id ?? null,
              kind: input.kind,
              what: input.what,
              why: input.why,
              made_by: input.madeBy,
              snapshot: input.snapshot ?? null,
              score_before: input.scoreBefore ?? null,
              score_after: input.scoreAfter ?? null,
              status: input.status ?? "kept",
              time_created: yield* Clock.currentTimeMillis,
            } satisfies Entry
            yield* db.insert(HarnessVersionTable).values(row).run().pipe(Effect.orDie)
            yield* bus.publish(HarnessEvent.VersionRecorded, {
              person: yield* stamp.person(),
              ...(input.sessionID === undefined ? {} : { sessionID: SessionID.make(input.sessionID) }),
              versionID: row.id,
              ...(row.parent === null ? {} : { parent: row.parent }),
              kind: row.kind,
              summary: row.what,
            })
            return row
          }),
        ),
      setStatus: (versionID, status, scoreAfter) =>
        db
          .update(HarnessVersionTable)
          .set({ status, ...(scoreAfter === undefined ? {} : { score_after: scoreAfter }) })
          .where(eq(HarnessVersionTable.id, versionID))
          .returning({ id: HarnessVersionTable.id })
          .pipe(Effect.orDie, Effect.map((rows) => rows.length > 0)),
      history: (limit) => db.select().from(HarnessVersionTable).orderBy(desc(HarnessVersionTable.id)).limit(limit).pipe(Effect.orDie),
    }
    return Service.of(service)
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node, IdentityStamp.node] })
