export * as LearningService from "./service.js"

import { randomUUID } from "node:crypto"
import { and, asc, desc, eq, inArray } from "drizzle-orm"
import { Cause, Clock, Context, Effect, Layer, Option, Queue, Ref, Schema, Semaphore } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Learning } from "@opencode/schema/learning"
import { Orchestration } from "@opencode/schema/orchestration"
import type { Runtime } from "@opencode/schema/runtime"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { MemoryStore } from "../memory/store.js"
import { OrchestrationLedger } from "../orchestration/ledger.js"
import { VerificationEvidenceTable } from "../orchestration/sql.js"
import { LearningExperience } from "./experience.js"
import { KeelProcedures } from "./procedures.js"
import { LearningShare } from "./share.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { LearningJobTable } from "./sql.js"

/**
 * `§7.2`, `§7.5`: continuous experience capture through a durable background queue. A finished run, a correction by the
 * person or material the person teaches becomes a job; the queue turns the run's authoritative records (nodes, failure
 * records, verification evidence, lessons) into advisory learned entries in MemoryStore, each with provenance, trust,
 * applicability and evidence, and counts how runs that carried an entry in their prompts ended (the reuse evidence).
 *
 * Foreground work always comes first: the loop takes no job while an interactive session is running, while the machine
 * is loaded, while the person paused learning, or for a project whose location has learning off. A job a stopped process
 * left `running` is queued again at the next start; a failing job never affects normal execution.
 */

export type JobRow = typeof LearningJobTable.$inferSelect
type EvidenceRow = typeof VerificationEvidenceTable.$inferSelect

/** One thing worth keeping, before it is merged into the store. */
export interface Experience {
  readonly kind: LearningExperience.Kind
  /** What makes two observations the same item (merged, not duplicated). */
  readonly subject: string
  readonly text: string
  readonly origin: LearningExperience.Origin
  readonly context: string
  readonly evidence: ReadonlyArray<string>
  /** How many of `evidence` the evidence store issued. */
  readonly validEvidence: number
  readonly refs: ReadonlyArray<string>
  readonly applicability: LearningExperience.Applicability
  readonly sessionID?: string
  readonly runID?: string
  readonly requested?: LearningExperience.Trust
}

export interface RunRecords {
  readonly run: OrchestrationLedger.RunRow
  readonly nodes: ReadonlyArray<OrchestrationLedger.NodeRow>
  readonly failures: ReadonlyArray<Orchestration.FailureRecord>
  readonly evidence: ReadonlyArray<Pick<EvidenceRow, "id" | "node_id" | "passed" | "summary" | "commands_json" | "method">>
  readonly lessons: ReadonlyArray<OrchestrationLedger.LessonRow>
}

export interface NoteInput {
  readonly projectID: string
  readonly kind: LearningExperience.Kind
  readonly subject: string
  readonly text: string
  readonly origin: LearningExperience.Origin
  readonly sessionID?: string
  readonly evidence?: ReadonlyArray<string>
  /** The harness itself saw the result `evidence` names; never set for what a model says. */
  readonly observed?: boolean
  readonly paths?: ReadonlyArray<string>
  readonly context?: string
}

