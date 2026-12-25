import { describe, expect } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { BudgetLedger } from "@opencode/core/budget/ledger"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { BudgetPlugin } from "@opencode/core/plugin/budget"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionTable } from "@opencode/core/session/sql"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { Money } from "@opencode/schema/money"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"
import type { Context } from "@opencode/plugin/effect/plugin"

const stopped: string[] = []
const document = (budget: boolean | { session?: number; chain?: number; person_daily?: number; tokens?: { session?: number } }) =>
  new Document({ type: "document", info: new Info({ experimental: new ConfigExperimental.Info({ budget }) }) })

const harness = (budget: boolean | { session?: number; chain?: number; person_daily?: number; tokens?: { session?: number } }) =>
  testEffect(
    AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, IdentityStamp.node, BudgetLedger.node, Config.node, Flag.node, Session.node]), [
      Global.node.replace(tempGlobalLayer),
      Flag.node.replace(Flag.testLayer([document(budget)])),
      Config.node.replace(Config.testLayer([document(budget)])),
      Session.node.replace(Layer.succeed(Session.Service, { interrupt: (id: string) => Effect.sync(() => (stopped.push(String(id)), true)) } as unknown as Session.Interface)),
    ]),
  )

const sessionID = Session.ID.make("ses_budget")
const setup = Effect.gen(function* () {
  stopped.length = 0
  const { db } = yield* Database.Service
  yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).onConflictDoNothing().run().pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values({ id: sessionID, project_id: Project.ID.global, slug: "b", directory: "/project", title: "b", version: "t", agent: Agent.ID.make("test") })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* BudgetPlugin.Plugin.effect({} as unknown as Context)
  const bus = yield* Bus.Service
  const seen: Array<{ scope: string; percent: number }> = []
  yield* bus.subscribe(HarnessEvent.BudgetThreshold).pipe(
    Stream.runForEach((event) => Effect.sync(() => void seen.push({ scope: event.data.scope, percent: event.data.percent }))),
    Effect.forkScoped({ startImmediately: true }),
  )
  const step = (cost: number, id = SessionMessage.ID.create()) =>
    bus
      .publish(SessionEvent.Step.Ended, {
        sessionID,
        assistantMessageID: id,
        finish: "stop",
        cost: Money.USD.make(cost),
        tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } },
      })
      .pipe(Effect.andThen(Effect.promise(() => Bun.sleep(50))))
  return { bus, seen, step, ledger: yield* BudgetLedger.Service }
})

describe("X4/H9: one budget ledger", () => {
  harness(true).live("every step is counted once per session, chain and person, even when heard twice", () =>
    Effect.gen(function* () {
      const h = yield* setup
      const id = SessionMessage.ID.create()
      yield* h.step(0.25, id)
      yield* h.step(0.25, id)
      yield* h.step(0.5)
      const session = yield* h.ledger.totals("session", String(sessionID))
      expect(session).toEqual({ cost: 0.75, tokens: 30, steps: 2, ms: 0 })
      expect((yield* h.ledger.totals("chain", `chn_${String(sessionID).replace("ses_", "")}`)).cost).toBe(0.75)
      expect(h.seen).toEqual([])
      expect(stopped).toEqual([])
    }),
  )

  harness(true).live("the time a step took is counted from dispatch to end", () =>
    Effect.gen(function* () {
      const h = yield* setup
      const id = SessionMessage.ID.create()
      yield* h.bus.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID: id,
        agent: Agent.ID.make("test"),
        model: { id: "m", providerID: "p" },
        started: Date.now() - 1000,
      } as never)
      yield* h.step(0.1, id)
      expect((yield* h.ledger.totals("session", String(sessionID))).ms).toBeGreaterThanOrEqual(1000)
    }),
  )

  harness({ tokens: { session: 40 } }).live("1.4: a token cap stops a session on a model with no known price", () =>
    Effect.gen(function* () {
      const h = yield* setup
      // Unpriced steps record $0, which no dollar cap would ever see; each uses 15 tokens.
      yield* h.step(0)
      expect(stopped).toEqual([])
      yield* h.step(0)
      // 30 used and about 15 expected next reaches 40.
      expect(h.seen).toEqual([{ scope: "session", percent: 75 }])
      expect(stopped).toEqual([String(sessionID)])
    }),
  )

  harness({ session: 1 }).live("a session stops before a step that is expected to reach its cap, not after", () =>
    Effect.gen(function* () {
      const h = yield* setup
      yield* h.step(0.25)
      yield* h.step(0.25)
      // 50% used, steps cost 0.25 each: the next two still fit.
      expect(h.seen).toEqual([])
      expect(stopped).toEqual([])
      yield* h.step(0.25)
      // 75% used: another 0.25 would reach the cap, so the session stops now, with 25% unspent.
      expect(h.seen.map((item) => Math.round(item.percent))).toEqual([75])
      expect(stopped).toEqual([String(sessionID)])
    }),
  )

  harness(false).live("with the flag off nothing is recorded", () =>
    Effect.gen(function* () {
      const h = yield* setup
      yield* h.step(0.5)
      expect((yield* h.ledger.totals("session", String(sessionID))).steps).toBe(0)
    }),
  )
})
