export * as BudgetLedger from "./ledger.js"

import { and, eq, gte, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer } from "effect"
import { SessionID } from "@opencode/schema/session-id"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Database } from "../database/database.js"
import { IdentityStamp } from "../identity-stamp.js"
import { OrchestrationNodeTable } from "../orchestration/sql.js"
import { BudgetEntryTable } from "./sql.js"

export type Scope = "session" | "chain" | "person"
export interface Totals {
  readonly cost: number
  readonly tokens: number
  readonly steps: number
  readonly ms: number
}

export interface Interface {
  /** Count one step against its session, chain and person. A step already counted is kept; only its time can still grow, because the writer that knows it may come second. */
  readonly record: (input: { readonly sessionID: string; readonly stepID: string; readonly cost: number; readonly tokens: number; readonly ms?: number }) => Effect.Effect<void>
  /** What a session, a chain or a person has spent; a person's total can be limited to the time since `since`. */
  readonly totals: (scope: Scope, id: string, since?: number) => Effect.Effect<Totals>
  /** Dollars spent per orchestration node that passed, counting the steps of the node's own session (not its subagents or verifiers). */
  readonly perPassedNode: () => Effect.Effect<{ readonly cost: number; readonly passed: number; readonly perNode: number | undefined }>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/BudgetLedger") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const stamp = yield* IdentityStamp.Service
    const column = { session: BudgetEntryTable.session_id, chain: BudgetEntryTable.chain, person: BudgetEntryTable.person } as const
    return Service.of({
      record: (input) =>
        Effect.gen(function* () {
          const identity = yield* stamp.of(SessionID.make(input.sessionID))
          yield* db
            .insert(BudgetEntryTable)
            .values({
              id: input.stepID,
              session_id: input.sessionID,
              chain: identity.chain,
              person: identity.person,
              cost: input.cost,
              tokens: input.tokens,
              ms: input.ms ?? 0,
              time_created: yield* Clock.currentTimeMillis,
            })
            .onConflictDoUpdate({ target: BudgetEntryTable.id, set: { ms: sql`max(${BudgetEntryTable.ms}, ${input.ms ?? 0})` } })
            .run()
            .pipe(Effect.orDie)
        }),
      totals: (scope, id, since) =>
        db
          .select({
            cost: sql<number>`coalesce(sum(${BudgetEntryTable.cost}), 0)`,
            tokens: sql<number>`coalesce(sum(${BudgetEntryTable.tokens}), 0)`,
            steps: sql<number>`count(*)`,
            ms: sql<number>`coalesce(sum(${BudgetEntryTable.ms}), 0)`,
          })
          .from(BudgetEntryTable)
          .where(and(eq(column[scope], id), since === undefined ? undefined : gte(BudgetEntryTable.time_created, since)))
          .pipe(Effect.orDie, Effect.map((rows) => rows[0] ?? { cost: 0, tokens: 0, steps: 0, ms: 0 })),
      perPassedNode: () =>
        Effect.gen(function* () {
          const passed = yield* db
            .selectDistinct({ session: OrchestrationNodeTable.session_id })
            .from(OrchestrationNodeTable)
            .where(eq(OrchestrationNodeTable.outcome, "passed"))
            .pipe(Effect.orDie)
          const spent = yield* db
            .select({ session: BudgetEntryTable.session_id, cost: sql<number>`sum(${BudgetEntryTable.cost})` })
            .from(BudgetEntryTable)
            .groupBy(BudgetEntryTable.session_id)
            .pipe(Effect.orDie)
          const sessions = new Set<string>(passed.map((row) => row.session))
          const cost = spent.filter((row) => sessions.has(row.session)).reduce((sum, row) => sum + row.cost, 0)
          return { cost, passed: sessions.size, perNode: sessions.size === 0 ? undefined : cost / sessions.size }
        }),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, IdentityStamp.node] })
