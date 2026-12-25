export * as CommandLimitPlugin from "./command-limit.js"

import path from "path"
import { define } from "@opencode/plugin/effect/plugin"
import { ToolFailure } from "@opencode/ai/effect"
import { Effect, Predicate } from "effect"
import { Config } from "../config.js"

const LEAD = /^(?:(?:do|then|else|if|while|until|!|time|exec|command|nohup|sudo|env|xargs|timeout\s+\S+|[A-Za-z_]\w*=\S*)\s+)+/

/** How often a command line runs a program. Naming one (`which aidetect`, `cat bin/aidetect`) is not running it. */
export const runs = (command: string, program: string) =>
  command
    .split(/[;&|\n`()]+/)
    .map((part) => part.trim().replace(LEAD, "").split(/\s+/)[0]!.replace(/^["']|["']$/g, ""))
    .filter((word) => path.basename(word) === program).length

/** Holds a program to the number of runs the person set for one piece of work: a rule in their instructions alone was ignored by cheap models. */
export const Plugin = define({
  id: "opencode.command.limit",
  effect: (ctx) =>
    Effect.gen(function* () {
      const config = yield* Config.Service
      const used = new Map<string, Map<string, number>>()
      yield* ctx.tool.hook("execute.before", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "shell" || !Predicate.isObject(event.input) || typeof event.input.command !== "string") return
          const limits = Config.latest(yield* config.entries().pipe(Effect.orElseSucceed(() => [])), "experimental")?.command_limits
          if (!limits) return
          const command = event.input.command
          const counts = used.get(event.sessionID) ?? new Map<string, number>()
          const wanted = Object.entries(limits).flatMap(([program, limit]) => {
            const times = runs(command, program)
            return times > 0 ? [{ program, limit, total: (counts.get(program) ?? 0) + times }] : []
          })
          const over = wanted.find((item) => item.total > item.limit)
          if (over)
            return yield* new ToolFailure({
              message: `The person allows ${over.program} ${over.limit} time${over.limit === 1 ? "" : "s"} for one piece of work, and that is used up. Keep the best version you have, say what it scored, and go on without another try.`,
            })
          wanted.forEach((item) => counts.set(item.program, item.total))
          used.set(event.sessionID, counts)
        }),
      )
      yield* ctx.session.hook("experimental.idle", (event) => Effect.sync(() => void used.delete(event.sessionID)))
    }),
})
