import { Config } from "@opencode/core/config"
import { ControlAudit } from "@opencode/core/control/audit"
import { OmniRoute } from "@opencode/core/gateway/omniroute"
import { Integration } from "@opencode/core/integration"
import { Model } from "@opencode/core/model"
import { configuredAPIKey, foldSettings } from "@opencode/core/plugin/provider/configured"
import { refreshLocal } from "@opencode/core/plugin/provider/local"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { originOf } from "./evolution"
import { requireConnectable } from "./integration"

const integrationID = Integration.ID.make(OmniRoute.PROVIDER)
const invalid = (error: unknown) => new InvalidRequestError({ message: OmniRoute.redact(error instanceof Error ? error.message : String(error)) })
const attempt = <A>(work: () => Promise<A>) => Effect.tryPromise({ try: work, catch: invalid })

const settings = Effect.gen(function* () {
  const config = yield* Config.Service
  const integrations = yield* Integration.Service
  const found = foldSettings(yield* config.entries(), OmniRoute.PROVIDER, undefined)
  const configured = typeof found?.baseURL === "string" ? OmniRoute.address(found.baseURL) : undefined
  const connection = yield* integrations.connection.active(integrationID)
  const credential = connection
    ? yield* integrations.connection.resolve(connection).pipe(Effect.orElseSucceed(() => undefined))
    : undefined
  return {
    base: configured && "url" in configured ? configured.url : OmniRoute.DEFAULT_URL,
    key: credential?.type === "key" ? credential.key : configuredAPIKey(found),
  }
})

