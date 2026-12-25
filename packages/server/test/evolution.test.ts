import { expect } from "bun:test"
import { Effect } from "effect"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"
import { originOf } from "../src/handlers/evolution"

it.live("authorization is refused to Code Mode and to anything but the person's interface", () =>
  Effect.gen(function* () {
    expect(originOf({ "x-opencode-origin": "codemode", "x-opencode-client": "tui" })).toBe("codemode")
    expect(originOf({ "x-opencode-client": "tui" })).toBe("trusted_ui")
    expect(originOf({ "x-opencode-client": "app" })).toBe("trusted_ui")
    expect(originOf({})).toBe("other")

    const handler = yield* ServerFetch.make({
      app: { version: "test" },
      database: { path: ":memory:" },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const request = (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://opencode.local${path}`, {
            method,
            headers: { "content-type": "application/json", ...headers },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        )
        return { status: response.status, body: await response.json() }
      })
    const listed = yield* request("/api/experimental/evolve/missions", "GET")
    expect(listed.status).toBe(200)
    // A mission id that does not exist, from no trusted interface: refused without changing anything.
    const forged = yield* request(
      "/api/experimental/evolve/mission/authorize",
      "POST",
      { id: "evm_missing", confirmation: "evolve-a-b-c", revision: 0 },
      { "x-opencode-origin": "codemode" },
    )
    expect(forged.status).toBe(400)
    // Discarding a candidate is the person's act too: a script or Code Mode is refused before the mission is looked up.
    const opened = yield* request("/api/experimental/evolve/mission", "POST", {
      request: "Add a verification step for recovery.",
    })
    expect(opened.status).toBe(200)
    const id = (opened.body as { data: { id: string } }).data.id
    const scripted = yield* request("/api/experimental/evolve/mission/cancel", "POST", { id })
    expect(scripted.status).toBe(400)
    expect(JSON.stringify(scripted.body)).toContain("the person's act")
    const codemode = yield* request(
      "/api/experimental/evolve/mission/cancel",
      "POST",
      { id },
      { "x-opencode-client": "tui", "x-opencode-origin": "codemode" },
    )
    expect(codemode.status).toBe(400)
    const person = yield* request(
      "/api/experimental/evolve/mission/cancel",
      "POST",
      { id },
      { "x-opencode-client": "tui" },
    )
    expect(person.status).toBe(200)
    expect((person.body as { data: { status: string } }).data.status).toBe("cancelled")
  }),
)
