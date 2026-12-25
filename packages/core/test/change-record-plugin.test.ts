import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { Effect, Layer } from "effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { ChangeRecord } from "@opencode/core/change/record"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { ChangeRecordPlugin } from "@opencode/core/plugin/change-record"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionTable } from "@opencode/core/session/sql"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import type { Context } from "@opencode/plugin/effect/plugin"
import { git, initRepo } from "./fixture/git"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const sessionID = Session.ID.make("ses_change_plugin")
const directory = { current: "" }

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, ChangeRecord.node, AppProcess.node, PluginHooks.node, Flag.node, Session.node]), [
    Global.node.replace(tempGlobalLayer),
    Flag.node.replace(
      Flag.testLayer([new Document({ type: "document", info: new Info({ experimental: new ConfigExperimental.Info({ change_record: true }) }) })]),
    ),
    Session.node.replace(
      Layer.succeed(Session.Service, {
        get: () => Effect.succeed({ location: { directory: AbsolutePath.make(directory.current) } }),
      } as unknown as Session.Interface),
    ),
  ]),
)

describe("Y12: a Code Mode program is recorded once, by its outer call", () => {
  it.live("a direct write is recorded, a program's outer call is recorded, and its inner calls add no second record", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      directory.current = dir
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

      const hooks = yield* PluginHooks.Service
      const ctx = {
        tool: {
          hook: (name: "execute.before" | "execute.after", callback: never) => hooks.register("tool", name, callback),
        },
      } as unknown as Context
      yield* ChangeRecordPlugin.Plugin.effect(ctx)
      const changes = yield* ChangeRecord.Service

      const call = (tool: string, id: string, codemode: boolean, write: () => Promise<unknown>) =>
        Effect.gen(function* () {
          const base = { tool, codemode, sessionID, agent: Agent.ID.make("test"), messageID: "msg_1", id, input: {} } as never
          yield* hooks.trigger("tool", "execute.before", base)
          yield* Effect.promise(write)
          yield* hooks.trigger("tool", "execute.after", { ...(base as object), status: "completed", result: { content: [] } } as never)
        })
      const edit = (file: string, text: string) => () => Bun.write(path.join(dir, file), text)

      // A direct edit call.
      yield* call("edit", "call_direct", false, edit("a.ts", "two\n"))
      // A Code Mode program: the outer call, with two inner calls that each write a file.
      yield* Effect.gen(function* () {
        const outer = { tool: "execute", codemode: false, sessionID, agent: Agent.ID.make("test"), messageID: "msg_2", id: "call_msg_2_execute", input: {} } as never
        yield* hooks.trigger("tool", "execute.before", outer)
        yield* call("write", "call_msg_2_0", true, edit("b.ts", "bee\n"))
        yield* call("write", "call_msg_2_1", true, edit("c.ts", "sea\n"))
        yield* hooks.trigger("tool", "execute.after", { ...(outer as object), status: "completed", result: { content: [] } } as never)
      })
      // A read-only program records nothing.
      yield* call("execute", "call_msg_3_execute", false, async () => undefined)

      const rows = yield* changes.forSession(sessionID, 10)
      expect(rows.map((row) => row.call_id).toSorted()).toEqual(["call_direct", "call_msg_2_execute"])
      expect([...rows.find((row) => row.call_id === "call_msg_2_execute")!.paths].toSorted()).toEqual(["b.ts", "c.ts"])
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "a.ts"), "utf8"))).toBe("two\n")
    }),
  )
})
