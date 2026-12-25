import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"
import { ActivepiecesRuntime } from "@opencode/core/integration/activepieces-runtime"

it.live(
  "2.1/2.2: project profile and app store answer through the real server",
  () =>
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-intel-")))
      yield* Effect.promise(() => Bun.write(`${tmp.path}/package.json`, JSON.stringify({ name: "x", dependencies: { "@supabase/supabase-js": "2" } })))
      const server = yield* startServer(tmp.path)
      const call = (path: string, body?: unknown) =>
        Effect.promise(async () => {
          const url = new URL(`${server.base}/api/experimental/intelligence/${path}`)
          url.searchParams.set("location[directory]", tmp.path)
          const res = await fetch(url, {
            method: body ? "POST" : "GET",
            headers: { ...server.headers, "content-type": "application/json" },
            ...(body ? { body: JSON.stringify(body) } : {}),
          })
          return { status: res.status, body: (await res.json()) as { data: any } }
        })
      const profile = yield* call("project?refresh=true")
      expect(profile.status).toBe(200)
      expect(profile.body.data.recommendations.map((r: { id: string }) => r.id)).toContain("supabase")
      const apps = yield* call("apps")
      expect(apps.status).toBe(200)
      const ids = apps.body.data.map((e: { id: string }) => e.id)
      expect(ids).toContain("github")
      expect(ids).toContain("activepieces")
      expect(ids).toContain("supabase")
      // Server tests share the real data folder, so the answer depends on whether this machine runs the gateway.
      const gateway = yield* Effect.promise(() => ActivepiecesRuntime.status())
      const connect = yield* call("apps/connect", { app: "gmail" })
      expect(connect.status).toBe(200)
      expect(connect.body.data.ok).toBe(gateway.running)
      if (gateway.running) expect(connect.body.data.redirect).toBe(`${gateway.origin}/connections`)
      else expect(connect.body.data.message).toContain(gateway.installed ? "Activepieces" : "Install the app gateway")
      // Not a git repo: gh still answers who it is signed in as (or why not), and no repo call fails the request.
      const gh = yield* call("github")
      expect(gh.status).toBe(200)
      expect(typeof gh.body.data.auth.ok).toBe("boolean")
      expect(gh.body.data.issues).toEqual([])
      // Read-only: server tests share the real data folder, so binding is covered by the unit tests.
      const web = yield* call("web")
      expect(web.status).toBe(200)
      expect(Array.isArray(web.body.data)).toBe(true)
      const setup = yield* call("setup")
      expect(setup.status).toBe(200)
      expect(setup.body.data.machine.tools.find((t: { id: string }) => t.id === "git").found).toBe(true)
      // Nothing to apply for an unknown id: refused, config untouched.
      expect((yield* call("setup/apply", { ids: ["nope"] })).body.data.ok).toBe(false)
      expect((yield* call("mode?sessionID=ses_x")).body.data).toEqual({ preference: "auto", history: [] })
      expect((yield* call("mode", { sessionID: "ses_x", mode: "orchestrated" })).body.data.preference).toBe("orchestrated")
      expect((yield* call("mode?sessionID=ses_x")).body.data.preference).toBe("orchestrated")
      expect((yield* call("mode", { sessionID: "ses_x", mode: "auto" })).body.data.preference).toBe("auto")
      const packs = yield* call("packs")
      expect(packs.status).toBe(200)
      expect(Array.isArray(packs.body.data)).toBe(true)
    }),
  60_000,
)
