export * as PolicyLog from "./log.js"

import { desc, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer } from "effect"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { SessionID } from "@opencode/schema/session-id"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { IdentityStamp } from "../identity-stamp.js"
import { PolicyDecisionTable } from "./sql.js"

export type Entry = typeof PolicyDecisionTable.$inferSelect

export interface Interface {
  /** Record one decision and publish it. Every action gets exactly one, with the reason it was made (rule 3). */
  readonly record: (input: {
    readonly sessionID: string
    readonly action: string
    readonly resources: ReadonlyArray<string>
    readonly decision: Entry["decision"]
    readonly stage: Entry["stage"]
    readonly reason: string
  }) => Effect.Effect<void>
  readonly forSession: (sessionID: string, limit: number) => Effect.Effect<ReadonlyArray<Entry>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/PolicyLog") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const stamp = yield* IdentityStamp.Service
    return Service.of({
      record: (input) =>
        Effect.gen(function* () {
          const identity = yield* stamp.of(SessionID.make(input.sessionID))
          yield* db
            .insert(PolicyDecisionTable)
            .values({
              id: crypto.randomUUID(),
              session_id: input.sessionID,
              chain: identity.chain,
              action: input.action,
              resources: input.resources,
              decision: input.decision,
              stage: input.stage,
              reason: input.reason,
              time_created: yield* Clock.currentTimeMillis,
            })
            .run()
            .pipe(Effect.orDie)
          yield* bus.publish(HarnessEvent.ActionDecided, {
            identity,
            action: input.action,
            resource: input.resources.join(", "),
            decision: input.decision,
            reason: input.reason,
          })
        }),
      forSession: (sessionID, limit) =>
        db
          .select()
          .from(PolicyDecisionTable)
          .where(eq(PolicyDecisionTable.session_id, sessionID))
          .orderBy(desc(PolicyDecisionTable.time_created))
          .limit(limit)
          .pipe(Effect.orDie),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node, IdentityStamp.node] })
