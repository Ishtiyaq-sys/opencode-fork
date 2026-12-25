export * as PreviewTool from "./preview.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Flag } from "../../flag.js"
import { GroupedPreview } from "../../grouped-preview.js"
import { Permission } from "../../permission.js"

export const name = "preview"

export const Input = Schema.Struct({
  title: Schema.String.annotate({ description: "What the group does, such as \"Ship the session fix\"." }),
  sections: Schema.NonEmptyArray(
    Schema.Struct({
      heading: Schema.String.annotate({ description: "A label such as Files, Commit message, Branch or Pull request." }),
      lines: Schema.Array(Schema.String).annotate({ description: "What will happen under this label, one item per line." }),
    }),
  ),
})

const DESCRIPTION =
  "Shows the person one card for a group of related actions and waits for their decision. Call it once before a commit, push and pull request (or any other group that is hard to undo or visible to others), with everything that will happen in the sections. Do the actions only after it returns approved, and do exactly what was shown. If the person declines, stop and say so."

export const Plugin = {
  id: "opencode.tool.preview",
  effect: Effect.fn("PreviewTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const config = yield* Config.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.resolve(loaded.entries).preview.enabled) return
        editor.add({
          name,
          options: { codemode: false },
          description: DESCRIPTION,
          input: Input,
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              const shown = GroupedPreview.metadata(input.title, input.sections)
              // No `save`: every payload is decided on its own, so there is no "always" for a preview.
              yield* permission.assert({
                action: name,
                resources: [shown.preview.hash],
                metadata: shown,
                ...Permission.invocation(context),
              })
              return { output: `Approved. Payload hash ${shown.preview.hash.slice(0, 12)}. Do exactly what the card showed.` }
            }).pipe(
              Effect.mapError((error) => new ToolFailure({ message: `The preview was not approved: ${error.message}`, error })),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
