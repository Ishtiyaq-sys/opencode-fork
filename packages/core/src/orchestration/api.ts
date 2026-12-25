export * as OrchestrationApi from "./api.js"

import { Clock, Context, Effect, Layer, Option, Schema } from "effect"
import { sql } from "drizzle-orm"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { ArtifactRegistry } from "../artifact/registry.js"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Location } from "../location.js"
import { MemoryStore } from "../memory/store.js"
import { ContextIntelligence } from "../session/context-intelligence.js"
import { ContextWorkspace } from "../session/context-workspace.js"
import { Flag } from "../flag.js"
import { Token } from "../util/token.js"
import { Blackboard } from "./blackboard.js"
import { CapabilityRegistry } from "./capability-registry.js"
import { OrchestrationData } from "./data.js"
import { OrchestrationExecutive } from "./executive.js"
import { ExecutiveKernel } from "./kernel.js"
import { OrchestrationLedger } from "./ledger.js"
import { OrchestrationLessons } from "./lessons.js"
import { OrchestrationRecovery } from "./recovery.js"
import { OrchestrationRun } from "./run.js"
import { OrchestrationSvg } from "./svg.js"

export interface Interface {
  readonly runs: (callerSessionID: SessionID) => Effect.Effect<ReadonlyArray<Orchestration.Manifest>>
  readonly run: (runID: string) => Effect.Effect<Orchestration.Manifest | undefined>
  readonly svg: (runID: string) => Effect.Effect<string | undefined>
  /** `3.2` recovery history of a run: its failure records (kind, cause, evidence, attempts, strategies, preserved and invalidated work), newest first. */
  readonly recovery: (runID: string) => Effect.Effect<ReadonlyArray<Orchestration.FailureRecord>>
  /**
   * `3.2` §5.5 recovery read model: the run's timeline and replayed steps (empty for an unknown run) beside recovery
   * effectiveness, provider health and tool reliability from persisted outcomes, lock and deadlock findings, and filed issues.
   */
  readonly recoveryInsight: (runID: string) => Effect.Effect<Orchestration.RecoveryInsight>
  /** `§12.7`: the run's Kernel tasks (empty for an unknown run or without the Kernel). */
  readonly tasks: (runID: string) => Effect.Effect<ReadonlyArray<Orchestration.TaskView>>
  /** Cancels one task through the Kernel's state machine; a finished or unknown task is refused with the reason. */
  readonly cancelTask: (
    input: Orchestration.CancelTaskRequest,
  ) => Effect.Effect<Orchestration.TaskView, TaskActionError>
  /** `/recovery history`: failure records of the last 30 days across runs, newest first, and the filed issues. */
  readonly recoveryHistory: (limit?: number) => Effect.Effect<Orchestration.RecoveryHistory>
  readonly node: (nodeID: string) => Effect.Effect<Orchestration.Node | undefined, OrchestrationData.LoadError>
  readonly blackboard: (query?: {
    readonly runID?: string
    readonly scope?: string
    readonly kind?: Orchestration.BlackboardEntryKind
    readonly status?: Orchestration.EpistemicStatus
    readonly query?: string
    readonly includeSuperseded?: boolean
    readonly limit?: number
    readonly offset?: number
  }) => Effect.Effect<Orchestration.BlackboardListResponse>
  readonly blackboardHistory: (
    runID: string,
    scope: string,
    key: string,
  ) => Effect.Effect<ReadonlyArray<Orchestration.BlackboardItemView>>
  readonly artifacts: (query?: {
    readonly runID?: string
    readonly sessionID?: string
    readonly kind?: Orchestration.ArtifactKind
    readonly status?: Orchestration.ArtifactStatusDetail
    readonly query?: string
    readonly validOnly?: boolean
    readonly canonicalOnly?: boolean
    readonly limit?: number
    readonly offset?: number
  }) => Effect.Effect<Orchestration.ArtifactListResponse>
  readonly artifactLineage: (artifactID: string) => Effect.Effect<Orchestration.ArtifactLineageResponse | undefined>
  readonly artifactVerify: (artifactID: string) => Effect.Effect<Orchestration.ArtifactVerifyResponse | undefined>
  readonly artifactPreview: (
    artifactID: string,
    options?: {
      readonly startLine?: number
      readonly endLine?: number
      readonly maxBytes?: number
      readonly query?: string
    },
  ) => Effect.Effect<Orchestration.ArtifactPreviewResponse | undefined>
  readonly artifactRegenerate: (
    artifactID: string,
    reason?: string,
  ) => Effect.Effect<Orchestration.ArtifactRegenerateResponse | undefined>
  readonly artifactRemove: (
    artifactID: string,
    options: { readonly deleteFile: boolean; readonly evenIfChanged?: boolean },
  ) => Effect.Effect<Orchestration.ArtifactRemoveResponse | undefined>
  readonly diagnostics: () => Effect.Effect<Orchestration.RegistryDiagnostics>
  /** Capability registry rows for `/doctor`; empty when the registry is not loaded in this location. */
  readonly capabilities: () => Effect.Effect<ReadonlyArray<Orchestration.CapabilityView>>
  readonly why: (query?: {
    readonly sessionID?: SessionID
    readonly runID?: string
    readonly prompt?: string
  }) => Effect.Effect<Orchestration.ExecutiveWhyView | undefined>
  readonly steer: (request: Orchestration.SteerContractRequest) => Effect.Effect<Orchestration.SteerContractResponse>
  readonly context: (query?: {
    readonly sessionID?: SessionID
  }) => Effect.Effect<Orchestration.ContextDiagnostics | undefined>
  readonly memory: (query?: {
    readonly sessionID?: SessionID
    readonly query?: string
    readonly category?: Orchestration.MemoryCategory
    readonly scope?: string
    readonly limit?: number
  }) => Effect.Effect<Orchestration.MemorySearchResponse>
}

