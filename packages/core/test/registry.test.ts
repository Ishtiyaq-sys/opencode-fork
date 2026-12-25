import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Context, Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { ExtensionManifest } from "@opencode/core/extension-manifest"
import { Registry } from "@opencode/core/registry/registry"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

const open = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(LayerNode.group([Registry.node, SkillPool.node, Database.node, Bus.node]), [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
    ]),
    scope,
  )
  const root = yield* tmpdirScoped()
  process.env.OPENCODE_HARNESS_HOME = path.join(root.path, "home")
  yield* Effect.addFinalizer(() => Effect.sync(() => void delete process.env.OPENCODE_HARNESS_HOME))
  const skill = Effect.promise(async () => {
    const folder = path.join(root.path, "drafty")
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(folder, "SKILL.md"), "# drafty")
    return folder
  })
  return { registry: Context.get(context, Registry.Service), pool: Context.get(context, SkillPool.Service), skill }
})

describe("X2: one registry", () => {
  it.effect("lists skills, MCP servers and plugins together", () =>
    Effect.gen(function* () {
      const h = yield* open
      yield* h.pool.add(yield* h.skill, "active")
      ExtensionManifest.admit("mcp", "docs", "you")
      ExtensionManifest.admit("plugin", "tidy", "you")
      ExtensionManifest.pin("mcp", "docs", { command: "docs" }, "you")
      const rows = yield* h.registry.rows()
      expect(rows.map((row) => `${row.kind}:${row.name}:${row.state}`).toSorted()).toEqual([
        "mcp:docs:pinned",
        "plugin:tidy:admitted",
        "skill:drafty:active",
      ])
    }),
  )

  it.effect("the admit card holds drafts and held updates until they are dealt with", () =>
    Effect.gen(function* () {
      const h = yield* open
      expect(yield* h.registry.card()).toEqual([])
      yield* h.pool.add(yield* h.skill, "draft")
      yield* h.registry.hold("/skills/x", ["new script scripts/run.sh"])
      yield* h.registry.hold("/skills/x", ["new script scripts/run.sh", "new host evil.test"])
      const card = yield* h.registry.card()
      expect(card.map((item) => item.type)).toEqual(["draft", "held-update"])
      expect(card[1]?.detail).toContain("evil.test")
      yield* h.registry.release("/skills/x")
      expect((yield* h.registry.card()).map((item) => item.type)).toEqual(["draft"])
    }),
  )

  it.effect("a clash verdict is stored by its pair key and overwritten, not duplicated", () =>
    Effect.gen(function* () {
      const h = yield* open
      yield* h.registry.saveVerdict("a:1|b:2#9", [])
      yield* h.registry.saveVerdict("a:1|b:2#9", [{ work: "tone" }])
      yield* h.registry.saveVerdict("a:1|c:3#9", [])
      const rows = yield* h.registry.verdicts()
      expect(rows.map((row) => row.key).toSorted()).toEqual(["a:1|b:2#9", "a:1|c:3#9"])
      expect(rows.find((row) => row.key === "a:1|b:2#9")?.clashes).toEqual([{ work: "tone" }])
    }),
  )
})