export interface Interface {
  /** Adds a job; the loop takes it when foreground work allows. */
  readonly enqueue: (input: { readonly kind: Learning.JobKind; readonly projectID: string; readonly payload: Learning.JobPayload }) => Effect.Effect<Learning.Job>
  readonly jobs: (input?: { readonly projectID?: string; readonly status?: Learning.JobStatus; readonly limit?: number }) => Effect.Effect<ReadonlyArray<Learning.Job>>
  /** The person's control over one job. Cancelling a running job keeps what it already wrote; nothing else is undone. */
  readonly control: (id: string, action: "pause" | "resume" | "cancel") => Effect.Effect<Learning.Job | undefined>
  /** Pauses or resumes the whole queue; survives restarts. */
  readonly setPaused: (paused: boolean) => Effect.Effect<void>
  /**
   * A location (one folder) with learning on lets the loop take its project's jobs; the project stays enabled while any
   * of its locations is on. Off (or not loaded) leaves its jobs queued.
   */
  readonly setProjectEnabled: (projectID: string, location: string, enabled: boolean) => Effect.Effect<void>
  readonly status: (projectID: string, enabled: boolean) => Effect.Effect<Learning.Status>
  readonly entries: (input: { readonly projectID: string; /** Also what every project shares. */ readonly shared?: boolean; readonly kind?: Learning.ExperienceKind; readonly trust?: Learning.Trust }) => Effect.Effect<ReadonlyArray<Learning.Entry>>
  /**
   * Stores one experience now (a model's note). Refused when its text is empty or instruction-like; kept out when an item
   * on the same subject is already trusted more (that item is returned unchanged).
   */
  readonly note: (input: NoteInput) => Effect.Effect<{ readonly stored: boolean; readonly entry?: Learning.Entry; readonly reason?: string }>
  /** Remembers which learned entries a session's prompt carried, so the run's outcome counts as reuse evidence. */
  readonly recordUse: (sessionID: string, handles: ReadonlyArray<string>) => Effect.Effect<void>
  /** Takes and processes the oldest eligible queued job, ignoring foreground state; for the loop and tests. */
  readonly runNext: Effect.Effect<Learning.Job | undefined>
  /** The background loop. Each job is a scheduled operation, so it waits while interactive work runs (`§7.5`, `§11`). */
  readonly run: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/LearningService") {}

const PAUSED_KEY = "learning:paused"
const USED_KEY = "learning:used"
const EVIDENCE_KEEP = 20
const POLL_MS = 15_000
const MAX_ATTEMPTS = 3

/** Which learned handles a session's prompts carried, and when each was last carried. */
const UsedSet = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number))
const decodeUsed = (text: string | undefined) =>
  text === undefined ? {} : Option.getOrElse(Schema.decodeUnknownOption(UsedSet)(text), () => ({}))
const encodeUsed = Schema.encodeSync(UsedSet)

export const scopeOf = (projectID: string) => `project:${projectID}`

