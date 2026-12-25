import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { ReviewTool } from "@opencode/core/tool/plugin/review"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity } from "./lib/tool"

const node = makeLocationNode({
  name: "test/review-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(ReviewTool.Plugin)),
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

const input = { kind: "email" as const, title: "Q3 update", content: "Hi team,\nThe launch moved to May." }
const call = {
  sessionID: Session.ID.make("ses_review_test"),
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-review", name: "review", input },
}

const on = testEffect(Layer.succeed(Flag.Overrides, "review"))
const off = testEffect(Layer.succeed(Flag.Overrides, ""))

describe("ReviewTool", () => {
  on.live("asks once with the work and its hash, with no always option, and says it was approved", () =>
    withTempDir((tmp) => {
      const asks: Array<Parameters<Permission.Interface["assert"]>[0]> = []
      return withTool(
        tmp.path,
        (registry) =>
          Effect.gen(function* () {
            const result = yield* executeTool(registry, call)
            expect(result.status).toBe("completed")
            expect(asks).toHaveLength(1)
            expect(asks[0]).toMatchObject({
              action: "review",
              metadata: { review: { kind: "email", title: "Q3 update", content: input.content, truncated: false } },
            })
            expect(asks[0]!.save).toBeUndefined()
            expect(JSON.stringify(result)).toContain("Approved by the person")
          }),
        (ask) => Effect.sync(() => void asks.push(ask)),
      )
    }),
  )

  on.live("a long text is shortened on the card but the hash covers all of it", () =>
    Effect.sync(() => {
      const long = { ...input, content: "x".repeat(ReviewTool.SHOWN + 10) }
      const shown = ReviewTool.metadata(long).review
      expect(shown.content).toHaveLength(ReviewTool.SHOWN)
      expect(shown.truncated).toBe(true)
      expect(shown.hash).not.toBe(ReviewTool.metadata({ ...long, content: "x".repeat(ReviewTool.SHOWN) }).review.hash)
    }),
  )

  on.live("a declined review is an error that carries the person's note", () =>
    withTempDir((tmp) =>
      withTool(
        tmp.path,
        (registry) =>
          Effect.gen(function* () {
            const result = yield* executeTool(registry, call)
            expect(result.status).toBe("error")
            expect(JSON.stringify(result)).toContain("make it shorter")
          }),
        () => Effect.fail(new Error("make it shorter")) as never,
      ),
    ),
  )

  off.live("is not offered without the review flag", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, (registry) =>
        Effect.gen(function* () {
          expect((yield* toolDefinitions(registry)).map((tool) => tool.name)).not.toContain("review")
        }),
      ),
    ),
  )
})
