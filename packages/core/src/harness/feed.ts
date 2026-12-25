export * as HarnessFeed from "./feed.js"

import { HarnessEvent } from "@opencode/schema/harness-event"
import { Clock, Context, Effect, Layer, Ref, Stream } from "effect"
import { Bus } from "../bus.js"
import { makeGlobalNode } from "@opencode/util/effect/app-node"

export interface Row {
  readonly id: string
  readonly count: number
  readonly lastType: string
  readonly lastAt: number
}

export interface Interface {
  /** Per contract row (`Y14`): how many of its events were heard and the latest one. Views read this instead of polling. */
  readonly rows: () => Effect.Effect<ReadonlyArray<Row>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/HarnessFeed") {}

// Event type → the contract row that owns it. A type in two rows counts for the first.
const owner = new Map(HarnessEvent.Contract.flatMap((row) => row.types.map((type) => [type as string, row.id] as const)).reverse())

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const state = yield* Ref.make<ReadonlyMap<string, Row>>(new Map())
    yield* bus.subscribe().pipe(
      Stream.filter((event) => owner.has(event.type)),
      Stream.runForEach((event) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            Ref.update(state, (rows) => {
              const id = owner.get(event.type)!
              return new Map(rows).set(id, { id, count: (rows.get(id)?.count ?? 0) + 1, lastType: event.type, lastAt: now })
            }),
          ),
        ),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    return Service.of({ rows: () => Ref.get(state).pipe(Effect.map((rows) => [...rows.values()])) })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Bus.node] })