export const GatewayHandler = HttpApiBuilder.group(Api, "server.gateway", (handlers) =>
  Effect.gen(function* () {
    const audit = yield* ControlAudit.Service
    const origin = HttpServerRequest.HttpServerRequest.pipe(Effect.map((request) => originOf(request.headers)))

    const personal = <A, E, R>(body: Effect.Effect<A, E, R>) =>
      response(
        Effect.gen(function* () {
          if ((yield* origin) !== "trusted_ui")
            return yield* new InvalidRequestError({ message: "only the person's own interface (the TUI or the app) can change the gateway" })
          yield* requireConnectable(integrationID)
          return yield* body
        }),
      )

    const saveKey = Effect.fnUntraced(function* (key: string) {
      const integrations = yield* Integration.Service
      yield* integrations.connection.key({ integrationID, key, label: "OmniRoute" })
    })
    const show = Effect.gen(function* () {
      const config = yield* Config.Service
      if (config.update) yield* config.update({ show_providers: [OmniRoute.PROVIDER] })
      yield* refreshLocal(OmniRoute.PROVIDER)
    })
    const changed = <A extends { readonly ok: boolean }>(action: string, detail: string, work: Effect.Effect<A, InvalidRequestError>) =>
      work.pipe(
        Effect.tap((result) =>
          result.ok ? Effect.all([audit.append(action, detail), refreshLocal(OmniRoute.PROVIDER)], { discard: true }) : Effect.void,
        ),
      )
    return handlers
      .handle(
        "gateway.status",
        Effect.fn("server.gateway.status")(function* () {
          const { base, key } = yield* settings
          const models = yield* (yield* Model.Service).available()
          return yield* response(
            Effect.promise(() =>
              OmniRoute.status({
                base,
                keySaved: key !== undefined,
                models: models.filter((model) => model.providerID === OmniRoute.PROVIDER).length,
              }),
            ),
          )
        }),
      )
      .handle(
        "gateway.usage",
        Effect.fn("server.gateway.usage")(function* (ctx) {
          const { base } = yield* settings
          return yield* response(attempt(() => OmniRoute.usage(base, ctx.query.days === "1" ? 1 : ctx.query.days === "30" ? 30 : 7)))
        }),
      )
      .handle(
        "gateway.setup",
        Effect.fn("server.gateway.setup")(function* (ctx) {
          return yield* personal(
            Effect.gen(function* () {
              if (ctx.payload.url) {
                const address = OmniRoute.address(ctx.payload.url)
                if ("problem" in address) return { ok: false, message: address.problem }
                if (!(yield* Effect.promise(() => OmniRoute.keyWorks(address.url, ctx.payload.key))))
                  return { ok: false, message: `${address.url} did not accept that key` }
                const config = yield* Config.Service
                if (!config.update) return { ok: false, message: "Config updates are unavailable" }
                yield* config.update({ providers: { [OmniRoute.PROVIDER]: { settings: { baseURL: `${address.url}/v1` } } } })
                if (ctx.payload.key) yield* saveKey(ctx.payload.key)
                yield* show
                yield* audit.append("gateway.connect", address.url)
                return { ok: true, message: `Connected to ${address.url}` }
              }
              const { base, key } = yield* settings
              if (!OmniRoute.isLoopback(base)) return { ok: false, message: `Already set to the gateway at ${base}` }
              const promise = Effect.runPromiseWith(yield* Effect.context<Effect.Services<ReturnType<typeof saveKey>> | Effect.Services<typeof show>>())
              void OmniRoute.setup({
                base,
                keyWorks: () => OmniRoute.keyWorks(base, key),
                saveKey: (value) => promise(saveKey(value)),
              })
                .then(() => promise(show.pipe(Effect.andThen(audit.append("gateway.setup", base)))))
                .catch((error: unknown) => promise(Effect.logWarning("gateway setup failed", { error: invalid(error).message })))
              return { ok: true, message: "Setting up OmniRoute" }
            }).pipe(Effect.mapError(invalid)),
          )
        }),
      )
      .handle(
        "gateway.service",
        Effect.fn("server.gateway.service")(function* (ctx) {
          return yield* personal(
            Effect.gen(function* () {
              const { base } = yield* settings
              const promise = Effect.runPromiseWith(yield* Effect.context<never>())
              void OmniRoute.service(base, ctx.payload.action)
                .then(() => promise(Effect.all([audit.append(`gateway.${ctx.payload.action}`, base), refreshLocal(OmniRoute.PROVIDER)], { discard: true })))
                .catch((error: unknown) => promise(Effect.logWarning("gateway action failed", { error: invalid(error).message })))
              return { ok: true, message: `OmniRoute: ${ctx.payload.action}` }
            }),
          )
        }),
      )
      .handle(
        "gateway.refresh",
        Effect.fn("server.gateway.refresh")(function* () {
          return yield* personal(refreshLocal(OmniRoute.PROVIDER).pipe(Effect.as({ ok: true, message: "Read the live model list again" })))
        }),
      )
      .handle(
        "gateway.key",
        Effect.fn("server.gateway.key")(function* (ctx) {
          return yield* personal(
            settings.pipe(
              Effect.flatMap(({ base }) => changed("gateway.account.key", ctx.payload.provider, attempt(() => OmniRoute.addKey(base, ctx.payload)))),
            ),
          )
        }),
      )
      .handle(
        "gateway.import",
        Effect.fn("server.gateway.import")(function* (ctx) {
          return yield* personal(
            Effect.gen(function* () {
              const { base } = yield* settings
              return yield* changed("gateway.account.import", ctx.payload.provider, attempt(() => OmniRoute.importCodex(base)))
            }),
          )
        }),
      )
      .handle(
        "gateway.account",
        Effect.fn("server.gateway.account")(function* (ctx) {
          return yield* personal(
            settings.pipe(
              Effect.flatMap(({ base }) =>
                changed(`gateway.account.${ctx.payload.action}`, ctx.payload.id, attempt(() => OmniRoute.act(base, ctx.payload.id, ctx.payload.action))),
              ),
            ),
          )
        }),
      )
      .handle(
        "gateway.signin",
        Effect.fn("server.gateway.signin")(function* (ctx) {
          return yield* personal(
            Effect.gen(function* () {
              const { base } = yield* settings
              return yield* attempt(() => OmniRoute.signIn(base, ctx.payload.provider))
            }),
          )
        }),
      )
      .handle(
        "gateway.finish",
        Effect.fn("server.gateway.finish")(function* (ctx) {
          return yield* personal(
            attempt(() => OmniRoute.finish(ctx.payload.attempt, ctx.payload.code)).pipe(
              Effect.tap((state) =>
                state.status === "complete"
                  ? Effect.all([audit.append("gateway.account.signin", state.provider ?? ""), refreshLocal(OmniRoute.PROVIDER)], { discard: true })
                  : Effect.void,
              ),
              Effect.map(({ status, message }) => ({ status, message })),
            ),
          )
        }),
      )
  }),
)
