export * as ReviewTool from "./review.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { ExternalSend } from "../../external-send.js"
import { Flag } from "../../flag.js"
import { Permission } from "../../permission.js"

export const name = "review"

/** Longest text a card shows; the hash covers all of it. */
export const SHOWN = 4000

export const Input = Schema.Struct({
  kind: Schema.Literals(["email", "document", "design", "other"]).annotate({ description: "What is being reviewed." }),
  title: Schema.String.annotate({ description: "A short name, such as the email's subject or the file's name." }),
  content: Schema.String.annotate({ description: "The text to review: the email body, the document or a description of the design." }),
  path: Schema.optional(Schema.String).annotate({ description: "The file it is saved in, when there is one." }),
})

const DESCRIPTION =
  "Shows the person one card with work that no test can check (an email, a document, a design) and waits for their decision. Call it once the work is ready and before it is sent or published. If they decline, their note says what to change: change it and call review again."

/** What the permission ask carries so a client can draw the card without knowing which tool asked. */
export const metadata = (input: typeof Input.Type) => ({
  review: {
    kind: input.kind,
    title: input.title,
    content: input.content.slice(0, SHOWN),
    truncated: input.content.length > SHOWN,
    ...(input.path ? { path: input.path } : {}),
    hash: ExternalSend.hash({ kind: input.kind, title: input.title, content: input.content }),
  },
})

export const Plugin = {
  id: "opencode.tool.review",
  effect: Effect.fn("ReviewTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const config = yield* Config.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.resolve(loaded.entries).review.enabled) return
        editor.add({
          name,
          options: { codemode: false },
          description: DESCRIPTION,
          input: Input,
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              const shown = metadata(input)
              // No `save`: every piece of work is judged on its own. Work nobody is present to judge becomes an
              // approval block, as any other unattended ask does.
              yield* permission.assert({
                action: name,
                resources: [shown.review.hash],
                metadata: shown,
                ...Permission.invocation(context),
              })
              return { output: `Approved by the person. Hash ${shown.review.hash.slice(0, 12)}. You may now send or publish exactly what was shown.` }
            }).pipe(
              Effect.mapError((error) => new ToolFailure({ message: `The review was not approved: ${error.message}`, error })),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
