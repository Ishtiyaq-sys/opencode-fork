import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Skill } from "@opencode/core/skill"
import { Config } from "@opencode/core/config"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Flag } from "@opencode/core/flag"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { SkillRuntimes } from "@opencode/core/skill-runtime/runtime"
import { SkillTool } from "@opencode/core/tool/plugin/skill"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { SkillRuntimePlugin } from "@opencode/core/plugin/skill-runtime"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Tool } from "@opencode/core/tool"
import { Image } from "@opencode/core/image"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { imagePassthrough } from "./lib/image"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

const skillToolNode = makeLocationNode({
  name: "test/skill-tool-runtime-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(SkillTool.Plugin)),
  deps: [Tool.node, FSUtil.node, Skill.node, Permission.node, Flag.node, SkillPool.node, SkillRuntimes.node],
})

const on = testEffect(Layer.succeed(Flag.Overrides, "skill_pool,skill_runtime"))
const off = testEffect(Layer.succeed(Flag.Overrides, "skill_pool"))

const layer = AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, Skill.node, Config.node, Bus.node, SkillPool.node, SkillRuntimes.node]), [
  Config.node.replace(Config.testLayer()),
  Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
  Image.node.replace(imagePassthrough),
  Database.node.replace(Database.configured({ path: ":memory:" })),
  Global.node.replace(tempGlobalLayer),
])

const loadWithPackage = Effect.gen(function* () {
  const tmp = yield* tmpdirScoped()
  const directory = path.join(tmp.path, "pdf")
  const file = path.join(directory, "SKILL.md")
  yield* Effect.promise(async () => {
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(file, "---\nname: pdf\ndescription: pdf things\n---\nrules\n")
    await fs.writeFile(path.join(directory, "package.json"), '{"name":"pdf","dependencies":{}}')
  })
  yield* (yield* Skill.Service).transform((editor) =>
    editor.add(Skill.Info.make({ id: Skill.ID.make("pdf"), name: Skill.Name.make("pdf"), description: "pdf things", path: AbsolutePath.make(file), content: "rules" })),
  )
  yield* executeTool(yield* Tool.Service, {
    sessionID: Session.ID.make("ses_rt"),
    ...toolIdentity,
    call: { type: "tool-call", id: "call-rt", name: "skill", input: { id: "pdf" } },
  })
  return (yield* SkillRuntimes.Service.pipe(Effect.flatMap((runtimes) => runtimes.env("ses_rt")))).PATH
})

describe("X16: loading a skill installs its dependencies once and puts them on the session's shell PATH", () => {
  on.live("with skill_runtime on, the session's PATH names the runtime built for the skill's hash", () =>
    loadWithPackage.pipe(
      Effect.map((path) => expect(path).toMatch(/skill-runtime\/[0-9a-f]+\/node_modules\/\.bin$/)),
      Effect.provide(layer),
    ),
  )

  off.live("without it nothing is built", () =>
    loadWithPackage.pipe(Effect.map((path) => expect(path).toBeUndefined()), Effect.provide(layer)),
  )
})

describe("X16: the shell of a session that loaded the skill finds its runtime first", () => {
  on.live("PATH and NODE_PATH are prepended for that session only", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(tmp.path, "package.json"), '{"name":"s"}'))
      const runtimes = yield* SkillRuntimes.Service
      const hooks = yield* PluginHooks.Service
      yield* SkillRuntimePlugin.Plugin.effect({
        shell: { hook: (name: "create.before", callback: Parameters<typeof hooks.register<"shell", "create.before">>[2]) => hooks.register("shell", name, callback) },
      } as unknown as Context)
      yield* runtimes.ensure({ sessionID: "ses_one", skillDirectory: tmp.path, hash: "h1" })
      const start = (sessionID: string) =>
        hooks.trigger("shell", "create.before", { command: "ls", sessionID, cwd: "/", timeout: 1, shell: "/bin/sh", env: { PATH: "/usr/bin" } })
      const one = yield* start("ses_one")
      expect(one.env.PATH).toMatch(/node_modules\/\.bin:\/usr\/bin$/)
      expect(one.env.NODE_PATH).toContain("node_modules")
      expect((yield* start("ses_two")).env).toEqual({ PATH: "/usr/bin" })
    }).pipe(Effect.provide(AppNodeBuilder.build(LayerNode.group([SkillRuntimes.node, PluginHooks.node]), [Global.node.replace(tempGlobalLayer)]))),
  )
})
