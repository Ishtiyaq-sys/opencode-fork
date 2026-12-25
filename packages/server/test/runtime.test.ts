import { expect } from "bun:test"
import { Context, Effect } from "effect"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

it.live(
  "lists, cancels and prioritizes scheduled operations, and saves a session's view state with revisions",
  () =>
    Effect.gen(function* () {
      const { handler, context } = yield* ServerFetch.makeWithContext({
        app: { version: "test" },
        database: { path: ":memory:" },
        fs: { filewatcher: false },
        models: { fetch: false },
      })
      const request = (path: string, method: string, body?: unknown, extra: Record<string, string> = {}) =>
        Effect.promise(async () => {
          const response = await handler(
            new Request(`http://opencode.local${path}`, {
              method,
              headers: { "content-type": "application/json", ...extra },
              body: body === undefined ? undefined : JSON.stringify(body),
            }),
          )
          return { status: response.status, body: response.status === 204 ? undefined : await response.json() }
        })

      const scheduler = Context.get(context, RuntimeScheduler.Service)
      const id = yield* scheduler.submit({ class: "candidate_build", label: "long build" }, () => Effect.never)
      yield* Effect.sleep("20 millis")
      // A script run by the model cannot cancel or reprioritize the person's background work.
      const script = yield* request(`/api/experimental/runtime/operation/${id}/cancel`, "POST", undefined, { "x-opencode-origin": "codemode" })
      expect(script.status).toBe(400)
      const scriptBoost = yield* request("/api/experimental/runtime/prioritize", "POST", { class: "evolution", boosted: true }, { "x-opencode-origin": "codemode" })
      expect(scriptBoost.status).toBe(400)
      // A release in progress is never cut off mid-step from here.
      const release = yield* scheduler.submit({ class: "evolution", label: "release rel_1" }, () => Effect.never)
      yield* Effect.sleep("20 millis")
      const refused = yield* request(`/api/experimental/runtime/operation/${release}/cancel`, "POST")
      expect(refused.status).toBe(400)
      expect(JSON.stringify(refused.body)).toContain("release in progress")
      yield* scheduler.cancel(release)
      const listed = yield* request("/api/experimental/runtime/operations?status=running", "GET")
      expect(listed.status).toBe(200)
      expect(listed.body.data.map((item: { id: string }) => item.id)).toContain(id)
      const cancelled = yield* request(`/api/experimental/runtime/operation/${id}/cancel`, "POST")
      expect(cancelled.body).toEqual({ cancelled: true })
      yield* Effect.sleep("20 millis")
      const status = yield* request("/api/experimental/runtime/status", "GET")
      expect(status.body.data.operations.find((item: { id: string }) => item.id === id)?.status).toBe("cancelled")
      const boosted = yield* request("/api/experimental/runtime/prioritize", "POST", { class: "evolution", boosted: true })
      expect(boosted.body.data.classes.find((item: { class: string }) => item.class === "evolution")?.boosted).toBe(true)

      const session = (yield* request("/api/session", "POST", {})).body.data
      const empty = yield* request(`/api/experimental/session/${session.id}/view`, "GET")
      expect(empty.body.data).toEqual({ sessionID: session.id, state: {}, revision: 0 })
      const saved = yield* request(`/api/experimental/session/${session.id}/view`, "PUT", { revision: 0, state: { sidebar: true, selectedTab: "context" } })
      expect(saved.body.data).toMatchObject({ saved: true, record: { revision: 1 } })
      const stale = yield* request(`/api/experimental/session/${session.id}/view`, "PUT", { revision: 0, state: { sidebar: false } })
      expect(stale.body.data).toMatchObject({ saved: false, record: { revision: 1, state: { sidebar: true } } })
      const missing = yield* request("/api/experimental/session/ses_missing/view", "GET")
      expect(missing.status).toBe(404)
    }),
  30_000,
)
