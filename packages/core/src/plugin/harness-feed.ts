export * as HarnessFeedPlugin from "./harness-feed.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { HarnessFeed } from "../harness/feed.js"
import { HarnessSnapshot } from "../harness/snapshot.js"

/** `Y14`: starts the feed that listens to every event of the contract, so views and the run ledger can read it instead of polling. */
export const Plugin = define({
  id: "opencode.harness-feed",
  effect: () =>
    Effect.gen(function* () {
      yield* HarnessFeed.Service
      // `G1`: the snapshot folds events from the moment the server starts, so it must exist before anyone asks for one.
      yield* HarnessSnapshot.Service
    }),
})
