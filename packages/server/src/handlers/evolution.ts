import { EvolutionDevelopment } from "@opencode/core/evolution/development"
import { EvolutionMissions } from "@opencode/core/evolution/mission"
import { EvolutionRuntime } from "@opencode/core/evolution/runtime"
import { EvolutionVerification } from "@opencode/core/evolution/verification"
import { EvolutionRelease } from "@opencode/core/evolution/release"
import { Location } from "@opencode/core/location"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"

/** Header the server itself puts on a Code Mode `opencode://` request; a script cannot remove it. */
export const ORIGIN_HEADER = "x-opencode-origin"
/** Header the terminal and desktop interfaces send on the person's authorization. */
export const CLIENT_HEADER = "x-opencode-client"

/**
 * Who sent an authorization. A Code Mode request is marked by the server after the script hands it over, so it is
 * always recognised; only a request from a person-facing interface (TUI or app) counts as the trusted interface.
 */
export const originOf = (headers: Readonly<Record<string, string | undefined>>): EvolutionMissions.Origin => {
  if (headers[ORIGIN_HEADER] === "codemode") return "codemode"
  const client = headers[CLIENT_HEADER]
  return client === "tui" || client === "app" ? "trusted_ui" : "other"
}

export const EvolutionHandler = HttpApiBuilder.group(Api, "server.evolution", (handlers) =>
  Effect.gen(function* () {
    const missions = yield* EvolutionMissions.Service
    const development = yield* EvolutionDevelopment.Service
    const runtime = yield* EvolutionRuntime.Service
    const verification = yield* EvolutionVerification.Service
    const releases = yield* EvolutionRelease.Service
    const origin = HttpServerRequest.HttpServerRequest.pipe(Effect.map((request) => originOf(request.headers)))
    const trusted = <A, E>(
      body: (
        origin: EvolutionMissions.Origin,
      ) => Effect.Effect<A, E & { readonly reason?: string; readonly id?: string }>,
    ) => response(origin.pipe(Effect.flatMap((value) => body(value).pipe(Effect.mapError(invalid)))))
    const read = <A, E>(body: Effect.Effect<A, E & { readonly reason?: string; readonly id?: string }>) =>
      response(body.pipe(Effect.mapError(invalid)))
    const invalid = (error: { readonly reason?: string; readonly id?: string }) =>
      new InvalidRequestError({ message: error.reason ?? `No evolution mission ${error.id}` })
    return (
      handlers
        .handle("evolution.missions", () =>
          response(
            Effect.gen(function* () {
              const location = yield* Location.Service
              return yield* missions.list({ projectID: location.project.id })
            }),
          ),
        )
        .handle("evolution.open", (ctx) =>
          response(
            Effect.gen(function* () {
              const location = yield* Location.Service
              return yield* missions
                .open({
                  projectID: location.project.id,
                  request: ctx.payload.request,
                  ...(ctx.payload.constraints ? { constraints: ctx.payload.constraints } : {}),
                })
                .pipe(Effect.mapError(invalid))
            }),
          ),
        )
        .handle("evolution.authorize", (ctx) =>
          response(
            Effect.gen(function* () {
              const request = yield* HttpServerRequest.HttpServerRequest
              return yield* missions
                .authorize({ ...ctx.payload, origin: originOf(request.headers) })
                .pipe(Effect.mapError(invalid))
            }),
          ),
        )
        // Discarding or quarantining a candidate is the person's act (`§12.6`): only their interface may send it.
        .handle("evolution.cancel", (ctx) =>
          trusted((value) =>
            Effect.gen(function* () {
              if (value !== "trusted_ui")
                return yield* new EvolutionMissions.RefusedError({
                  reason:
                    "discarding or quarantining a candidate is the person's act: use the Evolution Studio (/evolve)",
                })
              return yield* missions.cancel(ctx.payload)
            }),
          ),
        )
        .handle("evolution.start", (ctx) =>
          response(
            Effect.gen(function* () {
              const request = yield* HttpServerRequest.HttpServerRequest
              return yield* development
                .start({ id: ctx.payload.id, origin: originOf(request.headers) })
                .pipe(Effect.mapError(invalid))
            }),
          ),
        )
        .handle("evolution.steer", (ctx) =>
          response(
            Effect.gen(function* () {
              const request = yield* HttpServerRequest.HttpServerRequest
              return yield* development
                .steer({ ...ctx.payload, origin: originOf(request.headers) })
                .pipe(Effect.mapError(invalid))
            }),
          ),
        )
        .handle("evolution.steps", (ctx) => response(development.steps(ctx.params.id)))
        .handle("evolution.pause", (ctx) =>
          trusted((value) => development.pause({ id: ctx.payload.id, origin: value })),
        )
        .handle("evolution.reauthorize", (ctx) =>
          trusted((value) => missions.reauthorize({ ...ctx.payload, origin: value })),
        )
        .handle("evolution.launch", (ctx) => trusted((value) => runtime.launch({ ...ctx.payload, origin: value })))
        .handle("evolution.stopRuntime", (ctx) =>
          trusted((value) => runtime.stop({ id: ctx.payload.id, origin: value })),
        )
        .handle("evolution.runtimeStatus", (ctx) => read(runtime.status(ctx.params.id)))
        .handle("evolution.run", (ctx) => trusted((value) => runtime.run({ ...ctx.payload, origin: value })))
        .handle("evolution.build", (ctx) => trusted((value) => runtime.build({ id: ctx.payload.id, origin: value })))
        .handle("evolution.changes", (ctx) => read(runtime.changes(ctx.params.id)))
        .handle("evolution.syncPreview", (ctx) => read(runtime.syncPreview(ctx.params.id)))
        .handle("evolution.sync", (ctx) => trusted((value) => runtime.sync({ ...ctx.payload, origin: value })))
        .handle("evolution.checkpoints", (ctx) => read(runtime.checkpoints(ctx.params.id)))
        .handle("evolution.checkpoint", (ctx) =>
          trusted((value) => runtime.checkpoint({ ...ctx.payload, origin: value })),
        )
        .handle("evolution.restore", (ctx) => trusted((value) => runtime.restore({ ...ctx.payload, origin: value })))
        .handle("evolution.diagnostics", (ctx) => read(runtime.diagnose(ctx.params.id)))
        .handle("evolution.repair", (ctx) => trusted((value) => runtime.repair({ id: ctx.payload.id, origin: value })))
        .handle("evolution.verify", (ctx) =>
          trusted((value) => verification.verify({ id: ctx.payload.id, origin: value })),
        )
        .handle("evolution.verification", (ctx) =>
          read(verification.report(ctx.params.id).pipe(Effect.map((report) => report ?? null))),
        )
        .handle("evolution.compare", (ctx) => read(verification.compare(ctx.params.first, ctx.params.second)))
        .handle("evolution.releasePreview", (ctx) => read(releases.preview(ctx.params.id)))
        .handle("evolution.approve", (ctx) => trusted((value) => releases.approve({ ...ctx.payload, origin: value })))
        .handle("evolution.resumeRelease", (ctx) =>
          trusted((value) => releases.resume({ id: ctx.payload.id, origin: value })),
        )
        .handle("evolution.releases", (ctx) => read(releases.list({ missionID: ctx.params.id })))
        .handle("evolution.abandonRelease", (ctx) =>
          trusted((value) => releases.abandon({ id: ctx.payload.id, origin: value })),
        )
        .handle("evolution.history", () => read(releases.history()))
        .handle("evolution.rollbackPreview", (ctx) => read(releases.rollbackPreview(ctx.params.id)))
        .handle("evolution.rollback", (ctx) => trusted((value) => releases.rollback({ ...ctx.payload, origin: value })))
    )
  }),
)
