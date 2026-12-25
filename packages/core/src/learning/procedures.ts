export * as KeelProcedures from "./procedures.js"

import { createHash, randomUUID } from "node:crypto"
import { and, asc, desc, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Semaphore } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Learning } from "@opencode/schema/learning"
import type { Orchestration } from "@opencode/schema/orchestration"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { MemoryStore } from "../memory/store.js"
import { LearningExperience } from "./experience.js"
import { KeelProcedureEvalTable, KeelProcedureTable } from "./sql.js"

/**
 * `§7.4`, `§7.6`: learned procedures in Keel's own versioned namespace. Verified and confirmed learned items consolidate
 * into candidate procedures (duplicates by content merge into one); failed approaches with confirmed causes become
 * negative knowledge (`avoid`). A procedure is evaluated by the outcomes of runs whose prompts carried it, with those
 * runs' verification evidence: it is verified after evidence-backed successes (or the person's approval), quarantined on
 * negative transfer, and has its applicability narrowed (a new version) for a workload where it keeps failing. The person
 * can approve, quarantine, restore, retire, correct (new version) and roll back. Nothing here is authority: a procedure
 * is advisory text, never a permission, rule or executable tool, and it never touches skill files or harness source.
 */

export type Row = typeof KeelProcedureTable.$inferSelect
type EvalRow = typeof KeelProcedureEvalTable.$inferSelect

export const HANDLE_PREFIX = "procedure://"
export const handleOf = (id: string, version: number) => `${HANDLE_PREFIX}${id}@${version}`
export const parseHandle = (handle: string) => {
  const match = /^procedure:\/\/([^@]+)@(\d+)$/.exec(handle)
  return match ? { id: match[1]!, version: Number(match[2]) } : undefined
}

/** Learned kinds whose verified or confirmed form is a reusable way of working. */
const PROCEDURAL: ReadonlySet<Learning.ExperienceKind> = new Set([
  "task_strategy",
  "verification_technique",
  "recovery_strategy",
  "environment_fix",
  "dependency_compat",
  "tool_usage",
  "implementation_pattern",
  "procedure",
  "research_technique",
])

/** Evaluations needed before a procedure counts as verified by reuse alone. */
export const VERIFY_AFTER = 2

export interface Proposal {
  readonly id: string
  readonly name: string
  readonly purpose: string
  readonly polarity: Learning.Polarity
  readonly applicability: Learning.ProcedureApplicability
  readonly capabilities: ReadonlyArray<string>
  readonly steps: ReadonlyArray<string>
  readonly verification: ReadonlyArray<string>
  readonly failureConditions: ReadonlyArray<string>
  readonly evidence: ReadonlyArray<string>
  readonly sources: ReadonlyArray<string>
  readonly origin: Learning.Origin
  readonly confidence: number
}

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

export const idOf = (projectID: string, polarity: Learning.Polarity, text: string) =>
  `kproc_${createHash("sha256").update(`${projectID}\n${polarity}\n${normalize(text)}`).digest("hex").slice(0, 20)}`

const TRUST_CONFIDENCE: Readonly<Record<Learning.Trust, number>> = { untrusted: 0.1, observed: 0.3, verified: 0.6, confirmed: 0.7 }

/** Trust as a prior, moved by reuse (Laplace-smoothed share of successful uses). */
export const confidenceOf = (trust: Learning.Trust, history: { readonly uses: number; readonly successes: number }) =>
  Number(((TRUST_CONFIDENCE[trust] + (history.successes + 1) / (history.uses + 2)) / 2).toFixed(3))

