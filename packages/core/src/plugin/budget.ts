export * as BudgetPlugin from "./budget.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { Document, Entry } from "@opencode/schema/config"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { Effect, Ref, Stream } from "effect"
import { BudgetLedger } from "../budget/ledger.js"
import { Bus } from "../bus.js"
import { Config } from "../config.js"
import { Flag } from "../flag.js"
import { IdentityStamp } from "../identity-stamp.js"
import { Session } from "../session.js"
import { SessionEvent } from "../session/event.js"

const DAY = 24 * 60 * 60 * 1000
const WARN = 80

/**
 * `X4`/`H9`: every model step is counted once in the budget ledger, whichever feature ran it. With caps configured
 * (`experimental.budget`), crossing 80% of one publishes `harness.budget.threshold` and reaching 100% stops the running
 * session. A capped scope keeps its cap for as long as it is configured: a stopped session that is prompted again is stopped
 * again at its next step.
 */
export const Plugin = define({
  id: "opencode.budget",
  effect: () =>
    Effect.gen(function* () {
      const flags = yield* Flag.Service
      const config = yield* Config.Service
      const bus = yield* Bus.Service
      const ledger = yield* BudgetLedger.Service
      const stamp = yield* IdentityStamp.Service
      const sessions = yield* Session.Service
      // Thresholds already published, so each is announced once per scope and level.
      const announced = yield* Ref.make<ReadonlySet<string>>(new Set())

      // When each step was sent, so the ledger can count the time it took (`H9`).
      const dispatched = new Map<string, number>()

      yield* bus.subscribe([SessionEvent.Step.Started, SessionEvent.Step.Ended, SessionEvent.Step.Failed]).pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.type === "session.step.started") {
              dispatched.set(event.data.assistantMessageID, event.data.started)
              return
            }
            const sent = dispatched.get(event.data.assistantMessageID)
            dispatched.delete(event.data.assistantMessageID)
            if (event.type === "session.step.failed") return
            if (!(yield* flags.enabled("budget"))) return
            const usage = event.data.tokens
            yield* ledger.record({
              sessionID: event.data.sessionID,
              stepID: event.data.assistantMessageID,
              cost: event.data.cost ?? 0,
              tokens: usage ? usage.input + usage.output + usage.reasoning : 0,
              ms: sent === undefined ? 0 : Math.max(0, event.created - sent),
            })
            const caps = capsOf(yield* config.entries())
            if (!caps) return
            const identity = yield* stamp.of(event.data.sessionID)
            // `S9`: what the next step is expected to cost, from the steps this session already took. A session stops before a
            // step that is expected to cross a cap, so a cap is not overshot by a whole step.
            const own = yield* ledger.totals("session", event.data.sessionID)
            const estimate = { usd: own.steps === 0 ? 0 : own.cost / own.steps, tokens: own.steps === 0 ? 0 : own.tokens / own.steps }
            const since = { session: undefined, chain: undefined, person: Date.now() - DAY }
            const ids = { session: event.data.sessionID, chain: identity.chain, person: identity.person }
            // Dollar caps cannot see a model with no known price; token caps count every model.
            const checks = (["usd", "tokens"] as const).flatMap((unit) => {
              const limits = unit === "usd" ? caps : caps.tokens
              return (["session", "chain", "person"] as const).map((scope) => ({
                unit,
                scope,
                limit: limits?.[scope === "person" ? "person_daily" : scope],
              }))
            })
            yield* Effect.forEach(
              checks.filter((check) => check.limit !== undefined),
              (check) =>
                Effect.gen(function* () {
                  const totals = yield* ledger.totals(check.scope, ids[check.scope], since[check.scope])
                  const used = check.unit === "usd" ? totals.cost : totals.tokens
                  const percent = (used / check.limit!) * 100
                  const level = percent >= 100 || used + estimate[check.unit] >= check.limit! ? 100 : percent >= WARN ? WARN : 0
                  if (level === 0) return
                  const key = `${check.unit}:${check.scope}:${ids[check.scope]}:${level}`
                  if (!(yield* Ref.get(announced)).has(key)) {
                    yield* Ref.update(announced, (seen) => new Set([...seen, key]))
                    yield* bus.publish(HarnessEvent.BudgetThreshold, {
                      identity,
                      scope: check.scope,
                      ...(check.unit === "tokens" ? { unit: "tokens" as const } : {}),
                      used,
                      limit: check.limit!,
                      percent,
                    })
                  }
                  if (level === 100) yield* sessions.interrupt(event.data.sessionID, { resume: false }).pipe(Effect.ignore)
                }),
              { discard: true },
            )
          }).pipe(Effect.ignore),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
    }),
})

// Read per field so a later config that sets other experimental options doesn't hide the caps.
function capsOf(entries: readonly Entry[]) {
  const value = entries.findLast((entry): entry is Document => entry.type === "document" && entry.info.experimental?.budget !== undefined)?.info.experimental?.budget
  return typeof value === "object" ? value : undefined
}
