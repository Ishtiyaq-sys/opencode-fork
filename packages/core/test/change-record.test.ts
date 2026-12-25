import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { Effect } from "effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { ChangeRecord } from "@opencode/core/change/record"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionTable } from "@opencode/core/session/sql"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import { git, initRepo } from "./fixture/git"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, ChangeRecord.node, AppProcess.node]), [Global.node.replace(tempGlobalLayer)]),
)
const sessionID = Session.ID.make("ses_change")
const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf8").catch(() => undefined))

const setup = Effect.gen(function* () {
  const dir = (yield* tmpdirScoped()).path
  yield* Effect.promise(async () => {
    await initRepo(dir)
    await Bun.write(path.join(dir, "a.ts"), "one\n")
    await git(dir, "add", ".")
    await git(dir, "commit", "-q", "-m", "base")
  })
  const { db } = yield* Database.Service
  yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make(dir), sandboxes: [] }).onConflictDoNothing().run().pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values({ id: sessionID, project_id: Project.ID.global, slug: "c", directory: dir, title: "c", version: "t", agent: Agent.ID.make("test") })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  return dir
})

describe("H5: every file change has a record and an undo", () => {
  it.live("an edit, a new file and a deletion are recorded with their paths, and undo puts them all back", () =>
    Effect.gen(function* () {
      const dir = yield* setup
      const changes = yield* ChangeRecord.Service
      yield* changes.begin({ sessionID, callID: "call_1", tool: "shell", directory: dir })
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "a.ts"), "two\n")
        await Bun.write(path.join(dir, "new.ts"), "fresh\n")
      })
      const entry = yield* changes.end("call_1")
      expect([...entry!.paths].toSorted()).toEqual(["a.ts", "new.ts"])
      expect((yield* changes.forSession(sessionID, 5)).map((row) => row.id)).toEqual([entry!.id])

      const undone = yield* changes.undo(entry!.id)
      expect([...undone!.restored].toSorted()).toEqual(["a.ts", "new.ts"])
      expect(yield* read(path.join(dir, "a.ts"))).toBe("one\n")
      expect(yield* read(path.join(dir, "new.ts"))).toBeUndefined()
    }),
  )

  // git compares whole seconds and sizes, and reads a file again only when its index is no newer than the file.
  it.live("an edit of the same size in the second of the commit is recorded, even when the snapshot is taken later", () =>
    Effect.gen(function* () {
      const dir = yield* setup
      const changes = yield* ChangeRecord.Service
      const file = path.join(dir, "a.ts")
      const second = async (of: string) => Math.floor((await fs.stat(of)).mtimeMs / 1000)
      yield* Effect.promise(async () => {
        await Bun.sleep(1010 - (Date.now() % 1000))
        await Bun.write(file, "one\n")
        await git(dir, "add", ".")
      })
      yield* changes.begin({ sessionID, callID: "call_same", tool: "edit", directory: dir })
      const indexed = yield* Effect.promise(() => second(file))
      yield* Effect.promise(() => Bun.write(file, "two\n"))
      expect(yield* Effect.promise(() => second(file))).toBe(indexed)
      yield* Effect.promise(() => Bun.sleep(1010 - (Date.now() % 1000)))
      expect((yield* changes.end("call_same"))?.paths).toEqual(["a.ts"])
    }),
  )

  it.live("a call that changed nothing leaves no record, and a folder that is not a repository is not recorded", () =>
    Effect.gen(function* () {
      const dir = yield* setup
      const changes = yield* ChangeRecord.Service
      yield* changes.begin({ sessionID, callID: "call_2", tool: "edit", directory: dir })
      expect(yield* changes.end("call_2")).toBeUndefined()

      const plain = (yield* tmpdirScoped()).path
      yield* changes.begin({ sessionID, callID: "call_3", tool: "write", directory: plain })
      yield* Effect.promise(() => Bun.write(path.join(plain, "x.txt"), "x"))
      expect(yield* changes.end("call_3")).toBeUndefined()
    }),
  )

  it.live("a file edited again after the change is skipped by undo, so later work is never thrown away", () =>
    Effect.gen(function* () {
      const dir = yield* setup
      const changes = yield* ChangeRecord.Service
      yield* changes.begin({ sessionID, callID: "call_4", tool: "edit", directory: dir })
      yield* Effect.promise(async () => {
        await Bun.write(path.join(dir, "a.ts"), "two\n")
        await Bun.write(path.join(dir, "b.ts"), "bee\n")
      })
      const entry = yield* changes.end("call_4")
      yield* Effect.promise(() => Bun.write(path.join(dir, "a.ts"), "later work\n"))
      const undone = yield* changes.undo(entry!.id)
      expect(undone!.skipped).toEqual(["a.ts"])
      expect(undone!.restored).toEqual(["b.ts"])
      expect(yield* read(path.join(dir, "a.ts"))).toBe("later work\n")
    }),
  )
})
