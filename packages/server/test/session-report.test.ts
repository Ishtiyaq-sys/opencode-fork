import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("reports on a session's latest turn and answers an unknown session with a typed 404", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-report-endpoint-")))
    const server = yield* startServer(tmp.path)
    const created = yield* Effect.promise(() =>
      fetch(`${server.base}/api/session`, {
        method: "POST",
        headers: { ...server.headers, "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    )
    expect(created.status).toBe(200)
    const sessionID = ((yield* Effect.promise(() => created.json())) as { data: { id: string } }).data.id
    const report = yield* Effect.promise(() =>
      fetch(`${server.base}/api/experimental/session/${sessionID}/report`, { headers: server.headers }),
    )
    expect(report.status).toBe(200)
    const body = (yield* Effect.promise(() => report.json())) as { data: string }
    expect(body.data).toContain("Steps: 0.")
    expect(body.data).toContain("Checks that ran: none.")
    const missing = yield* Effect.promise(() =>
      fetch(`${server.base}/api/experimental/session/ses_nope/report`, { headers: server.headers }),
    )
    expect(missing.status).toBe(404)
  }),
)
