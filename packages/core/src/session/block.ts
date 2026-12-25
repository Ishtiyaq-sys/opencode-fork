export * as SessionBlock from "./block.js"

import { randomUUID } from "node:crypto"
import { and, asc, eq, isNull } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { SessionEvent } from "./event.js"
import { SessionMessage } from "./message.js"
import type { SessionSchema } from "./schema.js"
import { SessionBlockTable } from "./sql.js"
import type { SessionExecution } from "./execution.js"

export type Kind = SessionEvent.Capability.Kind
export type Outcome = SessionEvent.Capability.Outcome

export type Info = {
  readonly id: string
  readonly sessionID: SessionSchema.ID
  readonly callID?: string
  readonly tool?: string
  readonly kind: Kind
  readonly summary: string
  readonly permission?: { readonly action: string; readonly resources: readonly string[] }
  readonly outcome?: Outcome
  readonly created: number
  readonly resolved?: number
}

export type OpenInput = {
  readonly sessionID: SessionSchema.ID
  readonly callID?: string
  readonly tool?: string
  readonly kind: Kind
  readonly summary: string
  readonly permission?: { readonly action: string; readonly resources: readonly string[] }
}

/** Marks a tool failure as a stop for something a person or a later load must supply, not a failure to retry. */
export const METADATA_KEY = "blocked"
export type Marker = { readonly kind: Kind; readonly summary: string }

export const marker = (metadata: unknown): Marker | undefined => {
  const value = (metadata as { readonly [METADATA_KEY]?: unknown } | undefined)?.[METADATA_KEY]
  if (typeof value !== "object" || value === null) return undefined
  const { kind, summary } = value as { kind?: unknown; summary?: unknown }
  return typeof kind === "string" && typeof summary === "string" && SessionEvent.Capability.Kind.literals.includes(kind as Kind)
    ? { kind: kind as Kind, summary }
    : undefined
}

export interface Interface {
  /** Durable before it returns. A second call for the same session and call returns the block already open. */
  readonly open: (input: OpenInput) => Effect.Effect<Info>
  /** Settles an open block once; `settled` is false when it was already settled, and nothing is published then. */
  readonly resolve: (blockID: string, outcome: Outcome) => Effect.Effect<{ readonly block: Info; readonly settled: boolean } | undefined>
  readonly get: (blockID: string) => Effect.Effect<Info | undefined>
  readonly list: (input?: { readonly sessionID?: SessionSchema.ID; readonly open?: boolean }) => Effect.Effect<readonly Info[]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionBlock") {}

type Row = typeof SessionBlockTable.$inferSelect

const info = (row: Row): Info => ({
  id: row.id,
  sessionID: row.session_id,
  ...(row.call_id === null ? {} : { callID: row.call_id }),
  ...(row.tool === null ? {} : { tool: row.tool }),
  kind: row.kind,
  summary: row.summary,
  ...(row.permission === null ? {} : { permission: row.permission }),
  ...(row.outcome === null ? {} : { outcome: row.outcome }),
  created: row.time_created,
  ...(row.time_resolved === null ? {} : { resolved: row.time_resolved }),
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service

    const get: Interface["get"] = (blockID) =>
      db
        .select()
        .from(SessionBlockTable)
        .where(eq(SessionBlockTable.id, blockID))
        .get()
        .pipe(Effect.orDie, Effect.map((row) => (row === undefined ? undefined : info(row))))

    const open: Interface["open"] = Effect.fn("SessionBlock.open")(function* (input) {
      if (input.callID !== undefined) {
        const existing = yield* db
          .select()
          .from(SessionBlockTable)
          .where(
            and(
              eq(SessionBlockTable.session_id, input.sessionID),
              eq(SessionBlockTable.call_id, input.callID),
              isNull(SessionBlockTable.outcome),
            ),
          )
          .get()
          .pipe(Effect.orDie)
        if (existing) return info(existing)
      }
      const blockID = `blk_${randomUUID()}`
      yield* bus.publish(SessionEvent.Capability.Blocked, { ...input, blockID })
      return (yield* get(blockID)) ?? (yield* Effect.die(new Error(`Block ${blockID} was not recorded`)))
    })

    const resolve: Interface["resolve"] = Effect.fn("SessionBlock.resolve")(function* (blockID, outcome) {
      const block = yield* get(blockID)
      if (block === undefined) return undefined
      if (block.outcome !== undefined) return { block, settled: false }
      yield* bus.publish(SessionEvent.Capability.Resolved, { sessionID: block.sessionID, blockID, outcome })
      return { block: (yield* get(blockID)) ?? block, settled: true }
    })

    const list: Interface["list"] = (input) =>
      db
        .select()
        .from(SessionBlockTable)
        .where(
          and(
            input?.sessionID === undefined ? undefined : eq(SessionBlockTable.session_id, input.sessionID),
            input?.open ? isNull(SessionBlockTable.outcome) : undefined,
          ),
        )
        .orderBy(asc(SessionBlockTable.time_created), asc(SessionBlockTable.id))
        .all()
        .pipe(Effect.orDie, Effect.map((rows) => rows.map(info)))

    return Service.of({ open, resolve, get, list })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node] })

