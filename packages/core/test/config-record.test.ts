import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { ConfigRecordPlugin } from "@opencode/core/plugin/config-record"
import { HarnessVersions } from "@opencode/core/version/record"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Document, Event, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const document = (experimental?: ConfigExperimental.Info) => new Document({ type: "document", info: new Info({ experimental }) })

const it = testEffect(
  Config.testLayer([document()]).pipe(
    Layer.provideMerge(
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, IdentityStamp.node, HarnessVersions.node]), [
        Global.node.replace(tempGlobalLayer),
      ]),
    ),
  ),
)

describe("V3/V4: config changes become versions", () => {
  it.live("a flag change is recorded after hv_0000 exists, and not before", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const config = yield* Config.Test
      const versions = yield* HarnessVersions.Service
      yield* ConfigRecordPlugin.Plugin.effect({} as unknown as Context)
      const edit = (budget: boolean) =>
        config.setEntries([document(new ConfigExperimental.Info({ budget }))]).pipe(
          Effect.andThen(bus.publish(Event.Updated, {})),
          Effect.andThen(Effect.promise(() => Bun.sleep(50))),
        )

      yield* edit(true)
      expect(yield* versions.history(5)).toEqual([])

      const base = yield* versions.baseline("abc1234", "you")
      expect(base?.id).toBe("hv_0000")
      expect(base?.snapshot).toBe("abc1234")
      expect(yield* versions.baseline("other", "you")).toBeUndefined()

      yield* edit(false)
      expect((yield* versions.history(5)).map((row) => [row.id, row.kind])).toEqual([
        ["hv_0001", "flag"],
        ["hv_0000", "code"],
      ])
      yield* bus.publish(Event.Updated, {})
      yield* Effect.promise(() => Bun.sleep(50))
      expect((yield* versions.history(5)).length).toBe(2)

      // A new config file with only a user name changes plain config, not MCP servers, plugins or flags.
      yield* config.setEntries([
        document(new ConfigExperimental.Info({ budget: false })),
        new Document({ type: "document", info: new Info({ username: "me" }) }),
      ])
      yield* bus.publish(Event.Updated, {})
      yield* bus.publish(Event.Updated, {})
      yield* Effect.promise(() => Bun.sleep(50))
      expect((yield* versions.history(5)).map((row) => [row.id, row.kind])).toEqual([
        ["hv_0002", "config"],
        ["hv_0001", "flag"],
        ["hv_0000", "code"],
      ])
    }),
  )
})
