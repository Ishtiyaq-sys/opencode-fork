import { Database as Sqlite } from "bun:sqlite"
import { afterEach, beforeEach, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { killAt } from "./lib/kill"

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "event-kill-"))
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

// Publishes one durable event through the real Bus and Database on a file. `commit` runs inside the event's transaction, so
// `hold` pauses the process with the event row and its sequence row written but not committed.
const publish = (file: string, id: string, hold: boolean) => `
  import { Effect, Layer, Schema } from "effect"
  import { Bus } from "@opencode/core/bus"
  import { Database } from "@opencode/core/database/database"
  import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
  import { LayerNode } from "@opencode/util/effect/layer-node"
  import { Global } from "@opencode/util/global"
  const Sent = Bus.durable({ type: "test.kill", durable: { version: 1, aggregate: "id" }, schema: { id: Schema.String } })
  const layer = AppNodeBuilder.build(LayerNode.group([Global.node, Database.node, Bus.node]), [
    Global.node.replace(Global.layerWith({ data: ${JSON.stringify(path.dirname(file))} })),
    Database.node.replace(Database.layer({ path: ${JSON.stringify(file)} })),
    Bus.node.replace(Bus.configured({ persist: true })),
  ])
  await Effect.gen(function* () {
    const bus = yield* Bus.Service
    yield* bus.publish(Sent, { id: ${JSON.stringify(id)} }, { commit: () => Effect.sync(() => {
      if (${hold}) { console.log("IN_TRANSACTION"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000) }
    }) })
    console.log("PUBLISHED")
  }).pipe(Effect.provide(layer), Effect.runPromise)`

const rows = (file: string, id: string) => {
  const db = new Sqlite(file, { readonly: true })
  try {
    return {
      events: db.query("select count(*) n from event where aggregate_id = ?").get(id) as { n: number },
      sequences: db.query("select count(*) n from event_sequence where aggregate_id = ?").get(id) as { n: number },
    }
  } finally {
    db.close()
  }
}

test("a kill -9 inside the event transaction leaves neither the event nor its sequence row", async () => {
  const file = path.join(dir, "kill.db")
  await killAt(publish(file, "agg_killed", true), "IN_TRANSACTION", {})
  expect(rows(file, "agg_killed")).toEqual({ events: { n: 0 }, sequences: { n: 0 } })
})

test("the same publish that finishes is kept, event and sequence together", async () => {
  const file = path.join(dir, "kept.db")
  const child = Bun.spawn(["bun", "-e", publish(file, "agg_kept", false)], { stdout: "pipe", stderr: "pipe" })
  expect(await child.exited).toBe(0)
  expect(rows(file, "agg_kept")).toEqual({ events: { n: 1 }, sequences: { n: 1 } })
})
