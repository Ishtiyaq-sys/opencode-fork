import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live(
  "H11: a read-only token can read and cannot write, and only a full credential can mint one",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-token-")))
      const server = yield* startServer(tmp.path)
      const call = (path: string, init: RequestInit & { headers: Record<string, string> }) =>
        Effect.promise(() => fetch(`${server.base}${path}`, init))
      const mint = (scope: string, headers: Record<string, string>) =>
        call("/api/experimental/auth/token", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ scope, ttl_seconds: 300 }),
        })
      const minted = yield* mint("read-only", server.headers)
      expect(minted.status).toBe(200)
      const body = (yield* Effect.promise(() => minted.json())) as { token: string; scope: string; expires_in: number }
      expect(body).toMatchObject({ scope: "read-only", expires_in: 300 })
      const readOnly = { authorization: `Basic ${btoa(`opencode:${body.token}`)}` }

      expect((yield* call("/api/info", { headers: readOnly })).status).toBe(200)
      const denied = yield* mint("full", readOnly)
      expect(denied.status).toBe(403)
      expect(((yield* Effect.promise(() => denied.json())) as { message: string }).message).toContain("only read")
      expect((yield* call("/api/pair", { method: "POST", headers: readOnly })).status).toBe(403)
      expect((yield* call("/api/info", { headers: { authorization: `Basic ${btoa("opencode:wrong")}` } })).status).toBe(
        401,
      )
    }),
  60_000,
)