/** `§7.4` consolidation: which learned items become (or merge into) procedures. Pure. */
export const proposalsOf = (projectID: string, entries: ReadonlyArray<Learning.Entry>): ReadonlyArray<Proposal> => {
  const eligible = entries.filter((entry) => {
    if (LearningExperience.harmful(entry.provenance)) return false
    if (entry.kind === "failed_approach") return entry.trust === "verified" || entry.trust === "confirmed"
    return PROCEDURAL.has(entry.kind) && (entry.trust === "verified" || entry.trust === "confirmed")
  })
  const grouped = Map.groupBy(eligible, (entry) => idOf(projectID, entry.kind === "failed_approach" ? "avoid" : "do", entry.text))
  return [...grouped].map(([id, group]) => {
    const first = group.toSorted((a, b) => LearningExperience.rankOf(b.trust) - LearningExperience.rankOf(a.trust) || b.timeUpdated - a.timeUpdated)[0]!
    const polarity: Learning.Polarity = first.kind === "failed_approach" ? "avoid" : "do"
    const commands = group.flatMap((entry) => [...entry.text.matchAll(/`([^`]+)`/g)].map((match) => match[1]!))
    const uses = group.reduce((sum, entry) => sum + entry.provenance.uses, 0)
    const successes = group.reduce((sum, entry) => sum + entry.provenance.successes, 0)
    const applicability = first.provenance.applicability
    return {
      id,
      name: `${polarity === "avoid" ? "Avoid: " : ""}${first.text.split(/\s+/).slice(0, 9).join(" ").replace(/[.:;,]+$/, "")}`,
      purpose: `${first.kind.replaceAll("_", " ")} learned from ${first.provenance.context}`,
      polarity,
      applicability: {
        ...(applicability.paths ? { paths: applicability.paths } : {}),
        ...(applicability.tools ? { tools: applicability.tools } : {}),
        ...(applicability.skill ? { skill: applicability.skill } : {}),
        ...(applicability.model ? { model: applicability.model } : {}),
        ...(applicability.failureKind ? { failureKind: applicability.failureKind } : {}),
      },
      capabilities: [...new Set([...(applicability.tools ?? []), ...(applicability.skill ? [applicability.skill] : [])])],
      steps: [first.text],
      verification: [...new Set(commands)],
      failureConditions: polarity === "avoid" ? [first.text] : [],
      evidence: [...new Set(group.flatMap((entry) => entry.provenance.evidence))].slice(0, 20),
      sources: [...new Set(group.map((entry) => entry.handle))],
      origin: first.provenance.origin,
      confidence: confidenceOf(first.trust, { uses, successes }),
    }
  })
}

/** `§7.5`: what the evaluation history says should happen to the current version. Pure. */
export const assess = (
  procedure: Pick<Learning.Procedure, "status" | "uses" | "successes" | "failures" | "applicability">,
  evaluations: ReadonlyArray<Pick<Learning.Evaluation, "kind" | "passed" | "workload" | "evidence" | "runID">>,
): { readonly status?: Learning.ProcedureStatus; readonly exclude?: ReadonlyArray<string>; readonly reason?: string } => {
  const live = procedure.status === "candidate" || procedure.status === "verified"
  const reuse = evaluations.filter((evaluation) => evaluation.kind === "reuse")
  const excluded = new Set(procedure.applicability.excludedWorkloads ?? [])
  const runsOf = (group: ReadonlyArray<Pick<Learning.Evaluation, "runID">>) => new Set(group.map((evaluation, index) => evaluation.runID ?? `#${index}`)).size
  // Harm concentrated in one workload narrows where the procedure is offered; harm spread over workloads quarantines it.
  // Everything is counted in distinct runs, so one run with many nodes is one piece of evidence.
  const harmed = [...Map.groupBy(reuse.filter((evaluation) => evaluation.workload), (evaluation) => evaluation.workload!)].flatMap(([workload, group]) =>
    !excluded.has(workload) && group.every((evaluation) => evaluation.passed === false) && runsOf(group) >= 2 ? [workload] : [],
  )
  if (live && harmed.length > 0) return { exclude: harmed, reason: `kept failing for ${harmed.join(", ")}: not offered there any more` }
  if (live && LearningExperience.harmful(procedure))
    return { status: "quarantined", reason: `negative transfer: runs that carried it failed ${procedure.failures} of ${procedure.uses} times` }
  const backed = runsOf(reuse.filter((evaluation) => evaluation.passed === true && evaluation.evidence.length > 0))
  if (procedure.status === "candidate" && backed >= VERIFY_AFTER && procedure.failures === 0)
    return { status: "verified", reason: `${backed} runs that carried it passed with verification evidence` }
  return {}
}

/** Whether a current procedure fits a query (shared words) and the workload. Pure. */
export const fits = (procedure: Learning.Procedure, query: string, workload?: string) => {
  if (workload && procedure.applicability.excludedWorkloads?.includes(workload)) return 0
  const words = new Set(normalize(query).split(" ").filter((word) => word.length >= 3))
  if (words.size === 0) return 0
  const hay = new Set(normalize(`${procedure.name} ${procedure.purpose} ${procedure.steps.join(" ")} ${procedure.capabilities.join(" ")}`).split(" "))
  return [...words].filter((word) => hay.has(word)).length / words.size
}

export const toProcedure = (row: Row): Learning.Procedure => ({
  id: row.id,
  version: row.version,
  projectID: row.project_id,
  name: row.name,
  purpose: row.purpose,
  polarity: row.polarity,
  applicability: row.applicability,
  prerequisites: row.prerequisites,
  capabilities: row.capabilities,
  steps: row.steps,
  limitations: row.limitations,
  failureConditions: row.failure_conditions,
  verification: row.verification,
  evidence: row.evidence,
  sources: row.sources,
  origin: row.origin,
  confidence: row.confidence,
  status: row.status,
  uses: row.uses,
  successes: row.successes,
  failures: row.failures,
  ...(row.parent_version !== null ? { parentVersion: row.parent_version } : {}),
  ...(row.reason ? { reason: row.reason } : {}),
  timeCreated: row.time_created,
  timeUpdated: row.time_updated,
})

const toEvaluation = (row: EvalRow): Learning.Evaluation => ({
  id: row.id,
  procedureID: row.procedure_id,
  version: row.version,
  kind: row.kind,
  ...(row.passed !== null ? { passed: row.passed } : {}),
  ...(row.workload ? { workload: row.workload } : {}),
  ...(row.run_id ? { runID: row.run_id } : {}),
  evidence: row.evidence,
  detail: row.detail,
  at: row.time_created,
})

export class ProcedureError extends Error {}

/** One finished run: each procedure version its prompts carried, with the workload and evidence of the part that carried it. */
export interface EvaluateInput {
  readonly projectID: string
  readonly runID: string
  readonly passed: boolean
  readonly uses: ReadonlyArray<{ readonly handle: string; readonly workload?: string; readonly evidence: ReadonlyArray<string> }>
}

export interface Interface {
  /** The current version of every procedure of the project (newest first), optionally one status. */
  readonly list: (projectID: string, status?: Learning.ProcedureStatus) => Effect.Effect<ReadonlyArray<Learning.Procedure>>
  readonly detail: (projectID: string, id: string) => Effect.Effect<Learning.ProcedureDetail | undefined>
  /** Turns the project's verified and confirmed learned items into procedures; returns those created or merged into. */
  readonly consolidate: (projectID: string) => Effect.Effect<ReadonlyArray<Learning.Procedure>>
  /** Records a run's outcome once per procedure version its prompts carried, then applies what the history says. */
  readonly evaluate: (input: EvaluateInput) => Effect.Effect<void>
  /** The person's actions; the result is the procedure's new current version. */
  readonly act: (projectID: string, request: Learning.ProcedureActionRequest) => Effect.Effect<Learning.Procedure, ProcedureError>
  /** Current verified procedures (and, when asked, candidates) that fit the query and workload, best first. */
  readonly match: (input: { readonly projectID: string; readonly query: string; readonly workload?: string; readonly candidates?: boolean }) => Effect.Effect<ReadonlyArray<Learning.Procedure>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/KeelProcedures") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const memory = yield* MemoryStore.Service
    const bus = yield* Bus.Service
    const writes = yield* Semaphore.make(1)

    const versions = (id: string) =>
      db.select().from(KeelProcedureTable).where(eq(KeelProcedureTable.id, id)).orderBy(desc(KeelProcedureTable.version)).all().pipe(Effect.orDie)
    const current = (id: string) => versions(id).pipe(Effect.map((rows) => rows[0]))
    const evaluations = (id: string) =>
      db.select().from(KeelProcedureEvalTable).where(eq(KeelProcedureEvalTable.procedure_id, id)).orderBy(asc(KeelProcedureEvalTable.time_created)).all().pipe(Effect.orDie)
    const publish = (row: Row, reason: string) =>
      bus
        .publish(Learning.Event.ProcedureChanged, { procedureID: row.id, projectID: row.project_id, version: row.version, status: row.status, reason })
        .pipe(Effect.ignore)
    const record = (input: Omit<EvalRow, "id" | "time_created">) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        yield* db.insert(KeelProcedureEvalTable).values({ ...input, id: `kpev_${now.toString(36)}${randomUUID().replaceAll("-", "").slice(0, 10)}`, time_created: now }).run().pipe(Effect.orDie)
      })
    const setStatus = (row: Row, status: Learning.ProcedureStatus, reason: string) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        yield* db
          .update(KeelProcedureTable)
          .set({ status, reason, time_updated: now })
          .where(and(eq(KeelProcedureTable.id, row.id), eq(KeelProcedureTable.version, row.version)))
          .run()
          .pipe(Effect.orDie)
        yield* record({ procedure_id: row.id, version: row.version, kind: "transition", passed: null, workload: null, run_id: null, evidence: [], detail: `${row.status} → ${status}: ${reason}` })
        const after = { ...row, status, reason, time_updated: now }
        yield* publish(after, reason)
        return after
      })
    /** A new current version from the current one with changes; the old one becomes superseded. */
    const newVersion = (row: Row, changes: Partial<Omit<Row, "id" | "version" | "project_id">>, reason: string) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const next: Row = { ...row, ...changes, version: row.version + 1, parent_version: row.version, superseded_from: null, reason, time_created: now, time_updated: now }
        yield* db
          .update(KeelProcedureTable)
          .set({ status: "superseded", superseded_from: row.status, time_updated: now })
          .where(and(eq(KeelProcedureTable.id, row.id), eq(KeelProcedureTable.version, row.version)))
          .run()
          .pipe(Effect.orDie)
        yield* db.insert(KeelProcedureTable).values(next).run().pipe(Effect.orDie)
        yield* record({ procedure_id: row.id, version: next.version, kind: "transition", passed: null, workload: null, run_id: null, evidence: [], detail: `v${row.version} → v${next.version}: ${reason}` })
        yield* publish(next, reason)
        return next
      })

    const learnedEntries = (projectID: string) =>
      memory.list(`project:${projectID}`).pipe(
        Effect.map((rows) =>
          rows.flatMap((row): ReadonlyArray<Learning.Entry> => {
            const kind = LearningExperience.kindOfKey(row.key)
            if (!kind || !row.meta) return []
            return [
              {
                handle: MemoryStore.handleOf(row.scope, row.key),
                scope: row.scope,
                key: row.key,
                kind,
                text: row.value,
                trust: row.meta.trust,
                tier: LearningExperience.tierOf(kind, row.meta.trust),
                provenance: row.meta,
                timeCreated: row.time_created,
                timeUpdated: row.time_updated,
              },
            ]
          }),
        ),
      )

    const list: Interface["list"] = (projectID, status) =>
      db
        .select()
        .from(KeelProcedureTable)
        .where(eq(KeelProcedureTable.project_id, projectID))
        .all()
        .pipe(
          Effect.orDie,
          Effect.map((rows) =>
            [...Map.groupBy(rows, (row) => row.id).values()]
              .map((group) => group.toSorted((a, b) => b.version - a.version)[0]!)
              .filter((row) => (status ? row.status === status : true))
              .toSorted((a, b) => b.time_updated - a.time_updated)
              .map(toProcedure),
          ),
        )

    return Service.of({
      list,
      detail: (projectID, id) =>
        Effect.gen(function* () {
          const rows = yield* versions(id)
          if (rows.length === 0 || rows[0]!.project_id !== projectID) return undefined
          return { current: toProcedure(rows[0]!), versions: rows.map(toProcedure), evaluations: (yield* evaluations(id)).map(toEvaluation) }
        }),
      consolidate: (projectID) =>
        writes.withPermit(
          Effect.gen(function* () {
            const proposals = proposalsOf(projectID, yield* learnedEntries(projectID))
            const now = yield* Clock.currentTimeMillis
            const touched = yield* Effect.forEach(proposals, (proposal) =>
              Effect.gen(function* () {
                const existing = yield* current(proposal.id)
                if (!existing) {
                  const row: Row = {
                    id: proposal.id,
                    version: 1,
                    project_id: projectID,
                    name: proposal.name,
                    purpose: proposal.purpose,
                    polarity: proposal.polarity,
                    applicability: proposal.applicability,
                    prerequisites: [],
                    capabilities: [...proposal.capabilities],
                    steps: [...proposal.steps],
                    limitations: [],
                    failure_conditions: [...proposal.failureConditions],
                    verification: [...proposal.verification],
                    evidence: [...proposal.evidence],
                    sources: [...proposal.sources],
                    origin: proposal.origin,
                    confidence: proposal.confidence,
                    status: "candidate",
                    uses: 0,
                    successes: 0,
                    failures: 0,
                    parent_version: null,
                    superseded_from: null,
                    reason: "consolidated from learned items",
                    time_created: now,
                    time_updated: now,
                  }
                  yield* db.insert(KeelProcedureTable).values(row).run().pipe(Effect.orDie)
                  yield* publish(row, "consolidated from learned items")
                  return row
                }
                const sources = [...new Set([...existing.sources, ...proposal.sources])]
                const evidence = [...new Set([...existing.evidence, ...proposal.evidence])].slice(0, 20)
                // Duplicates merge: new sources and evidence join the current version; its text and status stay.
                if (sources.length === existing.sources.length && evidence.length === existing.evidence.length) return undefined
                yield* db
                  .update(KeelProcedureTable)
                  .set({ sources, evidence, time_updated: now })
                  .where(and(eq(KeelProcedureTable.id, existing.id), eq(KeelProcedureTable.version, existing.version)))
                  .run()
                  .pipe(Effect.orDie)
                return { ...existing, sources, evidence, time_updated: now }
              }),
            )
            return touched.flatMap((row) => (row ? [toProcedure(row)] : []))
          }),
        ),
      evaluate: (input) =>
        writes.withPermit(
          Effect.forEach(
            [...Map.groupBy(input.uses.filter((use) => parseHandle(use.handle)), (use) => use.handle)],
            ([handle, uses]) =>
              Effect.gen(function* () {
                const parsed = parseHandle(handle)!
                const rows = yield* versions(parsed.id)
                const carried = rows.find((row) => row.version === parsed.version)
                if (!carried || carried.project_id !== input.projectID) return
                const prior = yield* evaluations(carried.id)
                // A run is evaluated once per version, however many parts of it carried the procedure.
                if (prior.some((row) => row.kind === "reuse" && row.run_id === input.runID && row.version === carried.version)) return
                const workloads = [...new Set(uses.flatMap((use) => (use.workload ? [use.workload] : [])))]
                yield* Effect.forEach(
                  workloads.length > 0 ? workloads : [undefined],
                  (workload) => {
                    const evidence = [...new Set(uses.filter((use) => use.workload === workload).flatMap((use) => use.evidence))]
                    return record({
                      procedure_id: carried.id,
                      version: carried.version,
                      kind: "reuse",
                      passed: input.passed,
                      workload: workload ?? null,
                      run_id: input.runID,
                      evidence,
                      detail: `run ${input.runID} ${input.passed ? "passed" : "did not pass"}${workload ? ` (${workload})` : ""}${evidence.length > 0 ? ` with ${evidence.length} passed verification(s)` : ""}`,
                    })
                  },
                  { discard: true },
                )
                const counted = { uses: carried.uses + 1, successes: carried.successes + (input.passed ? 1 : 0), failures: carried.failures + (input.passed ? 0 : 1) }
                const confidence = confidenceOf(carried.origin === "user" ? "confirmed" : "verified", counted)
                const now = yield* Clock.currentTimeMillis
                yield* db
                  .update(KeelProcedureTable)
                  .set({ ...counted, confidence, time_updated: now })
                  .where(and(eq(KeelProcedureTable.id, carried.id), eq(KeelProcedureTable.version, carried.version)))
                  .run()
                  .pipe(Effect.orDie)
                // Only the current version moves; an older carried version keeps its status (its counters still record the use).
                if (rows[0]!.version !== carried.version) return
                const updated: Row = { ...carried, ...counted, confidence, time_updated: now }
                const history = (yield* evaluations(carried.id)).filter((row) => row.version === carried.version).map(toEvaluation)
                const verdict = assess(toProcedure(updated), history)
                if (verdict.exclude && verdict.reason) {
                  yield* Effect.forEach(
                    verdict.exclude,
                    (workload) =>
                      record({ procedure_id: carried.id, version: carried.version, kind: "regression", passed: false, workload, run_id: input.runID, evidence: [], detail: verdict.reason! }),
                    { discard: true },
                  )
                  yield* newVersion(
                    updated,
                    { applicability: { ...updated.applicability, excludedWorkloads: [...(updated.applicability.excludedWorkloads ?? []), ...verdict.exclude] }, uses: 0, successes: 0, failures: 0 },
                    verdict.reason,
                  )
                  return
                }
                if (verdict.status && verdict.reason) yield* setStatus(updated, verdict.status, verdict.reason)
              }),
            { discard: true },
          ),
        ),
      act: (projectID, request) =>
        writes.withPermit(
          Effect.gen(function* () {
            const rows = yield* versions(request.id)
            const head = rows[0]
            if (!head || head.project_id !== projectID) return yield* Effect.fail(new ProcedureError(`no procedure ${request.id} in this project`))
            const why = request.reason?.trim() || `the person chose ${request.action}`
            const person = (passed: boolean, detail: string) =>
              record({ procedure_id: head.id, version: head.version, kind: "person", passed, workload: null, run_id: null, evidence: [], detail })
            if (request.action === "approve") {
              if (head.status !== "candidate" && head.status !== "quarantined") return yield* Effect.fail(new ProcedureError(`a ${head.status} procedure cannot be approved`))
              yield* person(true, why)
              return toProcedure(yield* setStatus(head, "verified", why))
            }
            if (request.action === "quarantine") {
              if (head.status === "retired" || head.status === "quarantined") return yield* Effect.fail(new ProcedureError(`the procedure is already ${head.status}`))
              yield* person(false, why)
              return toProcedure(yield* setStatus(head, "quarantined", why))
            }
            if (request.action === "restore") {
              if (head.status !== "quarantined") return yield* Effect.fail(new ProcedureError("only a quarantined procedure can be restored"))
              return toProcedure(yield* setStatus(head, "candidate", why))
            }
            if (request.action === "retire") {
              if (head.status === "retired") return yield* Effect.fail(new ProcedureError("the procedure is already retired"))
              return toProcedure(yield* setStatus(head, "retired", why))
            }
            if (head.status === "retired") return yield* Effect.fail(new ProcedureError("a retired procedure is withdrawn for good"))
            if (request.action === "correct") {
              const changes = Object.fromEntries(
                Object.entries(request.changes ?? {}).flatMap(([key, value]) => {
                  const kept = typeof value === "string" ? value.trim() : value?.map((item) => item.trim()).filter((item) => item.length > 0)
                  return kept && kept.length > 0 ? [[key, kept]] : []
                }),
              ) as Learning.ProcedureChanges
              const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
              const different =
                (changes.name !== undefined && changes.name !== head.name) ||
                (changes.purpose !== undefined && changes.purpose !== head.purpose) ||
                (changes.steps !== undefined && !same(changes.steps, head.steps)) ||
                (changes.limitations !== undefined && !same(changes.limitations, head.limitations)) ||
                (changes.failureConditions !== undefined && !same(changes.failureConditions, head.failure_conditions)) ||
                (changes.verification !== undefined && !same(changes.verification, head.verification)) ||
                (changes.prerequisites !== undefined && !same(changes.prerequisites, head.prerequisites))
              if (!different) return yield* Effect.fail(new ProcedureError("a correction needs at least one field that differs from the current version"))
              const next = yield* newVersion(
                head,
                {
                  ...(changes.name ? { name: changes.name } : {}),
                  ...(changes.purpose ? { purpose: changes.purpose } : {}),
                  ...(changes.steps ? { steps: [...changes.steps] } : {}),
                  ...(changes.limitations ? { limitations: [...changes.limitations] } : {}),
                  ...(changes.failureConditions ? { failure_conditions: [...changes.failureConditions] } : {}),
                  ...(changes.verification ? { verification: [...changes.verification] } : {}),
                  ...(changes.prerequisites ? { prerequisites: [...changes.prerequisites] } : {}),
                  origin: "user",
                  // A changed procedure is evaluated again before it counts as verified.
                  status: "candidate",
                  uses: 0,
                  successes: 0,
                  failures: 0,
                },
                `corrected by the person: ${why}`,
              )
              yield* record({ procedure_id: next.id, version: next.version, kind: "correction", passed: null, workload: null, run_id: null, evidence: [], detail: why })
              return toProcedure(next)
            }
            const target = rows.find((row) => row.version === request.version)
            if (!target || target.version === head.version) return yield* Effect.fail(new ProcedureError("rollback needs an older version of this procedure"))
            // The version comes back as it stood when it was superseded, but never verified if it had been quarantined.
            const history = yield* evaluations(head.id)
            const quarantinedOnce = history.some((row) => row.version === target.version && row.kind === "transition" && row.detail.includes("→ quarantined"))
            const wasVerified = target.superseded_from === "verified" && !quarantinedOnce
            return toProcedure(
              yield* newVersion(
                head,
                {
                  name: target.name,
                  purpose: target.purpose,
                  polarity: target.polarity,
                  // Workloads where later versions proved harmful stay excluded.
                  applicability: {
                    ...target.applicability,
                    excludedWorkloads: [...new Set([...(target.applicability.excludedWorkloads ?? []), ...(head.applicability.excludedWorkloads ?? [])])],
                  },
                  prerequisites: target.prerequisites,
                  capabilities: target.capabilities,
                  steps: target.steps,
                  limitations: target.limitations,
                  failure_conditions: target.failure_conditions,
                  verification: target.verification,
                  status: wasVerified ? "verified" : "candidate",
                  uses: 0,
                  successes: 0,
                  failures: 0,
                },
                `rolled back to v${target.version}: ${why}`,
              ),
            )
          }),
        ),
      match: (input) =>
        list(input.projectID).pipe(
          Effect.map((procedures) =>
            procedures
              .filter((procedure) => procedure.status === "verified" || (input.candidates === true && procedure.status === "candidate"))
              .map((procedure) => ({ procedure, score: fits(procedure, input.query, input.workload) * (0.5 + procedure.confidence / 2) }))
              .filter((item) => item.score > 0)
              .toSorted((a, b) => b.score - a.score)
              .map((item) => item.procedure),
          ),
        ),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, MemoryStore.node, Bus.node] })

