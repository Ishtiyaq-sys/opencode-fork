import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live(
  "X20: a chain lists, stops and exports every session sharing its chain, subagents included",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-chain-")))
      const server = yield* startServer(tmp.path)
      const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
        Effect.promise(() =>
          fetch(`${server.base}${path}`, {
            method: init.method ?? "GET",
            headers: { ...server.headers, "content-type": "application/json" },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
          }),
        )
      const json = <T>(response: Response) => Effect.promise(() => response.json() as Promise<T>)
      const create = (body: object) =>
        call("/api/session", { method: "POST", body: { location: { directory: tmp.path }, ...body } }).pipe(
          Effect.flatMap((response) => json<{ data: { id: string } }>(response)),
          Effect.map((value) => value.data.id),
        )
      const parent = yield* create({ title: "parent" })
      const child = yield* create({ title: "child", parentID: parent })
      const alone = yield* create({ title: "alone" })

      const members = yield* json<{ data: Array<{ sessionID: string; parentID?: string; part: number }> }>(
        yield* call(`/api/experimental/chain/${child}`),
      )
      expect(members.data.map((member) => member.sessionID).toSorted()).toEqual([child, parent].toSorted())
      expect(members.data.find((member) => member.sessionID === child)?.parentID).toBe(parent)
      expect(members.data.some((member) => member.sessionID === alone)).toBe(false)

      // Nothing is running, so nothing is interrupted, but both members were reached.
      expect(yield* json(yield* call(`/api/experimental/chain/${parent}/interrupt`, { method: "POST" }))).toEqual({
        members: 2,
        interrupted: 0,
      })
      const exported = yield* json<{ data: Array<{ info: { id: string } }> }>(
        yield* call(`/api/experimental/chain/${parent}/export`),
      )
      expect(exported.data.map((item) => item.info.id).toSorted()).toEqual([child, parent].toSorted())
      expect((yield* call("/api/experimental/chain/ses_doesnotexist0000000000")).status).toBe(404)
    }),
  60_000,
)
