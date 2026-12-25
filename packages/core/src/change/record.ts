export * as ChangeRecord from "./record.js"

import fs from "fs/promises"
import os from "os"
import path from "path"
import { desc, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Ref } from "effect"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { SessionID } from "@opencode/schema/session-id"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { AppProcess } from "@opencode/util/process"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { IdentityStamp } from "../identity-stamp.js"
import { OrchestrationFanout } from "../orchestration/fanout.js"
import { ChangeRecordTable } from "./sql.js"

export type Entry = typeof ChangeRecordTable.$inferSelect

export interface Interface {
  /** Snapshot the working tree before a writing tool call. A folder that is not a git repository is not recorded. */
  readonly begin: (input: { readonly sessionID: string; readonly callID: string; readonly tool: string; readonly directory: string }) => Effect.Effect<void>
  /** Snapshot again, and when files differ record the change and publish it. Returns the record, or undefined when nothing changed. */
  readonly end: (callID: string) => Effect.Effect<Entry | undefined>
  readonly forSession: (sessionID: string, limit: number) => Effect.Effect<ReadonlyArray<Entry>>
  /**
   * Put the files of one change back as they were before it. A file edited again since is left alone and reported, so an
   * undo never throws away later work.
   */
  readonly undo: (changeID: string) => Effect.Effect<{ readonly restored: ReadonlyArray<string>; readonly skipped: ReadonlyArray<string> } | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ChangeRecord") {}

/** The tools whose calls can change files. */
export const WRITING_TOOLS: ReadonlySet<string> = new Set(["edit", "write", "patch", "shell"])

/** The copy keeps its time: git needs it to see an edit of the same size made in the second the file was indexed. */
const copyIndex = async (from: string, to: string) => {
  const info = await fs.stat(from)
  await fs.copyFile(from, to)
  await fs.utimes(to, info.atime, info.mtime)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const stamp = yield* IdentityStamp.Service
    const proc = yield* AppProcess.Service
    const open = yield* Ref.make<ReadonlyMap<string, { readonly sessionID: string; readonly tool: string; readonly directory: string; readonly before: string }>>(new Map())

    // shortcut: parallel tool calls in one folder each see the others' changes in their own diff; attribution is by time, not by call.
    // A temporary index seeded from the real one keeps `git add -A` incremental, so a snapshot costs a stat per file, not a read.
    const snapshot = (directory: string) =>
      Effect.gen(function* () {
        const temp = yield* Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "change-record-")))
        const index = path.join(temp, "index")
        const env = { GIT_INDEX_FILE: index }
        const real = (yield* OrchestrationFanout.git(proc, directory, ["rev-parse", "--git-path", "index"])).stdout.trim()
        if (real) yield* Effect.promise(() => copyIndex(path.resolve(directory, real), index).catch(() => undefined))
        yield* OrchestrationFanout.git(proc, directory, ["add", "-A"], env)
        const tree = (yield* OrchestrationFanout.git(proc, directory, ["write-tree"], env)).stdout.trim()
        yield* Effect.promise(() => fs.rm(temp, { recursive: true, force: true }))
        return tree || undefined
      }).pipe(Effect.orElseSucceed(() => undefined))

    const begin: Interface["begin"] = (input) =>
      Effect.gen(function* () {
        const before = yield* snapshot(input.directory)
        if (before) yield* Ref.update(open, (map) => new Map([...map, [input.callID, { ...input, before }]]))
      })

    const end: Interface["end"] = (callID) =>
      Effect.gen(function* () {
        const started = (yield* Ref.get(open)).get(callID)
        if (!started) return undefined
        yield* Ref.update(open, (map) => new Map([...map].filter(([key]) => key !== callID)))
        const after = yield* snapshot(started.directory)
        if (!after || after === started.before) return undefined
        const paths = (yield* OrchestrationFanout.git(proc, started.directory, ["diff-tree", "-r", "--name-only", "--no-renames", started.before, after])).stdout
          .split("\n")
          .filter(Boolean)
        if (paths.length === 0) return undefined
        const identity = yield* stamp.of(SessionID.make(started.sessionID))
        const row = {
          id: crypto.randomUUID(),
          session_id: started.sessionID,
          call_id: callID,
          chain: identity.chain,
          tool: started.tool,
          directory: started.directory,
          before_tree: started.before,
          after_tree: after,
          paths,
          time_created: yield* Clock.currentTimeMillis,
        } satisfies Entry
        yield* db.insert(ChangeRecordTable).values(row).run().pipe(Effect.orDie)
        yield* bus.publish(HarnessEvent.ChangeRecorded, { identity, tool: started.tool, paths, changeID: row.id })
        return row
      }).pipe(Effect.orElseSucceed(() => undefined))

    const undo: Interface["undo"] = (changeID) =>
      Effect.gen(function* () {
        const row = (yield* db.select().from(ChangeRecordTable).where(eq(ChangeRecordTable.id, changeID)).pipe(Effect.orDie))[0]
        if (!row) return undefined
        const blob = (tree: string, file: string) =>
          OrchestrationFanout.git(proc, row.directory, ["ls-tree", tree, "--", file]).pipe(
            Effect.map((out) => out.stdout.split(/\s+/)[2]),
          )
        const results = yield* Effect.forEach(row.paths, (file) =>
          Effect.gen(function* () {
            const target = path.join(row.directory, file)
            const now = (yield* Effect.promise(() => fs.stat(target).then(() => true, () => false)))
              ? (yield* OrchestrationFanout.git(proc, row.directory, ["hash-object", "--", file])).stdout.trim()
              : undefined
            // Edited again after the recorded change: somebody's later work, not this change's to undo.
            if (now !== (yield* blob(row.after_tree, file))) return { file, restored: false }
            const was = yield* blob(row.before_tree, file)
            if (was === undefined) yield* Effect.promise(() => fs.rm(target, { force: true }))
            else {
              const content = yield* OrchestrationFanout.git(proc, row.directory, ["cat-file", "blob", was])
              yield* Effect.promise(() => Bun.write(target, content.stdout))
            }
            return { file, restored: true }
          }),
        )
        return { restored: results.filter((item) => item.restored).map((item) => item.file), skipped: results.filter((item) => !item.restored).map((item) => item.file) }
      }).pipe(Effect.orElseSucceed(() => undefined))

    return Service.of({
      begin,
      end,
      undo,
      forSession: (sessionID, limit) =>
        db
          .select()
          .from(ChangeRecordTable)
          .where(eq(ChangeRecordTable.session_id, sessionID))
          .orderBy(desc(ChangeRecordTable.time_created))
          .limit(limit)
          .pipe(Effect.orDie),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node, IdentityStamp.node, AppProcess.node] })
