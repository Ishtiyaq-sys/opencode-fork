import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { ContextWorkspace } from "@opencode/core/session/context-workspace"
import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import type { ContextFiles } from "@opencode/schema/context-files"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { originOf } from "./evolution"

/** The person's routes: the location's project bounds what they may read; there is no caller session to check against. */
export const ContextHandler = HttpApiBuilder.group(Api, "server.context", (handlers) =>
  Effect.gen(function* () {
    // A global service: taken once when the group is built, not per request.
    const workspace = yield* ContextWorkspace.Service
    const guarded = <A, E, R>(run: (projectID: string) => Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        if (!(yield* Flag.enabled("context_files")))
          return yield* new ServiceUnavailableError({
            message: "Context files are off: enable the context_files flag.",
            service: "context",
          })
        const location = yield* Location.Service
        return yield* response(run(location.project.id))
      })
    /**
     * Revisions, corrections and pins are recorded as the person's own (`actor: "user"`), so only the person's interface
     * may make them: a Code Mode script, or a caller that does not mark itself as the TUI or the app, is refused. The mark is a
     * header, so this stops scripts and accidental calls, not a local program that sets it on purpose.
     */
    const personal = <A, E, R>(
      headers: Readonly<Record<string, string | undefined>>,
      run: (projectID: string) => Effect.Effect<A, E, R>,
    ) =>
      originOf(headers) === "trusted_ui"
        ? guarded(run)
        : Effect.fail(
            new InvalidRequestError({
              message: "only the person's own interface (the TUI or the app) can change the session's context",
              kind: "context_origin",
            }),
          )
    const invalid = (error: ContextWorkspace.ScopeError) =>
      new InvalidRequestError({ message: error.message, kind: "context_scope" })
    const scope = (query: { readonly sessionID: string; readonly scope?: ContextFiles.ScopeKind }) =>
      workspace
        .scopeOf(query.sessionID)
        .pipe(Effect.map((own) => ({ kind: query.scope ?? own.kind, sessionID: own.sessionID })))
    return handlers
      .handle(
        "context.inspector",
        Effect.fn("server.context.inspector")(function* (ctx) {
          return yield* guarded((projectID) =>
            scope(ctx.query).pipe(
              Effect.flatMap((target) => workspace.inspect(target, { projectID })),
              Effect.mapError(invalid),
            ),
          )
        }),
      )
      .handle(
        "context.read",
        Effect.fn("server.context.read")(function* (ctx) {
          return yield* guarded((projectID) =>
            scope(ctx.query).pipe(
              Effect.flatMap((target) =>
                workspace.read({
                  scope: target,
                  caller: { projectID },
                  file: ctx.query.file,
                  ...(ctx.query.section ? { section: ctx.query.section } : {}),
                  ...(ctx.query.version ? { version: ctx.query.version } : {}),
                  ...(ctx.query.cursor ? { cursor: ctx.query.cursor } : {}),
                }),
              ),
              Effect.mapError(invalid),
            ),
          )
        }),
      )
      .handle(
        "context.export",
        Effect.fn("server.context.export")(function* (ctx) {
          return yield* guarded((projectID) =>
            scope(ctx.query).pipe(
              Effect.flatMap((target) => workspace.export(target, { projectID })),
              Effect.mapError(invalid),
            ),
          )
        }),
      )
      .handle(
        "context.revise",
        Effect.fn("server.context.revise")(function* (ctx) {
          return yield* personal(ctx.request.headers, (projectID) =>
            workspace.authorize({ kind: "session", sessionID: ctx.payload.sessionID }, { projectID }).pipe(
              Effect.flatMap(() => workspace.revise({ ...ctx.payload, projectID, actor: "user" })),
              Effect.mapError(invalid),
            ),
          )
        }),
      )
      .handle(
        "context.correct",
        Effect.fn("server.context.correct")(function* (ctx) {
          return yield* personal(ctx.request.headers, (projectID) =>
            workspace.correct({ ...ctx.payload, caller: { projectID } }).pipe(Effect.mapError(invalid)),
          )
        }),
      )
      .handle(
        "context.pin",
        Effect.fn("server.context.pin")(function* (ctx) {
          return yield* personal(ctx.request.headers, (projectID) =>
            workspace.pin({ ...ctx.payload, caller: { projectID }, actor: "user" }).pipe(Effect.mapError(invalid)),
          )
        }),
      )
  }),
)
