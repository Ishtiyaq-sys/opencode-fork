export * as ContextTools from "./context.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { ContextFiles } from "@opencode/schema/context-files"
import { Knowledge } from "@opencode/schema/knowledge"
import { optional } from "@opencode/schema/schema"
import { Effect, Option, Schema } from "effect"
import { ArtifactRegistry } from "../../artifact/registry.js"
import { Flag } from "../../flag.js"
import { KnowledgeIndex } from "../../knowledge/index.js"
import { ContextIntelligence } from "../../session/context-intelligence.js"
import { ContextWorkspace } from "../../session/context-workspace.js"

const Target = {
  target: Schema.optionalKey(Schema.String).annotate({
    description: "Another session whose context you may read: the session you work for, or one of your own specialist agents. Default: your own.",
  }),
  scope: Schema.optionalKey(ContextFiles.ScopeKind).annotate({
    description: '"agent" for a specialist agent\'s own context, "session" for a session\'s. Default: what the target is.',
  }),
}

export const ReadInput = Schema.Struct({
  ...Target,
  file: Schema.optionalKey(ContextFiles.FileName).annotate({ description: "The context file to read. Omit to list every file with its sections, version and size." }),
  ref: Schema.optionalKey(Schema.String).annotate({ description: "A context://<session>/<file>@<version>#<section> reference; outdated is true when its version is no longer current." }),
  section: Schema.optionalKey(Schema.String).annotate({ description: "Only this section (a Markdown heading or a JSON key)." }),
  cursor: Schema.optionalKey(Schema.String).annotate({ description: "nextCursor from the previous read, to keep reading." }),
})

export const ReadOutput = Schema.Struct({
  files: optional(Schema.Array(ContextFiles.FileInfo)),
  result: optional(ContextFiles.ReadResult),
})

export const SearchInput = Schema.Struct({
  ...Target,
  query: Schema.String.annotate({ description: "Words every matching entry must contain." }),
})

export const SearchOutput = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ ...ContextFiles.Entry.fields, file: ContextFiles.FileName })),
  /** Lessons, failure records and decisions from the knowledge index, when it is on. */
  records: optional(Schema.Array(Knowledge.Hit)),
  notice: Schema.String,
})

export const PinInput = Schema.Struct({
  handle: Schema.String.annotate({ description: "The entry handle or reference to keep in view through compactions and restarts." }),
  pinned: Schema.optionalKey(Schema.Boolean).annotate({ description: "false to unpin. Default true." }),
  note: Schema.optionalKey(Schema.String),
})

