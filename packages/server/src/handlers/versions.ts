import { HarnessRollback } from "@opencode/core/version/rollback"
import { HarnessVersions } from "@opencode/core/version/record"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const VersionsHandler = HttpApiBuilder.group(Api, "server.versions", (handlers) =>
  Effect.gen(function* () {
    const versions = yield* HarnessVersions.Service
    const rollback = yield* HarnessRollback.Service
    return handlers
      .handle(
        "versions.list",
        Effect.fn(function* (ctx) {
          const rows = yield* versions.history(Math.min(Math.max(ctx.query.limit ?? 50, 1), 500))
          return {
            data: rows.map((row) => ({
              id: row.id,
              parent: row.parent,
              kind: row.kind,
              what: row.what,
              why: row.why,
              madeBy: row.made_by,
              snapshot: row.snapshot,
              scoreBefore: row.score_before,
              scoreAfter: row.score_after,
              status: row.status,
              timeCreated: row.time_created,
            })),
          }
        }),
      )
      .handle("versions.status", () => rollback.status())
      .handle("versions.preview", (ctx) => rollback.preview(ctx.params.versionID))
      .handle(
        "versions.rollback",
        Effect.fn(function* (ctx) {
          const result = yield* rollback.apply(ctx.params.versionID)
          if (!result.ok && result.problems.length === 0) return yield* new InvalidRequestError({ message: "rollback failed" })
          return result
        }),
      )
  }),
)
