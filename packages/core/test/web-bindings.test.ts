import { describe, expect, test } from "bun:test"
import { WebBindings } from "@opencode/core/integration/web"

describe("WebBindings", () => {
  test("origin accepts https and local http, refuses credentials and plain http", () => {
    expect(WebBindings.origin("app.example.com/path?q=1")).toEqual({ origin: "https://app.example.com" })
    expect(WebBindings.origin("http://localhost:3000/x")).toEqual({ origin: "http://localhost:3000" })
    expect("error" in WebBindings.origin("http://example.com")).toBe(true)
    expect("error" in WebBindings.origin("https://me:pw@example.com")).toBe(true)
    expect("error" in WebBindings.origin("not a url at all")).toBe(true)
  })

  test("each origin gets its own profile and a browser capability scoped to its workspace", () => {
    const a = WebBindings.profileFor("/d", "https://a.com")
    expect(a).not.toBe(WebBindings.profileFor("/d", "https://b.com"))
    const bindings: WebBindings.Binding[] = [
      { origin: "https://a.com", access: "read", profile: a, createdAt: 1 },
      { origin: "https://b.com", access: "interact", workspace: "/other", profile: "p", createdAt: 1 },
      { origin: "https://c.com", access: "interact", workspace: "/here", profile: "p", createdAt: 1 },
    ]
    const m = WebBindings.manifests(bindings, "/here")
    expect(m.map((x) => x.id)).toEqual(["browser:https://a.com", "browser:https://c.com"])
    expect(m[0]!.effects).toEqual({ "browser.a.com.read": "read" })
    expect(m[1]!.effects).toEqual({ "browser.c.com.read": "read", "browser.c.com.interact": "write" })
  })
})

import { Effect, Layer } from "effect"
import { Location } from "@opencode/core/location"
import { Global } from "@opencode/util/global"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

test("bind, list and unbind through the service; unbind deletes the profile", async () => {
  const location = Layer.succeed(Location.Service, Location.Service.of({ directory: "/ws" } as never))
  const data = await fs.mkdtemp(path.join(os.tmpdir(), "web-bind-"))
  const t = Date.now()
  await Effect.gen(function* () {
    const web = yield* WebBindings.Service
    const bound = yield* web.bind({ url: "https://example.com/x", access: "interact", workspace: true })
    expect(bound.binding?.workspace).toBe("/ws")
    yield* Effect.promise(() => Bun.write(`${bound.binding!.profile}/Cookies`, "x"))
    expect((yield* web.list()).map((b) => b.origin)).toEqual(["https://example.com"])
    expect((yield* web.manifests())[0]!.id).toBe("browser:https://example.com")
    expect((yield* web.unbind("https://example.com")).ok).toBe(true)
    expect(yield* Effect.promise(() => Bun.file(`${bound.binding!.profile}/Cookies`).exists())).toBe(false)
    expect(yield* web.list()).toEqual([])
  }).pipe(Effect.provide(WebBindings.layer.pipe(Layer.provide(Layer.mergeAll(location, Global.layerWith({ data }))))), Effect.runPromise)
  expect(Date.now() - t).toBeLessThan(2000)
})

test("lookup finds the binding a page URL falls under, for this workspace or every workspace", async () => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), "wb-"))
  await Bun.write(
    path.join(data, "web", "bindings.json"),
    JSON.stringify([
      { origin: "https://app.example.com", access: "read", profile: "x", createdAt: 1 },
      { origin: "https://mine.example.com", access: "interact", workspace: "/w/a", profile: "y", createdAt: 1 },
    ]),
  )
  expect((await WebBindings.lookup(data, "https://app.example.com/inbox?x=1", "/w/b"))?.access).toBe("read")
  expect(await WebBindings.lookup(data, "https://mine.example.com/", "/w/b")).toBeUndefined()
  expect((await WebBindings.lookup(data, "https://mine.example.com/", "/w/a"))?.access).toBe("interact")
  expect(await WebBindings.lookup(data, "https://evil.example.com/", "/w/a")).toBeUndefined()
  expect(await WebBindings.lookup(data, "not a url", "/w/a")).toBeUndefined()
})
