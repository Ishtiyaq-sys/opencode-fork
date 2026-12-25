export * as SessionViewState from "./view-state.js"

import { and, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Runtime } from "@opencode/schema/runtime"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import type { SessionSchema } from "../session/schema.js"
import { SessionTable } from "../session/sql.js"
import { SessionViewStateTable } from "./sql.js"

/**
 * `§10`: a session's presentational interface state (open panel, sidebar, selected tab, focus, …), restored when a
 * terminal opens the session. It is kept apart from the session's execution state and never read by the runtime.
 * Several terminals may be attached to one runtime, so writes carry the revision the writer last saw: a stale write is
 * refused and returns the current record, so the writer adopts it rather than overwriting another terminal's choice.
 */

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("SessionViewState.NotFoundError", {
  sessionID: Schema.String,
}) {}

export interface Interface {
  readonly get: (sessionID: SessionSchema.ID) => Effect.Effect<Runtime.ViewStateRecord, NotFoundError>
  readonly put: (sessionID: SessionSchema.ID, update: Runtime.ViewStateUpdate) => Effect.Effect<Runtime.ViewStateWrite, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionViewState") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service

    const read = (sessionID: SessionSchema.ID) =>
      Effect.gen(function* () {
        const session = yield* db.select({ id: SessionTable.id }).from(SessionTable).where(eq(SessionTable.id, sessionID)).get().pipe(Effect.orDie)
        if (!session) return yield* new NotFoundError({ sessionID })
        const row = yield* db.select().from(SessionViewStateTable).where(eq(SessionViewStateTable.session_id, sessionID)).get().pipe(Effect.orDie)
        return { sessionID, state: row?.state ?? {}, revision: row?.revision ?? 0 } satisfies Runtime.ViewStateRecord
      })

    const put: Interface["put"] = (sessionID, update) =>
      Effect.gen(function* () {
        const current = yield* read(sessionID)
        if (current.revision !== update.revision) return { saved: false, record: current }
        const now = yield* Clock.currentTimeMillis
        const next = update.revision + 1
        // Conditional on the revision read above: of two writers that read the same revision, one wins and the other
        // is refused below with the winner's record.
        const written =
          update.revision === 0
            ? yield* db
                .insert(SessionViewStateTable)
                .values({ session_id: sessionID, state: update.state, revision: next, time_created: now, time_updated: now })
                .onConflictDoNothing()
                .returning({ revision: SessionViewStateTable.revision })
                .get()
                .pipe(Effect.orDie)
            : yield* db
                .update(SessionViewStateTable)
                .set({ state: update.state, revision: next, time_updated: now })
                .where(and(eq(SessionViewStateTable.session_id, sessionID), eq(SessionViewStateTable.revision, update.revision)))
                .returning({ revision: SessionViewStateTable.revision })
                .get()
                .pipe(Effect.orDie)
        if (!written) return { saved: false, record: yield* read(sessionID) }
        yield* bus.publish(Runtime.Event.ViewStateChanged, { sessionID, revision: next }).pipe(Effect.ignore)
        return { saved: true, record: { sessionID, state: update.state, revision: next } }
      })

    return Service.of({ get: read, put })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node] })
