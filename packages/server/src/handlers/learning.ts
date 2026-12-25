import { Flag } from "@opencode/core/flag"
import { KeelProcedures } from "@opencode/core/learning/procedures"
import { LearningService } from "@opencode/core/learning/service"
import { Location } from "@opencode/core/location"
import { InvalidRequestError } from "@opencode/protocol/errors"
import type { Learning } from "@opencode/schema/learning"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { originOf } from "./evolution"

export const LearningHandler = HttpApiBuilder.group(Api, "server.learning", (handlers) =>
  Effect.gen(function* () {
    // A global service: taken once when the group is built, not per request.
    const learning = yield* LearningService.Service
    const procedures = yield* KeelProcedures.Service
    const status = Effect.gen(function* () {
      const location = yield* Location.Service
      const flags = yield* Flag.Service
      return yield* learning.status(location.project.id, flags.current().advisory_learning.enabled)
    })
    const queue = (kind: Learning.JobKind, request: Learning.TeachRequest) =>
      Effect.gen(function* () {
        const location = yield* Location.Service
        if (!request.text.trim()) return yield* new InvalidRequestError({ message: "text must not be empty" })
        return yield* learning.enqueue({
          kind,
          projectID: location.project.id,
          payload: {
            text: request.text,
            directory: location.directory,
            ...(request.kind ? { experience: request.kind } : {}),
            ...(request.subject ? { subject: request.subject } : {}),
            ...(request.sessionID ? { sessionID: request.sessionID } : {}),
            ...(request.paths?.length ? { paths: request.paths } : {}),
            ...(request.everywhere ? { everywhere: true } : {}),
          },
        })
      })
    /**
     * Corrections and teaching are stored as the person's own confirmed knowledge, and the rest change what every session
     * learns from: only the person's interface may ask for them. Code Mode is always refused; the TUI and the app mark their
     * requests with a header, which stops scripts and accidental calls but not a local program that sets it on purpose.
     */
    const personal = <A, E, R>(headers: Readonly<Record<string, string | undefined>>, run: Effect.Effect<A, E, R>) =>
      originOf(headers) === "trusted_ui"
        ? run
        : Effect.fail(
            new InvalidRequestError({
              message: "only the person's own interface (the TUI or the app) can change what is learned",
              kind: "learning_origin",
            }),
          )
    return handlers
      .handle(
        "learning.status",
        Effect.fn("server.learning.status")(function* () {
          return yield* response(status)
        }),
      )
      .handle(
        "learning.entries",
        Effect.fn("server.learning.entries")(function* (ctx) {
          const location = yield* Location.Service
          return yield* response(
            learning.entries({
              projectID: location.project.id,
              shared: true,
              ...(ctx.query.kind ? { kind: ctx.query.kind } : {}),
              ...(ctx.query.trust ? { trust: ctx.query.trust } : {}),
            }),
          )
        }),
      )
      .handle(
        "learning.control",
        Effect.fn("server.learning.control")(function* (ctx) {
          const location = yield* Location.Service
          return yield* personal(
            ctx.request.headers,
            response(
              Effect.gen(function* () {
                const current = (yield* learning.jobs({ projectID: location.project.id, limit: 10_000 })).find(
                  (job) => job.id === ctx.payload.id,
                )
                if (!current)
                  return yield* new InvalidRequestError({
                    message: `no learning job ${ctx.payload.id} in this project`,
                  })
                return (yield* learning.control(ctx.payload.id, ctx.payload.action)) ?? current
              }),
            ),
          )
        }),
      )
      .handle(
        "learning.pause",
        Effect.fn("server.learning.pause")(function* (ctx) {
          return yield* personal(
            ctx.request.headers,
            Effect.andThen(learning.setPaused(ctx.payload.paused), response(status)),
          )
        }),
      )
      .handle(
        "learning.correct",
        Effect.fn("server.learning.correct")(function* (ctx) {
          return yield* personal(ctx.request.headers, response(queue("user_correction", ctx.payload)))
        }),
      )
      .handle(
        "learning.teach",
        Effect.fn("server.learning.teach")(function* (ctx) {
          return yield* personal(ctx.request.headers, response(queue("teach", ctx.payload)))
        }),
      )
      .handle(
        "learning.procedures",
        Effect.fn("server.learning.procedures")(function* (ctx) {
          const location = yield* Location.Service
          return yield* response(procedures.list(location.project.id, ctx.query.status))
        }),
      )
      .handle(
        "learning.procedure",
        Effect.fn("server.learning.procedure")(function* (ctx) {
          const location = yield* Location.Service
          return yield* response(
            procedures
              .detail(location.project.id, ctx.query.id)
              .pipe(
                Effect.flatMap((detail) =>
                  detail
                    ? Effect.succeed(detail)
                    : Effect.fail(new InvalidRequestError({ message: `no procedure ${ctx.query.id} in this project` })),
                ),
              ),
          )
        }),
      )
      .handle(
        "learning.procedureAction",
        Effect.fn("server.learning.procedureAction")(function* (ctx) {
          const location = yield* Location.Service
          return yield* personal(
            ctx.request.headers,
            response(
              procedures
                .act(location.project.id, ctx.payload)
                .pipe(Effect.mapError((error) => new InvalidRequestError({ message: error.message }))),
            ),
          )
        }),
      )
      .handle(
        "learning.consolidate",
        Effect.fn("server.learning.consolidate")(function* (ctx) {
          const location = yield* Location.Service
          return yield* personal(
            ctx.request.headers,
            response(
              learning.enqueue({
                kind: "consolidate",
                projectID: location.project.id,
                payload: { directory: location.directory },
              }),
            ),
          )
        }),
      )
  }),
)
