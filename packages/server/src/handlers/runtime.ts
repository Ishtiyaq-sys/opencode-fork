import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { SessionViewState } from "@opencode/core/runtime/view-state"
import { InvalidRequestError, SessionNotFoundError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { originOf } from "./evolution"

/** A release runs as an operation of the evolution class labelled "release …"; cancelling it mid-step would strand it. */
export const isRelease = (operation: { readonly class: string; readonly label: string }) =>
  operation.class === "evolution" && operation.label.startsWith("release ")

export const RuntimeHandler = HttpApiBuilder.group(Api, "server.runtime", (handlers) =>
  Effect.gen(function* () {
    const scheduler = yield* RuntimeScheduler.Service
    const views = yield* SessionViewState.Service
    // A script run by the model must not cancel or reorder the person's background work.
    const notScript = <A, E, R>(request: HttpServerRequest.HttpServerRequest, body: Effect.Effect<A, E, R>) =>
      originOf(request.headers) === "codemode"
        ? Effect.fail(new InvalidRequestError({ message: "a script cannot cancel or reprioritize background work" }))
        : body
    const missing = (error: SessionViewState.NotFoundError) =>
      new SessionNotFoundError({ sessionID: error.sessionID, message: `Session not found: ${error.sessionID}` })
    return handlers
      .handle("runtime.status", () => scheduler.status().pipe(Effect.map((data) => ({ data }))))
      .handle("runtime.operations", (ctx) =>
        scheduler.operations(ctx.query.status ? { status: ctx.query.status } : undefined).pipe(Effect.map((data) => ({ data }))),
      )
      .handle("runtime.cancel", (ctx) =>
        notScript(
          ctx.request,
          Effect.gen(function* () {
            const operations = yield* scheduler.operations()
            const target = operations.find((item) => item.id === ctx.params.operationID)
            if (target && isRelease(target) && (target.status === "running" || target.status === "queued"))
              return yield* new InvalidRequestError({
                message: "a release in progress cannot be cancelled: halt the harness to stop it between steps, then resume or abandon it from /evolve",
              })
            return { cancelled: yield* scheduler.cancel(ctx.params.operationID) }
          }),
        ),
      )
      .handle("runtime.prioritize", (ctx) =>
        notScript(
          ctx.request,
          scheduler.prioritize(ctx.payload.class, ctx.payload.boosted).pipe(
            Effect.andThen(scheduler.status()),
            Effect.map((data) => ({ data })),
          ),
        ),
      )
      .handle("runtime.viewState", (ctx) =>
        views.get(ctx.params.sessionID).pipe(Effect.mapError(missing), Effect.map((data) => ({ data }))),
      )
      .handle("runtime.saveViewState", (ctx) =>
        views.put(ctx.params.sessionID, ctx.payload).pipe(Effect.mapError(missing), Effect.map((data) => ({ data }))),
      )
  }),
)
