export * as SessionIdentityPlugin from "./session-identity.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Stream } from "effect"
import { Bus } from "../bus.js"
import { IdentityStamp } from "../identity-stamp.js"
import { SessionEvent } from "../session/event.js"

/** `X1`: a new session's record carries the person it acts for. The chain is projected with the session itself. */
export const Plugin = define({
  id: "opencode.session-identity",
  effect: () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const stamp = yield* IdentityStamp.Service
      yield* bus.subscribe(SessionEvent.Created).pipe(
        Stream.runForEach((event) => stamp.stamp(event.data.sessionID)),
        Effect.forkScoped({ startImmediately: true }),
      )
    }),
})
