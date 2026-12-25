import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

it.live("serves a session's harness snapshot at /api/experimental/harness/snapshot", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-harness-snapshot-endpoint-")))
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    yield* Effect.promise(() => fs.mkdir(global))
    yield* Effect.promise(() => fs.mkdir(project))
    const handler = yield* ServerFetch.make({
      app: { channel: "dev", version: "test" },
      database: { path: ":memory:" },
      config: { directory: global, claude: false },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const url = new URL("/api/experimental/harness/snapshot", "http://opencode.local")
    url.searchParams.set("location[directory]", project)
    url.searchParams.set("sessionID", "ses_snapshot_endpoint")
    const response = yield* Effect.promise(() => handler(new Request(url)))
    expect(response.status).toBe(200)
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      data: { sessionID: "ses_snapshot_endpoint", revision: 0, status: "idle", asks: [], children: [] },
    })
  }),
)
