import { expect } from "bun:test"
import path from "path"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live(
  "F1: the find route needs a real query and the server's credentials, and answers per source",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-find-endpoint-")))
      const server = yield* startServer(tmp.path)
      const get = (query: string, headers: Record<string, string>) =>
        Effect.promise(() => fetch(`${server.base}/api/experimental/find?query=${query}`, { headers }))
      expect((yield* get("x", server.headers)).status).toBe(400)
      expect((yield* get("hello", {})).status).toBe(401)
      // Sources are public registries; whatever the network allows, each one reports its own outcome and the call succeeds.
      const ok = yield* get("sqlite", server.headers)
      expect(ok.status).toBe(200)
      const body = (yield* Effect.promise(() => ok.json())) as {
        candidates: unknown[]
        outcomes: Array<{ source: string }>
      }
      expect(body.outcomes.map((outcome) => outcome.source).toSorted()).toEqual([
        "github",
        "mcp-registry",
        "npm",
        "skills-sh",
      ])
    }),
  60_000,
)

it.live(
  "F6: the install routes refuse what they cannot place, and a card id is never taken as a path",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-find-install-")))
      const server = yield* startServer(tmp.path)
      const post = (path: string, body: unknown) =>
        Effect.promise(() =>
          fetch(`${server.base}/api/experimental/find/${path}`, {
            method: "POST",
            headers: { ...server.headers, "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        )
      const theme = {
        kind: "theme",
        name: "nord",
        description: "",
        source: "npm",
        sourceUrl: "https://example.com",
        archived: false,
        installSpec: "nord",
      }
      const prepared = yield* post("prepare", { candidate: theme })
      expect(prepared.status).toBe(400)
      const placed = yield* post("install", { id: "../../etc" })
      expect(placed.status).toBe(400)
      expect(((yield* Effect.promise(() => placed.json())) as { message: string }).message).toContain("not a card id")
    }),
  60_000,
)

it.live(
  "F7 to F10: with nothing installed the lists are empty, and uninstall, try and a bad card id are refused",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-find-installed-")))
      const home = path.join(tmp.path, "harness-home")
      const previous = process.env.OPENCODE_HARNESS_HOME
      process.env.OPENCODE_HARNESS_HOME = home
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (previous === undefined) delete process.env.OPENCODE_HARNESS_HOME
          else process.env.OPENCODE_HARNESS_HOME = previous
        }),
      )
      const server = yield* startServer(tmp.path)
      const call = (route: string, body?: unknown) =>
        Effect.promise(() =>
          fetch(`${server.base}/api/experimental/find/${route}`, {
            method: body === undefined ? "GET" : "POST",
            headers: { ...server.headers, "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        )
      expect(yield* Effect.promise(async () => await (await Effect.runPromise(call("installed"))).json())).toEqual({
        data: [],
      })
      expect(yield* Effect.promise(async () => await (await Effect.runPromise(call("updates"))).json())).toEqual({
        data: [],
      })
      const removed = yield* call("uninstall", { kind: "skill", name: "mine" })
      expect(removed.status).toBe(400)
      expect(((yield* Effect.promise(() => removed.json())) as { message: string }).message).toContain(
        "not installed through find",
      )
      expect((yield* call("try", { id: "../x" })).status).toBe(400)
    }),
  60_000,
)
