import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("the gateway answers its state, and refuses changes that a script or a careless address asks for", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-gateway-endpoint-")))
    const server = yield* startServer(tmp.path)
    const call = (route: string, body?: unknown, headers: Record<string, string> = {}) =>
      Effect.promise(async () => {
        const response = await fetch(`${server.base}/api/experimental/gateway${route}`, {
          headers: { ...server.headers, "content-type": "application/json", ...headers },
          ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
        })
        return { status: response.status, body: (await response.json().catch(() => undefined)) as any }
      })

    const status = yield* call("")
    expect(status.status).toBe(200)
    expect(status.body.data).toMatchObject({ kept: false, connectable: expect.any(Array) })
    expect(JSON.stringify(status.body)).not.toMatch(/accessToken|refreshToken|apiKey/)

    expect((yield* call("/service", { action: "stop" })).status).toBe(400)
    const person = { "x-opencode-client": "tui" }
    expect((yield* call("/setup", { url: "http://gateway.example.com", key: "k" }, person)).body.data).toMatchObject({ ok: false })
    expect((yield* call("/signin", { provider: "claude" })).status).toBe(400)
    expect((yield* call("/account", { id: "x", action: "explode" }, person)).status).toBe(400)
  }),
)
