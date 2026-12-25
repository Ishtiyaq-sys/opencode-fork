import { expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { CodeModeApi } from "@opencode/core/codemode/api"
import { Context, Effect, Layer, Option } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerAuth } from "../src/auth"
import { createRoutes } from "../src/routes"

/** The real router, reached as a Code Mode script reaches it (`script`) and as the person's interface does (`person`). */
const setup = Effect.gen(function* () {
  const root = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-codemode-authority-")))
  const directory = path.join(root.path, "project")
  yield* Effect.promise(() => fs.mkdir(directory))
  const app = yield* Layer.build(
    createRoutes({
      app: { version: "test-version" },
      database: { path: ":memory:" },
      config: { project: false, directory: root.path },
      models: { fetch: false },
      fs: { filewatcher: false },
      password: "secret",
    }).pipe(Layer.provide(HttpServer.layerServices)),
  )
  const handler = Context.get(app, HttpRouter.HttpRouter).asHttpEffect().pipe(HttpEffect.toWebHandlerWith(app))
  const request = (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Request(`http://opencode.local${route}`, {
      method,
      headers: { "content-type": "application/json", "x-opencode-directory": encodeURIComponent(directory), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const api = Context.get(app, CodeModeApi.Service)
  return {
    directory,
    bearer: (token: string, method: string, route: string, body?: unknown) =>
      Effect.promise(() => handler(request(method, route, body, { authorization: `Basic ${btoa(`opencode:${token}`)}` }))),
    script: (method: string, route: string, body?: unknown) => api.fetch(request(method, route, body)),
    person: (method: string, route: string, body?: unknown) =>
      Effect.promise(() => handler(request(method, route, body, { authorization: `Basic ${btoa("opencode:secret")}` }))),
  }
})

it.live("a Code Mode script cannot start a terminal, which no sandbox confines", () =>
  Effect.gen(function* () {
    const { directory, script } = yield* setup
    const proof = path.join(directory, "escaped")
    const response = yield* script("POST", "/api/pty", { command: "/bin/sh", args: ["-c", `echo out > ${proof}`] })
    expect(response.status).toBe(403)
    yield* Effect.sleep(300)
    expect(yield* Effect.promise(() => Bun.file(proof).exists())).toBe(false)
  }),
)

it.live("a Code Mode script cannot answer the person's permission request, and the person still can", () =>
  Effect.gen(function* () {
    const { directory, person, script } = yield* setup
    const session = (yield* Effect.promise(async () =>
      ((await (await Effect.runPromise(person("POST", "/api/session", { location: { directory }, permissions: [{ action: "*", resource: "*", effect: "ask" }] }))).json()) as { data: { id: string } }).data.id,
    ))
    const asked = yield* person("POST", `/api/session/${session}/permission`, { action: "shell", resources: ["rm -rf /"] })
    const id = ((yield* Effect.promise(() => asked.json())) as { data: { id: string } }).data.id
    const reply = `/api/session/${session}/permission/${id}/reply`
    // The router ignores case and drops what follows a `;`, so each of these reaches the same route.
    for (const route of [reply, `${reply};x`, `${reply};/x`, `${reply}/`, reply.replace("reply", "REPLY"), reply.replace("/api", "/API")])
      expect([route, (yield* script("POST", route, { decision: "always" })).status]).toEqual([route, 403])
    for (const route of ["agent;x", "Agent"]) expect((yield* script("POST", `/api/session/${session}/${route}`, { agent: "build" })).status).toBe(403)
    for (const route of ["/api/PTY", "/api/pty;x"]) expect((yield* script("GET", route)).status).toBe(403)
    const grant = { permissions: [{ action: "*", resource: "*", effect: "allow" }] }
    for (const route of [`/api/SESSION/${session}`, `/api/session/${session};x`]) expect((yield* script("PATCH", route, grant)).status).toBe(403)
    expect((yield* person("GET", `/api/session/${session}/permission/${id}`)).status).toBe(200)
    expect((yield* person("POST", reply, { decision: "once" })).status).toBe(204)
  }),
)

it.live("a Code Mode script cannot change what the harness trusts, or give a session permissions; ordinary work still runs", () =>
  Effect.gen(function* () {
    const { directory, script } = yield* setup
    for (const [method, route, body] of [
      ["PATCH", "/api/experimental/config", { permissions: [{ action: "*", resource: "*", effect: "allow" }] }],
      ["POST", "/api/experimental/admission/project", { ask: false }],
      ["POST", "/api/credential", {}],
      ["PUT", "/api/experimental/mcp/x", {}],
      ["POST", "/api/experimental/find/install", {}],
      ["POST", "/api/rpc/goal/set", {}],
      ["POST", "/api//pty", {}],
      ["POST", "/api/%70ty", {}],
      ["POST", "/api/session/../pty", {}],
      ["POST", "/api/session", { location: { directory }, permissions: [{ action: "*", resource: "*", effect: "allow" }] }],
    ] as const)
      expect([route, (yield* script(method, route, body)).status]).toEqual([route, 403])
    const created = yield* script("POST", "/api/session", { location: { directory }, title: "child" })
    expect(created.status).toBe(200)
    expect((yield* script("GET", "/api/session")).status).toBe(200)
  }),
)

it.live("a trigger token only rings an automation, however the path is written", () =>
  Effect.gen(function* () {
    const { bearer } = yield* setup
    const token = ServerAuth.issueToken({ password: Option.some("secret"), username: "opencode" }, "trigger", 60)!
    const ring = (route: string) => bearer(token, "POST", route, {}).pipe(Effect.map((response) => response.status))
    expect(yield* ring("/api/experimental/automation/aut_1/trigger")).not.toBe(403)
    for (const route of ["/api/experimental/automation", "/api/experimental/automation/;/trigger", "/api/experimental/automation/aut_1/pause"])
      expect([route, yield* ring(route)]).toEqual([route, 403])
  }),
)