type Admit = {
  readonly inbox: {
    readonly admit: (request: {
      readonly id: SessionMessage.ID
      readonly sessionID: SessionSchema.ID
      readonly item: {
        readonly type: "synthetic"
        readonly payload: { readonly text: string; readonly description: string; readonly metadata: Record<string, unknown> }
        readonly delivery: "steer"
      }
    }) => Effect.Effect<unknown, unknown>
  }
  readonly execution: SessionExecution.Interface
}

/**
 * Admits the one steered note that tells a parked session its block was settled, then wakes it. The note's id comes
 * from the block, so repeating this, after a second answer or a crash between settling and admitting, adds nothing (`I2`).
 */
export const notify = Effect.fnUntraced(function* (deps: Admit, block: Info) {
  const settled = block.outcome
  if (settled === undefined) return
  const text =
    settled === "granted"
      ? `The block on ${block.tool ?? "a tool call"} was resolved: ${block.summary}. Retry the call that was blocked.`
      : `The block on ${block.tool ?? "a tool call"} was ${settled}: ${block.summary}. Do not retry it; take another approach or tell the user what is missing.`
  yield* deps.inbox
    .admit({
      id: SessionMessage.ID.make(`msg_wake_${block.id}`),
      sessionID: block.sessionID,
      item: {
        type: "synthetic",
        payload: { text, description: "Block resolved", metadata: { source: "capability", blockID: block.id, outcome: settled } },
        delivery: "steer",
      },
    })
    .pipe(Effect.orDie)
  yield* deps.execution.wake(block.sessionID)
})

/** Settles a block, saves the rule for a granted approval, and notifies the session. */
export const answer = Effect.fnUntraced(function* (
  deps: Admit & {
    readonly blocks: Interface
    readonly grant: (block: Info, permission: NonNullable<Info["permission"]>) => Effect.Effect<void>
  },
  blockID: string,
  outcome: Outcome,
) {
  const result = yield* deps.blocks.resolve(blockID, outcome)
  if (result === undefined) return undefined
  const block = result.block
  // Granting an approval is what lets the retry through, so the rule is saved before the note is admitted.
  if (result.settled && block.outcome === "granted" && block.permission) yield* deps.grant(block, block.permission)
  yield* notify(deps, block)
  return { block, settled: result.settled }
})

/** Startup: a block settled just before a crash may have no note yet. Repeats the idempotent notice for recent ones. */
export const recover = Effect.fnUntraced(function* (deps: Admit & { readonly blocks: Interface }, now: number) {
  const recent = (yield* deps.blocks.list({})).filter((block) => block.resolved !== undefined && now - block.resolved < RECOVERY_WINDOW)
  yield* Effect.forEach(recent, (block) => notify(deps, block), { discard: true })
})

/**
 * `CH-40`: a block on a tool that had not loaded yet has nothing for a person to answer. When plugins change, it is settled as
 * granted so its session is told to retry; a tool that is still missing simply blocks again on the retry.
 */
export const releaseUnloaded = Effect.fnUntraced(function* (deps: Admit & { readonly blocks: Interface }) {
  const open = (yield* deps.blocks.list({ open: true })).filter((block) => block.kind === "unloaded")
  yield* Effect.forEach(
    open,
    (block) =>
      deps.blocks.resolve(block.id, "granted").pipe(
        Effect.flatMap((result) => (result?.settled ? notify(deps, result.block) : Effect.void)),
      ),
    { discard: true },
  )
})

/** How long an approval nobody was present to give waits for a card to answer it before it is denied (`Y5`). */
export const UNATTENDED_TIMEOUT = 60 * 60 * 1000

/**
 * `Y5`: an approval block is only ever opened for work that has nobody to ask (a schedule, a phone task), so one still open
 * after the timeout will not be answered. It is denied, which tells its session not to retry and to say what is missing; only
 * that session is affected, and a block that needs a person for another reason (a sign-in) is left alone.
 */
export const expireUnattended = Effect.fnUntraced(function* (deps: Admit & { readonly blocks: Interface }, now: number, timeout = UNATTENDED_TIMEOUT) {
  const stale = (yield* deps.blocks.list({ open: true })).filter((block) => block.kind === "approval" && now - block.created >= timeout)
  yield* Effect.forEach(
    stale,
    (block) =>
      deps.blocks.resolve(block.id, "denied").pipe(Effect.flatMap((result) => (result?.settled ? notify(deps, result.block) : Effect.void))),
    { discard: true },
  )
})

const RECOVERY_WINDOW = 24 * 60 * 60 * 1000
