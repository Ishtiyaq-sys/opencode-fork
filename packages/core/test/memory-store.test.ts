import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Database as Sqlite } from "bun:sqlite"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { MemoryStore } from "@opencode/core/memory/store"
import { LaptopMemory } from "@opencode/core/orchestration/laptop/memory"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)

const open = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(LayerNode.group([MemoryStore.node, FSUtil.node]), [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
    ]),
    scope,
  )
  return { store: Context.get(context, MemoryStore.Service), fsutil: Context.get(context, FSUtil.Service), data: Context.get(global, Global.Service).data }
})

describe("X5: one memory store", () => {
  it.effect("imports laptop notes, home memory, lessons and heuristics once, keeps removals removed, and serves laptop memory", () =>
    Effect.gen(function* () {
      const h = yield* open
      const root = yield* tmpdirScoped()
      const laptop = path.join(root.path, "laptop")
      const repo = path.join(root.path, "repo")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(laptop, "apps"), { recursive: true })
        await fs.writeFile(path.join(laptop, "MEMORY.md"), "# Memory\n\n- editor: helix\n- bank: none of your business\n")
        await fs.writeFile(path.join(laptop, "PREFS.md"), "# Preferences\n\n- tone: short\n")
        await fs.writeFile(path.join(laptop, "apps", "gimp.md"), "- export: png\n")
        await fs.mkdir(path.join(h.data, "memory", "prj1", "memory"), { recursive: true })
        await fs.writeFile(path.join(h.data, "memory", "prj1", "memory", "people.md"), "Sam reviews PRs.")
        await fs.mkdir(path.join(repo, ".opencode", "learning"), { recursive: true })
        await fs.mkdir(path.join(repo, ".opencode", "memory"), { recursive: true })
        const db = new Sqlite(path.join(repo, ".opencode", "learning", "lessons.db"))
        db.run("CREATE TABLE learned_lessons (fingerprint_hash TEXT, scope TEXT, lesson TEXT, remedy_command TEXT)")
        db.run("INSERT INTO learned_lessons VALUES ('f1', 'global', 'bun is not on PATH in hooks', 'export PATH=$HOME/.bun/bin:$PATH')")
        db.close()
        await fs.writeFile(path.join(repo, ".opencode", "memory", "distilled_heuristics.json"), JSON.stringify([{ ruleId: "r1", pattern: "run pytest -v" }]))
      })

      const counts = yield* h.store.importLegacy({ laptop, repo })
      expect(counts).toEqual({ laptop: 4, "home-memory": 1, lessons: 1, heuristics: 1 })
      expect((yield* h.store.list("laptop:memory")).map((row) => `${row.key}=${row.value}`).toSorted()).toEqual(["bank=none of your business", "editor=helix"])
      expect((yield* h.store.list("project:prj1"))[0]).toMatchObject({ key: "people.md", value: "Sam reviews PRs.", source: "home-memory" })
      expect((yield* h.store.list("global")).map((row) => row.key).toSorted()).toEqual(["heuristic:r1", "lesson:f1"])

      // Laptop memory now reads and writes the store; the Markdown file is left as it was.
      const memory = (effect: Effect.Effect<unknown, unknown, MemoryStore.Service | FSUtil.Service>) =>
        effect.pipe(Effect.provideService(MemoryStore.Service, h.store), Effect.provideService(FSUtil.Service, h.fsutil))
      const previous = process.env.OPENCODE_HARNESS_HOME
      process.env.OPENCODE_HARNESS_HOME = laptop
      yield* Effect.addFinalizer(() => Effect.sync(() => (previous === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = previous))))
      yield* memory(LaptopMemory.remember("memory", "bank", undefined))
      yield* memory(LaptopMemory.remember("memory", "shell", "fish"))
      expect(yield* memory(LaptopMemory.recall("memory"))).toEqual({ editor: "helix", shell: "fish" })
      expect(yield* Effect.promise(() => Bun.file(path.join(laptop, "MEMORY.md")).text())).toContain("bank: none of your business")

      // A second import adds nothing and does not bring the removed entry back.
      expect(yield* h.store.importLegacy({ laptop, repo })).toEqual({})
      expect((yield* h.store.list("laptop:memory")).map((row) => row.key).toSorted()).toEqual(["editor", "shell"])
    }),
  )
})
