export * as SessionClause from "./clause.js"

import { asc, eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { SessionEvent } from "./event.js"
import type { SessionSchema } from "./schema.js"
import { SessionClauseTable } from "./sql.js"

export type Status = SessionEvent.Clause.Status

export type Info = {
  readonly id: string
  readonly text: string
  readonly status: Status
  readonly evidence?: string
}

/** A clause cannot be marked satisfied without the handle that shows it (`I12`). */
export class EvidenceRequired extends Error {
  readonly _tag = "SessionClause.EvidenceRequired"
}
export class NotFound extends Error {
  readonly _tag = "SessionClause.NotFound"
}

export interface Interface {
  /** Adds clauses (ids `c1`, `c2`, ... continuing from the last). Declaring the same text twice returns the existing one. */
  readonly declare: (sessionID: SessionSchema.ID, texts: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<Info>>
  readonly mark: (
    sessionID: SessionSchema.ID,
    clauseID: string,
    status: Status,
    evidence?: string,
  ) => Effect.Effect<Info, EvidenceRequired | NotFound>
  readonly list: (sessionID: SessionSchema.ID) => Effect.Effect<ReadonlyArray<Info>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionClause") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service

    const list: Interface["list"] = (sessionID) =>
      db
        .select()
        .from(SessionClauseTable)
        .where(eq(SessionClauseTable.session_id, sessionID))
        .orderBy(asc(SessionClauseTable.seq))
        .all()
        .pipe(
          Effect.orDie,
          Effect.map((rows) =>
            rows.map((row) => ({
              id: row.id,
              text: row.text,
              status: row.status,
              ...(row.evidence === null ? {} : { evidence: row.evidence }),
            })),
          ),
        )

    const declare: Interface["declare"] = Effect.fn("SessionClause.declare")(function* (sessionID, texts) {
      const existing = yield* list(sessionID)
      const known = new Map(existing.map((clause) => [clause.text, clause]))
      let next = existing.length
      const added: Info[] = []
      for (const text of texts.map((item) => item.trim()).filter((item) => item !== "")) {
        if (known.has(text)) continue
        const clauseID = `c${++next}`
        yield* bus.publish(SessionEvent.Clause.Updated, { sessionID, clauseID, text, status: "open" })
        known.set(text, { id: clauseID, text, status: "open" })
        added.push({ id: clauseID, text, status: "open" })
      }
      return added
    })

    const mark: Interface["mark"] = Effect.fn("SessionClause.mark")(function* (sessionID, clauseID, status, evidence) {
      const clause = (yield* list(sessionID)).find((item) => item.id === clauseID)
      if (!clause) return yield* Effect.fail(new NotFound(`No clause ${clauseID}`))
      if (status === "satisfied" && (evidence === undefined || evidence.trim() === ""))
        return yield* Effect.fail(new EvidenceRequired(`Clause ${clauseID} needs evidence to be satisfied`))
      yield* bus.publish(SessionEvent.Clause.Updated, { sessionID, clauseID, status, ...(evidence ? { evidence } : {}) })
      return { ...clause, status, ...(evidence ? { evidence } : {}) }
    })

    return Service.of({ declare, mark, list })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node] })

/** What the model sees: every clause with its status, and a pointer when many are long. Empty when none are declared. */
export const render = (clauses: ReadonlyArray<Info>, limit = 12) => {
  if (clauses.length === 0) return undefined
  const open = clauses.filter((clause) => clause.status === "open")
  const line = (clause: Info) =>
    `- ${clause.id} [${clause.status}] ${clause.text}${clause.evidence ? ` (evidence: ${clause.evidence})` : ""}`
  // Long lists collapse to counts: the open ones stay in full, the settled ones become a count.
  const shown = clauses.length <= limit ? clauses : open
  const hidden = clauses.length - shown.length
  return [
    `Request clauses: ${clauses.length - open.length} of ${clauses.length} settled`,
    ...shown.map(line),
    ...(hidden > 0 ? [`(${hidden} settled clauses not listed; call clauses with action "list" for all)`] : []),
  ].join("\n")
}

/** The reminder for an idle session that still has open clauses, or undefined when there is none to give. */
export const reminder = (clauses: ReadonlyArray<Info>) => {
  const open = clauses.filter((clause) => clause.status === "open")
  if (open.length === 0) return undefined
  return `These parts of the request have no status yet: ${open.map((clause) => `${clause.id} "${clause.text}"`).join("; ")}. Do each one and mark it satisfied with the evidence, or mark it waived and say why in your reply. Do not tell the user the work is done while one is open.`
}
