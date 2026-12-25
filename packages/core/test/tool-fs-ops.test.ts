import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Config } from "@opencode/core/config"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { FileAccess } from "@opencode/core/file-access"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileWrite } from "@opencode/core/file-write"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { FsOpsTool } from "@opencode/core/tool/plugin/fs-ops"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "./fixture/location"
import { withTempDir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, registerToolPlugin, toolDefinitions, toolIdentity } from "./lib/tool"

const node = makeLocationNode({
  name: "test/fs-ops-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(FsOpsTool.Plugin)),
  deps: [Tool.node, FileWrite.node, Config.node, Flag.node, Location.node],
})

const sessionID = Session.ID.make("ses_fs_ops_test")

const withTool = <A, E, R>(
  directory: string,
  vcs: Project.Vcs | undefined,
  body: (registry: Tool.Interface) => Effect.Effect<A, E, R>,
  assert: Permission.Interface["assert"] = () => Effect.void,
) =>
  Effect.gen(function* () {
    return yield* body(yield* Tool.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, FileAccess.node, FileMutation.node, node]), [
        Location.node.replace(
          Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }, { vcs }))),
        ),
        Formatter.node.replace(Layer.mock(Formatter.Service, { file: () => Effect.succeed(false) })),
        Permission.node.replace(permissionLayer({ assert })),
        Config.node.replace(Config.testLayer()),
      ]),
    ),
  )

const call = (input: typeof FsOpsTool.Input.Type) => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id: "call-fs", name: "fs_ops", input },
})

const it = testEffect(Layer.succeed(Flag.Overrides, "fs_ops"))
const exists = (file: string) => fs.access(file).then(() => true, () => false)

describe("FsOpsTool", () => {
  it.live("copies, moves and trashes a file, and never overwrites", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, undefined, (registry) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "a.txt"), "hello"))
          const first = yield* executeTool(registry, call({ action: "copy", from: "a.txt", to: "sub/b.txt" }))
          expect(first.status).toBe("completed")
          expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "sub", "b.txt"), "utf8"))).toBe("hello")
          expect((yield* executeTool(registry, call({ action: "move", from: "sub/b.txt", to: "c.txt" }))).status).toBe("completed")
          expect(yield* Effect.promise(() => exists(path.join(tmp.path, "sub", "b.txt")))).toBe(false)
          const refused = yield* executeTool(registry, call({ action: "copy", from: "a.txt", to: "c.txt" }))
          expect(refused.status).toBe("error")
          expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "c.txt"), "utf8"))).toBe("hello")
          expect((yield* executeTool(registry, call({ action: "trash", from: "c.txt" }))).status).toBe("completed")
          expect(yield* Effect.promise(() => exists(path.join(tmp.path, "c.txt")))).toBe(false)
          const trashed = yield* Effect.promise(() => fs.readdir(path.join(tmp.path, ".opencode", "trash"), { recursive: true }))
          expect(trashed.some((entry) => entry.endsWith("c.txt"))).toBe(true)
        }),
      ),
    ),
  )

  it.live("asks once for a move, covering both paths and saving one rule (CH-43)", () =>
    withTempDir((tmp) => {
      const asks: Array<Parameters<Permission.Interface["assert"]>[0]> = []
      return withTool(
        tmp.path,
        undefined,
        (registry) =>
          Effect.gen(function* () {
            yield* Effect.promise(() => fs.writeFile(path.join(tmp.path, "a.txt"), "hello"))
            expect((yield* executeTool(registry, call({ action: "move", from: "a.txt", to: "b.txt" }))).status).toBe("completed")
            const edits = asks.filter((ask) => ask.action === "edit")
            expect(edits).toHaveLength(1)
            expect([...edits[0]!.resources].sort()).toEqual(["a.txt", "b.txt"])
            expect(edits[0]!.save).toEqual(["*"])
          }),
        (ask) => Effect.sync(() => void asks.push(ask)),
      )
    }),
  )

  it.live("is not offered in a git repository", () =>
    withTempDir((tmp) =>
      withTool(tmp.path, { type: "git" } as Project.Vcs, (registry) =>
        Effect.gen(function* () {
          expect((yield* toolDefinitions(registry)).map((tool) => tool.name)).not.toContain("fs_ops")
        }),
      ),
    ),
  )
})
