import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Context, Effect, Layer, Stream } from "effect"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { HarnessVersions } from "@opencode/core/version/record"
import { HarnessEvent } from "@opencode/schema/harness-event"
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
    AppNodeBuilder.build(LayerNode.group([HarnessVersions.node, SkillPool.node, Database.node, Bus.node]), [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
    ]),
    scope,
  )
  return { versions: Context.get(context, HarnessVersions.Service), pool: Context.get(context, SkillPool.Service), bus: Context.get(context, Bus.Service) }
})

const change = (what: string) => ({ kind: "config" as const, what, why: "test", madeBy: "you" })

describe("V4: every change to the harness gets a version id", () => {
  it.effect("ids count up, each points at the one before, and the event carries the person and the id", () =>
    Effect.gen(function* () {
      const h = yield* open
      const seen: string[] = []
      yield* h.bus.subscribe(HarnessEvent.VersionRecorded).pipe(
        Stream.runForEach((event) => Effect.sync(() => void seen.push(`${event.data.versionID}<-${event.data.parent ?? "none"}:${event.data.person.slice(0, 4)}`))),
        Effect.forkScoped({ startImmediately: true }),
      )
      const a = yield* h.versions.record(change("rollover trigger 60%"))
      const b = yield* h.versions.record({ ...change("router ranks skills"), kind: "code", madeBy: "/evolve", status: "trial", scoreBefore: 16, scoreAfter: 17 })
      expect([a.id, a.parent, b.id, b.parent]).toEqual(["hv_0000", null, "hv_0001", "hv_0000"])
      yield* Effect.promise(() => Bun.sleep(50))
      expect(seen).toEqual(["hv_0000<-none:per_", "hv_0001<-hv_0000:per_"])
      expect(yield* h.versions.setStatus("hv_0001", "kept", 18)).toBe(true)
      expect(yield* h.versions.setStatus("hv_9999", "kept")).toBe(false)
      expect((yield* h.versions.history(5)).map((row) => [row.id, row.status, row.score_after])).toEqual([["hv_0001", "kept", 18], ["hv_0000", "kept", null]])
    }),
  )

  it.effect("changes recorded at the same moment still get distinct, ordered ids", () =>
    Effect.gen(function* () {
      const h = yield* open
      const rows = yield* Effect.all(Array.from({ length: 6 }, (_, index) => h.versions.record(change(`change ${index}`))), { concurrency: "unbounded" })
      expect(new Set(rows.map((row) => row.id)).size).toBe(6)
      expect((yield* h.versions.history(10)).map((row) => row.id)).toEqual(["hv_0005", "hv_0004", "hv_0003", "hv_0002", "hv_0001", "hv_0000"])
    }),
  )

  it.effect("UPGRADE_HISTORY is generated from the records, oldest first, and escapes table characters", () =>
    Effect.gen(function* () {
      const h = yield* open
      yield* h.versions.record(change("a | b"))
      yield* h.versions.record({ ...change("second"), status: "quarantined", scoreBefore: 1, scoreAfter: 2 })
      const text = HarnessVersions.markdown(yield* h.versions.history(10))
      expect(text).toContain("Generated from the version records")
      expect(text.indexOf("hv_0000")).toBeLessThan(text.indexOf("hv_0001"))
      expect(text).toContain("a \\| b")
      expect(text).toContain("quarantined | 1 → 2 |")
    }),
  )

  it.effect("choosing or changing the state of a skill version is recorded", () =>
    Effect.gen(function* () {
      const h = yield* open
      const root = (yield* tmpdirScoped()).path
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(root, "pdf"), { recursive: true })
        await fs.writeFile(path.join(root, "pdf", "SKILL.md"), "# pdf")
      })
      const entry = yield* h.pool.add(path.join(root, "pdf"), "active")
      yield* h.pool.choose("pdf", entry.hash)
      yield* h.pool.setState("pdf", entry.hash, "draft")
      const rows = yield* h.versions.history(5)
      expect(rows.map((row) => [row.kind, row.status])).toEqual([["skill", "quarantined"], ["skill", "kept"]])
      expect(rows[1]!.snapshot).toBe(entry.hash)
    }),
  )
})
