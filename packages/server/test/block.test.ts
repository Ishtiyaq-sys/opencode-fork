import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("lists blocks and answers an unknown one with a typed 404", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-block-endpoint-")))
    const server = yield* startServer(tmp.path)
    const listed = yield* Effect.promise(() => fetch(`${server.base}/api/experimental/block?open=true`, { headers: server.headers }))
    expect(listed.status).toBe(200)
    expect(yield* Effect.promise(() => listed.json())).toEqual([])
    const missing = yield* Effect.promise(() =>
      fetch(`${server.base}/api/experimental/block/blk_nope/answer`, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({ outcome: "granted" }),
      }),
    )
    expect(missing.status).toBe(404)
    expect(yield* Effect.promise(() => missing.json())).toMatchObject({ _tag: "BlockNotFoundError", blockID: "blk_nope" })
  }),
)
