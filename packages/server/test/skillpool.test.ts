import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("P6 and I13: the skill pool and workload packs are served, and a move on a version the pool lacks is refused", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-skillpool-endpoint-")))
    const server = yield* startServer(tmp.path)
    const call = (route: string, init?: RequestInit) =>
      Effect.promise(() => fetch(`${server.base}${route}`, { ...init, headers: { ...server.headers, "content-type": "application/json" } }))

    const list = yield* call("/api/experimental/skillpool")
    expect(list.status).toBe(200)
    expect(Array.isArray(((yield* Effect.promise(() => list.json())) as { data: unknown }).data)).toBe(true)

    const missing = yield* call("/api/experimental/skillpool/nope/abc/state", { method: "POST", body: JSON.stringify({ state: "active" }) })
    expect(missing.status).toBe(400)
    const draft = yield* call("/api/experimental/skillpool/nope/abc/state", { method: "POST", body: JSON.stringify({ state: "draft" }) })
    expect(draft.status).toBe(400)
    expect((yield* call("/api/experimental/skillpool/nope/abc/pin", { method: "POST" })).status).toBe(400)

    const packs = yield* call("/api/experimental/packs")
    expect(packs.status).toBe(200)
    expect((yield* call("/api/experimental/packs/nope/apply", { method: "POST" })).status).toBe(400)
  }),
)
