import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live(
  "V5 and H5: the version list, a rollback preview and the change list answer; a missing version is refused, not applied",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-versions-")))
      // The rollback route acts on the harness home; never let this test reach the real one.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const before = process.env.OPENCODE_HARNESS_HOME
          process.env.OPENCODE_HARNESS_HOME = `${tmp.path}/harness-home`
          return before
        }),
        (before) => Effect.sync(() => (before === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = before))),
      )
      const server = yield* startServer(tmp.path)
      const call = (path: string, method = "GET") =>
        Effect.promise(() => fetch(`${server.base}${path}`, { method, headers: { ...server.headers, "content-type": "application/json" } }))
      const json = <T>(response: Response) => Effect.promise(() => response.json() as Promise<T>)

      expect((yield* json<{ data: unknown[] }>(yield* call("/api/experimental/versions"))).data).toEqual([])
      expect(yield* json(yield* call("/api/experimental/versions-status"))).toEqual({})
      // No hv_0000 exists in a fresh harness home, so the preview says why and the rollback changes nothing.
      const preview = yield* json<{ ok: boolean; problems: string[] }>(yield* call("/api/experimental/versions/factory/rollback"))
      expect(preview.ok).toBe(false)
      expect(preview.problems[0]).toContain("hv_0000")
      const applied = yield* json<{ ok: boolean }>(yield* call("/api/experimental/versions/factory/rollback", "POST"))
      expect(applied.ok).toBe(false)

      expect((yield* call("/api/experimental/change/ses_doesnotexist0000000000/chg_none/undo", "POST")).status).toBe(400)
    }),
  60_000,
)
