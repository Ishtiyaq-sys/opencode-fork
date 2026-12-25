import { Registry } from "@opencode/core/registry/registry"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const SkillPoolHandler = HttpApiBuilder.group(Api, "server.skillpool", (handlers) =>
  Effect.gen(function* () {
    const pool = yield* SkillPool.Service
    const registry = yield* Registry.Service
    const missing = (name: string, hash: string) => new InvalidRequestError({ message: `The pool holds no ${name} at ${hash}` })
    return handlers
      .handle("skillpool.list", () =>
        Effect.gen(function* () {
          const results = new Map((yield* pool.results()).map((row) => [`${row.name}:${row.hash}`, row]))
          // Verdict keys pair `name:textHash`; a non-empty verdict means the two names contradict each other.
          const conflicts = new Map<string, Set<string>>()
          for (const verdict of yield* registry.verdicts()) {
            if (verdict.clashes.length === 0) continue
            const names = verdict.key.split("|").map((part) => part.slice(0, part.lastIndexOf(":")))
            for (const name of names) for (const other of names) if (other !== name) conflicts.set(name, (conflicts.get(name) ?? new Set()).add(other))
          }
          const data = (yield* pool.list()).map((row) => {
            const result = results.get(`${row.name}:${row.hash}`)
            return {
              name: row.name,
              hash: row.hash,
              source: row.source,
              state: row.state,
              chosen: row.chosen,
              importedAt: row.imported_at,
              loads: result?.loads ?? 0,
              passed: result?.passed ?? 0,
              judged: result?.judged ?? 0,
              conflicts: [...(conflicts.get(row.name) ?? [])].toSorted(),
            }
          })
          return { data }
        }),
      )
      .handle(
        "skillpool.state",
        Effect.fn(function* (ctx) {
          if (ctx.payload.state === "draft") return yield* new InvalidRequestError({ message: "A version becomes a draft only when it arrives unreviewed" })
          if (!(yield* pool.setState(ctx.params.name, ctx.params.hash, ctx.payload.state))) return yield* missing(ctx.params.name, ctx.params.hash)
          return { ok: true }
        }),
      )
      .handle(
        "skillpool.pin",
        Effect.fn(function* (ctx) {
          if (!(yield* pool.choose(ctx.params.name, ctx.params.hash))) return yield* missing(ctx.params.name, ctx.params.hash)
          return { ok: true }
        }),
      )
  }),
)
