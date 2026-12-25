import { KnowledgeIndex } from "@opencode/core/knowledge/index"
import { Location } from "@opencode/core/location"
import { InvalidRequestError, ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { originOf } from "./evolution"

export const KnowledgeHandler = HttpApiBuilder.group(Api, "server.knowledge", (handlers) =>
  Effect.gen(function* () {
    // A global service: taken once when the group is built, not per request.
    const knowledge = yield* KnowledgeIndex.Service
    /** Reindexing, removing a source and forgetting a document change what every session can find: the person's interface only. */
    const personal = <A, E, R>(headers: Readonly<Record<string, string | undefined>>, run: Effect.Effect<A, E, R>) =>
      originOf(headers) === "trusted_ui"
        ? run
        : Effect.fail(
            new InvalidRequestError({
              message: "only the person's own interface (the TUI or the app) can change the knowledge index",
              kind: "knowledge_origin",
            }),
          )
    const invalid = (error: { readonly message: string }) =>
      new InvalidRequestError({ message: error.message, kind: "knowledge" })
    return handlers
      .handle(
        "knowledge.status",
        Effect.fn("server.knowledge.status")(function* () {
          const location = yield* Location.Service
          return yield* response(knowledge.status(location.project.id))
        }),
      )
      .handle(
        "knowledge.search",
        Effect.fn("server.knowledge.search")(function* (ctx) {
          const location = yield* Location.Service
          return yield* response(
            knowledge
              .search({
                projectID: location.project.id,
                ...(ctx.query.query ? { query: ctx.query.query } : {}),
                ...(ctx.query.phrase ? { phrase: ctx.query.phrase } : {}),
                ...(ctx.query.symbol ? { symbol: ctx.query.symbol } : {}),
                ...(ctx.query.cursor ? { cursor: ctx.query.cursor } : {}),
              })
              .pipe(
                Effect.mapError(
                  (error) => new ServiceUnavailableError({ message: error.message, service: "knowledge" }),
                ),
              ),
          )
        }),
      )
      .handle(
        "knowledge.read",
        Effect.fn("server.knowledge.read")(function* (ctx) {
          const location = yield* Location.Service
          if (!ctx.query.handle && !ctx.query.path)
            return yield* new InvalidRequestError({ message: "give a handle or a path to read", kind: "knowledge" })
          return yield* response(
            knowledge
              .read({
                projectID: location.project.id,
                ...(ctx.query.handle ? { handle: ctx.query.handle } : {}),
                ...(ctx.query.path ? { path: ctx.query.path } : {}),
                ...(ctx.query.cursor ? { cursor: ctx.query.cursor } : {}),
                maxTokens: 4000,
              })
              .pipe(
                Effect.map(({ selector: _selector, ...rest }) => rest),
                Effect.mapError(invalid),
              ),
          )
        }),
      )
      .handle(
        "knowledge.source",
        Effect.fn("server.knowledge.source")(function* (ctx) {
          const location = yield* Location.Service
          const projectID = location.project.id
          return yield* personal(
            ctx.request.headers,
            response(
              Effect.gen(function* () {
                const sources = yield* knowledge.sources(projectID)
                const source = sources.find((item) => item.id === ctx.payload.sourceID)
                if (!source)
                  return yield* new InvalidRequestError({
                    message: `no knowledge source ${ctx.payload.sourceID} in this project`,
                    kind: "knowledge",
                  })
                // The harness's own records are kept in step by the harness; only a folder that is indexed now can be changed.
                if (source.kind !== "directory" || !source.active)
                  return yield* new InvalidRequestError({
                    message:
                      source.kind !== "directory"
                        ? "the harness's own records cannot be reindexed or removed"
                        : `${source.root} is not indexed now`,
                    kind: "knowledge",
                  })
                if (ctx.payload.action === "reindex") yield* knowledge.schedule(ctx.payload.sourceID)
                if (ctx.payload.action === "pause") yield* knowledge.pause(ctx.payload.sourceID)
                if (ctx.payload.action === "revoke") yield* knowledge.revoke(ctx.payload.sourceID)
                return yield* knowledge.sources(projectID)
              }),
            ),
          )
        }),
      )
      .handle(
        "knowledge.forget",
        Effect.fn("server.knowledge.forget")(function* (ctx) {
          const location = yield* Location.Service
          if (!ctx.payload.documentID && !ctx.payload.path)
            return yield* new InvalidRequestError({
              message: "give the document's id or path to forget",
              kind: "knowledge",
            })
          return yield* personal(
            ctx.request.headers,
            response(
              knowledge
                .forget({
                  projectID: location.project.id,
                  ...(ctx.payload.documentID ? { documentID: ctx.payload.documentID } : {}),
                  ...(ctx.payload.path ? { path: ctx.payload.path } : {}),
                  reason: ctx.payload.reason,
                })
                .pipe(Effect.map((removed) => ({ removed }))),
            ),
          )
        }),
      )
  }),
)
