import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect, Layer } from "effect"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { Tool } from "@opencode/core/tool"
import { SkillPoolTool } from "@opencode/core/tool/plugin/skill-pool"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { location } from "./fixture/location"
import { tempGlobalLayer } from "./fixture/global"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolIdentity } from "./lib/tool"

const node = makeLocationNode({
  name: "test/skill-pool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(SkillPoolTool.Plugin)),
  deps: [Tool.node, Permission.node, Config.node, Flag.node, Location.node, SkillPool.node],
})

const withTool = <A, E, R>(
  directory: string,
  body: (registry: Tool.Interface, pool: SkillPool.Interface) => Effect.Effect<A, E, R>,
  assert: Permission.Interface["assert"] = () => Effect.void,
) =>
  Effect.gen(function* () {
    return yield* body(yield* Tool.Service, yield* SkillPool.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, SkillPool.node, node]), [
        Location.node.replace(
          Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }))),
        ),
        Permission.node.replace(permissionLayer({ assert })),
        Config.node.replace(Config.testLayer()),
        Database.node.replace(Database.configured({ path: ":memory:" })),
        Global.node.replace(tempGlobalLayer),
      ]),
    ),
  )

const call = (input: Record<string, unknown>) => ({
  sessionID: Session.ID.make("ses_pool_test"),
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-pool", name: "skill_pool", input },
})

const on = testEffect(Layer.succeed(Flag.Overrides, "skill_pool"))

describe("SkillPoolTool (P1, P3)", () => {
  on.live("import asks first, then copies the skills in; choose and state ask too; list and duplicates do not", () =>
    withTempDir((tmp) => {
      const asks: string[] = []
      return withTool(
        tmp.path,
        (registry, pool) =>
          Effect.gen(function* () {
            yield* Effect.promise(async () => {
              for (const [folder, text] of [["src/a/pdf", "# a"], ["src/b/pdf", "# b"]] as const) {
                await fs.mkdir(path.join(tmp.path, folder), { recursive: true })
                await fs.writeFile(path.join(tmp.path, folder, "SKILL.md"), text)
              }
            })
            const imported = yield* executeTool(registry, call({ action: "import", path: path.join(tmp.path, "src") }))
            expect(imported.status).toBe("completed")
            expect(asks).toEqual([`import ${path.join(tmp.path, "src")}`])
            expect((yield* pool.list("library")).length).toBe(2)

            const listed = yield* executeTool(registry, call({ action: "duplicates" }))
            expect(JSON.stringify(listed)).toContain('pdf')
            expect(asks).toHaveLength(1)

            const [first, second] = (yield* pool.list()).map((row) => row.hash)
            yield* executeTool(registry, call({ action: "choose", name: "pdf", hash: first }))
            yield* executeTool(registry, call({ action: "state", name: "pdf", hash: second, state: "disabled" }))
            expect(asks).toHaveLength(3)
            expect((yield* pool.list()).find((row) => row.hash === first)?.chosen).toBe(true)
            expect((yield* pool.list()).find((row) => row.hash === second)?.state).toBe("disabled")
          }),
        (ask) => Effect.sync(() => void asks.push(ask.resources[0]!)),
      )
    }),
  )

  on.live("a missing field is a clear error, not a crash", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, (registry) =>
        Effect.gen(function* () {
          const result = yield* executeTool(registry, call({ action: "choose", name: "pdf" }))
          expect(result.status).toBe("error")
          expect(JSON.stringify(result)).toContain("choose needs hash")
        }),
      ),
    ),
  )

})
