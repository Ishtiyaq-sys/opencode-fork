export * as CodeCommentsPlugin from "./code-comments.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Permission } from "../permission.js"
import { PromptAssembler } from "../session/prompt-assembler.js"

export const RULE = [
  "# Code comments",
  "Write code without comments by default, also in new files and tests, and without doc comments (`/** */`, docstrings) or section banners: clear names and structure carry the meaning. Add one only for what the code cannot show, such as a hidden constraint, a workaround or a surprising reason, and keep it to one line. Never describe what the code does, what you changed or how you reasoned. Leave existing comments that are still true. The user's or the project's own rules, required licence headers and documentation the task asks for take precedence.",
].join("\n")

export const Plugin = define({
  id: "opencode.prompt.code-comments",
  effect: Effect.fn("CodeCommentsPlugin")(function* (ctx) {
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (Object.keys(event.tools).length === 0) return
        const agent = yield* ctx.agent.get({ agentID: event.agent })
        if (Permission.isActionDenied("edit", agent.data.permissions)) return
        PromptAssembler.system(event, "kernel", RULE)
      }).pipe(Effect.catch(() => Effect.void)),
    )
  }),
})
