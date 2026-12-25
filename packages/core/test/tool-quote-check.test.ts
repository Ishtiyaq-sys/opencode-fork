import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { FileAccess } from "@opencode/core/file-access"
import { FileMutation } from "@opencode/core/file-mutation"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { ToolOutput } from "@opencode/core/tool-output"
import { QuoteCheckTool } from "@opencode/core/tool/plugin/quote-check"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity } from "./lib/tool"

const node = makeLocationNode({
  name: "test/quote-check-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(QuoteCheckTool.Plugin)),
  deps: [Tool.node, FileAccess.node, FileMutation.node, Config.node, Flag.node, Location.node],
})

const withTool = <A, E, R>(directory: string, body: (registry: Tool.Interface) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    return yield* body(yield* Tool.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, FileAccess.node, FileMutation.node, node]), [
        Location.node.replace(
          Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }))),
        ),
        Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
        Config.node.replace(Config.testLayer()),
      ]),
    ),
  )

const call = (input: typeof QuoteCheckTool.Input.Type) => ({
  sessionID: Session.ID.make("ses_quote_check_test"),
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-quote", name: "quote_check", input },
})

const on = testEffect(Layer.succeed(Flag.Overrides, "quote_check"))
const off = testEffect(Layer.succeed(Flag.Overrides, ""))
const text = "The rate is 5%. However, it may change. Stable otherwise."

describe("QuoteCheckTool", () => {
  on.live("passes exact quotes and says where a moved one really is", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, (registry) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "doc.txt"), text))
          const good = yield* executeTool(registry, call({ source: "doc.txt", quotes: [{ text: "The rate is 5%.", start: 0, end: 15 }] }))
          expect(good.status).toBe("completed")
          expect(JSON.stringify(good)).toContain("All 1 quote(s) match")
          const moved = yield* executeTool(registry, call({ source: "doc.txt", quotes: [{ text: "Stable otherwise.", start: 0, end: 17 }] }))
          expect(JSON.stringify(moved)).toContain("do not match")
          expect(JSON.stringify(moved)).toContain("the text is at 40")
        }),
      ),
    ),
  )

  on.live("lists a claim set against another for a person, and pins a saved tool output that passes", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, (registry) =>
        Effect.gen(function* () {
          const dir = path.join(tmp.path, ToolOutput.DIRECTORY)
          yield* Effect.promise(() => fs.mkdir(dir))
          const saved = path.join(dir, "tool_x")
          yield* Effect.promise(() => fs.writeFile(saved, text))
          const result = yield* executeTool(
            registry,
            call({ source: saved, quotes: [{ text: "The rate is 5%.", start: 0, end: 15, paragraph: "The rate is 5%, however it may change." }] }),
          )
          expect(JSON.stringify(result)).toContain("For a person to read")
          expect(JSON.stringify(result)).toContain("pinned")
          expect(yield* Effect.promise(() => Bun.file(ToolOutput.pinMarker(saved)).exists())).toBe(true)
        }),
      ),
    ),
  )

  off.live("is not offered without the quote_check flag", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, (registry) =>
        Effect.gen(function* () {
          expect((yield* toolDefinitions(registry)).map((tool) => tool.name)).not.toContain("quote_check")
        }),
      ),
    ),
  )
})
