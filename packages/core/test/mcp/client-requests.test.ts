import { describe, expect } from "bun:test"
import path from "node:path"
import { McpClient } from "@opencode/core/mcp/client"
import { Session } from "@opencode/core/session"
import { Effect, Fiber, Layer } from "effect"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { serve } from "./fixture/http"
import { DIRECTORIES, first, remote, stdio, world } from "./harness"

const it = testEffect(Layer.empty)

describe("MCP requests a server makes of the client", () => {
  it.live("a stdio server found legacy is not probed again on its next connection", () =>
    Effect.gen(function* () {
      const log = path.join((yield* tmpdirScoped()).path, "methods.log")
      const config = stdio(
        { era: "legacy", silent: true },
        {
          // The memo is per command for the whole process, so this test's command is its own.
          command: [process.execPath, path.join(import.meta.dir, "fixture/stdio.ts"), "legacy-remembered"],
          environment: { MCP_LOG: log },
          protocol: "auto",
        },
      )
      const places = yield* world
      // Two Locations connect on their own; only the first probes.
      const a = yield* places.open({ directory: DIRECTORIES[0], servers: { fixture: config } })
      expect(yield* a.settled("fixture")).toEqual({ status: "connected" })
      const b = yield* places.open({ directory: DIRECTORIES[1], servers: { fixture: config } })
      expect(yield* b.settled("fixture")).toEqual({ status: "connected" })
      const methods = (yield* Effect.promise(() => Bun.file(log).text())).trim().split("\n")
      expect(methods.filter((method) => method === "server/discover")).toHaveLength(1)
      expect(methods.filter((method) => method === "initialize")).toHaveLength(2)
    }).pipe(Effect.provideService(McpClient.ProbeTimeout, 50)),
  )

  it.live("shows a modern MCP elicitation on the session whose call caused it", () =>
    Effect.gen(function* () {
      const server = yield* serve({ era: "modern", resources: false })
      const place = yield* (yield* world).open({ servers: { fixture: remote(server.url, { pool: false }) } })
      expect(yield* place.settled("fixture")).toEqual({ status: "connected" })
      const owner = (sessionID?: Session.ID) =>
        Effect.gen(function* () {
          const call = yield* place.mcp.callTool({ server: "fixture", name: "confirm", sessionID }).pipe(Effect.forkScoped)
          const form = yield* first("the form", place.forms.list())
          yield* place.forms.reply({ id: form.id, answer: { elicitation: true } })
          yield* Fiber.join(call)
          return form.sessionID
        })
      const session = Session.ID.make("ses_mcp_owner")
      expect(yield* owner(session)).toBe(session)
      expect(yield* owner()).toBe("global")
    }),
  )

  it.live("a server's sampling request asks the person first, then is answered by the model (I6)", () =>
    Effect.gen(function* () {
      const place = yield* (yield* world).open({ servers: { fixture: stdio({ era: "legacy", sampling: true }) } })
      expect(yield* place.settled("fixture")).toEqual({ status: "connected" })
      const prompts: string[] = []
      yield* place.mcp.sampling((prompt) => Effect.sync(() => (prompts.push(prompt), "hi there")))
      const call = yield* place.mcp.callTool({ server: "fixture", name: "sample" }).pipe(Effect.forkScoped)
      const form = yield* first("the sampling form", place.forms.list())
      // Nothing reaches the model before the answer.
      expect(prompts).toEqual([])
      expect(form.metadata).toMatchObject({ kind: "mcp-sampling", server: "fixture" })
      yield* place.forms.reply({ id: form.id, answer: { approve: true } })
      expect((yield* Fiber.join(call)).structured).toMatchObject({ ok: true, text: "hi there" })
      expect(prompts).toEqual(["System: Be brief\n\nUser: Say hi"])
    }),
  )

  it.live("a declined sampling request never reaches the model", () =>
    Effect.gen(function* () {
      const place = yield* (yield* world).open({ servers: { fixture: stdio({ era: "legacy", sampling: true }) } })
      expect(yield* place.settled("fixture")).toEqual({ status: "connected" })
      const prompts: string[] = []
      yield* place.mcp.sampling((prompt) => Effect.sync(() => (prompts.push(prompt), "hi there")))
      const call = yield* place.mcp.callTool({ server: "fixture", name: "sample" }).pipe(Effect.forkScoped)
      const form = yield* first("the sampling form", place.forms.list())
      yield* place.forms.reply({ id: form.id, answer: { approve: false } })
      expect((yield* Fiber.join(call)).structured).toMatchObject({ ok: false })
      expect(prompts).toEqual([])
    }),
  )
})
