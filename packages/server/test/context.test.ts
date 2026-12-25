import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

const server = (experimental: Record<string, boolean>) =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-context-endpoint-")))
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    yield* Effect.promise(async () => {
      await fs.mkdir(global)
      await fs.mkdir(project)
      await Bun.write(path.join(global, "opencode.json"), JSON.stringify({ experimental }))
    })
    const handler = yield* ServerFetch.make({
      database: { path: ":memory:" },
      config: { directory: global },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const call = (
      method: string,
      route: string,
      body?: unknown,
      query: Record<string, string> = {},
      headers: Record<string, string> = { "x-opencode-client": "tui" },
    ) =>
      Effect.promise(async () => {
        const url = new URL(route, "http://opencode.local")
        url.searchParams.set("location[directory]", project)
        Object.entries(query).forEach((entry) => url.searchParams.set(entry[0], entry[1]))
        const response = await handler(
          new Request(url, {
            method,
            headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {}),
          }),
        )
        return { status: response.status, body: await response.json() }
      })
    return { call, project }
  })

it.live(
  "context routes: off without the flag; with it, a revision changes the contract, the file shows it, and an unknown session is refused",
  () =>
    Effect.gen(function* () {
      const off = yield* server({})
      expect(
        (yield* off.call("GET", "/api/experimental/context/inspector", undefined, { sessionID: "ses_none" })).status,
      ).toBe(503)

      const on = yield* server({ executive_kernel: true, context_files: true })
      const session = yield* on.call("POST", "/api/session", { location: { directory: on.project } })
      expect(session.status).toBe(200)
      const sessionID = session.body.data.id
      const revised = yield* on.call("POST", "/api/experimental/context/revise", {
        sessionID,
        expectedRevision: 0,
        amendment: "start",
        objective: "Ship invoicing",
        add: ["Invoices export to CSV"],
      })
      expect(revised.status).toBe(200)
      expect(revised.body.data).toMatchObject({ ok: true, revision: 1 })
      const file = yield* on.call("GET", "/api/experimental/context/read", undefined, {
        sessionID,
        file: "requirements.md",
      })
      expect(file.status).toBe(200)
      expect(file.body.data.content).toContain("R1 Invoices export to CSV")
      const pinned = yield* on.call("POST", "/api/experimental/context/pin", {
        sessionID,
        handle: "mission:requirement/R1",
        pinned: true,
      })
      expect(pinned.body.data.map((pin: { handle: string }) => pin.handle)).toEqual(["mission:requirement/R1"])
      const inspector = yield* on.call("GET", "/api/experimental/context/inspector", undefined, { sessionID })
      expect(inspector.body.data.pinned.map((item: { handle: string }) => item.handle)).toEqual([
        "mission:requirement/R1",
      ])
      const exported = yield* on.call("GET", "/api/experimental/context/export", undefined, { sessionID })
      expect(Object.keys(exported.body.data)).toHaveLength(14)
      // Revisions, corrections and pins are recorded as the person's: a script or an unmarked caller is refused.
      const script = yield* on.call(
        "POST",
        "/api/experimental/context/pin",
        { sessionID, handle: "mission:requirement/R1", pinned: false },
        {},
        { "x-opencode-origin": "codemode", "x-opencode-client": "tui" },
      )
      expect(script.status).toBe(400)
      expect(script.body.message ?? JSON.stringify(script.body)).toContain("person's own interface")
      const unmarked = yield* on.call(
        "POST",
        "/api/experimental/context/revise",
        { sessionID, expectedRevision: 1, amendment: "x", objective: "y" },
        {},
        {},
      )
      expect(unmarked.status).toBe(400)
      const correction = yield* on.call(
        "POST",
        "/api/experimental/context/correct",
        { sessionID, handle: "mission:requirement/R1", text: "Invoices export to XLSX", reason: "r" },
        {},
        { "x-opencode-origin": "codemode" },
      )
      expect(correction.status).toBe(400)
      expect(
        (yield* on.call("GET", "/api/experimental/context/inspector", undefined, { sessionID })).body.data.pinned,
      ).toHaveLength(1)
      const unknown = yield* on.call("POST", "/api/experimental/context/revise", {
        sessionID: "ses_unknown",
        expectedRevision: 0,
        amendment: "x",
        objective: "y",
      })
      expect(unknown.status).toBe(400)
    }),
  30_000,
)
