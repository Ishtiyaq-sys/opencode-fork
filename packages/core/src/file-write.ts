export * as FileWrite from "./file-write.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import type { FileDiff } from "@opencode/schema/file-diff"
import { Bom } from "@opencode/util/bom"
import path from "path"
import { OrchestrationHome } from "./orchestration/home.js"
import { Context, Effect, Layer, Schema } from "effect"
import { FileSystem } from "@opencode/schema/filesystem"
import { Bus } from "./bus.js"
import { Environment } from "./environment/index.js"
import { FileAccess } from "./file-access.js"
import { FileJournal } from "./file-journal.js"
import { FileKnown } from "./file-known.js"
import { Flag } from "./flag.js"
import { FileMutation } from "./file-mutation.js"
import { Formatter } from "./formatter.js"
import { Permission } from "./permission.js"
import type { SessionErrors } from "./session/error.js"
import { fileDiff } from "./tool/plugin/file-diff.js"

/** A whole-file write was refused to protect the file; `message` tells the model what to do instead. */
export class Refused extends Schema.TaggedError<Refused>()("FileWrite.Refused", {
  path: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

export interface WriteInput {
  readonly path: string
  readonly content: string
}

export interface Written extends FileMutation.TextWriteResult {
  /** The file text after a formatter ran on it. */
  readonly formatted?: string
}

export interface Interface {
  /** Resolve a file to write and obtain external-directory approval. */
  readonly target: (
    file: string,
    context: FileAccess.Invocation,
  ) => Effect.Effect<FileAccess.Target, Environment.Failed | Permission.Error | SessionErrors.NotFoundError>
  /** Request edit approval for a resolved target, showing the change when it is known. */
  readonly authorize: (
    target: FileAccess.Target,
    context: FileAccess.Invocation,
    preview?: FileDiff.Info,
  ) => Effect.Effect<void, Permission.Error | SessionErrors.NotFoundError>
  /** One approval for several files at once (`CH-43`): a move or copy shows a single card, and "always" saves one rule. */
  readonly authorizeAll: (
    targets: ReadonlyArray<FileAccess.Target>,
    context: FileAccess.Invocation,
  ) => Effect.Effect<void, Permission.Error | SessionErrors.NotFoundError>
  /** Write approved text, keeping an existing UTF-8 BOM, then format the file. */
  readonly commit: (
    target: FileAccess.Target,
    content: string,
  ) => Effect.Effect<Written, Environment.NotFound | Environment.WrongKind | Environment.Failed>
  /**
   * Runs a change to one file (a patch hunk, a delete, a move) inside the write journal: the old text is saved first and
   * the change is marked settled after it. Without `effects_min` it only runs `change`.
   */
  readonly journaled: <A, E, R>(target: FileAccess.Target, change: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Resolve, approve, write and format a whole file. */
  readonly write: (
    input: WriteInput,
    context: FileAccess.Invocation,
  ) => Effect.Effect<
    Written,
    | Environment.NotFound
    | Environment.WrongKind
    | Environment.Failed
    | Permission.Error
    | SessionErrors.NotFoundError
    | Refused
  >
}

export class Service extends Context.Service<Service, Interface>()("@opencode/FileWrite") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const access = yield* FileAccess.Service
    const fileMutation = yield* FileMutation.Service
    const formatter = yield* Formatter.Service
    const permission = yield* Permission.Service
    const flags = yield* Flag.Service
    const bus = yield* Bus.Service

    const target = Effect.fn("FileWrite.target")(function* (file: string, context: FileAccess.Invocation) {
      const target = yield* access.resolve({ path: file, kind: "file" })
      yield* access.authorizeExternal([target], context)
      return target
    })

    const authorize = Effect.fn("FileWrite.authorize")(function* (
      target: FileAccess.Target,
      context: FileAccess.Invocation,
      preview?: FileDiff.Info,
    ) {
      yield* permission.assert({
        action: "edit",
        resources: [target.resource],
        save: [FileAccess.always(target)],
        metadata: preview ? { files: [preview] } : undefined,
        ...Permission.invocation(context),
      })
    })

    const authorizeAll = Effect.fn("FileWrite.authorizeAll")(function* (
      targets: ReadonlyArray<FileAccess.Target>,
      context: FileAccess.Invocation,
    ) {
      yield* permission.assert({
        action: "edit",
        resources: [...new Set(targets.map((target) => target.resource))],
        save: [...new Set(targets.map(FileAccess.always))],
        ...Permission.invocation(context),
      })
    })

    // `effects_min`: the old text is saved before the write, and the write is marked settled after it. Every whole-file
    // change (write and edit) goes through here.
    const journaled = <A, E, R>(target: FileAccess.Target, change: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.gen(function* () {
        const journal = (yield* flags.enabled("effects_min")) ? path.join(OrchestrationHome.dir(), "journal") : undefined
        if (!journal) return yield* change
        const before = yield* FileMutation.readOptionalText(target.environment.files, target.absolute).pipe(
          Effect.orElseSucceed(() => undefined),
        )
        const id = yield* Effect.promise(() => FileJournal.begin(journal, target.absolute, before?.text))
        const result = yield* change
        const after = yield* FileMutation.readOptionalText(target.environment.files, target.absolute).pipe(
          Effect.orElseSucceed(() => undefined),
        )
        yield* Effect.promise(() => FileJournal.settle(journal, id, after?.text))
        return result
      })

    // Every whole-file change (write and edit) goes through here. The change is announced as soon as it is made (`C2`),
    // so a view or a Vcs refresh does not wait for the file watcher, which may be off or behind.
    const commit = Effect.fn("FileWrite.commit")(function* (target: FileAccess.Target, content: string) {
      const result = yield* journaled(
        target,
        Effect.gen(function* () {
          const written = yield* fileMutation.writeTextPreservingBom({ target, content })
          if (!(yield* formatter.file(target))) {
            FileKnown.remember(target.absolute, Bom.split(content).text)
            return written
          }
          const formatted = yield* FileMutation.syncTextBom(target.environment.files, target.absolute, written.bom)
          FileKnown.remember(target.absolute, formatted)
          return { ...written, formatted } satisfies Written
        }),
      )
      yield* bus.publish(FileSystem.Event.Changed, { file: target.absolute, event: result.existed ? "change" : "add" })
      return result
    })

    const write = Effect.fn("FileWrite.write")(function* (input: WriteInput, context: FileAccess.Invocation) {
      const resolved = yield* target(input.path, context)
      return yield* Effect.gen(function* () {
        const current = yield* FileMutation.readOptionalText(resolved.environment.files, resolved.absolute)
        if (current && FileKnown.changed(resolved.absolute, current.text))
          return yield* new Refused({
            path: input.path,
            reason: `${input.path} changed since you last read or wrote it, so nothing was written. Read it again and use edit or patch for your change.`,
          })
        if (current && FileKnown.addsElision(current.text, input.content))
          return yield* new Refused({
            path: input.path,
            reason: `The content contains a placeholder such as "... rest unchanged" instead of real text, so nothing was written. Use edit or patch to change part of ${input.path}, or write the whole file.`,
          })
        yield* authorize(
          resolved,
          context,
          fileDiff(resolved.resource, current?.text ?? "", Bom.split(input.content).text, current ? "modified" : "added"),
        )
        return yield* commit(resolved, input.content)
      }).pipe(fileMutation.withLock([resolved]))
    })

    return Service.of({ target, authorize, authorizeAll, commit, journaled, write })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Bus.node, FileAccess.node, FileMutation.node, Flag.node, Formatter.node, Permission.node],
})
