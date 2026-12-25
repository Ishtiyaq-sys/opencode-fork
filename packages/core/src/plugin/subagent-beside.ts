export * as SubagentBesidePlugin from "./subagent-beside.js"

import path from "path"
import { define } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { Patch } from "@opencode/util/patch"
import { AppProcess } from "@opencode/util/process"
import { Effect, Predicate, Result } from "effect"
import { OrchestrationBeside } from "../orchestration/beside.js"
import { Session } from "../session.js"
import { PromptAssembler } from "../session/prompt-assembler.js"

const SHOWN = 20

const targets = (tool: string, input: unknown): ReadonlyArray<string> => {
  if (!Predicate.isObject(input)) return []
  if ((tool === "write" || tool === "edit") && typeof input.path === "string") return [input.path]
  if (tool === "patch" && typeof input.patchText === "string") return Result.match(Patch.parse(input.patchText), {
      onFailure: () => [],
      onSuccess: (hunks) => hunks.flatMap((hunk) => (hunk.type === "update" && hunk.movePath ? [hunk.path, hunk.movePath] : [hunk.path])),
    })
  return []
}

/**
 * Helpers of one conversation that work in the same folder at the same time cannot remove or revert each other's files from a shell.
 * A helper has no write scope, so it takes over a file by changing it with the edit or write tool. The parent is left out: putting its
 * helpers' work together is its job.
 */
export const Plugin = define({
  id: "opencode.subagent.beside",
  effect: (ctx) =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const agents = OrchestrationBeside.make(yield* AppProcess.Service)
      const parents = new Map<string, string>()
      const join = Effect.fnUntraced(function* (sessionID: Session.ID) {
        if (agents.get(sessionID) || Orchestration.isNodeSession(sessionID)) return
        const session = yield* sessions.get(sessionID).pipe(Effect.orElseSucceed(() => undefined))
        if (!session?.parentID) return
        const parentID = String(session.parentID)
        parents.set(sessionID, parentID)
        agents.join(sessionID, { directory: session.location.directory, scope: [], own: new Set() }, (other) => parents.get(other) === parentID)
      })

      yield* ctx.session.hook("context", (event) =>
        Effect.gen(function* () {
          yield* join(event.sessionID)
          const watch = agents.get(event.sessionID)
          const theirs = watch ? OrchestrationBeside.written(watch) : []
          if (theirs.length === 0) return
          PromptAssembler.turn(
            event,
            `Other agents work in this folder at the same time and wrote ${theirs.slice(0, SHOWN).map((file) => `\`${file}\``).join(", ")}${theirs.length > SHOWN ? ` and ${theirs.length - SHOWN} more` : ""}. These are not stray files of yours: do not restore, move or delete them. Your shell sees them read-only. Only when your own task needs a change in one, read it as it is now and change it with the edit tool.`,
          )
        }),
      )
      yield* ctx.tool.hook("execute.before", (event) => join(event.sessionID).pipe(Effect.andThen(agents.call(event.sessionID, "before"))))
      yield* ctx.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          const watch = agents.get(event.sessionID)
          if (!watch) return
          targets(event.tool, event.input).forEach((file) => {
            const relative = path.relative(watch.directory, path.resolve(watch.directory, file))
            if (!relative.startsWith("..") && !path.isAbsolute(relative)) watch.own.add(relative)
          })
          yield* agents.call(event.sessionID, "after")
        }),
      )
      yield* ctx.session.hook("experimental.idle", (event) =>
        Effect.sync(() => {
          agents.leave(event.sessionID)
          parents.delete(event.sessionID)
        }),
      )
    }),
})