/** Procedures as retrieved knowledge: advisory procedural (verified) or candidate items, negative knowledge marked. */
export const toRetrieved = (procedure: Learning.Procedure, score: number): Orchestration.RetrievedKnowledgeItem => {
  const summary = `${procedure.polarity === "avoid" ? "AVOID — " : ""}${procedure.steps.join(" ")}${procedure.verification.length > 0 ? ` Verify with: ${procedure.verification.join("; ")}.` : ""}`.slice(0, 480)
  return {
    id: `${procedure.id}@${procedure.version}`,
    handle: handleOf(procedure.id, procedure.version),
    category: "procedural",
    source: `procedure:${procedure.status}`,
    scope: `project:${procedure.projectID}`,
    title: `learned procedure${procedure.polarity === "avoid" ? " (avoid)" : ""}: ${procedure.name} v${procedure.version}`,
    summary,
    score,
    tokenCost: Math.max(1, Math.ceil(summary.length / 4)),
    relevancePerToken: Number(((score / Math.max(8, Math.ceil(summary.length / 4))) * 100).toFixed(4)),
    verified: procedure.status === "verified",
    provenance: `Keel learned procedure (${procedure.status}, confidence ${procedure.confidence}, ${procedure.successes}/${procedure.uses} reuse passed)`,
    observedAt: procedure.timeUpdated,
    reason: "learned procedure that fits the objective",
  }
}