/** The read surface the experimental HTTP routes and the TUI use (`H3.4`); Location-scoped so registry reads see its config. */
export class Service extends Context.Service<Service, Interface>()("@opencode/OrchestrationApi") {}

const decodeNodeID = Schema.decodeUnknownOption(Orchestration.NodeID)
const decodeRunID = Schema.decodeUnknownOption(Orchestration.RunID)

/** A task action the Kernel refused (unknown task, a finished one, a concurrent change) or that has no Kernel to run in. */
export class TaskActionError extends Schema.TaggedError<TaskActionError>()("OrchestrationApi.TaskActionError", {
  reason: Schema.String,
}) {}

const HISTORY_SHOWN = 8
const RECOVERY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

/** The Agent Manager's view of a Kernel task: the record with its last few transitions, oldest first. */
export const taskView = (task: ExecutiveKernel.TaskRecord): Orchestration.TaskView => ({
  taskID: task.taskID,
  runID: task.runID,
  nodeID: task.nodeID,
  ...(task.sessionID ? { sessionID: task.sessionID } : {}),
  state: task.state,
  mode: task.mode,
  attempt: task.attempt,
  contractVersion: task.contractVersion,
  goal: task.contract.goal,
  acceptance: [...task.contract.acceptance],
  writeScope: [...task.writeScope],
  ...(task.assignedAgentID ? { assignedAgentID: task.assignedAgentID } : {}),
  dependencies: [...task.dependencies],
  evidenceIDs: [...task.evidenceIDs],
  history: task.history
    .toSorted((a, b) => a.timestamp - b.timestamp)
    .slice(-HISTORY_SHOWN)
    .map((item) => ({ from: item.fromState, to: item.toState, reason: item.reason, at: item.timestamp })),
  checkpointed: task.checkpoint !== undefined && task.checkpoint !== null,
  timeCreated: task.timeCreated,
  timeUpdated: task.timeUpdated,
})
const decodeArtifactID = Schema.decodeUnknownOption(Orchestration.ArtifactRecordID)

function toBlackboardView(entry: Blackboard.RecordEntry): Orchestration.BlackboardItemView {
  return {
    id: entry.id,
    runID: entry.runID,
    ...(entry.projectID === undefined ? {} : { projectID: entry.projectID }),
    authorNodeID: entry.authorNodeID,
    ...(entry.authorSessionID === undefined ? {} : { authorSessionID: entry.authorSessionID }),
    kind: entry.kind,
    scope: entry.scope,
    key: entry.key,
    summary: entry.summary,
    value: entry.value,
    confidence: entry.confidence,
    status: entry.status,
    verified: entry.verified,
    ...(entry.evidenceID === undefined ? {} : { evidenceID: entry.evidenceID }),
    ...(entry.evidenceRefs === undefined ? {} : { evidenceRefs: [...entry.evidenceRefs] }),
    ...(entry.artifactRef === undefined ? {} : { artifactRef: entry.artifactRef }),
    revision: entry.revision,
    ...(entry.previousRevision === undefined ? {} : { previousRevision: entry.previousRevision }),
    ...(entry.supersedesID === undefined ? {} : { supersedesID: entry.supersedesID }),
    ...(entry.supersededByID === undefined ? {} : { supersededByID: entry.supersededByID }),
    ...(entry.contradictsID === undefined ? {} : { contradictsID: entry.contradictsID }),
    observedAt: entry.observedAt,
    ...(entry.validUntil === undefined ? {} : { validUntil: entry.validUntil }),
    ...(entry.handoffToNodeID === undefined ? {} : { handoffToNodeID: entry.handoffToNodeID }),
    ...(entry.provenance === undefined ? {} : { provenance: entry.provenance }),
    handle: entry.handle,
    scopedHandle: entry.scopedHandle,
    timeCreated: entry.timeCreated,
    timeUpdated: entry.timeUpdated,
  }
}