/** `§7.2`: the experiences a finished run's records support. Pure. */
export const captureRun = (input: RunRecords): ReadonlyArray<Experience> => {
  const runID = input.run.id as string
  const passedEvidence = (nodeID: string) => input.evidence.filter((row) => row.node_id === nodeID && row.passed)
  const nodeByID = new Map(input.nodes.map((node) => [node.node_id as string, node]))
  const base = (context: string) => ({ origin: "execution" as const, context, runID, refs: [`run:${runID}`] })
  const mission = input.run.mission.slice(0, 160)

  const verification = input.evidence.flatMap((row): ReadonlyArray<Experience> => {
    const commands = row.commands_json.filter((item) => item.exitCode === 0).map((item) => item.command.trim())
    if (!row.passed || commands.length === 0) return []
    const node = nodeByID.get(row.node_id as string)
    return [
      {
        ...base(`verification of ${row.node_id} in "${mission}"`),
        kind: "verification_technique",
        subject: `${node?.template ?? "node"}:${[...new Set(commands)].toSorted().join(" && ")}`,
        text: `Verified ${node?.template ?? "work"} (${row.summary.slice(0, 160)}) with: ${commands.map((command) => `\`${command}\``).join(", ")} (all exit 0).`,
        evidence: [row.id],
        validEvidence: 1,
        applicability: node?.skill ? { skill: node.skill } : {},
      },
    ]
  })

  const failures = input.failures.flatMap((record): ReadonlyArray<Experience> => {
    const strategies = [...new Set(record.retryHistory.flatMap((attempt) => (attempt.strategy ? [attempt.strategy] : [])))]
    const symptom = record.symptoms[0] ?? record.kind
    const applicability: LearningExperience.Applicability = {
      failureKind: record.kind,
      ...(record.tool ? { tools: [record.tool] } : {}),
      ...(record.skill ? { skill: record.skill } : {}),
      ...(record.model ? { model: record.model } : {}),
    }
    const confirmed = record.cause?.status === "confirmed" ? record.evidenceIDs.length : 0
    const where = `${record.nodeID ?? "run"} of "${mission}"`
    if (record.recovery?.status === "recovered") {
      const env = Orchestration.FAILURE_CLASS[record.kind] === "env_missing"
      const dependency = record.kind === "invalid_dependency" || record.kind === "incompatible_version"
      return [
        {
          ...base(`recovery in ${where}`),
          kind: dependency ? "dependency_compat" : env ? "environment_fix" : record.tool && Orchestration.FAILURE_CLASS[record.kind] === "tool_error" ? "tool_usage" : "recovery_strategy",
          subject: `${record.kind}:${record.fingerprint}`,
          text: `A ${record.kind} failure (${symptom.slice(0, 200)})${record.tool ? ` in tool ${record.tool}` : ""} was recovered${strategies.length > 0 ? ` by ${strategies.join(" then ")}` : ""}${record.cause?.status === "confirmed" ? `; cause: ${record.cause.summary.slice(0, 200)}` : ""}.`,
          evidence: record.evidenceIDs,
          validEvidence: record.evidenceIDs.length,
          applicability,
          ...(record.sessionID ? { sessionID: record.sessionID } : {}),
        },
      ]
    }
    if (record.recovery?.status === "irrecoverable" || record.recovery?.breaker) {
      return [
        {
          ...base(`failed approach in ${where}`),
          kind: "failed_approach",
          subject: `${record.kind}:${record.fingerprint}`,
          text: `Did not work: ${strategies.length > 0 ? strategies.join(" then ") : "the first attempt"} for a ${record.kind} failure (${symptom.slice(0, 200)})${record.tool ? ` with tool ${record.tool}` : ""}; it ended ${record.recovery.status}: ${record.recovery.reason.slice(0, 200)}.`,
          evidence: record.evidenceIDs,
          validEvidence: confirmed,
          applicability,
          ...(record.sessionID ? { sessionID: record.sessionID } : {}),
        },
      ]
    }
    return []
  })

  const skills = input.nodes.flatMap((node): ReadonlyArray<Experience> => {
    if (!node.skill || !node.outcome || node.outcome === "escalated") return []
    const evidence = passedEvidence(node.node_id as string)
    return [
      {
        ...base(`${node.template} node ${node.node_id} of "${mission}"`),
        kind: "skill_performance",
        subject: `${node.skill}|${node.model ?? "any"}|${node.template}`,
        text: `Skill ${node.skill}${node.model ? ` on ${node.model}` : ""} ${node.outcome} a ${node.template} node${node.attempts && node.attempts > 1 ? ` after ${node.attempts} attempts` : ""}${node.summary ? `: ${node.summary.slice(0, 160)}` : ""}.`,
        evidence: evidence.map((row) => row.id),
        validEvidence: node.outcome === "passed" ? evidence.length : 0,
        applicability: { skill: node.skill, ...(node.model ? { model: node.model } : {}) },
        sessionID: node.session_id as string,
      },
    ]
  })

  const specialists = input.nodes.filter((node) => node.skill && node.outcome === "passed")
  const allocation: ReadonlyArray<Experience> =
    input.run.outcome === "passed" && specialists.length > 1
      ? [
          {
            ...base(`run ${runID}`),
            kind: "agent_allocation",
            subject: `${input.run.route}|${[...new Set(specialists.map((node) => node.skill!))].toSorted().join(",")}`,
            text: `A ${input.run.route} run with specialists ${[...new Set(specialists.map((node) => `${node.skill} (${node.template})`))].join(", ")} passed: "${mission}".`,
            evidence: specialists.flatMap((node) => passedEvidence(node.node_id as string).map((row) => row.id)),
            validEvidence: specialists.reduce((sum, node) => sum + passedEvidence(node.node_id as string).length, 0),
            applicability: {},
          },
        ]
      : []

  const lessons = input.lessons.map((lesson): Experience => {
    const evidence = passedEvidence(lesson.node_id as string)
    return {
      ...base(`lesson from ${lesson.node_id} of "${mission}"`),
      kind: "task_strategy",
      subject: `lesson:${lesson.text.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200)}`,
      text: lesson.text,
      evidence: evidence.map((row) => row.id),
      validEvidence: evidence.length,
      // A lesson is the model's own summary: the node's evidence tested its work, not this claim.
      requested: "observed",
      refs: [`run:${runID}`, `lesson:${lesson.id}`],
      applicability: lesson.paths.length > 0 ? { paths: lesson.paths } : {},
    }
  })

  return [...verification, ...failures, ...skills, ...allocation, ...lessons]
}

/**
 * The stored form of an experience: refused (undefined) when its text carries prompt-injection markers, redacted,
 * trust never above what its origin and evidence allow, merged with an earlier observation of the same subject.
 */
export const merge = (
  experience: Experience,
  existing: Pick<MemoryStore.Entry, "meta" | "source" | "value"> | undefined,
  now: number,
): { readonly value: string; readonly source: string; readonly meta: LearningExperience.Provenance; readonly kept: boolean } | undefined => {
  const text = LearningExperience.redact(experience.text).trim()
  if (!text) return undefined
  const trust = LearningExperience.trustOf({
    origin: experience.origin,
    text,
    validEvidence: experience.validEvidence,
    ...(experience.requested ? { requested: experience.requested } : {}),
  })
  if (!trust) return undefined
  const prior = existing?.meta ?? undefined
  // A weaker observation never rewrites a stronger item: its text, trust and origin stay; only new references are added.
  // So a model's note or an unevidenced run cannot put its words under a confirmed or verified item's trust.
  if (prior && existing && LearningExperience.rankOf(trust) < LearningExperience.rankOf(prior.trust))
    return {
      value: existing.value,
      source: existing.source,
      kept: true,
      meta: {
        ...prior,
        refs: [...new Set([...prior.refs, ...experience.refs])].slice(0, EVIDENCE_KEEP),
        observedAt: now,
      },
    }
  const meta: LearningExperience.Provenance = {
    kind: experience.kind,
    trust,
    origin: experience.origin,
    context: LearningExperience.redact(experience.context).slice(0, 400),
    applicability: experience.applicability,
    evidence: [...new Set([...experience.evidence, ...(prior?.evidence ?? [])])].slice(0, EVIDENCE_KEEP),
    refs: [...new Set([...experience.refs, ...(prior?.refs ?? [])])].slice(0, EVIDENCE_KEEP),
    ...(experience.sessionID ? { sessionID: experience.sessionID } : prior?.sessionID ? { sessionID: prior.sessionID } : {}),
    ...(experience.runID ? { runID: experience.runID } : prior?.runID ? { runID: prior.runID } : {}),
    observedAt: now,
    uses: prior?.uses ?? 0,
    successes: prior?.successes ?? 0,
    failures: prior?.failures ?? 0,
  }
  return { value: text, source: `${LearningExperience.SOURCE_PREFIX}${trust}`, meta, kept: false }
}

export const toEntry = (row: MemoryStore.Entry): Learning.Entry | undefined => {
  const kind = LearningExperience.kindOfKey(row.key)
  const meta = row.meta
  if (!kind || !meta) return undefined
  return {
    handle: MemoryStore.handleOf(row.scope, row.key),
    scope: row.scope,
    key: row.key,
    kind,
    text: row.value,
    trust: meta.trust,
    tier: LearningExperience.tierOf(kind, meta.trust),
    provenance: meta,
    timeCreated: row.time_created,
    timeUpdated: row.time_updated,
  }
}

const toJob = (row: JobRow): Learning.Job => ({
  id: row.id,
  kind: row.kind,
  projectID: row.project_id,
  payload: row.payload,
  status: row.status,
  attempts: row.attempts,
  captured: row.captured,
  ...(row.error ? { error: row.error } : {}),
  timeCreated: row.time_created,
  timeUpdated: row.time_updated,
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const memory = yield* MemoryStore.Service
    const ledger = yield* OrchestrationLedger.Service
    const bus = yield* Bus.Service
    const procedures = yield* KeelProcedures.Service
    const wake = yield* Queue.sliding<void>(1)
    // Project → the locations (folders) that have learning on.
    const enabledProjects = yield* Ref.make(new Map<string, ReadonlySet<string>>())
    // One writer at a time for read-merge-write of learned entries and their reuse counters.
    const writes = yield* Semaphore.make(1)
    const scheduler = yield* RuntimeScheduler.Service

    const row = (id: string) => db.select().from(LearningJobTable).where(eq(LearningJobTable.id, id)).get().pipe(Effect.orDie)
    const publish = (job: Learning.Job) =>
      bus
        .publish(Learning.Event.JobChanged, { jobID: job.id, projectID: job.projectID, kind: job.kind, status: job.status, captured: job.captured })
        .pipe(Effect.ignore)
    /** Changes a job only while it is still in `expected`, so a concurrent pause, cancel or finish is never overwritten. */
    const update = (id: string, expected: ReadonlyArray<Learning.JobStatus>, set: Partial<Omit<JobRow, "id">>) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const changed = yield* db
          .update(LearningJobTable)
          .set({ ...set, time_updated: now })
          .where(and(eq(LearningJobTable.id, id), inArray(LearningJobTable.status, [...expected])))
          .returning()
          .get()
          .pipe(Effect.orDie)
        if (changed) yield* publish(toJob(changed))
        const after = changed ?? (yield* row(id))
        return after ? toJob(after) : undefined
      })

    const isPaused = memory.get("store", PAUSED_KEY).pipe(Effect.map((entry) => entry?.value === "true"))

    /** Merges each experience into its entry; `written` is false when a stronger item on the subject was kept as it was. */
    const store = (projectID: string | undefined, experiences: ReadonlyArray<Experience>) =>
      writes.withPermit(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          const scope = projectID === undefined ? LearningShare.SCOPE : scopeOf(projectID)
          const stored = yield* Effect.forEach(experiences, (experience) =>
            Effect.gen(function* () {
              const key = LearningExperience.keyOf(experience.kind, experience.subject)
              const existing = yield* memory.get(scope, key)
              const merged = merge(experience, existing, now)
              if (!merged) return undefined
              const entry = yield* memory.put({ scope, key, value: merged.value, source: merged.source, meta: merged.meta })
              return { entry, written: !merged.kept }
            }),
          )
          return stored.flatMap((item) => (item ? [item] : []))
        }),
      )

    /** Brings what every project may use in line with what the projects have proven. */
    const share = writes.withPermit(
      Effect.gen(function* () {
        const { put, remove } = LearningShare.propose(yield* memory.list(), yield* Clock.currentTimeMillis)
        yield* Effect.forEach(put, (item) => memory.put({ scope: LearningShare.SCOPE, ...item }), { discard: true })
        yield* Effect.forEach(remove, (key) => memory.remove(LearningShare.SCOPE, key), { discard: true })
      }),
    )

    /**
     * The run's outcome is reuse evidence for the learned entries its prompts carried: every entry its node sessions'
     * prompts carried, and those the caller's prompts carried since the run started. The used-sets are taken (and cleared)
     * before anything is counted, so a crash or retry can under-count but never count a use twice.
     */
    const countReuse = (projectID: string, records: RunRecords) =>
      writes.withPermit(
        Effect.gen(function* () {
          const caller = records.run.caller_session_id as string
          const take = (sessionID: string, keep: (at: number) => boolean) =>
            Effect.gen(function* () {
              const scope = `executive:${sessionID}`
              const used = decodeUsed((yield* memory.get(scope, USED_KEY))?.value)
              const counted = Object.keys(used).filter((handle) => !keep(used[handle]!))
              const left = Object.fromEntries(Object.entries(used).filter((entry) => keep(entry[1])))
              if (Object.keys(left).length === 0) yield* memory.remove(scope, USED_KEY)
              if (Object.keys(left).length > 0) yield* memory.put({ scope, key: USED_KEY, value: encodeUsed(left), source: "store" })
              return counted
            })
          const fromNodes = yield* Effect.forEach(records.nodes, (node) =>
            take(node.session_id as string, () => false).pipe(Effect.map((handles) => ({ handles, workload: node.skill ?? node.template, nodeID: node.node_id as string }))),
          )
          const fromCaller = yield* take(caller, (at) => at < records.run.time_created)
          const passed = records.run.outcome === "passed"
          // Procedures are evaluated once per run, per workload that carried them, with that part's passed verification evidence.
          const passedOf = (nodeID?: string) =>
            records.evidence.filter((row) => row.passed && (nodeID === undefined || row.node_id === nodeID)).map((row) => row.id as string)
          yield* procedures.evaluate({
            projectID,
            runID: records.run.id,
            passed,
            uses: [
              ...fromNodes.flatMap((group) => group.handles.map((handle) => ({ handle, workload: group.workload, evidence: passedOf(group.nodeID) }))),
              ...fromCaller.map((handle) => ({ handle, workload: records.run.route as string, evidence: passedOf() })),
            ].filter((use) => use.handle.startsWith(KeelProcedures.HANDLE_PREFIX)),
          })
          const handles = [...new Set([...fromNodes.flatMap((group) => group.handles), ...fromCaller])].filter((handle) => !handle.startsWith(KeelProcedures.HANDLE_PREFIX))
          yield* Effect.forEach(
            handles,
            (handle) =>
              Effect.gen(function* () {
                const parsed = MemoryStore.parseHandle(handle)
                if (!parsed) return
                const entry = yield* memory.get(parsed.scope, parsed.key)
                if (!entry?.meta) return
                const meta = { ...entry.meta, uses: entry.meta.uses + 1, successes: entry.meta.successes + (passed ? 1 : 0), failures: entry.meta.failures + (passed ? 0 : 1) }
                yield* memory.put({ scope: entry.scope, key: entry.key, value: entry.value, source: entry.source, meta })
              }),
            { discard: true },
          )
          return handles.length
        }),
      )

    const process = (job: JobRow) =>
      Effect.gen(function* () {
        if (job.kind === "run_outcome") {
          const runID = job.payload.runID as Orchestration.RunID | undefined
          if (!runID) return 0
          const run = yield* ledger.run(runID)
          // Not ended yet (the event raced the row) or gone: nothing to learn from.
          if (!run || !run.outcome) return 0
          const nodes = yield* ledger.nodes(runID)
          const failures = yield* ledger.failures({ runID })
          const evidence = yield* db
            .select({
              id: VerificationEvidenceTable.id,
              node_id: VerificationEvidenceTable.node_id,
              passed: VerificationEvidenceTable.passed,
              summary: VerificationEvidenceTable.summary,
              commands_json: VerificationEvidenceTable.commands_json,
              method: VerificationEvidenceTable.method,
            })
            .from(VerificationEvidenceTable)
            .where(eq(VerificationEvidenceTable.run_id, runID))
            .all()
            .pipe(Effect.orDie)
          const lessons = yield* ledger.lessonsOfRun(runID)
          const records: RunRecords = { run, nodes, failures, evidence, lessons }
          yield* countReuse(job.project_id, records)
          const written = (yield* store(job.project_id, captureRun(records))).filter((item) => item.written).length
          yield* procedures.consolidate(job.project_id)
          yield* share
          return written
        }
        if (job.kind === "consolidate") return (yield* procedures.consolidate(job.project_id)).length
        const text = job.payload.text?.trim()
        if (!text) return 0
        const kind = job.payload.experience ?? (job.kind === "user_correction" ? "user_correction" : "procedure")
        const stored = yield* store(job.payload.everywhere ? undefined : job.project_id, [
          {
            kind,
            subject: job.payload.subject ?? text,
            text,
            origin: "user",
            context: job.kind === "user_correction" ? "a correction the person made" : "material the person taught",
            evidence: [],
            validEvidence: 0,
            refs: job.payload.sessionID ? [`session:${job.payload.sessionID}`] : [],
            applicability: job.payload.paths?.length ? { paths: job.payload.paths } : {},
            ...(job.payload.sessionID ? { sessionID: job.payload.sessionID } : {}),
          },
        ])
        yield* procedures.consolidate(job.project_id)
        return stored.filter((item) => item.written).length
      })

    const peek = Effect.gen(function* () {
      const projects = [...(yield* Ref.get(enabledProjects)).keys()]
      if (projects.length === 0) return undefined
      return yield* db
        .select()
        .from(LearningJobTable)
        .where(and(eq(LearningJobTable.status, "queued"), inArray(LearningJobTable.project_id, projects)))
        .orderBy(asc(LearningJobTable.time_created))
        .limit(1)
        .get()
        .pipe(Effect.orDie)
    })

    /** Claims the given queued job, or the oldest one. */
    const claim = (target?: JobRow) => Effect.gen(function* () {
      const next = target ?? (yield* peek)
      if (!next) return undefined
      const now = yield* Clock.currentTimeMillis
      // Conditional on still being queued, so a concurrent pause or cancel wins.
      const claimed = yield* db
        .update(LearningJobTable)
        .set({ status: "running", attempts: next.attempts + 1, time_updated: now })
        .where(and(eq(LearningJobTable.id, next.id), eq(LearningJobTable.status, "queued")))
        .returning()
        .get()
        .pipe(Effect.orDie)
      if (claimed) yield* publish(toJob(claimed))
      return claimed
    })

    const runJob = (target?: JobRow) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const job = yield* claim(target)
          if (!job) return undefined
          const result = yield* restore(process(job)).pipe(
            Effect.map((captured) => ({ captured })),
            Effect.catchCause((cause) => (Cause.hasInterrupts(cause) ? Effect.failCause(cause) : Effect.succeed({ error: Cause.pretty(cause).slice(0, 2000) }))),
            // An interrupted job (its operation cancelled, or the process stopping) goes back to the queue, without
            // spending one of its attempts.
            Effect.onInterrupt(() => update(job.id, ["running"], { status: "queued", attempts: job.attempts - 1 }).pipe(Effect.ignore)),
          )
          // Only a still-running job is finished: a pause or cancel the person made while it ran stands.
          if ("captured" in result) return yield* update(job.id, ["running"], { status: "done", captured: result.captured, error: null })
          return yield* update(job.id, ["running"], { status: job.attempts >= MAX_ATTEMPTS ? "failed" : "queued", error: result.error })
        }),
      )

    const runNext: Interface["runNext"] = runJob()

    const recover = Effect.gen(function* () {
      // Another live process may be running the job; it settles it itself. One that only waits its turn holds no job yet.
      if ((yield* RuntimeScheduler.operationsElsewhere(db, ["learning", "consolidation"])).some((item) => item.status === "running")) return
      const now = yield* Clock.currentTimeMillis
      yield* db.update(LearningJobTable).set({ status: "queued", time_updated: now }).where(eq(LearningJobTable.status, "running")).run().pipe(Effect.orDie)
    })

    const classOf = (kind: Learning.JobKind): Runtime.OperationClass => (kind === "consolidate" ? "consolidation" : "learning")

    /** Why the queue is not working now: the person paused it, or the scheduler is holding background work. */
    const yieldReason = Effect.gen(function* () {
      if (yield* isPaused) return "paused" as const
      const holds = yield* Effect.all([scheduler.hold("learning"), scheduler.hold("consolidation")])
      if (holds.includes("interactive")) return "foreground" as const
      if (holds.some((hold) => hold !== undefined)) return "load" as const
      return undefined
    })

    const run: Interface["run"] = Effect.gen(function* () {
      yield* recover
      while (true) {
        if (yield* isPaused) {
          yield* Queue.take(wake).pipe(Effect.timeoutOption(POLL_MS))
          continue
        }
        const next = yield* peek
        if (!next) {
          yield* Queue.take(wake).pipe(Effect.timeoutOption(POLL_MS))
          continue
        }
        const job = yield* scheduler
          // The scheduled body re-checks the pause (it may have waited minutes for admission) and claims exactly the
          // job it was scheduled for, so its class and label stay true.
          .run({ class: classOf(next.kind), label: `learning: ${next.kind}`, projectID: next.project_id }, () =>
            Effect.gen(function* () {
              if (yield* isPaused) return undefined
              return yield* runJob(next)
            }),
          )
          .pipe(
            Effect.catchCause((cause) =>
              // A cancelled operation leaves its job queued (see `runNext`) and the loop goes on.
              Cause.hasInterruptsOnly(cause) ? Effect.succeed(undefined) : Effect.logWarning("learning job failed", { cause }).pipe(Effect.as(undefined)),
            ),
          )
        // Yield between jobs so a prompt that just arrived wins the next turn.
        yield* Effect.yieldNow
        // A job that could not be claimed (paused or cancelled meanwhile) leaves the loop to look again after a wake.
        if (!job) yield* Queue.take(wake).pipe(Effect.timeoutOption(POLL_MS))
      }
    })

    const jobs: Interface["jobs"] = (input) =>
      db
        .select()
        .from(LearningJobTable)
        .where(
          and(
            ...(input?.projectID ? [eq(LearningJobTable.project_id, input.projectID)] : []),
            ...(input?.status ? [eq(LearningJobTable.status, input.status)] : []),
          ),
        )
        .orderBy(desc(LearningJobTable.time_created))
        .limit(input?.limit ?? 50)
        .all()
        .pipe(Effect.orDie, Effect.map((rows) => rows.map(toJob)))

    const entries: Interface["entries"] = (input) =>
      Effect.all([memory.list(scopeOf(input.projectID)), input.shared ? memory.list(LearningShare.SCOPE) : Effect.succeed([])]).pipe(
        Effect.map((rows) =>
          rows
            .flat()
            .flatMap((item) => {
              const entry = toEntry(item)
              return entry ? [entry] : []
            })
            .filter((entry) => (input.kind ? entry.kind === input.kind : true) && (input.trust ? entry.trust === input.trust : true))
            .toSorted((a, b) => b.timeUpdated - a.timeUpdated),
        ),
      )

    return Service.of({
      enqueue: (input) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          // One job per finished run, however many locations saw it end.
          const id =
            input.kind === "run_outcome" && input.payload.runID
              ? `ljob_run_${input.payload.runID}`
              : `ljob_${now.toString(36)}${randomUUID().replaceAll("-", "").slice(0, 10)}`
          const existing = yield* row(id)
          if (existing) return toJob(existing)
          const inserted: JobRow = {
            id,
            kind: input.kind,
            project_id: input.projectID,
            payload: input.payload,
            status: "queued",
            attempts: 0,
            captured: 0,
            error: null,
            time_created: now,
            time_updated: now,
          }
          const created = yield* db.insert(LearningJobTable).values(inserted).onConflictDoNothing().returning().get().pipe(Effect.orDie)
          // Another location queued the same run a moment ago.
          if (!created) return toJob((yield* row(id)) ?? inserted)
          yield* publish(toJob(inserted))
          yield* Queue.offer(wake, undefined)
          return toJob(inserted)
        }),
      jobs,
      control: (id, action) =>
        Effect.gen(function* () {
          const current = yield* row(id)
          if (!current) return undefined
          const final = current.status === "done" || current.status === "failed" || current.status === "cancelled"
          if (final) return toJob(current)
          if (action === "cancel") return yield* update(id, ["queued", "running", "paused"], { status: "cancelled" })
          if (action === "pause") return yield* update(id, ["queued", "running"], { status: "paused" })
          const resumed = yield* update(id, ["paused"], { status: "queued" })
          yield* Queue.offer(wake, undefined)
          return resumed
        }),
      setPaused: (paused) =>
        Effect.gen(function* () {
          yield* memory.put({ scope: "store", key: PAUSED_KEY, value: String(paused), source: "store" })
          yield* Queue.offer(wake, undefined)
        }),
      setProjectEnabled: (projectID, location, enabled) =>
        Effect.gen(function* () {
          yield* Ref.update(enabledProjects, (map) => {
            const others = [...(map.get(projectID) ?? [])].filter((item) => item !== location)
            const locations = new Set(enabled ? [...others, location] : others)
            const next = new Map(map)
            if (locations.size === 0) next.delete(projectID)
            if (locations.size > 0) next.set(projectID, locations)
            return next
          })
          if (enabled) yield* Queue.offer(wake, undefined)
        }),
      status: (projectID, enabled) =>
        Effect.gen(function* () {
          const rows = yield* db.select().from(LearningJobTable).where(eq(LearningJobTable.project_id, projectID)).all().pipe(Effect.orDie)
          const counted = (status: Learning.JobStatus) => rows.filter((item) => item.status === status).length
          const learned = yield* entries({ projectID })
          const trusted = (trust: Learning.Trust) => learned.filter((entry) => entry.trust === trust).length
          const reason = yield* yieldReason
          return {
            enabled,
            paused: yield* isPaused,
            ...(reason ? { yielding: reason } : {}),
            counts: {
              queued: counted("queued"),
              running: counted("running"),
              paused: counted("paused"),
              cancelled: counted("cancelled"),
              done: counted("done"),
              failed: counted("failed"),
            },
            entries: learned.length,
            byTrust: { untrusted: trusted("untrusted"), observed: trusted("observed"), verified: trusted("verified"), confirmed: trusted("confirmed") },
            reuse: {
              uses: learned.reduce((sum, entry) => sum + entry.provenance.uses, 0),
              successes: learned.reduce((sum, entry) => sum + entry.provenance.successes, 0),
              failures: learned.reduce((sum, entry) => sum + entry.provenance.failures, 0),
            },
            jobs: rows.toSorted((a, b) => b.time_created - a.time_created).slice(0, 20).map(toJob),
          }
        }),
      entries,
      note: (input) =>
        store(input.projectID, [
          {
            kind: input.kind,
            subject: input.subject,
            text: input.text,
            origin: input.origin,
            context: input.context ?? (input.origin === "user" ? "said by the person" : "noted by a model during work"),
            evidence: input.evidence ?? [],
            // A note's evidence ids are only references; trust from evidence comes from captured records.
            validEvidence: input.observed ? (input.evidence ?? []).length : 0,
            refs: input.sessionID ? [`session:${input.sessionID}`] : [],
            applicability: input.paths?.length ? { paths: input.paths } : {},
            ...(input.sessionID ? { sessionID: input.sessionID } : {}),
          },
        ]).pipe(
          Effect.map((stored) => {
            const item = stored[0]
            const entry = item ? toEntry(item.entry) : undefined
            if (!item || !entry) return { stored: false, reason: "refused: the text is empty or carries instruction-like markers" }
            if (!item.written) return { stored: false, entry, reason: `an item on this subject is already ${entry.trust}; it was kept as it was` }
            return { stored: true, entry }
          }),
        ),
      recordUse: (sessionID, handles) =>
        writes.withPermit(
          Effect.gen(function* () {
            if (handles.length === 0) return
            const scope = `executive:${sessionID}`
            const now = yield* Clock.currentTimeMillis
            const used = { ...decodeUsed((yield* memory.get(scope, USED_KEY))?.value), ...Object.fromEntries(handles.map((handle) => [handle, now])) }
            yield* memory.put({ scope, key: USED_KEY, value: encodeUsed(used), source: "store" })
          }),
        ),
      runNext,
      run,
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, MemoryStore.node, OrchestrationLedger.node, Bus.node, KeelProcedures.node, RuntimeScheduler.node] })

/** Whether a retrieved knowledge item is a learned entry. */
export const isLearned = (item: Pick<Orchestration.RetrievedKnowledgeItem, "title" | "source" | "handle">) =>
  (LearningExperience.kindOfKey(item.title) !== undefined && item.source.startsWith(LearningExperience.SOURCE_PREFIX)) ||
  item.handle.startsWith(KeelProcedures.HANDLE_PREFIX)

