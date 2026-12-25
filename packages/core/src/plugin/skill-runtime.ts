export * as SkillRuntimePlugin from "./skill-runtime.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { SkillRuntimes } from "../skill-runtime/runtime.js"

/** `X16`: a shell started for a session that loaded a skill with installed dependencies finds those first on its PATH. */
export const Plugin = define({
  id: "opencode.skill-runtime",
  effect: (ctx) =>
    Effect.gen(function* () {
      const runtimes = yield* SkillRuntimes.Service
      yield* ctx.shell.hook("create.before", (event) =>
        Effect.gen(function* () {
          if (!event.sessionID) return
          const env = yield* runtimes.env(event.sessionID)
          if (env.PATH === undefined) return
          event.env = { ...event.env, ...env, PATH: `${env.PATH}:${event.env.PATH ?? process.env.PATH ?? ""}` }
        }),
      )
    }),
})
