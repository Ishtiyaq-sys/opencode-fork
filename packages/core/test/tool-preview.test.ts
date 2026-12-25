import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { GroupedPreview } from "@opencode/core/grouped-preview"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { PreviewTool } from "@opencode/core/tool/plugin/preview"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity } from "./lib/tool"

const node = makeLocationNode({
  name: "test/preview-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(PreviewTool.Plugin)),
  deps: [Tool.node, Permission.node, Config.node, Flag.node, Location.node],
})

const withTool = <A, E, R>(
  directory: string,
  body: (registry: Tool.Interface) => Effect.Effect<A, E, R>,
  assert: Permission.Interface["assert"] = () => Effect.void,
) =>
  Effect.gen(function* () {
    return yield* body(yield* Tool.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, node]), [
        Location.node.replace(
          Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }))),
        ),
        Permission.node.replace(permissionLayer({ assert })),
        Config.node.replace(Config.testLayer()),
      ]),
    ),
  )

const input = {
  title: "Ship the fix",
  sections: [
    { heading: "Files", lines: ["a.ts", "b.ts"] },
    { heading: "Commit message", lines: ["fix(core): handle the empty case"] },
  ],
}
const call = {
  sessionID: Session.ID.make("ses_preview_test"),
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-preview", name: "preview", input },
}

const on = testEffect(Layer.succeed(Flag.Overrides, "preview"))
const off = testEffect(Layer.succeed(Flag.Overrides, ""))

describe("PreviewTool", () => {
  on.live("asks once with the whole payload and its hash, with no always option", () =>
    withTempDir((tmp) => {
      const asks: Array<Parameters<Permission.Interface["assert"]>[0]> = []
      return withTool(
        tmp.path,
        (registry) =>
          Effect.gen(function* () {
            const result = yield* executeTool(registry, call)
            expect(result.status).toBe("completed")
            expect(asks).toHaveLength(1)
            const hash = GroupedPreview.hash(input.title, input.sections)
            expect(asks[0]).toMatchObject({
              action: "preview",
              resources: [hash],
              metadata: { preview: { title: "Ship the fix", sections: input.sections, hash } },
            })
            expect(asks[0]!.save).toBeUndefined()
            expect(JSON.stringify(result)).toContain(hash.slice(0, 12))
          }),
        (ask) => Effect.sync(() => void asks.push(ask)),
      )
    }),
  )

  on.live("a declined preview is an error the model reads, not a success", () =>
    withTempDir((tmp) =>
      withTool(
        tmp.path,
        (registry) =>
          Effect.gen(function* () {
            const result = yield* executeTool(registry, call)
            expect(result.status).toBe("error")
            expect(JSON.stringify(result)).toContain("The user rejected this request")
          }),
        () => Effect.fail(new Error("The user rejected this request")) as never,
      ),
    ),
  )

  on.live("the same payload always has the same hash, and a changed one does not", () =>
    Effect.sync(() => {
      expect(GroupedPreview.hash("t", input.sections)).toBe(GroupedPreview.hash("t", input.sections))
      expect(GroupedPreview.hash("t", input.sections)).not.toBe(
        GroupedPreview.hash("t", [{ heading: "Files", lines: ["a.ts"] }]),
      )
    }),
  )

  off.live("is not offered without the preview flag", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, (registry) =>
        Effect.gen(function* () {
          expect((yield* toolDefinitions(registry)).map((tool) => tool.name)).not.toContain("preview")
        }),
      ),
    ),
  )
})
