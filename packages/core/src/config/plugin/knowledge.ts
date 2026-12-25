export * as ConfigKnowledgePlugin from "./knowledge.js"

import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import { FileSystem } from "@opencode/schema/filesystem"
import { Orchestration } from "@opencode/schema/orchestration"
import { Cause, Effect, Option, Queue, Stream } from "effect"
import { ArtifactRegistry } from "../../artifact/registry.js"
import { Bus } from "../../bus.js"
import { Flag } from "../../flag.js"
import { Protected } from "../../filesystem/protected.js"
import { KnowledgeIndex } from "../../knowledge/index.js"
import { Blackboard } from "../../orchestration/blackboard.js"
import { OrchestrationLedger } from "../../orchestration/ledger.js"

/**
 * `3.3`: with `knowledge_index` on, the folder this location opened is an authorized knowledge source: it is scanned in
 * the background, every file change reported on the bus reindexes that one path, and the project's lessons, failure
 * records, decisions and verified artifacts are brought into the index at start and whenever a run ends or a lesson
 * changes. The home folder and the filesystem root are not projects: chats opened there index no files. Turning the flag off stops all of it; what is indexed stays until revoked or forgotten.
 */
export const Plugin = define({
  id: "opencode.config.knowledge",
  effect: Effect.fn(function* (ctx) {
    const knowledge = yield* KnowledgeIndex.Service
    const flags = yield* Flag.Service
    const bus = yield* Bus.Service
    const ledger = yield* Effect.serviceOption(OrchestrationLedger.Service)
    const blackboard = yield* Effect.serviceOption(Blackboard.Service)
    const registry = yield* Effect.serviceOption(ArtifactRegistry.Service)
    const projectID = ctx.location.project.id as string
    const directory = ctx.location.directory
    const enabled = () => flags.current().knowledge_index.enabled
    const indexable = !Protected.isHome(directory) && path.dirname(path.resolve(directory)) !== path.resolve(directory)

    const records = Effect.gen(function* () {
      if (!enabled()) return
      const inProject = (dir: string | null | undefined) => {
        const rel = dir ? path.relative(directory, dir) : ".."
        return !rel.startsWith("..") && !path.isAbsolute(rel)
      }
      const lessons = Option.isSome(ledger) ? yield* ledger.value.recentLessons(Number.MAX_SAFE_INTEGER) : []
      const failures = Option.isSome(ledger) ? yield* ledger.value.failures({ since: 0 }, Number.MAX_SAFE_INTEGER) : []
      const runIDs = [...new Set([...lessons.map((l) => l.run_id), ...failures.map((f) => f.runID)])]
      const runs = Option.isSome(ledger)
        ? new Map(yield* Effect.forEach(runIDs, (id) => ledger.value.run(id).pipe(Effect.map((run) => [id as string, run?.directory] as const))))
        : new Map<string, string | null | undefined>()
      const decisions = Option.isSome(blackboard) ? yield* pages((offset) => blackboard.value.listProject({ projectID, kind: "decision", offset })) : []
      yield* knowledge.syncRecords(projectID, [
        ...lessons
          .filter((lesson) => inProject(runs.get(lesson.run_id)))
          .map((lesson) => ({
            key: `lesson/${lesson.id}`,
            provenance: "lesson" as const,
            title: `Lesson (${lesson.node_id})`,
            text: lesson.paths.length > 0 ? `${lesson.text}\n\nPaths: ${lesson.paths.join(", ")}` : lesson.text,
            at: lesson.time_updated,
          })),
        ...failures
          .filter((failure) => inProject(runs.get(failure.runID)))
          .map((failure) => ({
            key: `failure/${failure.id}`,
            provenance: "failure" as const,
            title: `${failure.kind} failure${failure.nodeID ? ` (${failure.nodeID})` : ""}`,
            text: failureText(failure),
            at: failure.timestamp,
          })),
        // A decision with named readers stays behind the Blackboard's reader rules; only open ones enter the shared index.
        ...decisions
          .filter((entry) => !entry.authorizedReaders?.length || entry.authorizedReaders.includes("*"))
          .map((entry) => ({
            key: `decision/${entry.id}`,
            provenance: "decision" as const,
            title: entry.key,
            text: `${entry.key}\n\n${entry.summary}${entry.verified ? "" : "\n\n(unverified decision)"}`,
            at: entry.observedAt,
          })),
      ])
      if (Option.isNone(registry)) return
      const verified = yield* pages((offset) => registry.value.listProject({ projectID, status: "verified", offset }))
      yield* knowledge.markArtifacts(
        projectID,
        verified.map((item) => ({ id: item.id, absolute: path.resolve(directory, item.path), sha256: item.sha256 })),
      )
    }).pipe(quiet("knowledge records sync failed"))

    const apply = Effect.gen(function* () {
      if (!enabled()) {
        // Off stops this folder's background scan; its checkpoint stays for when the flag comes back on.
        const root = path.resolve(directory)
        const sources = yield* knowledge.sources(projectID)
        yield* Effect.forEach(sources.filter((source) => source.kind === "directory" && source.root === root), (source) => knowledge.pause(source.id), { discard: true })
        return
      }
      if (indexable) {
        const source = yield* knowledge.authorize({ projectID, root: directory })
        yield* knowledge.schedule(source.id)
      }
      yield* records
    })

    yield* flags.changes().pipe(
      Stream.filter((keys) => keys.has("knowledge_index")),
      Stream.runForEach(() => apply),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* bus.subscribe(FileSystem.Event.Changed).pipe(
      Stream.runForEach((event) =>
        enabled() && indexable
          ? knowledge.refresh(projectID, path.resolve(directory, event.data.file)).pipe(quiet("knowledge refresh failed"))
          : Effect.void,
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* bus.subscribe([Orchestration.Event.RunEnded, Orchestration.Event.LessonRecorded, Orchestration.Event.LessonsPruned]).pipe(
      Stream.runForEach(() => records),
      Effect.forkScoped({ startImmediately: true }),
    )
    // Shell commands and `Bun.write` in a script announce no change, so what a turn left behind is read when it ends.
    const settled = yield* Queue.sliding<void>(1)
    yield* ctx.session.hook("experimental.idle", () => Queue.offer(settled, undefined).pipe(Effect.asVoid))
    yield* Queue.take(settled).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          if (!enabled() || !indexable) return
          const root = path.resolve(directory)
          const source = (yield* knowledge.sources(projectID)).find((item) => item.kind === "directory" && item.root === root)
          if (source) yield* knowledge.catchUp(source.id)
        }).pipe(quiet("knowledge catch-up failed")),
      ),
      Effect.forever,
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* apply
  }),
})

/** Logs a failure instead of ending the subscription; interruption still ends it. */
const quiet =
  (message: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.asVoid,
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) => Effect.logWarning(message, { cause }),
      ),
    )

/** Every item of a paged project listing. */
const pages = <A>(list: (offset: number) => Effect.Effect<{ readonly items: ReadonlyArray<A>; readonly total: number }>) =>
  Effect.gen(function* () {
    const all: A[] = []
    while (true) {
      const page = yield* list(all.length)
      all.push(...page.items)
      if (page.items.length === 0 || all.length >= page.total) return all
    }
  })

function failureText(failure: Orchestration.FailureRecord) {
  return [
    `${failure.kind} (${failure.failureClass}) in run ${failure.runID}${failure.tool ? `, tool ${failure.tool}` : ""}${failure.skill ? `, skill ${failure.skill}` : ""}`,
    `Symptoms: ${failure.symptoms.join("; ")}`,
    ...(failure.cause ? [`Cause (${failure.cause.status}): ${failure.cause.summary}`] : []),
    ...(failure.recovery ? [`Recovery: ${failure.recovery.reason}`] : []),
  ].join("\n")
}
