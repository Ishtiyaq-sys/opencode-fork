import { Config } from "@opencode/core/config"
import { ConfigProviderPlugin } from "@opencode/core/config/plugin/provider"
import { Document, Info } from "@opencode/schema/config"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { ProviderPlugins } from "@opencode/core/plugin/provider"
import { refreshLocal } from "@opencode/core/plugin/provider/local"
import { make } from "@opencode/core/plugin/provider/omniroute"
import { Provider } from "@opencode/core/provider"
import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { eventually } from "../lib/eventually"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"

const it = testEffect(Layer.merge(PluginTestLayer, Config.testLayer()))
// One config for every service in the test, naming two OmniRoute models: one of a codex account, one the gateway never lists.
const named = testEffect(
  Layer.merge(
    PluginTestLayer,
    Config.testLayer([
      new Document({
        type: "document",
        info: Schema.decodeUnknownSync(Info)({ providers: { omniroute: { models: { "cx/gpt": {}, "gone/model": {} } } } }),
      }),
    ]),
  ),
)
const providerID = Provider.ID.make("omniroute")

const opus = {
  id: "cc/opus",
  owned_by: "claude",
  name: "cc/Claude Opus",
  max_input_tokens: 900_000,
  max_output_tokens: 128_000,
  capabilities: { vision: true, tool_calling: true, reasoning: true, effort_tiers: ["low", "high"] },
  pricing: { input: 5, output: 25, cached: 0.5, cache_creation: 6.25 },
}

describe("OmniRoutePlugin", () => {
  it.live("lists models once a key is saved, and a refresh finds a new account's models at once", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const state = { more: false }
        return {
          state,
          server: Bun.serve({
            port: 0,
            fetch: (request) => {
              const path = new URL(request.url).pathname
              if (path === "/api/providers")
                return Response.json({ connections: [{ id: "1", provider: "claude", isActive: true }, { id: "2", provider: "codex", isActive: state.more }] })
              if (request.headers.get("authorization") !== "Bearer good") return new Response(null, { status: 401 })
              return Response.json({ data: [opus, { ...opus, id: "claude/opus", parent: "cc/opus" }, ...(state.more ? [{ id: "cx/gpt", owned_by: "codex" }] : []), 7] })
            },
          }),
        }
      }),
      ({ state, server }) =>
        Effect.gen(function* () {
          const models = yield* Model.Service
          const integrations = yield* Integration.Service
          expect(ProviderPlugins.map((item) => item.id)).toContain("opencode.provider.omniroute")
          const host = yield* PluginHost.make(yield* Plugin.Service, "test")
          yield* make(server.url.origin, "1 hour").effect(host)
          expect(yield* integrations.get(Integration.ID.make("omniroute"))).toMatchObject({ name: "OmniRoute" })
          expect(yield* models.get(providerID, Model.ID.make("cc/opus"))).toBeUndefined()

          yield* integrations.connection.key({ integrationID: Integration.ID.make("omniroute"), key: "good" })
          const found = yield* eventually(models.get(providerID, Model.ID.make("cc/opus")), (model) => model !== undefined)
          expect(found).toMatchObject({
            name: "Claude Opus · Claude",
            capabilities: { tools: true, input: ["text", "image"] },
            limit: { context: 900_000, output: 128_000 },
            cost: [{ input: 5, output: 25, cache: { read: 0.5, write: 6.25 } }],
          })
          expect(found?.variants.map((variant) => String(variant.id))).toEqual(["low", "high"])
          expect(yield* models.get(providerID, Model.ID.make("claude/opus"))).toBeUndefined()

          state.more = true
          yield* refreshLocal("omniroute")
          expect(yield* models.get(providerID, Model.ID.make("cx/gpt"))).toBeDefined()
        }),
      ({ server }) => Effect.promise(() => server.stop(true)),
    ),
  )
  named.live("a model the config names leaves the list once the gateway no longer lists it", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        // Accounts are read only from an OmniRoute installed on this computer, so this drives the gateway's model list;
        // catalog.select's own tests cover a disconnected account.
        const state = { codex: true }
        return {
          state,
          server: Bun.serve({
            port: 0,
            fetch: (request) => {
              if (new URL(request.url).pathname === "/api/providers")
                return Response.json({ connections: [{ id: "1", provider: "claude", isActive: true }, { id: "2", provider: "codex", isActive: state.codex }] })
              return Response.json({ data: [opus, ...(state.codex ? [{ id: "cx/gpt", owned_by: "codex" }] : [])] })
            },
          }),
        }
      }),
      ({ state, server }) =>
        Effect.gen(function* () {
          const models = yield* Model.Service
          const host = yield* PluginHost.make(yield* Plugin.Service, "test")
          yield* make(server.url.origin, "1 hour").effect(host)
          yield* ConfigProviderPlugin.Plugin.effect(host)
          yield* (yield* Integration.Service).connection.key({ integrationID: Integration.ID.make("omniroute"), key: "good" })
          // Discovery runs in the background too; running it here makes the result independent of timing.
          yield* refreshLocal("omniroute")
          const enabled = (id: string) => models.get(providerID, Model.ID.make(id)).pipe(Effect.map((model) => model?.enabled === true))
          // The gateway's list arrived; then what the config names is judged against it.
          expect(yield* eventually(enabled("cc/opus"), (value) => value)).toBe(true)
          expect(yield* enabled("gone/model")).toBe(false)
          expect(yield* enabled("cx/gpt")).toBe(true)

          state.codex = false
          yield* refreshLocal("omniroute")
          expect(yield* eventually(enabled("cx/gpt"), (value) => !value)).toBe(false)
          expect(yield* enabled("cc/opus")).toBe(true)
        }),
      ({ server }) => Effect.promise(() => server.stop(true)),
    ),
  )
})
