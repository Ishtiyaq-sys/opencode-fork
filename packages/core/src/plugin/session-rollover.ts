export * as SessionRolloverPlugin from "./session-rollover.js"

import { define } from "@opencode/plugin/effect/plugin"
import { and, eq, gt, sql } from "drizzle-orm"
import { Clock, Effect, Stream } from "effect"
import { Bus } from "../bus.js"
import { ChainHandoff } from "../chain/handoff.js"
import { ChainNext } from "../chain/next.js"
import { Database } from "../database/database.js"
import { KV } from "../kv.js"
import { Session } from "../session.js"
import { SessionEvent } from "../session/event.js"
import type { SessionSchema } from "../session/schema.js"
import { SessionMessageTable } from "../session/sql.js"
import { SkillPool } from "../skill-pool/pool.js"

const DONE = "rollover:"
/** How far back startup looks for a rollover a crash cut short. */
const RECOVER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/**
 * `L1`: the runner stops a top-level session at a safe step boundary and leaves a `rollover` notice; this starts the next
 * part. Every step can run again: the part's id is derived (`X12`) so `Session.create` adopts it, the link is a
 * projection that sets the same values, a skill version is recorded only once, and the handoff prompt has a derived inbox
 * id. The `rollover:<session>` key is written last, so a crash anywhere before it is finished at the next start.
 */
export const Plugin = define({
  id: "opencode.session-rollover",
  effect: () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const db = (yield* Database.Service).db
      const kv = yield* KV.Service
      const sessions = yield* Session.Service
      const handoff = yield* ChainHandoff.Service
      const pool = yield* SkillPool.Service

      const roll = Effect.fn("SessionRollover.roll")(function* (from: SessionSchema.ID): Effect.fn.Return<void, unknown> {
        if ((yield* kv.get(DONE + from)) !== undefined) return
        const facts = yield* handoff.facts(from)
        if (!facts) return
        const earlier = yield* sessions.get(from)
        const next = ChainNext.sessionID(from, facts.part + 1)
        yield* sessions.create({
          id: next,
          location: earlier.location,
          title: `${earlier.title} (part ${facts.part + 1})`,
          ...(earlier.agent ? { agent: earlier.agent } : {}),
          ...(earlier.model ? { model: earlier.model } : {}),
          ...(earlier.metadata ? { metadata: earlier.metadata } : {}),
          ...(earlier.permissions ? { permissions: earlier.permissions } : {}),
        })
        // The link first: the goal, the injection firewall and the phone gateway follow the chain from this event.
        yield* bus.publish(SessionEvent.Continued, { sessionID: next, from })
        // `X11`: the next part keeps serving the skill versions this one loaded, as a later load in one session does.
        yield* Effect.forEach(facts.skills, (skill) =>
          pool.firstLoad(next, skill.name).pipe(
            Effect.flatMap((first) => (first === undefined ? pool.recordLoad({ sessionID: next, name: skill.name, hash: skill.hash }) : Effect.void)),
          ),
        )
        const written = yield* handoff.write(facts)
        yield* sessions.prompt({
          sessionID: next,
          id: ChainNext.handoffID(next),
          text: [
            ChainHandoff.render(facts),
            `The full handoff is in ${written.json}.`,
            facts.verify.length === 0
              ? "This session continues the one above, which reached its context limit. Pick up the work where it stopped; ask the person only if the handoff leaves something open."
              : "This session continues the one above, which reached its context limit. First run the commands under \"Verify first\" and report what they show, then pick up the work where it stopped; ask the person only if the handoff leaves something open.",
          ].join("\n\n"),
        })
        yield* bus.publish(SessionEvent.Synthetic, {
          sessionID: from,
          text: `Continued in ${next}, part ${facts.part + 1} of this chain.`,
          description: "Continued in a fresh session",
          metadata: { source: "rollover.done", next },
        })
        yield* kv.set(DONE + from, next)
      })

      const safely = (from: SessionSchema.ID): Effect.Effect<void> =>
        roll(from).pipe(Effect.catchCause((cause) => Effect.logWarning("session rollover failed", { sessionID: from, cause })))

      yield* bus.subscribe(SessionEvent.Synthetic).pipe(
        Stream.filter((event) => event.data.metadata?.source === "rollover"),
        Stream.runForEach((event) => safely(event.data.sessionID)),
        Effect.forkScoped({ startImmediately: true }),
      )

      // A notice whose part was never finished: the process died between the runner's stop and the key above.
      const since = (yield* Clock.currentTimeMillis) - RECOVER_WINDOW_MS
      const pending = yield* db
        .selectDistinct({ sessionID: SessionMessageTable.session_id })
        .from(SessionMessageTable)
        .where(
          and(
            gt(SessionMessageTable.time_created, since),
            eq(SessionMessageTable.type, "synthetic"),
            sql`json_extract(${SessionMessageTable.data}, '$.metadata.source') = 'rollover'`,
          ),
        )
        .pipe(Effect.orDie)
      yield* Effect.forEach(pending, (row) => safely(row.sessionID)).pipe(Effect.forkScoped({ startImmediately: true }))
    }),
})
