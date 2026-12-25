export * as QuoteCheckTool from "./quote-check.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import path from "path"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { FileAccess } from "../../file-access.js"
import { FileMutation } from "../../file-mutation.js"
import { Flag } from "../../flag.js"
import { QuoteCheck } from "../../quote-check.js"
import { ToolOutput } from "../../tool-output.js"

export const name = "quote_check"

export const Input = Schema.Struct({
  source: Schema.String.annotate({ description: "The file the quotes were taken from." }),
  quotes: Schema.NonEmptyArray(
    Schema.Struct({
      text: Schema.String,
      start: Schema.Number.annotate({ description: "Character offset in the file where the quote starts." }),
      end: Schema.Number.annotate({ description: "Character offset where it ends (exclusive)." }),
      paragraph: Schema.optionalKey(Schema.String).annotate({
        description: "The sentence or paragraph of your answer that relies on the quote, so a contrast such as \"however\" can be flagged.",
      }),
    }),
  ),
})

const DESCRIPTION =
  "Checks that quoted text is really in a file: each quote passes only when the file holds exactly that text at that character range. Call it before presenting quotations from a document, page or saved tool output as evidence. A quote that fails says where the text actually is, if anywhere. Quotes whose surrounding claim sets one thing against another are listed for a person to read."

/** The result lines for a model to read: what failed and why, and what a person should read. */
export const render = (source: string, audit: ReturnType<typeof QuoteCheck.audit>, total: number) =>
  [
    audit.failed.length === 0
      ? `All ${total} quote(s) match ${source} exactly.`
      : `${audit.failed.length} of ${total} quote(s) do not match ${source}:\n${audit.failed
          .map(
            (item) =>
              `- "${item.quote.text.slice(0, 80)}" at ${item.quote.start}-${item.quote.end}: ${item.verdict.ok ? "" : item.verdict.reason}${!item.verdict.ok && item.verdict.foundAt !== undefined ? ` (the text is at ${item.verdict.foundAt})` : ""}`,
          )
          .join("\n")}`,
    audit.review.length === 0
      ? ""
      : `For a person to read (the claim around ${audit.review.length} quote(s) sets one thing against another): ${audit.review.map((quote) => `"${quote.text.slice(0, 60)}"`).join("; ")}`,
  ]
    .filter(Boolean)
    .join("\n")

export const Plugin = {
  id: "opencode.tool.quote-check",
  effect: Effect.fn("QuoteCheckTool.Plugin")(function* (ctx: Context) {
    const access = yield* FileAccess.Service
    const config = yield* Config.Service
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    const flags = yield* Flag.Service

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.resolve(loaded.entries).quote_check.enabled) return
        editor.add({
          name,
          options: { codemode: true },
          description: DESCRIPTION,
          input: Input,
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              const target = yield* access.authorizeRead(input.source, context)
              const text = (yield* FileMutation.readText(target.environment.files, target.absolute)).text
              const audit = QuoteCheck.audit(
                text,
                input.quotes.map((quote) => ({ paragraph: quote.paragraph ?? "", quote })),
              )
              // `CH-24`: a saved tool output that something now cites is kept past retention and quota.
              const cited = audit.failed.length === 0 && path.basename(path.dirname(target.absolute)) === ToolOutput.DIRECTORY
              if (cited) yield* Effect.promise(() => Bun.write(ToolOutput.pinMarker(target.absolute), ""))
              return { output: render(input.source, audit, input.quotes.length) + (cited ? "\nThe saved output is pinned so it is kept." : "") }
            }).pipe(
              Effect.mapError((error) => new ToolFailure({ message: `Could not check the quotes: ${String(error.message ?? error)}`, error })),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