export const Plugin = {
  id: "opencode.tool.context",
  effect: Effect.fn("ContextTools.Plugin")(function* (ctx: Context) {
    const workspace = yield* ContextWorkspace.Service
    const knowledge = yield* Effect.serviceOption(KnowledgeIndex.Service)
    const flags = yield* Flag.Service
    const enabled = () => flags.current().context_files.enabled
    const projectID = ctx.location.project.id as string
    const failure = (error: { readonly message: string }) => new ToolFailure({ message: error.message, error })
    const budget = (sessionID: string) => ContextIntelligence.artifactLoadBudget(sessionID) ?? ArtifactRegistry.DEFAULT_LOAD_TOKENS
    const scopeOf = (sessionID: string, input: { readonly target?: string; readonly scope?: ContextFiles.ScopeKind }) =>
      workspace.scopeOf(input.target ?? sessionID).pipe(Effect.map((own) => ({ kind: input.scope ?? own.kind, sessionID: own.sessionID })))
    const caller = (sessionID: string) => ({ projectID, sessionID })

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled()) return
        editor.add({
          name: "read",
          description:
            "Read this session's or this agent's persistent context files, generated from the harness's records (mission contract, task state, Blackboard, ledgers, evidence, artifacts): mission.md, requirements.md, plan.json, progress.md, decisions.md, assumptions.md, research.md, patterns.md, findings.md, failures.md, handoff.md, verification.json, artifacts.json, checkpoint.json. Without file it lists them with their sections, version and size. Read only what your assignment needs, one section at a time if you like; long content pages with nextCursor and nothing is cut. Each entry names its source handle, provenance and validity.",
          input: ReadInput,
          output: ReadOutput,
          options: { namespace: "opencode.context", codemode: { idempotent: true } },
          execute: (input, context) =>
            Effect.gen(function* () {
              const parsed = input.ref ? ContextWorkspace.parseRef(input.ref) : undefined
              if (input.ref && !parsed) return yield* new ToolFailure({ message: `Not a context reference: ${input.ref}` })
              const scope = yield* scopeOf(context.sessionID, { ...input, ...(parsed ? { target: parsed.sessionID } : {}) })
              const file = parsed?.file ?? input.file
              if (!file) {
                const files = yield* workspace.list(scope, caller(context.sessionID)).pipe(Effect.mapError(failure))
                return {
                  output: { files },
                  content: files.map((item) => `${item.ref} (${item.entries} entries, ~${item.tokens} tokens): ${item.sections.join(", ")}`).join("\n"),
                }
              }
              const section = input.section ?? parsed?.section
              const result = yield* workspace
                .read({
                  scope,
                  caller: caller(context.sessionID),
                  file,
                  ...(section ? { section } : {}),
                  ...(parsed?.version ? { version: parsed.version } : {}),
                  ...(input.cursor ? { cursor: input.cursor } : {}),
                  maxTokens: budget(context.sessionID),
                })
                .pipe(Effect.mapError(failure))
              return {
                output: { result },
                content: [
                  `${result.file.ref}${result.section ? `#${result.section}` : ""}${result.outdated ? ` (the reference's version ${result.requestedVersion} is outdated; this is the current one)` : ""}`,
                  result.notice,
                  result.content,
                  ...(result.truncated ? [`More follows: read again with cursor "${result.nextCursor}".`] : []),
                ].join("\n"),
              }
            }),
        })
        editor.add({
          name: "search",
          description:
            "Search the entries of this session's or agent's context files by words, and the knowledge index's lessons, failure records and decisions when it is on. Use opencode.knowledge.search for project files.",
          input: SearchInput,
          output: SearchOutput,
          options: { namespace: "opencode.context", codemode: { idempotent: true } },
          execute: (input, context) =>
            Effect.gen(function* () {
              const scope = yield* scopeOf(context.sessionID, input)
              const entries = yield* workspace.search(scope, caller(context.sessionID), input.query).pipe(Effect.mapError(failure))
              const records =
                Option.isSome(knowledge) && flags.current().knowledge_index.enabled
                  ? yield* knowledge.value
                      .search({ projectID, query: input.query, provenance: ["lesson", "failure", "decision"], maxTokens: budget(context.sessionID) })
                      .pipe(
                        Effect.map((result) => result.hits),
                        Effect.orElseSucceed(() => []),
                      )
                  : undefined
              return { output: { entries, ...(records ? { records } : {}), notice: ContextWorkspace.NOTICE } }
            }),
        })
        editor.add({
          name: "inspect",
          description:
            "What is in this session's or agent's context right now: the prompt layers and retrieved items loaded, the references held but not loaded, context files still available, what is outdated (an older version you read, invalidated tasks and evidence, expired or superseded entries), pins, what is withheld from you and how to fetch more.",
          input: Schema.Struct(Target),
          output: ContextFiles.Inspector,
          options: { namespace: "opencode.context", codemode: { idempotent: true } },
          execute: (input, context) =>
            scopeOf(context.sessionID, input).pipe(
              Effect.flatMap((scope) => workspace.inspect(scope, caller(context.sessionID))),
              Effect.mapError(failure),
              Effect.map((output) => ({ output })),
            ),
        })
        editor.add({
          name: "pin",
          description:
            "Pin an entry or reference so it stays in your reconstruction after compactions, model switches and restarts, or unpin it. Pins do not change the record they point at.",
          input: PinInput,
          output: Schema.Struct({ pins: Schema.Array(ContextFiles.Pin) }),
          options: { namespace: "opencode.context" },
          execute: (input, context) =>
            workspace
              .pin({
                sessionID: context.sessionID,
                handle: input.handle,
                pinned: input.pinned ?? true,
                ...(input.note ? { note: input.note } : {}),
                caller: caller(context.sessionID),
                actor: context.agent ?? "agent",
              })
              .pipe(
                Effect.mapError(failure),
                Effect.map((pins) => ({ output: { pins } })),
              ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
