import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionBlock } from "@opencode/core/session/block"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { SessionInboxTable, SessionTable } from "@opencode/core/session/sql"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SessionProjector.node, SessionInbox.node, SessionStore.node, SessionBlock.node]),
    [Bus.node.replace(Bus.configured({ persist: true }))],
  ),
)
const sessionID = Session.ID.make("ses_block_test")

const seed = Effect.gen(function* () {
  const db = (yield* Database.Service).db
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .run()
  yield* db
    .insert(SessionTable)
    .values({ id: sessionID, project_id: Project.ID.global, slug: "test", directory: "/project", title: "test", version: "test" })
    .run()
  return db
})

describe("SessionBlock", () => {
  it.effect("records a block durably before returning, once per open call", () =>
    Effect.gen(function* () {
      yield* seed
      const blocks = yield* SessionBlock.Service
      const first = yield* blocks.open({ sessionID, callID: "call_1", tool: "slack.post", kind: "credential", summary: "Slack is not connected" })
      expect(first).toMatchObject({ sessionID, callID: "call_1", kind: "credential", summary: "Slack is not connected" })
      expect(first.outcome).toBeUndefined()
      expect((yield* blocks.open({ sessionID, callID: "call_1", kind: "credential", summary: "again" })).id).toBe(first.id)
      expect(yield* blocks.list({ sessionID, open: true })).toHaveLength(1)
    }),
  )

  it.effect("settles a block once and a second resolve changes nothing", () =>
    Effect.gen(function* () {
      yield* seed
      const blocks = yield* SessionBlock.Service
      const block = yield* blocks.open({ sessionID, kind: "approval", summary: "Run git push" })
      expect(yield* blocks.resolve(block.id, "granted")).toMatchObject({ settled: true, block: { outcome: "granted" } })
      expect(yield* blocks.resolve(block.id, "denied")).toMatchObject({ settled: false, block: { outcome: "granted" } })
      expect(yield* blocks.resolve("blk_unknown", "granted")).toBeUndefined()
      expect(yield* blocks.list({ sessionID, open: true })).toEqual([])
      expect(yield* blocks.list({ sessionID })).toHaveLength(1)
    }),
  )

  it.effect("admits one wake note per block and wakes on each answer", () =>
    Effect.gen(function* () {
      const db = yield* seed
      const blocks = yield* SessionBlock.Service
      const inbox = yield* SessionInbox.Service
      const woken: string[] = []
      const granted: string[] = []
      const deps = {
        blocks,
        inbox,
        execution: { wake: (id: string) => Effect.sync(() => void woken.push(id)) },
        grant: (_: unknown, permission: { action: string }) => Effect.sync(() => void granted.push(permission.action)),
      }
      const block = yield* blocks.open({
        sessionID,
        tool: "bash",
        kind: "approval",
        summary: "bash needs approval: git push",
        permission: { action: "bash", resources: ["git push"] },
      })

      expect(yield* SessionBlock.answer(deps as never, block.id, "granted")).toMatchObject({ settled: true })
      expect(yield* SessionBlock.answer(deps as never, block.id, "denied")).toMatchObject({ settled: false })
      expect(yield* SessionBlock.answer(deps as never, "blk_unknown", "granted")).toBeUndefined()

      const rows = yield* db.select().from(SessionInboxTable).where(eq(SessionInboxTable.session_id, sessionID)).all()
      expect(rows.map((row) => String(row.id))).toEqual([`msg_wake_${block.id}`])
      expect(JSON.stringify(rows[0]?.payload)).toContain("Retry the call that was blocked")
      expect(woken).toEqual([sessionID, sessionID])
      // The rule is saved by the answer that settled the block, never by a later one.
      expect(granted).toEqual(["bash"])
    }),
  )

  it.effect("recovery repeats the wake note for a block settled before a crash, once", () =>
    Effect.gen(function* () {
      const db = yield* seed
      const blocks = yield* SessionBlock.Service
      const inbox = yield* SessionInbox.Service
      const woken: string[] = []
      const deps = { blocks, inbox, execution: { wake: (id: string) => Effect.sync(() => void woken.push(id)) } }
      const open = yield* blocks.open({ sessionID, kind: "credential", summary: "not connected" })
      const settled = yield* blocks.open({ sessionID, callID: "c2", kind: "credential", summary: "also" })
      // Settled without the note: the crash window between the two steps.
      yield* blocks.resolve(settled.id, "granted")
      const now = (yield* blocks.get(settled.id))!.resolved! + 1000
      yield* SessionBlock.recover(deps as never, now)
      yield* SessionBlock.recover(deps as never, now)
      const rows = yield* db.select().from(SessionInboxTable).where(eq(SessionInboxTable.session_id, sessionID)).all()
      expect(rows.map((row) => String(row.id))).toEqual([`msg_wake_${settled.id}`])
      expect(open.outcome).toBeUndefined()
      // Settled long ago: nothing to repeat.
      yield* SessionBlock.recover(deps as never, now + 2 * 24 * 60 * 60 * 1000)
      expect(woken).toHaveLength(2)
    }),
  )

  it.effect("a block on an unloaded tool closes when plugins change, and one that needs a person stays open", () =>
    Effect.gen(function* () {
      yield* seed
      const blocks = yield* SessionBlock.Service
      const inbox = yield* SessionInbox.Service
      const woken: string[] = []
      const deps = { blocks, inbox, execution: { wake: (id: string) => Effect.sync(() => void woken.push(id)) } }
      const unloaded = yield* blocks.open({ sessionID, callID: "c1", tool: "figma", kind: "unloaded", summary: "Tool figma is not loaded yet" })
      const credential = yield* blocks.open({ sessionID, callID: "c2", tool: "gmail", kind: "credential", summary: "not connected" })
      yield* SessionBlock.releaseUnloaded(deps as never)
      yield* SessionBlock.releaseUnloaded(deps as never)
      expect((yield* blocks.get(unloaded.id))?.outcome).toBe("granted")
      expect((yield* blocks.get(credential.id))?.outcome).toBeUndefined()
      // Told once to retry, however many plugin updates followed.
      expect(woken).toEqual([sessionID])
    }),
  )

  it.effect("an approval nobody answered is denied after the timeout, and a block that needs a person otherwise is left open", () =>
    Effect.gen(function* () {
      yield* seed
      const blocks = yield* SessionBlock.Service
      const inbox = yield* SessionInbox.Service
      const woken: string[] = []
      const deps = { blocks, inbox, execution: { wake: (id: string) => Effect.sync(() => void woken.push(id)) } }
      const approval = yield* blocks.open({ sessionID, callID: "c1", tool: "bash", kind: "approval", summary: "bash needs approval: git push" })
      const credential = yield* blocks.open({ sessionID, callID: "c2", tool: "gmail", kind: "credential", summary: "not connected" })
      yield* SessionBlock.expireUnattended(deps as never, approval.created + SessionBlock.UNATTENDED_TIMEOUT - 1)
      expect((yield* blocks.get(approval.id))?.outcome).toBeUndefined()
      yield* SessionBlock.expireUnattended(deps as never, approval.created + SessionBlock.UNATTENDED_TIMEOUT)
      yield* SessionBlock.expireUnattended(deps as never, approval.created + SessionBlock.UNATTENDED_TIMEOUT * 2)
      expect((yield* blocks.get(approval.id))?.outcome).toBe("denied")
      expect((yield* blocks.get(credential.id))?.outcome).toBeUndefined()
      // Told once, and told not to retry.
      expect(woken).toEqual([sessionID])
    }),
  )

  it.effect("reads the blocked marker only from a well-formed tool failure", () =>
    Effect.sync(() => {
      expect(SessionBlock.marker({ blocked: { kind: "credential", summary: "x" } })).toEqual({ kind: "credential", summary: "x" })
      expect(SessionBlock.marker({ blocked: { kind: "nope", summary: "x" } })).toBeUndefined()
      expect(SessionBlock.marker({ blocked: "x" })).toBeUndefined()
      expect(SessionBlock.marker(undefined)).toBeUndefined()
    }),
  )
})