function toArtifactView(record: ArtifactRegistry.RegistryRecord): Orchestration.ArtifactItemView {
  return {
    id: record.id,
    logicalKey: record.logicalKey,
    runID: record.runID,
    ...(record.projectID === undefined ? {} : { projectID: record.projectID }),
    nodeID: record.nodeID,
    ...(record.sessionID === undefined ? {} : { sessionID: record.sessionID }),
    kind: record.kind,
    path: record.path,
    uri: record.uri!,
    versionedUri: record.versionedUri,
    ...(record.mediaType === undefined ? {} : { mediaType: record.mediaType }),
    sizeBytes: record.sizeBytes ?? 0,
    sha256: record.sha256,
    version: record.version,
    canonical: record.canonical,
    ephemeral: record.ephemeral,
    owner: record.owner,
    dependencies: [...record.dependencies],
    lifecycle: record.lifecycle,
    statusDetail: record.statusDetail,
    valid: record.valid,
    ...(record.invalidationReason === undefined ? {} : { invalidationReason: record.invalidationReason }),
    ...(record.invalidatedByArtifactID === undefined
      ? {}
      : { invalidatedByArtifactID: record.invalidatedByArtifactID }),
    regenerationRequested: record.regenerationRequested,
    ...(record.evidenceIDs === undefined ? {} : { evidenceIDs: [...record.evidenceIDs] }),
    provenance: record.provenance,
    timeCreated: record.timeCreated,
    timeUpdated: record.timeUpdated ?? record.timeCreated,
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const ledger = yield* OrchestrationLedger.Service
    const db = (yield* Database.Service).db
    const data = yield* OrchestrationData.Service
    const blackboard = yield* Blackboard.Service
    const registry = yield* ArtifactRegistry.Service
    const location = yield* Location.Service
    const memoryStore = yield* Effect.serviceOption(MemoryStore.Service)
    const bus = yield* Effect.serviceOption(Bus.Service)
    const capabilityRegistry = yield* Effect.serviceOption(CapabilityRegistry.Service)
    const kernel = yield* Effect.serviceOption(ExecutiveKernel.Service)
    const runState = yield* Effect.serviceOption(OrchestrationRun.State)
    const contextWorkspace = yield* Effect.serviceOption(ContextWorkspace.Service)
    const flags = yield* Effect.serviceOption(Flag.Service)

    const projectID = location.project.id as string
    /**
     * The runs among `runIDs` that this location's project started (through the caller session's project). The Kernel
     * and the ledger are process-wide, so every run-scoped read or action checks this before it answers.
     */
    const ownRuns = (runIDs: ReadonlyArray<string>) => {
      if (runIDs.length === 0) return Effect.succeed(new Set<string>())
      return db
        .all<{ id: string }>(
          sql`SELECT r.id AS id FROM orchestration_run r JOIN session_v2 s ON s.id = r.caller_session_id WHERE s.project_id = ${projectID} AND r.id IN (${sql.join(
            runIDs.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        )
        .pipe(
          Effect.map((rows) => new Set(rows.map((row) => row.id))),
          Effect.orDie,
        )
    }
    const caller: ArtifactRegistry.CallerContext = {
      projectID,
      allowCrossRun: true,
      allowAllReaders: true,
    }

    return Service.of({
      runs: ledger.records,
      run: (runID) => {
        const id = decodeRunID(runID)
        return Option.isNone(id) ? Effect.succeed(undefined) : ledger.record(id.value)
      },
      recovery: (runID) =>
        Effect.gen(function* () {
          const id = decodeRunID(runID)
          // Another project's run reads as having no failures: it is not this caller's to inspect.
          if (Option.isNone(id) || !(yield* ownRuns([id.value])).has(id.value)) return []
          return yield* ledger.failures({ runID: id.value })
        }),
      tasks: (runID) =>
        Effect.gen(function* () {
          const id = decodeRunID(runID)
          if (Option.isNone(id) || Option.isNone(kernel)) return []
          if (!(yield* ownRuns([id.value])).has(id.value)) return []
          return (yield* kernel.value.listTasks(id.value)).map(taskView)
        }),
      cancelTask: (input) =>
        Effect.gen(function* () {
          if (Option.isNone(kernel))
            return yield* new TaskActionError({ reason: "the Executive Kernel is not running here" })
          // Another project's task reads as unknown: its existence is not this caller's to learn.
          const existing = yield* kernel.value.getTask(input.taskID)
          if (!existing || !(yield* ownRuns([existing.runID])).has(existing.runID))
            return yield* new TaskActionError({ reason: `no task ${input.taskID}` })
          if (existing.state === "cancelled" || existing.state === "verified_completion")
            return yield* new TaskActionError({
              reason: `task ${input.taskID} has already ${existing.state === "cancelled" ? "been cancelled" : "finished"}`,
            })
          const task = yield* kernel.value
            .cancelTask({
              taskID: input.taskID,
              reason: `cancelled by the person: ${input.reason}`,
              idempotencyKey: Orchestration.IdempotencyKey.make(`cancel:${input.taskID}`),
            })
            .pipe(
              Effect.mapError((error) => {
                if (error._tag === "ExecutiveKernel.TaskNotFoundError")
                  return new TaskActionError({ reason: `no task ${input.taskID}` })
                if (error._tag === "ExecutiveKernel.IllegalTransitionError")
                  return new TaskActionError({ reason: `task ${input.taskID} has already finished or been cancelled` })
                return new TaskActionError({
                  reason: `task ${input.taskID} changed while cancelling; read it again and retry`,
                })
              }),
            )
          return taskView(task)
        }),
      recoveryHistory: (limit) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          // Read wider than shown, then keep this project's runs only: the ledger is shared by every project.
          const shown = Math.min(Math.max(1, limit ?? 50), 200)
          const failures = yield* ledger.failures({ since: now - RECOVERY_WINDOW_MS }, shown * 4)
          const issues = yield* ledger.issues()
          const own = yield* ownRuns([
            ...new Set([...failures.map((item) => item.runID), ...issues.flatMap((item) => item.runIDs)]),
          ])
          return {
            failures: failures.filter((item) => own.has(item.runID)).slice(0, shown),
            issues: issues
              .filter((item) => item.runIDs.some((runID) => own.has(runID)))
              .map((item) => ({ ...item, runIDs: item.runIDs.filter((runID) => own.has(runID)) })),
          }
        }),
      recoveryInsight: (runID) =>
        Effect.gen(function* () {
          const decoded = Option.getOrUndefined(decodeRunID(runID))
          // Run-scoped parts answer only for this project's runs; another project's run reads as no run at all.
          const id = decoded && (yield* ownRuns([decoded])).has(decoded) ? decoded : undefined
          const now = yield* Clock.currentTimeMillis
          const recent = yield* OrchestrationRecovery.recent({
            ledger,
            ...(Option.isSome(kernel) ? { kernel: kernel.value } : {}),
            now,
          })
          const records = id ? yield* ledger.failures({ runID: id }) : []
          const nodes = id ? yield* ledger.nodes(id) : []
          // A node that delegates holds its helpers' files on purpose: only nodes without helpers can contend for a scope.
          const delegating = new Set<string>(nodes.map((node) => node.parent_session_id))
          const steps = OrchestrationRecovery.steps(records)
          // The shared ledger holds every project's failures and issues: keep this project's only.
          const everyFailure = yield* ledger.failures({ since: 0 }, OrchestrationRecovery.SCAN)
          const issues = yield* ledger.issues()
          const own = yield* ownRuns([
            ...new Set([...everyFailure.map((item) => item.runID), ...issues.flatMap((item) => item.runIDs)]),
          ])
          const scanned = everyFailure.filter((item) => own.has(item.runID))
          return {
            ...(decoded ? { runID: decoded } : {}),
            timeline: OrchestrationRecovery.timeline({
              records,
              steps,
              operations: id && Option.isSome(kernel) ? yield* kernel.value.listOperations({ runID: id }) : [],
              nodes,
            }),
            steps,
            effectiveness: OrchestrationRecovery.effectiveness(OrchestrationRecovery.steps(scanned)),
            providers: recent.providers,
            tools: recent.tools,
            locks: OrchestrationRecovery.locks({
              tasks: (id && Option.isSome(kernel) ? yield* kernel.value.listTasks(id) : []).map((task) =>
                task.sessionID && delegating.has(task.sessionID) ? { ...task, writeScope: [] } : task,
              ),
              // Tree locks name repository folders; only those inside or above this location's folder are this caller's.
              treeLocks: (yield* ledger.locks()).filter((lock) => {
                const root = lock.directory.split("::scope:")[0]!
                return (
                  root === location.directory ||
                  root.startsWith(`${location.directory}/`) ||
                  location.directory.startsWith(`${root}/`)
                )
              }),
              ...(Option.isSome(runState) ? { capacity: yield* runState.value.capacity.snapshot } : {}),
              now,
            }),
            issues: issues
              .filter((item) => item.runIDs.some((runID) => own.has(runID)))
              .map((item) => ({ ...item, runIDs: item.runIDs.filter((runID) => own.has(runID)) })),
          }
        }),
      svg: (runID) => {
        const id = decodeRunID(runID)
        if (Option.isNone(id)) return Effect.succeed(undefined)
        return ledger.manifest(id.value).pipe(Effect.map((manifest) => manifest && OrchestrationSvg.render(manifest)))
      },
      node: (nodeID) =>
        Effect.gen(function* () {
          const id = decodeNodeID(nodeID)
          if (Option.isNone(id)) return undefined
          const loaded = yield* data.get
          return yield* loaded.registry.get(id.value).pipe(Effect.orElseSucceed(() => undefined))
        }),
      blackboard: (query) =>
        Effect.gen(function* () {
          const decodedRun = query?.runID ? decodeRunID(query.runID) : Option.none()
          if (query?.runID && Option.isNone(decodedRun)) {
            return {
              items: [],
              total: 0,
              counts: { fact: 0, assumption: 0, finding: 0, decision: 0, artifact_ref: 0, contradictions: 0 },
            }
          }
          const result = yield* blackboard.listProject({
            projectID,
            ...(Option.isSome(decodedRun) ? { runID: decodedRun.value } : {}),
            ...(query?.scope ? { scope: query.scope } : {}),
            ...(query?.kind ? { kind: query.kind } : {}),
            ...(query?.status ? { status: query.status } : {}),
            ...(query?.query ? { query: query.query } : {}),
            ...(query?.includeSuperseded !== undefined ? { includeSuperseded: query.includeSuperseded } : {}),
            ...(query?.limit !== undefined ? { limit: query.limit } : {}),
            ...(query?.offset !== undefined ? { offset: query.offset } : {}),
          })
          return {
            items: result.items.map(toBlackboardView),
            total: result.total,
            counts: result.counts,
          }
        }),
      blackboardHistory: (runID, scope, key) =>
        Effect.gen(function* () {
          const id = decodeRunID(runID)
          if (Option.isNone(id)) return []
          const rows = yield* blackboard
            .history(id.value, scope, key, { projectID, runID: id.value, allowCrossRun: true, allowAllReaders: true })
            .pipe(Effect.orElseSucceed(() => []))
          return rows.map(toBlackboardView)
        }),
      artifacts: (query) =>
        Effect.gen(function* () {
          const decodedRun = query?.runID ? decodeRunID(query.runID) : Option.none()
          if (query?.runID && Option.isNone(decodedRun)) {
            return {
              items: [],
              total: 0,
              counts: { verified: 0, outdated: 0, invalid: 0, unavailable: 0, generated: 0, canonical: 0 },
            }
          }
          const result = yield* registry.listProject({
            projectID,
            ...(Option.isSome(decodedRun) ? { runID: decodedRun.value } : {}),
            ...(query?.sessionID ? { sessionID: SessionID.make(query.sessionID) } : {}),
            ...(query?.kind ? { kind: query.kind } : {}),
            ...(query?.status ? { status: query.status } : {}),
            ...(query?.query ? { query: query.query } : {}),
            ...(query?.validOnly !== undefined ? { validOnly: query.validOnly } : {}),
            ...(query?.canonicalOnly !== undefined ? { canonicalOnly: query.canonicalOnly } : {}),
            ...(query?.limit !== undefined ? { limit: query.limit } : {}),
            ...(query?.offset !== undefined ? { offset: query.offset } : {}),
          })
          return {
            items: result.items.map(toArtifactView),
            total: result.total,
            counts: result.counts,
          }
        }),
      artifactLineage: (artifactID) =>
        Effect.gen(function* () {
          const id = decodeArtifactID(artifactID)
          if (Option.isNone(id)) return undefined
          const lin = yield* registry.lineage(id.value, caller).pipe(Effect.orElseSucceed(() => undefined))
          if (!lin) return undefined
          const versions = yield* registry
            .versionHistory(lin.artifact.runID, lin.artifact.logicalKey, caller)
            .pipe(Effect.orElseSucceed(() => [lin.artifact]))
          return {
            artifact: toArtifactView(lin.artifact),
            upstream: lin.upstream.map(toArtifactView),
            directDownstream: lin.directDownstream.map(toArtifactView),
            transitiveDownstream: lin.transitiveDownstream.map(toArtifactView),
            versions: versions.map(toArtifactView),
          }
        }),
      artifactVerify: (artifactID) =>
        Effect.gen(function* () {
          const id = decodeArtifactID(artifactID)
          if (Option.isNone(id)) return undefined
          const res = yield* registry
            .verifyIntegrity(id.value, { workspaceRoot: location.directory, caller })
            .pipe(Effect.orElseSucceed(() => undefined))
          if (!res) return undefined
          return {
            ok: res.ok,
            status: res.status,
            artifactID: res.artifactID,
            expectedSha256: res.expectedSha256,
            ...(res.actualSha256 === undefined ? {} : { actualSha256: res.actualSha256 }),
            invalidatedDownstream: [...res.invalidatedDownstream],
          }
        }),
      artifactPreview: (artifactID, options) =>
        Effect.gen(function* () {
          const id = decodeArtifactID(artifactID)
          if (Option.isNone(id)) return undefined
          const fetched = yield* registry
            .fetchContext({
              handle: `artifact://${id.value}`,
              workspaceRoot: location.directory,
              caller,
              ...(options?.startLine === undefined ? {} : { startLine: options.startLine }),
              ...(options?.endLine === undefined ? {} : { endLine: options.endLine }),
              ...(options?.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
              ...(options?.query === undefined ? {} : { query: options.query }),
            })
            .pipe(Effect.orElseSucceed(() => undefined))
          if (!fetched || fetched.kind !== "artifact") return undefined
          return {
            handle: fetched.handle,
            artifact: toArtifactView(fetched.record),
            checksumValid: fetched.checksumValid,
            outdated: fetched.outdated,
            truncated: fetched.truncated,
            binary: fetched.binary,
            totalBytes: fetched.totalBytes,
            ...(fetched.totalLines === undefined ? {} : { totalLines: fetched.totalLines }),
            ...(fetched.content === undefined ? {} : { content: fetched.content }),
            untrustedDataNotice: fetched.untrustedDataNotice,
          }
        }),
      artifactRegenerate: (artifactID, reason) =>
        Effect.gen(function* () {
          const id = decodeArtifactID(artifactID)
          if (Option.isNone(id)) return undefined
          const res = yield* registry
            .requestRegeneration(id.value, { caller, reason })
            .pipe(Effect.orElseSucceed(() => undefined))
          if (!res) return undefined
          return {
            artifactID: res.artifactID,
            requested: res.requested,
            affectedArtifactIDs: [...res.affectedArtifactIDs],
            reason: res.reason,
          }
        }),
      artifactRemove: (artifactID, options) =>
        Effect.gen(function* () {
          const id = decodeArtifactID(artifactID)
          if (Option.isNone(id)) return undefined
          return yield* registry
            .remove(id.value, { ...options, workspaceRoot: location.directory, caller })
            .pipe(Effect.orElseSucceed(() => undefined))
        }),
      capabilities: () =>
        Effect.gen(function* () {
          if (Option.isNone(capabilityRegistry)) return []
          const all = yield* capabilityRegistry.value.list()
          const switches = yield* capabilityRegistry.value.switches()
          const rows: Orchestration.CapabilityView[] = all.map((e) => ({
            id: e.manifest.id,
            kind: e.manifest.kind,
            title: e.manifest.title,
            mode: e.mode,
            status: e.health.status,
            detail: e.health.detail,
            usable: e.usable,
            ...(e.reason ? { reason: e.reason } : {}),
            ...(e.manifest.provision ? { provision: e.manifest.provision } : {}),
          }))
          // Off tools are not in the list without the tool registry; show their switch so Off stays visible.
          for (const [id, mode] of Object.entries(switches))
            if (mode === "off" && !rows.some((r) => r.id === id))
              rows.push({
                id,
                kind: id.split(":")[0] ?? "tool",
                title: id,
                mode,
                status: "unknown",
                detail: "turned off",
                usable: false,
                reason: "turned off",
              })
          return rows
        }),
      diagnostics: () =>
        registry.diagnostics({
          projectID,
          workspaceRoot: location.directory,
        }),
      why: (query) =>
        Effect.gen(function* () {
          if (query?.prompt && query.prompt.trim().length > 0) {
            const planned = OrchestrationExecutive.plan({
              prompt: query.prompt.trim(),
              ...(query.sessionID ? { sessionID: query.sessionID } : {}),
            })
            const tempID = query.sessionID ?? SessionID.make("ses_preview")
            const tempState: ContextIntelligence.SessionIntelligenceState = {
              sessionID: tempID,
              projectID,
              decision: planned.decision,
              revision: planned.decision.contract?.version ?? 1,
              preview: planned.preview,
              history: [
                {
                  id: planned.decision.id,
                  mode: planned.decision.mode,
                  objective: planned.decision.objective,
                  summary: planned.decision.reasoningSummary,
                  at: planned.decision.timeCreated,
                },
              ],
              revisions: [],
              escalations: [],
              models: [],
              evidence: [],
              pendingCompactionRestore: false,
              updatedAt: planned.decision.timeCreated,
            }
            return ContextIntelligence.toWhyView(tempState)
          }

          const state =
            (query?.sessionID ? ContextIntelligence.getSessionState(query.sessionID, projectID) : undefined) ??
            (query?.runID
              ? ContextIntelligence.listSessionStates().find(
                  (s) => s.runID === query.runID && s.projectID === projectID,
                )
              : undefined) ??
            ContextIntelligence.latestSessionState(projectID)

          if (state) return ContextIntelligence.toWhyView(state)

          // Reconstruct read-only explanation from persisted orchestration run if available after restart
          if (query?.runID) {
            const decodedRun = decodeRunID(query.runID)
            if (Option.isSome(decodedRun)) {
              const record = yield* ledger.record(decodedRun.value)
              if (record) {
                const planned = OrchestrationExecutive.plan({
                  prompt: record.run.mission,
                  runID: record.run.id,
                  sessionID: record.run.callerSessionID,
                })
                const reconstructed = ContextIntelligence.recordDecision({
                  sessionID: record.run.callerSessionID,
                  projectID,
                  runID: record.run.id,
                  decision: planned.decision,
                })
                return ContextIntelligence.toWhyView(reconstructed.state)
              }
            }
          }
          return undefined
        }),
      steer: (request) =>
        Effect.gen(function* () {
          const targetSessionID =
            request.sessionID ??
            ContextIntelligence.latestSessionState(projectID)?.sessionID ??
            SessionID.make("ses_default")
          // `§6.4`: with context files on, the change is written to the durable mission contract, which invalidates only the
          // tasks, evidence and artifacts that rest on what changed (instead of every artifact of the project), and that
          // impact is what the response, the event and /why report.
          const workspace =
            Option.isSome(flags) && flags.value.current().context_files.enabled ? contextWorkspace : Option.none()
          const projectArtifacts = Option.isSome(workspace)
            ? undefined
            : yield* registry
                .listProject({ projectID, validOnly: true, limit: 50 })
                .pipe(Effect.orElseSucceed(() => undefined))
          const artifactIDs = projectArtifacts?.items.map((a) => a.id) ?? []

          const steered = ContextIntelligence.steerSessionContract({
            sessionID: targetSessionID,
            projectID,
            request,
            artifactIDs,
          })

          const result = yield* Effect.gen(function* () {
            if (!steered.ok || Option.isNone(workspace)) return steered
            const before = yield* workspace.value.mission(targetSessionID)
            const revised = yield* workspace.value.revise({
              sessionID: targetSessionID,
              projectID,
              actor: "user",
              amendment: request.amendment,
              objective: request.objective ?? steered.decision.objective,
              mode: steered.decision.mode,
              ...(request.extraChecks ? { add: request.extraChecks } : {}),
              assumptions: steered.decision.assumptions
                .filter((item) => item.status !== "falsified")
                .map((item) => item.statement),
            })
            // An unchanged contract writes no revision, so it invalidated nothing.
            const impact = revised.mission && revised.revision !== before?.revision ? revised.mission.impact : undefined
            const reported = {
              ...steered,
              impact: {
                ...steered.impact,
                affectedTasks: [...(impact?.tasks ?? [])],
                invalidatedArtifacts: [...(impact?.artifacts ?? [])],
              },
            }
            ContextIntelligence.recordSteerImpact(targetSessionID, steered.revision, reported.impact)
            return reported
          })
          // Propagate real artifact invalidation / regeneration in SQLite when live steering affects artifacts.
          if (Option.isNone(workspace) && result.ok && result.impact.invalidatedArtifacts.length > 0) {
            yield* Effect.forEach(
              result.impact.invalidatedArtifacts,
              (rawID) => {
                const decoded = decodeArtifactID(rawID)
                if (Option.isNone(decoded)) return Effect.void
                return registry
                  .requestRegeneration(decoded.value, {
                    caller,
                    reason: `Contract steered (rev ${result.revision}): ${request.amendment}`,
                  })
                  .pipe(Effect.ignore)
              },
              { discard: true },
            )
          }

          if (result.ok && Option.isSome(bus)) {
            const now = Date.now()
            yield* bus.value
              .publish(Orchestration.LiveEvent.ExecutiveContractRevised, {
                sessionID: targetSessionID,
                ...(request.runID ? { runID: request.runID } : {}),
                revision: result.revision,
                amendment: request.amendment,
                mode: result.decision.mode,
                affectedTasks: [...result.impact.affectedTasks],
                invalidatedArtifacts: [...result.impact.invalidatedArtifacts],
                at: now,
              })
              .pipe(Effect.ignore)
            if (request.modeOverride) {
              yield* bus.value
                .publish(Orchestration.LiveEvent.ExecutiveDecided, {
                  sessionID: targetSessionID,
                  ...(request.runID ? { runID: request.runID } : {}),
                  decisionID: result.decision.id,
                  mode: result.decision.mode,
                  revision: result.revision,
                  objective: result.decision.objective,
                  reason: `Live steering: ${request.amendment}`,
                  at: now,
                })
                .pipe(Effect.ignore)
            }
          }
          return result
        }),
      context: (query) =>
        Effect.sync(() => {
          const state =
            (query?.sessionID ? ContextIntelligence.getSessionState(query.sessionID, projectID) : undefined) ??
            ContextIntelligence.latestSessionState(projectID)
          return state?.diagnostics
        }),
      memory: (query) =>
        Effect.gen(function* () {
          const searchText = query?.query?.trim() ?? ""
          const limit = query?.limit ?? 50
          const items: Array<Orchestration.RetrievedKnowledgeItem> = []
          const conflicts: Array<Orchestration.MemoryConflict> = []

          if (Option.isSome(memoryStore)) {
            const res = yield* memoryStore.value
              .search({
                query: searchText,
                projectID,
                ...(query?.sessionID ? { sessionID: SessionID.make(query.sessionID) } : {}),
                ...(query?.category ? { category: query.category } : {}),
                ...(query?.scope ? { scope: query.scope } : {}),
                limit,
                maxTokens: 12_000,
                minScore: searchText.length > 0 ? 0.25 : 0,
              })
              .pipe(Effect.orElseSucceed(() => ({ items: [], excluded: [], conflicts: [], totalScanned: 0 })))
            items.push(...res.items)
            conflicts.push(...res.conflicts)
          }

          if (!query?.category || query.category === "failure") {
            const rawLessons = yield* ledger.recentLessons(100).pipe(Effect.orElseSucceed(() => []))
            // Another project's failures are not this project's memory.
            const own = yield* ownRuns([...new Set(rawLessons.map((row) => row.run_id))])
            const normalized: ReadonlyArray<OrchestrationLessons.Lesson> = rawLessons.filter((row) => own.has(row.run_id)).map((row) => ({
              id: row.id,
              nodeID: row.node_id,
              paths: row.paths,
              text: row.text,
              at: row.time_updated,
            }))
            const ranked = OrchestrationLessons.rank(normalized, {
              ...(searchText ? { query: searchText } : {}),
              limit: 20,
              minScore: searchText.length > 0 ? 0.2 : 0,
            })
            ranked.selected.forEach((entry) => {
              const cost = Math.max(1, Token.estimate(entry.lesson.text))
              items.push({
                id: entry.lesson.id,
                handle: entry.handle,
                category: "failure",
                source: "lessons",
                scope: `node:${entry.lesson.nodeID}`,
                title: `Lesson (${entry.lesson.nodeID})`,
                summary: entry.lesson.text.slice(0, 320),
                score: entry.score,
                tokenCost: cost,
                relevancePerToken: Number(((entry.score / Math.max(8, cost)) * 100).toFixed(4)),
                verified: true,
                provenance: `orchestration_lesson (${entry.lesson.nodeID})`,
                observedAt: entry.lesson.at,
                reason: entry.reason,
              })
            })
          }

          if (!query?.category || query.category === "shared") {
            const bb = yield* blackboard
              .listProject({
                projectID,
                ...(searchText ? { query: searchText } : {}),
                limit: 20,
              })
              .pipe(Effect.orElseSucceed(() => undefined))
            bb?.items.forEach((entry) => {
              const cost = Math.max(1, Token.estimate(entry.summary))
              items.push({
                id: entry.id,
                handle: entry.handle,
                category: "shared",
                source: "blackboard",
                scope: entry.scope,
                title: `${entry.kind}: ${entry.key}`,
                summary: entry.summary.slice(0, 320),
                score: entry.verified ? 1 : entry.confidence,
                tokenCost: cost,
                relevancePerToken: Number(
                  (((entry.verified ? 1 : entry.confidence) / Math.max(8, cost)) * 100).toFixed(4),
                ),
                verified: entry.verified,
                provenance: `blackboard (${entry.authorNodeID}, rev ${entry.revision})`,
                observedAt: entry.observedAt,
                reason: entry.verified ? "verified fact" : `blackboard ${entry.kind}`,
              })
            })
          }

          const ordered = items.toSorted((a, b) => b.score - a.score || b.observedAt - a.observedAt).slice(0, limit)
          return {
            items: ordered,
            conflicts,
            total: ordered.length,
          }
        }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    OrchestrationLedger.node,
    Database.node,
    OrchestrationData.node,
    Blackboard.node,
    ArtifactRegistry.node,
    Location.node,
    MemoryStore.node,
    Bus.node,
    CapabilityRegistry.node,
    ExecutiveKernel.node,
    OrchestrationRun.stateNode,
  ],
})
