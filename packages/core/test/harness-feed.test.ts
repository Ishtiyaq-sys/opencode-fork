import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { Bus } from "@opencode/core/bus"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { HarnessFeed } from "@opencode/core/harness/feed"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { HarnessIdentity } from "@opencode/schema/harness-identity"
import { SessionID } from "@opencode/schema/session-id"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Bus.node, HarnessFeed.node]), [Global.node.replace(tempGlobalLayer)]))

describe("Y14: contract events reach a subscriber", () => {
  it.effect("counts a published contract event under its row and ignores others", () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const feed = yield* HarnessFeed.Service
      const session = SessionID.make("ses_feed")
      const identity = { person: HarnessIdentity.PersonID.create(), chain: HarnessIdentity.ChainID.fromRoot(session), sessionID: session }
      yield* bus.publish(HarnessEvent.VerdictRecorded, { identity, pass: true, findings: 0 })
      yield* bus.publish(HarnessEvent.VerdictRecorded, { identity, pass: false, findings: 2 })
      yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow, { discard: true })
      const row = (yield* feed.rows()).find((item) => item.id === "verdict-recorded")
      expect(row?.count).toBe(2)
      expect((yield* feed.rows()).length).toBe(1)
    }),
  )
})
