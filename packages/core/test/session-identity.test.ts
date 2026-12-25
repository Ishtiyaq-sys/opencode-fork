import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { Location } from "@opencode/core/location"
import { ProjectTable } from "@opencode/core/project/sql"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionTable } from "@opencode/core/session/sql"
import { Project } from "@opencode/schema/project"
import { AbsolutePath } from "@opencode/schema/schema"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionID } from "@opencode/schema/session-id"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, SessionProjector.node, IdentityStamp.node]), [
    Bus.node.replace(Bus.configured({ persist: true })),
    Global.node.replace(tempGlobalLayer),
  ]),
)
const where = Location.Ref.make({ directory: AbsolutePath.make("/a") })
const root = SessionID.make("ses_rootx1")
const child = SessionID.make("ses_childx1")

describe("X1: ids on the session record", () => {
  it.effect("a child shares its parent's chain and the stamp records the person", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const stamp = yield* IdentityStamp.Service
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: where.directory, sandboxes: [] }).run()
      const create = (sessionID: SessionID, parentID?: SessionID) =>
        bus.publish(SessionEvent.Created, { sessionID, parentID, location: where, projectID: Project.ID.global, slug: sessionID, version: "test" })
      yield* create(root)
      yield* create(child, root)
      yield* stamp.stamp(child)
      const row = (id: SessionID) => db.select().from(SessionTable).where(eq(SessionTable.id, id)).get()
      expect((yield* row(root))?.chain_id as string).toBe("chn_rootx1")
      expect((yield* row(child))?.chain_id as string).toBe("chn_rootx1")
      expect((yield* row(child))?.person_id).toBe(yield* stamp.person())
      expect((yield* row(root))?.person_id).toBeNull()
      expect((yield* stamp.of(child)).chain as string).toBe("chn_rootx1")
    }),
  )

  it.effect("Y10: a session that names its own chain, and its children, leave the creator's chain", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: where.directory, sandboxes: [] }).onConflictDoNothing().run()
      const run = SessionID.make("ses_autorun")
      const below = SessionID.make("ses_autobelow")
      const metadata = { harness_chain: "automation_a1" }
      const create = (sessionID: SessionID, parentID: SessionID, meta?: typeof metadata) =>
        bus.publish(SessionEvent.Created, { sessionID, parentID, location: where, projectID: Project.ID.global, slug: sessionID, version: "test", metadata: meta })
      yield* create(root, undefined as never)
      yield* create(run, root, metadata)
      yield* create(below, run, metadata)
      const chain = (id: SessionID) => db.select().from(SessionTable).where(eq(SessionTable.id, id)).get().pipe(Effect.map((row) => row?.chain_id as string))
      expect(yield* chain(root)).toBe("chn_rootx1")
      expect(yield* chain(run)).toBe("chn_automation_a1")
      expect(yield* chain(below)).toBe("chn_automation_a1")
    }),
  )

  it.effect("L2: a continued session joins its predecessor's chain as the next part", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: where.directory, sandboxes: [] }).onConflictDoNothing().run()
      const first = SessionID.make("ses_part1")
      const second = SessionID.make("ses_part2")
      const third = SessionID.make("ses_part3")
      const create = (sessionID: SessionID) =>
        bus.publish(SessionEvent.Created, { sessionID, location: where, projectID: Project.ID.global, slug: sessionID, version: "test" })
      yield* create(first)
      yield* create(second)
      yield* create(third)
      yield* bus.publish(SessionEvent.Continued, { sessionID: second, from: first })
      yield* bus.publish(SessionEvent.Continued, { sessionID: third, from: second })
      const row = (id: SessionID) => db.select().from(SessionTable).where(eq(SessionTable.id, id)).get()
      expect(yield* row(first)).toMatchObject({ chain_id: "chn_part1", chain_part: 1, continued_from: null })
      expect(yield* row(second)).toMatchObject({ chain_id: "chn_part1", chain_part: 2, continued_from: first })
      expect(yield* row(third)).toMatchObject({ chain_id: "chn_part1", chain_part: 3, continued_from: second })
    }),
  )
})
