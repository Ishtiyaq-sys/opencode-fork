export * as IdentityStamp from "./identity-stamp.js"

import path from "path"
import { eq } from "drizzle-orm"
import { Context, Effect, Layer, Option } from "effect"
import { HarnessIdentity } from "@opencode/schema/harness-identity"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { Database } from "./database/database.js"
import { SessionTable } from "./session/sql.js"

export interface Extras {
  readonly runID?: Orchestration.RunID
  readonly nodeID?: Orchestration.NodeID
  readonly keelTask?: string
  readonly skills?: ReadonlyArray<string>
}

export interface Interface {
  /** The person this installation acts for. Made once and kept in the data folder, so every process and every restart agrees. */
  readonly person: () => Effect.Effect<HarnessIdentity.PersonID>
  /** The ids a session's events and records carry (`X1`). The chain is the root of the session's ancestry. */
  readonly of: (sessionID: SessionID, extras?: Extras) => Effect.Effect<HarnessIdentity.Info>
  /** `of`, shaped as event metadata for `Bus.publish`. */
  /** Writes the person onto the session's record (`X1`). Idempotent; the chain is already projected from the session's parent. */
  readonly stamp: (sessionID: SessionID) => Effect.Effect<void>
  readonly metadata: (sessionID: SessionID, extras?: Extras) => Effect.Effect<ReturnType<typeof HarnessIdentity.metadata>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/IdentityStamp") {}

// A chain is a few sessions deep (a run, its leads, their workers); a longer parent chain is a loop in the data, not a conversation.
const MAX_DEPTH = 16

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const file = path.join((yield* Global.Service).data, "machine", "person-id")

    const person = yield* Effect.cached(
      Effect.promise(async () => {
        const stored = HarnessIdentity.PersonID.makeOption(await Bun.file(file).text().catch(() => "").then((text) => text.trim()))
        if (Option.isSome(stored)) return stored.value
        const made = HarnessIdentity.PersonID.create()
        await Bun.write(file, made + "\n")
        return made
      }),
    )

    const root = Effect.fnUntraced(function* (sessionID: SessionID) {
      let current = sessionID
      for (let depth = 0; depth < MAX_DEPTH; depth++) {
        const found = yield* db
          .select({ parent: SessionTable.parent_id })
          .from(SessionTable)
          .where(eq(SessionTable.id, current))
          .pipe(Effect.orDie)
        const parent = found[0]?.parent
        if (!parent) return current
        current = parent
      }
      return current
    })

    const of: Interface["of"] = Effect.fnUntraced(function* (sessionID, extras) {
      const stored = yield* db
        .select({ chain: SessionTable.chain_id })
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .pipe(Effect.orDie)
      return {
        person: yield* person,
        chain: stored[0]?.chain ?? HarnessIdentity.ChainID.fromRoot(yield* root(sessionID)),
        sessionID,
        ...(extras?.runID ? { runID: extras.runID } : {}),
        ...(extras?.nodeID ? { nodeID: extras.nodeID } : {}),
        ...(extras?.keelTask ? { keelTask: extras.keelTask } : {}),
        ...(extras?.skills ? { skills: extras.skills } : {}),
      }
    })

    return Service.of({
      person: () => person,
      of,
      stamp: (sessionID) =>
        person.pipe(
          Effect.flatMap((id) => db.update(SessionTable).set({ person_id: id }).where(eq(SessionTable.id, sessionID)).run()),
          Effect.orDie,
          Effect.asVoid,
        ),
      metadata: (sessionID, extras) => of(sessionID, extras).pipe(Effect.map(HarnessIdentity.metadata)),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Global.node] })
