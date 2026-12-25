import { Config } from "@opencode/core/config"
import { Credential } from "@opencode/core/credential"
import { McpPlan } from "@opencode/core/find/mcp-plan"
import { FindApi } from "@opencode/core/find/index"
import { FindInstall } from "@opencode/core/find/install"
import { FindInstalled } from "@opencode/core/find/installed"
import { FindTry } from "@opencode/core/find/try"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { SkillRuntimes } from "@opencode/core/skill-runtime/runtime"
import { KV } from "@opencode/core/kv"
import { Generate } from "@opencode/core/generate"
import { Model } from "@opencode/core/model"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { AbsolutePath } from "@opencode/core/schema"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Api } from "../api"

export const FindHandler = HttpApiBuilder.group(Api, "server.find", (handlers) =>
  Effect.gen(function* () {
    // Taken here, not per request: request handlers only see the services the router passes them.
    const find = FindApi.make(yield* KV.Service, yield* Credential.Service)
    const configDir = (yield* Global.Service).config
    const pool = yield* SkillPool.Service
    const runtimes = yield* SkillRuntimes.Service
    const locations = yield* LocationServiceMap.Service
    const base = locations.get(Location.Ref.make({ directory: AbsolutePath.make(configDir) }))
    return handlers
      .handle(
        "find.search",
        Effect.fn("server.find.search")(function* (ctx) {
          const found = yield* find.search(ctx.query.query)
          return {
            candidates: found.candidates.map((candidate) => {
              const planned = McpPlan.plan(candidate)
              return planned.ok
                ? {
                    ...candidate,
                    mcpPlan: { name: planned.name, config: planned.config, environment: planned.environment },
                  }
                : candidate
            }),
            outcomes: found.outcomes.map((outcome) => ({
              source: outcome.source,
              ok: outcome.ok,
              ...(outcome.error ? { error: outcome.error } : {}),
              ...(outcome.rateLimited ? { rateLimited: outcome.rateLimited } : {}),
              fromCache: outcome.fromCache,
              stale: outcome.stale,
            })),
          }
        }),
      )
      .handle(
        "find.prepare",
        Effect.fn("server.find.prepare")(function* (ctx) {
          return yield* find
            .prepare(ctx.payload.candidate)
            .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message })))
        }),
      )
      .handle(
        "find.ask",
        Effect.fn("server.find.ask")(function* (ctx) {
          const prompt = yield* find.ask(ctx.payload.candidate, ctx.payload.question)
          const answer = yield* Effect.gen(function* () {
            const models = yield* Model.Service
            const config = yield* Config.Service
            const generate = yield* Generate.Service
            const standIn = Config.latest(yield* config.entries(), "experimental")?.fallback_model
            const first = generate.text({ prompt })
            if (!standIn) return yield* first
            // A model whose quota is spent keeps the caller waiting; the stand-in answers then.
            return yield* first.pipe(
              Effect.timeout("25 seconds"),
              Effect.catch(() => Model.resolveRef(models, standIn).pipe(Effect.flatMap((model) => generate.text({ prompt, model })))),
            )
          }).pipe(
            Effect.provide(base),
            Effect.mapError((error) => new ServiceUnavailableError({ message: `No answer from the model: ${error.message}` })),
          )
          return { answer }
        }),
      )
      .handle(
        "find.install",
        Effect.fn("server.find.install")(function* (ctx) {
          return yield* FindInstall.place(ctx.payload.id, {
            by: "find",
            configDir,
            ...(ctx.payload.secrets ? { secrets: ctx.payload.secrets } : {}),
          }).pipe(
            Effect.provideService(SkillPool.Service, pool),
            Effect.provideService(SkillRuntimes.Service, runtimes),
            Effect.mapError((error) => new InvalidRequestError({ message: error.message, field: "id" })),
          )
        }),
      )
      .handle(
        "find.try",
        Effect.fn("server.find.try")(function* (ctx) {
          const card = yield* FindInstall.read(ctx.payload.id)
          return yield* FindTry.run(card)
        }, Effect.mapError((error) => new InvalidRequestError({ message: error.message }))),
      )
      .handle(
        "find.installed",
        Effect.fn("server.find.installed")(function* () {
          return {
            data: FindInstalled.list().map((entry) => ({
              kind: entry.kind,
              name: entry.name,
              path: entry.path,
              at: entry.at,
              by: entry.by,
              ...(entry.source ? { sourceUrl: entry.source.url } : {}),
            })),
          }
        }),
      )
      .handle(
        "find.uninstall",
        Effect.fn("server.find.uninstall")(function* (ctx) {
          return yield* FindInstall.uninstall(ctx.payload.kind, ctx.payload.name, { by: "find", configDir }).pipe(
            Effect.provideService(SkillPool.Service, pool),
            Effect.mapError((error) => new InvalidRequestError({ message: error.message })),
          )
        }),
      )
      .handle(
        "find.rollback",
        Effect.fn("server.find.rollback")(function* (ctx) {
          return yield* FindInstall.rollback(ctx.payload.name, { by: "find", configDir }).pipe(
            Effect.provideService(SkillPool.Service, pool),
            Effect.mapError((error) => new InvalidRequestError({ message: error.message })),
          )
        }),
      )
      .handle(
        "find.updates",
        Effect.fn("server.find.updates")(function* () {
          return { data: yield* find.updates() }
        }),
      )
  }),
)
