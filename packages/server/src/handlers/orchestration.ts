import { OrchestrationApi } from "@opencode/core/orchestration/api"
import { Session } from "@opencode/core/session"
import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { originOf } from "./evolution"

export const OrchestrationHandler = HttpApiBuilder.group(Api, "server.orchestration", (handlers) =>
  Effect.gen(function* () {
    const session = yield* Session.Service
    /** Steering and cancelling act for the person, so only the person's interface may ask for them. */
    const personal = <A, E, R>(headers: Readonly<Record<string, string | undefined>>, run: Effect.Effect<A, E, R>) =>
      originOf(headers) === "trusted_ui"
        ? run
        : Effect.fail(
            new InvalidRequestError({
              message: "only the person's own interface (the TUI or the app) can steer or cancel work",
              kind: "orchestration_origin",
            }),
          )
    return handlers
      .handle(
        "orchestration.runs",
        Effect.fn("server.orchestration.runs")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.runs(ctx.query.sessionID))
        }),
      )
      .handle(
        "orchestration.run",
        Effect.fn("server.orchestration.run")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.run(ctx.params.runID).pipe(Effect.map((record) => record ?? null)))
        }),
      )
      .handle(
        "orchestration.svg",
        Effect.fn("server.orchestration.svg")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.svg(ctx.params.runID).pipe(Effect.map((svg) => (svg === undefined ? null : { svg }))),
          )
        }),
      )
      .handle(
        "orchestration.recovery",
        Effect.fn("server.orchestration.recovery")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.recovery(ctx.params.runID))
        }),
      )
      .handle(
        "orchestration.recoveryInsight",
        Effect.fn("server.orchestration.recoveryInsight")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.recoveryInsight(ctx.params.runID))
        }),
      )
      .handle(
        "orchestration.node",
        Effect.fn("server.orchestration.node")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.node(ctx.params.nodeID).pipe(
              Effect.map((node) => node ?? null),
              Effect.mapError(
                (error) => new ServiceUnavailableError({ message: error._tag, service: "orchestration" }),
              ),
            ),
          )
        }),
      )
      .handle(
        "orchestration.blackboard",
        Effect.fn("server.orchestration.blackboard")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.blackboard({
              ...(ctx.query.runID ? { runID: ctx.query.runID } : {}),
              ...(ctx.query.scope ? { scope: ctx.query.scope } : {}),
              ...(ctx.query.kind ? { kind: ctx.query.kind } : {}),
              ...(ctx.query.status ? { status: ctx.query.status } : {}),
              ...(ctx.query.query ? { query: ctx.query.query } : {}),
              ...(ctx.query.includeSuperseded === undefined
                ? {}
                : { includeSuperseded: ctx.query.includeSuperseded === "true" }),
              ...(ctx.query.limit === undefined ? {} : { limit: Math.trunc(ctx.query.limit) }),
              ...(ctx.query.offset === undefined ? {} : { offset: Math.trunc(ctx.query.offset) }),
            }),
          )
        }),
      )
      .handle(
        "orchestration.blackboardHistory",
        Effect.fn("server.orchestration.blackboardHistory")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.blackboardHistory(ctx.query.runID, ctx.query.scope, ctx.query.key))
        }),
      )
      .handle(
        "orchestration.artifacts",
        Effect.fn("server.orchestration.artifacts")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.artifacts({
              ...(ctx.query.runID ? { runID: ctx.query.runID } : {}),
              ...(ctx.query.sessionID ? { sessionID: ctx.query.sessionID } : {}),
              ...(ctx.query.kind ? { kind: ctx.query.kind } : {}),
              ...(ctx.query.status ? { status: ctx.query.status } : {}),
              ...(ctx.query.query ? { query: ctx.query.query } : {}),
              ...(ctx.query.validOnly === undefined ? {} : { validOnly: ctx.query.validOnly === "true" }),
              ...(ctx.query.canonicalOnly === undefined ? {} : { canonicalOnly: ctx.query.canonicalOnly === "true" }),
              ...(ctx.query.limit === undefined ? {} : { limit: Math.trunc(ctx.query.limit) }),
              ...(ctx.query.offset === undefined ? {} : { offset: Math.trunc(ctx.query.offset) }),
            }),
          )
        }),
      )
      .handle(
        "orchestration.artifactLineage",
        Effect.fn("server.orchestration.artifactLineage")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.artifactLineage(ctx.params.artifactID).pipe(Effect.map((item) => item ?? null)))
        }),
      )
      .handle(
        "orchestration.artifactPreview",
        Effect.fn("server.orchestration.artifactPreview")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api
              .artifactPreview(ctx.params.artifactID, {
                ...(ctx.query.startLine === undefined ? {} : { startLine: Math.trunc(ctx.query.startLine) }),
                ...(ctx.query.endLine === undefined ? {} : { endLine: Math.trunc(ctx.query.endLine) }),
                ...(ctx.query.maxBytes === undefined ? {} : { maxBytes: Math.trunc(ctx.query.maxBytes) }),
                ...(ctx.query.query ? { query: ctx.query.query } : {}),
              })
              .pipe(Effect.map((item) => item ?? null)),
          )
        }),
      )
      .handle(
        "orchestration.artifactVerify",
        Effect.fn("server.orchestration.artifactVerify")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.artifactVerify(ctx.params.artifactID).pipe(Effect.map((item) => item ?? null)))
        }),
      )
      .handle(
        "orchestration.artifactRegenerate",
        Effect.fn("server.orchestration.artifactRegenerate")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.artifactRegenerate(ctx.params.artifactID, ctx.payload.reason).pipe(Effect.map((item) => item ?? null)),
          )
        }),
      )
      .handle(
        "orchestration.artifactRemove",
        Effect.fn("server.orchestration.artifactRemove")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* personal(
            ctx.request.headers,
            response(api.artifactRemove(ctx.params.artifactID, ctx.payload).pipe(Effect.map((item) => item ?? null))),
          )
        }),
      )
      .handle(
        "orchestration.diagnostics",
        Effect.fn("server.orchestration.diagnostics")(function* () {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.diagnostics())
        }),
      )
      .handle(
        "orchestration.capabilities",
        Effect.fn("server.orchestration.capabilities")(function* () {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.capabilities())
        }),
      )
      .handle(
        "orchestration.why",
        Effect.fn("server.orchestration.why")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api
              .why({
                ...(ctx.query.sessionID ? { sessionID: ctx.query.sessionID } : {}),
                ...(ctx.query.runID ? { runID: ctx.query.runID } : {}),
                ...(ctx.query.prompt ? { prompt: ctx.query.prompt } : {}),
              })
              .pipe(Effect.map((item) => item ?? null)),
          )
        }),
      )
      .handle(
        "orchestration.steer",
        Effect.fn("server.orchestration.steer")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* personal(
            ctx.request.headers,
            response(
              api.steer(ctx.payload).pipe(
                // The contract alone is not enough: the next run records a new one. The session has to hear the change, as a
                // steer that a running session takes at its next step and an idle one with its next prompt.
                Effect.tap((result) =>
                  result.ok && ctx.payload.sessionID
                    ? session
                        // Not a prompt: that would be planned as a new task and replace the contract just steered.
                        .synthetic({
                          sessionID: ctx.payload.sessionID,
                          text: [`Change to the task (contract revision ${result.revision}): ${ctx.payload.amendment}`, ...(ctx.payload.extraChecks ?? []).map((check) => `- Also check: ${check}`)].join("\n"),
                          description: "Task changed from /why",
                          resume: false,
                        })
                        .pipe(Effect.ignore)
                    : Effect.void,
                ),
              ),
            ),
          )
        }),
      )
      .handle(
        "orchestration.context",
        Effect.fn("server.orchestration.context")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api
              .context({
                ...(ctx.query.sessionID ? { sessionID: ctx.query.sessionID } : {}),
              })
              .pipe(Effect.map((item) => item ?? null)),
          )
        }),
      )
      .handle(
        "orchestration.memory",
        Effect.fn("server.orchestration.memory")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.memory({
              ...(ctx.query.sessionID ? { sessionID: ctx.query.sessionID } : {}),
              ...(ctx.query.query ? { query: ctx.query.query } : {}),
              ...(ctx.query.category ? { category: ctx.query.category } : {}),
              ...(ctx.query.scope ? { scope: ctx.query.scope } : {}),
              ...(ctx.query.limit === undefined ? {} : { limit: Math.trunc(ctx.query.limit) }),
            }),
          )
        }),
      )
      .handle(
        "orchestration.tasks",
        Effect.fn("server.orchestration.tasks")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(api.tasks(ctx.params.runID))
        }),
      )
      .handle(
        "orchestration.cancelTask",
        Effect.fn("server.orchestration.cancelTask")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* personal(
            ctx.request.headers,
            response(
              api
                .cancelTask(ctx.payload)
                .pipe(
                  // The record alone stops nothing: the agent working on it is interrupted too.
                  Effect.tap((task) => (task.sessionID ? session.interrupt(task.sessionID) : Effect.void)),
                  Effect.mapError((error) => new InvalidRequestError({ message: error.reason, kind: "task_action" })),
                ),
            ),
          )
        }),
      )
      .handle(
        "orchestration.recoveryHistory",
        Effect.fn("server.orchestration.recoveryHistory")(function* (ctx) {
          const api = yield* OrchestrationApi.Service
          return yield* response(
            api.recoveryHistory(ctx.query.limit === undefined ? undefined : Math.trunc(ctx.query.limit)),
          )
        }),
      )
  }),
)
