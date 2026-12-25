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
import { SkillTool } from "@opencode/core/tool/plugin/skill"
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
  name: "test/skill-tool-pinned-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(SkillTool.Plugin)),
  deps: [Tool.node, FSUtil.node, Skill.node, Permission.node, Flag.node, SkillPool.node],
})

const on = testEffect(Layer.succeed(Flag.Overrides, "skill_pool"))

describe("Y8: a session keeps the skill version it first loaded", () => {
  on.live("an update that lands mid-session shows in the next session, not this one", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const directory = path.join(tmp.path, "pdf")
      const file = path.join(directory, "SKILL.md")
      const write = (text: string) =>
        Effect.promise(async () => {
          await fs.mkdir(directory, { recursive: true })
          await fs.writeFile(file, `---\nname: pdf\ndescription: pdf things\n---\n${text}\n`)
        })
      const skills = yield* Skill.Service
      const tools = yield* Tool.Service
      const publish = (text: string) =>
        write(text).pipe(
          Effect.andThen(
            skills.transform((editor) =>
              editor.add(
                Skill.Info.make({ id: Skill.ID.make("pdf"), name: Skill.Name.make("pdf"), description: "pdf things", path: AbsolutePath.make(file), content: text }),
              ),
            ),
          ),
        )
      const load = (session: string) =>
        executeTool(tools, { sessionID: Session.ID.make(session), ...toolIdentity, call: { type: "tool-call", id: `call-${session}-${Math.random()}`, name: "skill", input: { id: "pdf" } } }).pipe(
          Effect.map((result) => JSON.stringify(result)),
        )

      yield* publish("VERSION ONE rules")
      expect(yield* load("ses_a")).toContain("VERSION ONE")

      // The skill is updated on disk (skill_update pulled it) while session A is still running.
      yield* publish("VERSION TWO rules")
      const again = yield* load("ses_a")
      expect(again).toContain("VERSION ONE")
      expect(again).not.toContain("VERSION TWO")
      expect(again).toContain("keeps the version of this skill it loaded first")

      // A session that starts afterwards gets the new version.
      expect(yield* load("ses_b")).toContain("VERSION TWO")
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Tool.node, skillToolNode, Skill.node, Config.node, Bus.node, SkillPool.node]), [
          Config.node.replace(Config.testLayer()),
          Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
          Image.node.replace(imagePassthrough),
          Database.node.replace(Database.configured({ path: ":memory:" })),
          Global.node.replace(tempGlobalLayer),
        ]),
      ),
    ),
  )
})
