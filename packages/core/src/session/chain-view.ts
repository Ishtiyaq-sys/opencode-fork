export * as SessionChainView from "./chain-view.js"

import { asc, eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Database } from "../database/database.js"
import { Session } from "../session.js"
import { SessionExecution } from "./execution.js"
import { SessionTable } from "./sql.js"

/**
 * `X20`: a chain is every session that shares a `chain_id`: its rollover parts and the subagents they started. These are the
 * operations that apply to all of them at once instead of one session at a time.
 */
export interface Member {
  readonly sessionID: Session.ID
  readonly parentID?: Session.ID
  /** 1 for the first part; a subagent has the part of the session that started it. */
  readonly part: number
  readonly title: string
  readonly directory: string
}

export interface Interface {
  /** The session's chain, parts first. A session with no chain id (made before chains) is a chain of one. */
  readonly members: (sessionID: Session.ID) => Effect.Effect<ReadonlyArray<Member>, Session.NotFoundError>
  /** Interrupts every member this process is running. Idle members are a no-op, so the count is only those that were running. */
  readonly interrupt: (
    sessionID: Session.ID,
  ) => Effect.Effect<{ readonly members: number; readonly interrupted: number }, Session.NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionChainView") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const execution = yield* SessionExecution.Service
    const sessions = yield* Session.Service

    const members: Interface["members"] = Effect.fn("SessionChainView.members")(function* (sessionID) {
      yield* sessions.get(sessionID)
      const row = yield* db
        .select({ chain: SessionTable.chain_id, title: SessionTable.title, directory: SessionTable.directory })
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (!row?.chain) return [{ sessionID, part: 1, title: row?.title ?? "", directory: row?.directory ?? "" }]
      const rows = yield* db
        .select({
          id: SessionTable.id,
          parent: SessionTable.parent_id,
          part: SessionTable.chain_part,
          title: SessionTable.title,
          directory: SessionTable.directory,
        })
        .from(SessionTable)
        .where(eq(SessionTable.chain_id, row.chain))
        .orderBy(asc(SessionTable.chain_part), asc(SessionTable.time_created))
        .all()
        .pipe(Effect.orDie)
      return rows.map((item) => ({
        sessionID: item.id,
        ...(item.parent ? { parentID: item.parent } : {}),
        part: item.part,
        title: item.title ?? "",
        directory: item.directory,
      }))
    })

    return Service.of({
      members,
      interrupt: Effect.fn("SessionChainView.interrupt")(function* (sessionID) {
        const all = yield* members(sessionID)
        const results = yield* Effect.forEach(all, (member) => execution.interrupt(member.sessionID), {
          concurrency: "unbounded",
        })
        return { members: all.length, interrupted: results.filter(Boolean).length }
      }),
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, SessionExecution.node, Session.node],
})
