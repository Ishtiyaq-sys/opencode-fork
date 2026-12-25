export * as ExternalSend from "./external-send.js"

import { createHash } from "crypto"
import { Effect, Schema } from "effect"
import { canonicalJson } from "./util/canonical-json.js"

/**
 * One ask, one send, one receipt (`CH-44`) for anything that leaves the machine (a message, a post, a ticket). The ask
 * shows the exact payload and its hash; the send carries an idempotency key made from that hash, so a retry cannot post
 * twice; and after the send the receipt is read back and must carry the same hash. A payload that changed between the ask
 * and the send is refused, and a receipt that does not match is reported as a failure even though the send happened.
 */
export const hash = (payload: Schema.Json) => createHash("sha256").update(canonicalJson(payload)).digest("hex")

const pending = new Map<string, { readonly key: string; readonly since: number }>()
const counter = { value: 0 }

/** Sends that started and have not returned: each may or may not have reached the remote. */
export const inflight = () => [...pending.values()]

export class PayloadChanged extends Error {
  readonly _tag = "ExternalSend.PayloadChanged"
}
export class ReceiptMismatch extends Error {
  readonly _tag = "ExternalSend.ReceiptMismatch"
}

export interface Input<E, R> {
  readonly payload: Schema.Json
  /** Shows the payload and hash to the person and fails when they refuse. */
  readonly ask: (shown: { readonly payload: Schema.Json; readonly hash: string }) => Effect.Effect<void, E, R>
  /** Does the send. It must pass `key` to the remote as its idempotency key. */
  readonly send: (key: string) => Effect.Effect<string, E, R>
  /** Reads back what the remote stored for the send, as the hash of what it holds. */
  readonly receipt: (remoteID: string) => Effect.Effect<string, E, R>
}

export const run = <E, R>(input: Input<E, R>, current: () => Schema.Json = () => input.payload) =>
  Effect.gen(function* () {
    const asked = hash(input.payload)
    yield* input.ask({ payload: input.payload, hash: asked })
    // The payload is read again at send time: what was approved is what goes out.
    if (hash(current()) !== asked) return yield* Effect.fail(new PayloadChanged("The payload changed after it was approved, so nothing was sent"))
    const key = `send_${asked.slice(0, 32)}`
    // Between the send and its receipt the outcome is unknown: a Stop-All reports these as uncertain remote operations.
    const remoteID = yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const id = `${key}:${++counter.value}`
        pending.set(id, { key, since: Date.now() })
        return id
      }),
      () => input.send(key),
      (id) => Effect.sync(() => pending.delete(id)),
    )
    const stored = yield* input.receipt(remoteID)
    if (stored !== asked)
      return yield* Effect.fail(new ReceiptMismatch(`Sent as ${remoteID}, but the remote holds different content (${stored.slice(0, 12)} vs ${asked.slice(0, 12)})`))
    return { remoteID, hash: asked }
  })

/** The same flow for plain async callers such as a script, with no Effect on their side. A failure rejects with its message. */
export const promise = (input: {
  readonly payload: Schema.Json
  readonly ask: (shown: { readonly payload: Schema.Json; readonly hash: string }) => Promise<void>
  readonly send: (key: string) => Promise<string>
  readonly receipt: (remoteID: string) => Promise<string>
}) =>
  Effect.runPromise(
    run({
      payload: input.payload,
      ask: (shown) => Effect.tryPromise({ try: () => input.ask(shown), catch: (error) => (error instanceof Error ? error : new Error(String(error))) }),
      send: (key) => Effect.tryPromise({ try: () => input.send(key), catch: (error) => (error instanceof Error ? error : new Error(String(error))) }),
      receipt: (id) => Effect.tryPromise({ try: () => input.receipt(id), catch: (error) => (error instanceof Error ? error : new Error(String(error))) }),
    }),
  ).catch((error: unknown) => {
    // Effect wraps a failure; the caller wants the message that was raised.
    const cause = error as { error?: Error; message?: string }
    throw cause.error ?? new Error(cause.message ?? String(error))
  })
