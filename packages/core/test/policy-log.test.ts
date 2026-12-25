import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { PermissionSaved } from "@opencode/core/permission/saved"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PolicyLog } from "@opencode/core/policy/log"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionTable } from "@opencode/core/session/sql"
import { SessionStore } from "@opencode/core/session/store"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { location } from "./fixture/location"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const current = Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make("/project") })))

const harness = (enabled: boolean) =>
  testEffect(
    AppNodeBuilder.build(
      LayerNode.group([Database.node, Bus.node, SessionStore.node, PermissionSaved.node, Agent.node, Permission.node, PolicyLog.node, PluginHooks.node]),
      [
        Location.node.replace(current),
        Global.node.replace(tempGlobalLayer),
        Flag.node.replace(
          Flag.testLayer([new Document({ type: "document", info: new Info({ experimental: new ConfigExperimental.Info({ policy_point: enabled }) }) })]),
        ),
      ],
    ),
  )

const sessionID = Session.ID.make("ses_policy")
const setup = (rules: Permission.Ruleset) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).onConflictDoNothing().run().pipe(Effect.orDie)
    yield* db
      .insert(SessionTable)
      .values({ id: sessionID, project_id: Project.ID.global, slug: "p", directory: "/project", title: "p", version: "t", agent: Agent.ID.make("test") })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    const agents = yield* Agent.Service
    yield* agents.transform((editor) =>
      editor.update(Agent.ID.make("test"), (agent) => {
        agent.permissions = [...rules]
      }),
    )
  })

const input = (action: string, resource: string) => ({ id: Permission.ID.create(), sessionID, action, resources: [resource] }) satisfies Permission.AssertInput

describe("X3: one recorded decision per action", () => {
  const on = harness(true)

  on.effect("an allow and a deny by rule are recorded with the rule that decided them", () =>
    Effect.gen(function* () {
      yield* setup([
        { action: "read", resource: "*", effect: "allow" },
        { action: "shell", resource: "rm *", effect: "deny" },
      ])
      const permission = yield* Permission.Service
      yield* permission.assert(input("read", "src/a.ts"))
      yield* permission.assert(input("shell", "rm -rf /")).pipe(Effect.flip)
      const log = (yield* (yield* PolicyLog.Service).forSession(sessionID, 10)).toReversed()
      expect(log.map((row) => `${row.decision}:${row.stage}`)).toEqual(["allow:rule", "deny:rule"])
      expect(log[0]!.reason).toBe("rule allow read *")
      expect(log[1]!.reason).toBe("rule deny shell rm *")
      expect(log.every((row) => row.chain === "chn_policy")).toBe(true)
    }),
  )

  on.effect("a plugin hook that denies is named as the stage, with its own message", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "edit", resource: "*", effect: "allow" }])
      const hooks = yield* PluginHooks.Service
      yield* hooks.register("permission", "evaluate", (event) =>
        Effect.sync(() => {
          event.effect = "deny"
          event.message = "the Keel gate refuses this file"
        }),
      )
      yield* (yield* Permission.Service).assert(input("edit", "secrets.env")).pipe(Effect.flip)
      const row = (yield* (yield* PolicyLog.Service).forSession(sessionID, 1))[0]!
      expect([row.decision, row.stage, row.reason]).toEqual(["deny", "hook", "the Keel gate refuses this file"])
    }),
  )

  on.effect("a request nobody can approve is recorded as an unattended denial", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "shell", resource: "*", effect: "ask" }])
      yield* (yield* Permission.Service).assert(input("shell", "git push")).pipe(Effect.flip, Effect.provideService(Permission.Unattended, []))
      const row = (yield* (yield* PolicyLog.Service).forSession(sessionID, 1))[0]!
      expect([row.decision, row.stage]).toEqual(["deny", "unattended"])
    }),
  )

})
