export * as ExecutiveKernel from "./kernel.js"

import { createHash } from "node:crypto"
import path from "node:path"
import { and, asc, eq, gte, inArray, lte, or } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Result, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Orchestration } from "@opencode/schema/orchestration"
import type { SessionID } from "@opencode/schema/session-id"
import { Database } from "../database/database.js"
import { Permission } from "../permission.js"
import { OrchestrationBridge } from "./bridge.js"
import { OrchestrationGuard } from "./guard.js"
import { ScopeOverlap } from "./scope-overlap.js"
import { OperationLedgerTable, TaskStateMachineTable } from "./sql.js"

export const DEFAULT_MAX_RETRIES = 3

const DEFAULT_DISPOSABLE: ReadonlyArray<string> = ["scratch", "evaluations", ".tmp"]

const NON_TERMINAL_STATES: ReadonlyArray<Orchestration.TaskState> = [
  "queued",
  "allocated",
  "executing",
  "verifying",
  "recovery_replanning",
]

const LEASED_STATES: ReadonlyArray<Orchestration.TaskState> = ["allocated", "executing", "verifying"]

const TERMINAL_OP_STATUSES: ReadonlySet<Orchestration.OperationStatus> = new Set([
  "succeeded",
  "reconciled",
  "rolled_back",
])

export class ValidationError extends Schema.TaggedError<ValidationError>()("ExecutiveKernel.ValidationError", {
  message: Schema.String,
  reasons: Schema.Array(Schema.String),
}) {}

export class TaskNotFoundError extends Schema.TaggedError<TaskNotFoundError>()("ExecutiveKernel.TaskNotFoundError", {
  taskID: Schema.String,
  message: Schema.String,
}) {}

export class IllegalTransitionError extends Schema.TaggedError<IllegalTransitionError>()(
  "ExecutiveKernel.IllegalTransitionError",
  {
    taskID: Schema.String,
    fromState: Schema.String,
    toState: Schema.String,
    message: Schema.String,
  },
) {}

export class ConcurrencyConflictError extends Schema.TaggedError<ConcurrencyConflictError>()(
  "ExecutiveKernel.ConcurrencyConflictError",
  {
    taskID: Schema.String,
    message: Schema.String,
  },
) {}

export class IdempotencyConflictError extends Schema.TaggedError<IdempotencyConflictError>()(
  "ExecutiveKernel.IdempotencyConflictError",
  {
    idempotencyKey: Schema.String,
    message: Schema.String,
  },
) {}

export class CircuitBreakerError extends Schema.TaggedError<CircuitBreakerError>()(
  "ExecutiveKernel.CircuitBreakerError",
  {
    taskID: Schema.String,
    attempts: Schema.Int,
    message: Schema.String,
  },
) {}

export type KernelError =
  | ValidationError
  | TaskNotFoundError
  | IllegalTransitionError
  | ConcurrencyConflictError
  | IdempotencyConflictError
  | CircuitBreakerError

export interface ContractCheckResult {
  readonly valid: boolean
  readonly reasons: ReadonlyArray<string>
}

export interface PlanTask {
  readonly taskID: Orchestration.TaskID
  /** What the planner calls this task; messages use it. */
  readonly name?: string
  readonly contract: Orchestration.Contract
  readonly dependencies: ReadonlyArray<Orchestration.TaskID>
}

export interface PlanValidationError {
  readonly kind: "invalid_contract" | "unknown_dependency" | "cycle" | "write_scope_conflict" | "emergency"
  readonly message: string
  readonly taskIDs: ReadonlyArray<Orchestration.TaskID>
}

export interface PlanValidationResult {
  readonly valid: boolean
  readonly errors: ReadonlyArray<PlanValidationError>
  readonly order: ReadonlyArray<Orchestration.TaskID>
}

export interface PermissionCheckResult {
  readonly allowed: boolean
  readonly effect: "allow" | "ask" | "deny"
  readonly reason: string
}

export interface CapabilityCheckInput {
  readonly required: ReadonlyArray<string>
  readonly available: ReadonlyArray<string>
  readonly fallbacks?: Readonly<Record<string, string>>
}

export interface CapabilityCheckResult {
  readonly ok: boolean
  readonly missing: ReadonlyArray<string>
  readonly resolvedFallbacks: Readonly<Record<string, string>>
}

export interface TaskRecord {
  readonly taskID: Orchestration.TaskID
  readonly runID: Orchestration.RunID
  readonly nodeID: Orchestration.NodeID
  readonly sessionID?: SessionID
  readonly state: Orchestration.TaskState
  readonly mode: Orchestration.ExecutiveMode
  readonly revision: number
  readonly attempt: number
  readonly contractVersion: number
  readonly contract: Orchestration.Contract
  readonly idempotencyKey: Orchestration.IdempotencyKey
  readonly assignedAgentID?: string
  readonly fencingToken: number
  readonly leaseExpiresAt?: number
  readonly writeScope: ReadonlyArray<string>
  readonly dependencies: ReadonlyArray<Orchestration.TaskID>
  readonly checkpoint?: unknown
  readonly evidenceIDs: ReadonlyArray<Orchestration.VerificationEvidenceID>
  readonly history: ReadonlyArray<Orchestration.TaskStateTransition>
  readonly timeCreated: number
  readonly timeUpdated: number
}

/** The task a node's session works on: one each, so either id gives the other. */
export const taskOf = (sessionID: SessionID) => Orchestration.TaskID.make(`tsk_${sessionID}`)

export interface EnqueueTaskInput {
  readonly taskID?: Orchestration.TaskID
  readonly runID: Orchestration.RunID
  readonly nodeID: Orchestration.NodeID
  readonly mode: Orchestration.ExecutiveMode
  readonly contract: Orchestration.Contract
  readonly dependencies: ReadonlyArray<Orchestration.TaskID>
  readonly idempotencyKey: Orchestration.IdempotencyKey
  readonly reason?: string
}

export interface AllocateTaskInput {
  readonly taskID: Orchestration.TaskID
  readonly agentID: string
  readonly sessionID: SessionID
  readonly leaseMs: number
  readonly idempotencyKey: Orchestration.IdempotencyKey
  readonly isolation?: Orchestration.IsolationMetadata
  readonly maxRetries?: number
  readonly now?: number
}

export interface TransitionTaskInput {
  readonly taskID: Orchestration.TaskID
  readonly toState: Orchestration.TaskState
  readonly expectedRevision: number
  readonly fencingToken?: number
  readonly contractVersion?: number
  readonly reason: string
  readonly idempotencyKey: Orchestration.IdempotencyKey
  readonly evidenceIDs?: ReadonlyArray<Orchestration.VerificationEvidenceID>
  readonly checkpoint?: unknown
  readonly recovery?: Orchestration.RecoveryMetadata
  readonly maxRetries?: number
  readonly now?: number
}

export interface ReviseTaskContractInput {
  readonly taskID: Orchestration.TaskID
  readonly contract: Orchestration.Contract
  readonly reason: string
  readonly invalidateDependents?: boolean
}

export interface CancelTaskInput {
  readonly taskID: Orchestration.TaskID
  readonly reason: string
  readonly idempotencyKey: Orchestration.IdempotencyKey
}

export interface BeginOperationInput {
  readonly operationID?: Orchestration.OperationID
  readonly runID: Orchestration.RunID
  readonly taskID?: Orchestration.TaskID
  readonly nodeID?: Orchestration.NodeID
  readonly commandType: Orchestration.OperationCommandType
  readonly idempotencyKey: Orchestration.IdempotencyKey
  readonly actor: string
  readonly payload: unknown
  /** The operation can be undone, so recovery may compensate it after a failure; anything else is never compensated. */
  readonly reversible?: boolean
  readonly maxAttempts?: number
  readonly causationID?: string
  readonly now?: number
}

export interface OperationReconcileProbe {
  readonly existsExternally: boolean
  readonly externalRef?: string
  readonly summary?: string
}

export interface RecoveryReport {
  readonly tasks: ReadonlyArray<TaskRecord>
  readonly expiredLeaseTaskIDs: ReadonlyArray<Orchestration.TaskID>
  readonly pendingOperations: ReadonlyArray<Orchestration.OperationLedgerEntry>
}

// ---------------------------------------------------------------------------
// Pure Deterministic Validators (zero side effects, zero LLM calls)
// ---------------------------------------------------------------------------

function normalizeScopeGlob(glob: string): string {
  return glob.replaceAll("\\", "/").trim()
}

function validateScopeGlob(glob: string, disposableRoots: ReadonlyArray<string>): string | undefined {
  const normalized = normalizeScopeGlob(glob)
  if (normalized.length === 0) return "Write scope contains an empty glob"
  if (path.posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized)) {
    return `Write scope "${glob}" must be repository-relative, not an absolute path`
  }
  const segments = normalized.split("/").filter((segment) => segment.length > 0 && segment !== ".")
  if (segments.includes("..")) {
    return `Write scope "${glob}" must not traverse outside the workspace using ".."`
  }
  const loweredDisposable = new Set(disposableRoots.map((root) => root.toLowerCase()))
  if (
    OrchestrationGuard.isEphemeralGlob(normalized, disposableRoots) ||
    segments.some((segment) => loweredDisposable.has(segment.toLowerCase()))
  ) {
    return `Write scope "${glob}" targets a disposable directory`
  }
  return undefined
}

/** Validates a proposed OrchestrationContract before any tokens or side effects are spent. */
export function validateContract(
  contract: Orchestration.Contract,
  disposableRoots: ReadonlyArray<string> = DEFAULT_DISPOSABLE,
): ContractCheckResult {
  const reasons: Array<string> = []
  const decoded = Orchestration.decodeValidated(Orchestration.Contract, contract)
  if (Result.isFailure(decoded)) {
    reasons.push(decoded.failure.message)
  }
  if (contract.goal.trim().length === 0) reasons.push("Contract goal must not be empty")
  if (contract.mission.trim().length === 0) reasons.push("Contract mission must not be empty")
  if (contract.acceptance.length === 0) reasons.push("Contract must define at least one acceptance criterion")
  for (const glob of contract.writeScope) {
    const scopeProblem = validateScopeGlob(glob, disposableRoots)
    if (scopeProblem !== undefined) reasons.push(scopeProblem)
  }
  const emergencies = OrchestrationBridge.emergency(`${contract.mission}\n${contract.goal}`)
  if (emergencies.length > 0) {
    reasons.push(`Emergency safety gate triggered (${emergencies.join(", ")})`)
  }
  return { valid: reasons.length === 0, reasons }
}

/** Deterministically validates an entire task DAG: contracts, dependencies, acyclicity, and concurrent write scopes. */
export function validatePlan(input: {
  readonly tasks: ReadonlyArray<PlanTask>
  readonly disposableRoots?: ReadonlyArray<string>
}): PlanValidationResult {
  const errors: Array<PlanValidationError> = []
  const byID = new Map<Orchestration.TaskID, PlanTask>()

  for (const task of input.tasks) {
    if (byID.has(task.taskID)) {
      errors.push({
        kind: "invalid_contract",
        message: `Duplicate taskID in plan: ${task.taskID}`,
        taskIDs: [task.taskID],
      })
      continue
    }
    byID.set(task.taskID, task)
    const check = validateContract(task.contract, input.disposableRoots)
    if (!check.valid) {
      errors.push({
        kind: "invalid_contract",
        message: `Task ${task.name ?? task.taskID}: ${check.reasons.join("; ")}`,
        taskIDs: [task.taskID],
      })
    }
  }

  const uniqueTasks = [...byID.values()]
  for (const task of uniqueTasks) {
    for (const dep of task.dependencies) {
      if (!byID.has(dep)) {
        errors.push({
          kind: "unknown_dependency",
          message: `Task ${task.taskID} depends on unknown task ${dep}`,
          taskIDs: [task.taskID, dep],
        })
      }
    }
  }

  // Kahn's algorithm for deterministic topological order and cycle detection.
  const inDegree = new Map<Orchestration.TaskID, number>()
  const dependents = new Map<Orchestration.TaskID, Array<Orchestration.TaskID>>()
  for (const task of uniqueTasks) {
    inDegree.set(task.taskID, 0)
    dependents.set(task.taskID, [])
  }
  for (const task of uniqueTasks) {
    for (const dep of task.dependencies) {
      if (!byID.has(dep)) continue
      inDegree.set(task.taskID, (inDegree.get(task.taskID) ?? 0) + 1)
      dependents.get(dep)!.push(task.taskID)
    }
  }

  const queue: Array<Orchestration.TaskID> = [...inDegree.entries()]
    .filter(([, deg]) => deg === 0)
    .map(([id]) => id)
  const order: Array<Orchestration.TaskID> = []
  while (queue.length > 0) {
    const current = queue.shift()!
    order.push(current)
    for (const next of dependents.get(current) ?? []) {
      const updated = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, updated)
      if (updated === 0) queue.push(next)
    }
  }

  if (order.length < uniqueTasks.length) {
    const cyclic = uniqueTasks.filter((task) => !order.includes(task.taskID)).map((task) => task.taskID)
    errors.push({
      kind: "cycle",
      message: `Circular dependency detected among tasks: ${cyclic.join(" -> ")}`,
      taskIDs: cyclic,
    })
  }

  // Transitive ancestor sets: two tasks without an ordering relation can execute concurrently.
  const ancestors = new Map<Orchestration.TaskID, Set<Orchestration.TaskID>>()
  for (const id of order) {
    const set = new Set<Orchestration.TaskID>()
    const task = byID.get(id)!
    for (const dep of task.dependencies) {
      if (!byID.has(dep)) continue
      set.add(dep)
      for (const grand of ancestors.get(dep) ?? []) set.add(grand)
    }
    ancestors.set(id, set)
  }

  if (order.length === uniqueTasks.length) {
    for (let i = 0; i < uniqueTasks.length; i++) {
      for (let j = i + 1; j < uniqueTasks.length; j++) {
        const a = uniqueTasks[i]!
        const b = uniqueTasks[j]!
        const ordered = ancestors.get(a.taskID)?.has(b.taskID) || ancestors.get(b.taskID)?.has(a.taskID)
        if (ordered) continue
        const scopeB = b.contract.writeScope.map(normalizeScopeGlob)
        const shared = a.contract.writeScope.map(normalizeScopeGlob).flatMap((sa) => scopeB.filter((sb) => ScopeOverlap.touches(sa, sb)).map((sb) => (sa === sb ? sa : `${sa} and ${sb}`)))
        if (shared.length > 0) {
          errors.push({
            kind: "write_scope_conflict",
            message: `${a.name ?? a.taskID} and ${b.name ?? b.taskID} can run at the same time and write the same files (${shared[0]})`,
            taskIDs: [a.taskID, b.taskID],
          })
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, order }
}

/** Evaluates permission authorization against a Permission.Ruleset before allowing an operation. */
export function validatePermission(
  ruleset: Permission.Ruleset,
  operation: { readonly action: string; readonly resource: string },
): PermissionCheckResult {
  const matched = Permission.evaluate(operation.action, operation.resource, ruleset)
  return {
    allowed: matched.effect === "allow",
    effect: matched.effect,
    reason:
      matched.effect === "allow"
        ? `Allowed by rule ${matched.action}:${matched.resource}`
        : `Blocked (${matched.effect}) by rule ${matched.action}:${matched.resource}`,
  }
}

/** Actions only the harness grants, each through its own path: writes through a write scope, skills through Keel. */
const HARNESS_OWNED: ReadonlyArray<readonly [RegExp, string]> = [
  [/^orchestration_/, "orchestration tools belong to the harness"],
  [/^skill$/, "ask for a skill with kind \"skill\"; Keel gives it to its own specialist"],
  [/^(edit|write|apply_patch)$/, "file writes follow your write scope; ask for a specialist with a write scope inside yours"],
  [/^capability_provision$/, "ask for an app capability with kind \"app\""],
]

/**
 * `§4` mid-task capability request: whether the requester has the authority to ask at all. The rest is decided where the
 * authority lives: a denied tool stays denied (no request lifts a deny), a helper's write scope stays inside the requester's.
 */
export function validateCapabilityRequest(input: {
  readonly template: "worker" | "lead" | "verifier"
  readonly kind: Orchestration.CapabilityRequestKind
  readonly tool?: string
  readonly hops: number
  readonly maxDepth: number
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (input.template === "verifier") return { ok: false, reason: "A verifier judges the work as it is; it does not request capabilities" }
  if (input.template === "lead") return { ok: false, reason: "A lead allocates helpers itself with orchestration_delegate or orchestration_fanout" }
  if (input.kind === "tool") {
    const tool = input.tool?.trim()
    if (!tool) return { ok: false, reason: "Name the tool you need" }
    const owned = HARNESS_OWNED.find((entry) => entry[0].test(tool))
    if (owned) return { ok: false, reason: `${tool} cannot be granted: ${owned[1]}` }
    return { ok: true }
  }
  if ((input.kind === "specialist" || input.kind === "skill" || input.kind === "research") && input.hops + 1 > input.maxDepth)
    return { ok: false, reason: `A helper would be ${input.hops + 1} levels deep, past the run's depth limit (${input.maxDepth})` }
  return { ok: true }
}

/** Validates required tools/skills/runtimes against available capabilities, applying declared compatible fallbacks. */
export function validateCapabilities(input: CapabilityCheckInput): CapabilityCheckResult {
  const available = new Set(input.available)
  const missing: Array<string> = []
  const resolvedFallbacks: Record<string, string> = {}

  for (const requirement of input.required) {
    if (available.has(requirement)) continue
    const fallback = input.fallbacks?.[requirement]
    if (fallback !== undefined && available.has(fallback)) {
      resolvedFallbacks[requirement] = fallback
      continue
    }
    missing.push(requirement)
  }

  return {
    ok: missing.length === 0,
    missing,
    resolvedFallbacks,
  }
}

/** Deterministic SHA-256 hash of a JSON-serializable payload with canonical sorted keys. */
export function hashInput(payload: unknown): string {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex")
}

function canonicalJson(value: unknown): string {
  if (value === undefined || value === null) return "null"
  if (typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`
}

// ---------------------------------------------------------------------------
// Authoritative Effect Service (ACID SQLite FSM + Idempotent Operation Ledger)
// ---------------------------------------------------------------------------

export interface Interface {
  readonly enqueueTask: (input: EnqueueTaskInput) => Effect.Effect<TaskRecord, ValidationError>
  readonly getTask: (taskID: Orchestration.TaskID) => Effect.Effect<TaskRecord | undefined>
  readonly listTasks: (runID: Orchestration.RunID) => Effect.Effect<ReadonlyArray<TaskRecord>>
  readonly allocateTask: (
    input: AllocateTaskInput,
  ) => Effect.Effect<
    TaskRecord,
    TaskNotFoundError | IllegalTransitionError | ConcurrencyConflictError | CircuitBreakerError
  >
  readonly transitionTask: (
    input: TransitionTaskInput,
  ) => Effect.Effect<
    TaskRecord,
    TaskNotFoundError | IllegalTransitionError | ConcurrencyConflictError | CircuitBreakerError | ValidationError
  >
  readonly reviseTaskContract: (
    input: ReviseTaskContractInput,
  ) => Effect.Effect<TaskRecord, TaskNotFoundError | IllegalTransitionError | ConcurrencyConflictError | ValidationError>
  readonly cancelTask: (
    input: CancelTaskInput,
  ) => Effect.Effect<TaskRecord, TaskNotFoundError | IllegalTransitionError | ConcurrencyConflictError>
  readonly beginOperation: (
    input: BeginOperationInput,
  ) => Effect.Effect<{ readonly entry: Orchestration.OperationLedgerEntry; readonly reused: boolean }, IdempotencyConflictError>
  readonly completeOperation: (input: {
    readonly idempotencyKey: Orchestration.IdempotencyKey
    readonly resultRef?: Orchestration.ResourceRef
    readonly externalRef?: string
    readonly resultSummary?: string
    readonly now?: number
  }) => Effect.Effect<Orchestration.OperationLedgerEntry | undefined>
  readonly failOperation: (input: {
    readonly idempotencyKey: Orchestration.IdempotencyKey
    readonly error: Orchestration.OperationError
    readonly recovery?: Orchestration.RecoveryMetadata
    readonly now?: number
  }) => Effect.Effect<Orchestration.OperationLedgerEntry | undefined>
  readonly reconcileOperation: (
    idempotencyKey: Orchestration.IdempotencyKey,
    probe: () => Effect.Effect<OperationReconcileProbe>,
  ) => Effect.Effect<Orchestration.OperationLedgerEntry, ValidationError>
  readonly rollbackOperation: (input: {
    readonly idempotencyKey: Orchestration.IdempotencyKey
    readonly rollbackRef: string
    readonly diagnosis?: string
    readonly now?: number
  }) => Effect.Effect<Orchestration.OperationLedgerEntry | undefined>
  readonly getOperation: (
    idempotencyKey: Orchestration.IdempotencyKey,
  ) => Effect.Effect<Orchestration.OperationLedgerEntry | undefined>
  /** A run's operations (one node's, when given), oldest first: what recovery reconciles before a retry. */
  readonly listOperations: (
    query:
      | { readonly runID: Orchestration.RunID; readonly nodeID?: Orchestration.NodeID }
      /** One command type across runs since a time: what tool reliability is measured on. */
      | { readonly commandType: Orchestration.OperationCommandType; readonly since: number },
  ) => Effect.Effect<ReadonlyArray<Orchestration.OperationLedgerEntry>>
  readonly recoverInterrupted: (options?: {
    readonly runID?: Orchestration.RunID
    readonly now?: number
  }) => Effect.Effect<RecoveryReport>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ExecutiveKernel") {}

type TaskRow = typeof TaskStateMachineTable.$inferSelect
type OpRow = typeof OperationLedgerTable.$inferSelect

function toTaskRecord(row: TaskRow): TaskRecord {
  return {
    taskID: row.id,
    runID: row.run_id,
    nodeID: row.node_id,
    ...(row.session_id ? { sessionID: row.session_id } : {}),
    state: row.state,
    mode: row.mode,
    revision: row.revision,
    attempt: row.attempt,
    contractVersion: row.contract_version,
    contract: row.contract_json,
    idempotencyKey: row.idempotency_key,
    ...(row.assigned_agent_id ? { assignedAgentID: row.assigned_agent_id } : {}),
    fencingToken: row.fencing_token,
    ...(row.lease_expires_at !== null ? { leaseExpiresAt: row.lease_expires_at } : {}),
    writeScope: row.write_scope_json,
    dependencies: row.dependencies_json,
    ...(row.checkpoint_json !== null && row.checkpoint_json !== undefined ? { checkpoint: row.checkpoint_json } : {}),
    evidenceIDs: row.evidence_ids_json,
    history: row.history_json,
    timeCreated: row.time_created,
    timeUpdated: row.time_updated,
  }
}

function toOperationEntry(row: OpRow): Orchestration.OperationLedgerEntry {
  return {
    schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
    operationID: row.operation_id,
    runID: row.run_id,
    ...(row.node_id ? { nodeID: row.node_id } : {}),
    ...(row.task_id ? { taskID: row.task_id } : {}),
    commandType: row.command_type,
    idempotencyKey: row.idempotency_key,
    actor: row.actor,
    status: row.status,
    ...(row.reversible ? { reversible: true } : {}),
    attempt: row.attempt,
    ...(row.max_attempts !== null ? { maxAttempts: row.max_attempts } : {}),
    revision: row.revision,
    payload: row.payload_json as never,
    ...(row.result_ref ? { resultRef: row.result_ref } : {}),
    ...(row.result_summary !== null ? { resultSummary: row.result_summary } : {}),
    ...(row.error_json ? { error: row.error_json } : {}),
    ...(row.recovery_json ? { recovery: row.recovery_json } : {}),
    ...(row.causation_id ? { correlation: { runID: row.run_id, causationID: row.causation_id } } : {}),
    ...(row.external_ref ? { metadata: { externalRef: row.external_ref } } : {}),
    timeCreated: row.time_created,
    timeUpdated: row.time_updated,
    ...(row.time_completed !== null ? { timeCompleted: row.time_completed } : {}),
  }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db

    const fetchTask = (taskID: Orchestration.TaskID) =>
      db
        .select()
        .from(TaskStateMachineTable)
        .where(eq(TaskStateMachineTable.id, taskID))
        .limit(1)
        .pipe(
          Effect.map((rows) => (rows[0] ? toTaskRecord(rows[0]) : undefined)),
          Effect.orDie,
        )

    const fetchOperation = (idempotencyKey: Orchestration.IdempotencyKey) =>
      db
        .select()
        .from(OperationLedgerTable)
        .where(eq(OperationLedgerTable.idempotency_key, idempotencyKey))
        .limit(1)
        .pipe(
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        )

    const enqueueTask: Interface["enqueueTask"] = (input) =>
      Effect.gen(function* () {
        const contractCheck = validateContract(input.contract)
        if (!contractCheck.valid) {
          return yield* new ValidationError({
            message: `Invalid contract for task enqueue: ${contractCheck.reasons.join("; ")}`,
            reasons: contractCheck.reasons,
          })
        }
        const now = yield* Clock.currentTimeMillis
        const taskID = input.taskID ?? Orchestration.TaskID.create()
        const initialTransition: Orchestration.TaskStateTransition = {
          schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
          id: Orchestration.TaskTransitionID.create(),
          taskID,
          runID: input.runID,
          nodeID: input.nodeID,
          fromState: null,
          toState: "queued",
          mode: input.mode,
          attempt: 1,
          revision: 1,
          expectedRevision: 0,
          reason: input.reason ?? "Enqueued into durable task state machine",
          idempotencyKey: input.idempotencyKey,
          timestamp: now,
        }
        const checked = Orchestration.decodeValidated(Orchestration.TaskStateTransition, initialTransition)
        if (Result.isFailure(checked)) {
          return yield* new ValidationError({
            message: checked.failure.message,
            reasons: checked.failure.issues.map((issue) => issue.message),
          })
        }
        yield* db
          .insert(TaskStateMachineTable)
          .values({
            id: taskID,
            run_id: input.runID,
            node_id: input.nodeID,
            session_id: null,
            state: "queued",
            mode: input.mode,
            revision: 1,
            attempt: 1,
            contract_version: input.contract.version,
            contract_json: input.contract,
            idempotency_key: input.idempotencyKey,
            assigned_agent_id: null,
            fencing_token: 0,
            lease_expires_at: null,
            write_scope_json: [...input.contract.writeScope],
            dependencies_json: [...input.dependencies],
            checkpoint_json: null,
            evidence_ids_json: [],
            history_json: [checked.success],
            time_created: now,
            time_updated: now,
          })
          .run()
          .pipe(Effect.orDie)
        return (yield* fetchTask(taskID))!
      })

    const allocateTask: Interface["allocateTask"] = (input) =>
      Effect.gen(function* () {
        const now = input.now ?? (yield* Clock.currentTimeMillis)
        const existing = yield* fetchTask(input.taskID)
        if (!existing) {
          return yield* new TaskNotFoundError({ taskID: input.taskID, message: `Unknown task ${input.taskID}` })
        }
        const leaseExpired =
          existing.leaseExpiresAt !== undefined &&
          existing.leaseExpiresAt <= now &&
          LEASED_STATES.includes(existing.state)
        if (existing.state !== "queued" && existing.state !== "recovery_replanning" && !leaseExpired) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Task ${input.taskID} is already in state ${existing.state} (owner: ${existing.assignedAgentID ?? "none"})`,
          })
        }

        const isRetryAllocation = existing.state === "recovery_replanning" || leaseExpired
        const nextAttempt = isRetryAllocation ? existing.attempt + 1 : existing.attempt
        const maxRetries = input.maxRetries ?? DEFAULT_MAX_RETRIES
        if (isRetryAllocation && nextAttempt > maxRetries + 1) {
          return yield* new CircuitBreakerError({
            taskID: input.taskID,
            attempts: nextAttempt,
            message: `Circuit breaker opened for task ${input.taskID} after ${nextAttempt - 1} attempts (limit ${maxRetries})`,
          })
        }

        const nextFencing = existing.fencingToken + 1
        const appended: Array<Orchestration.TaskStateTransition> = []
        if (leaseExpired) {
          const recoveryStep: Orchestration.TaskStateTransition = {
            schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
            id: Orchestration.TaskTransitionID.create(),
            taskID: existing.taskID,
            runID: existing.runID,
            nodeID: existing.nodeID,
            fromState: existing.state,
            toState: "recovery_replanning",
            mode: existing.mode,
            attempt: existing.attempt,
            revision: existing.revision + 1,
            expectedRevision: existing.revision,
            reason: `Lease expired for ${existing.assignedAgentID ?? "previous owner"}; entering recovery`,
            idempotencyKey: Orchestration.IdempotencyKey.make(`${input.idempotencyKey}:lease-recover`),
            recovery: { action: "resume", failureKind: "timeout", retryCount: nextAttempt - 1 },
            timestamp: now,
          }
          const validatedRecovery = Orchestration.decodeValidated(Orchestration.TaskStateTransition, recoveryStep)
          if (Result.isFailure(validatedRecovery)) {
            return yield* new IllegalTransitionError({
              taskID: input.taskID,
              fromState: existing.state,
              toState: "recovery_replanning",
              message: validatedRecovery.failure.message,
            })
          }
          appended.push(validatedRecovery.success)
        }

        const allocRevision = existing.revision + appended.length + 1
        const allocStep: Orchestration.TaskStateTransition = {
          schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
          id: Orchestration.TaskTransitionID.create(),
          taskID: existing.taskID,
          runID: existing.runID,
          nodeID: existing.nodeID,
          fromState: leaseExpired ? "recovery_replanning" : existing.state,
          toState: "allocated",
          mode: existing.mode,
          attempt: nextAttempt,
          revision: allocRevision,
          expectedRevision: allocRevision - 1,
          reason: leaseExpired
            ? `Lease takeover by ${input.agentID} after expired lease`
            : `Allocated to ${input.agentID}`,
          idempotencyKey: input.idempotencyKey,
          ...(input.isolation ? { isolation: input.isolation } : {}),
          timestamp: now,
        }
        const validatedAlloc = Orchestration.decodeValidated(Orchestration.TaskStateTransition, allocStep)
        if (Result.isFailure(validatedAlloc)) {
          return yield* new IllegalTransitionError({
            taskID: input.taskID,
            fromState: leaseExpired ? "recovery_replanning" : existing.state,
            toState: "allocated",
            message: validatedAlloc.failure.message,
          })
        }
        appended.push(validatedAlloc.success)

        const updated = yield* db
          .update(TaskStateMachineTable)
          .set({
            state: "allocated",
            session_id: input.sessionID,
            assigned_agent_id: input.agentID,
            fencing_token: nextFencing,
            lease_expires_at: now + input.leaseMs,
            attempt: nextAttempt,
            revision: allocRevision,
            history_json: [...existing.history, ...appended],
            time_updated: now,
          })
          .where(
            and(
              eq(TaskStateMachineTable.id, input.taskID),
              eq(TaskStateMachineTable.revision, existing.revision),
              eq(TaskStateMachineTable.fencing_token, existing.fencingToken),
              or(
                inArray(TaskStateMachineTable.state, ["queued", "recovery_replanning"]),
                and(inArray(TaskStateMachineTable.state, LEASED_STATES), lte(TaskStateMachineTable.lease_expires_at, now)),
              ),
            ),
          )
          .returning({ id: TaskStateMachineTable.id })
          .pipe(Effect.orDie)

        if (updated.length === 0) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Concurrent allocation won the lease for task ${input.taskID}`,
          })
        }
        return (yield* fetchTask(input.taskID))!
      })

    const transitionTask: Interface["transitionTask"] = (input) =>
      Effect.gen(function* () {
        const now = input.now ?? (yield* Clock.currentTimeMillis)
        const existing = yield* fetchTask(input.taskID)
        if (!existing) {
          return yield* new TaskNotFoundError({ taskID: input.taskID, message: `Unknown task ${input.taskID}` })
        }
        if (input.expectedRevision !== existing.revision) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Stale revision for task ${input.taskID}: expected ${input.expectedRevision}, current ${existing.revision}`,
          })
        }
        const requiresLeaseAuth = input.toState !== "cancelled" && existing.fencingToken > 0
        if (requiresLeaseAuth && input.fencingToken !== existing.fencingToken) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Invalid or missing fencing token for task ${input.taskID}: got ${input.fencingToken ?? "none"}, expected ${existing.fencingToken}`,
          })
        }
        if (
          input.toState !== "cancelled" &&
          input.toState !== "recovery_replanning" &&
          existing.leaseExpiresAt !== undefined &&
          existing.leaseExpiresAt <= now
        ) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Lease expired for task ${input.taskID}; re-allocate before transitioning to ${input.toState}`,
          })
        }
        if (input.contractVersion !== undefined && input.contractVersion !== existing.contractVersion) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Outdated contract version for task ${input.taskID}: got v${input.contractVersion}, current v${existing.contractVersion}`,
          })
        }
        if (!Orchestration.isValidTaskTransition(existing.state, input.toState)) {
          return yield* new IllegalTransitionError({
            taskID: input.taskID,
            fromState: existing.state,
            toState: input.toState,
            message: `Illegal task state transition from ${existing.state} to ${input.toState}`,
          })
        }
        const isRetryStep = existing.state === "recovery_replanning" && input.toState === "executing"
        const nextAttempt = isRetryStep ? existing.attempt + 1 : existing.attempt
        const maxRetries = input.maxRetries ?? DEFAULT_MAX_RETRIES
        if (isRetryStep && nextAttempt > maxRetries + 1) {
          return yield* new CircuitBreakerError({
            taskID: input.taskID,
            attempts: nextAttempt,
            message: `Circuit breaker opened for task ${input.taskID} after ${nextAttempt - 1} attempts (limit ${maxRetries})`,
          })
        }

        const nextRevision = existing.revision + 1
        const mergedEvidence =
          input.evidenceIDs !== undefined
            ? [...new Set([...existing.evidenceIDs, ...input.evidenceIDs])]
            : existing.evidenceIDs

        const candidate: Orchestration.TaskStateTransition = {
          schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
          id: Orchestration.TaskTransitionID.create(),
          taskID: existing.taskID,
          runID: existing.runID,
          nodeID: existing.nodeID,
          fromState: existing.state,
          toState: input.toState,
          mode: existing.mode,
          attempt: nextAttempt,
          revision: nextRevision,
          expectedRevision: existing.revision,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
          ...(input.evidenceIDs ? { evidenceIDs: [...input.evidenceIDs] } : {}),
          ...(input.checkpoint !== undefined ? { checkpoint: input.checkpoint as never } : {}),
          ...(input.recovery ? { recovery: input.recovery } : {}),
          timestamp: now,
        }
        const validated = Orchestration.decodeValidated(Orchestration.TaskStateTransition, candidate)
        if (Result.isFailure(validated)) {
          return yield* new IllegalTransitionError({
            taskID: input.taskID,
            fromState: existing.state,
            toState: input.toState,
            message: validated.failure.message,
          })
        }

        const releaseLease = input.toState === "verified_completion" || input.toState === "cancelled"
        const updated = yield* db
          .update(TaskStateMachineTable)
          .set({
            state: input.toState,
            revision: nextRevision,
            attempt: nextAttempt,
            checkpoint_json: input.checkpoint !== undefined ? input.checkpoint : existing.checkpoint ?? null,
            evidence_ids_json: mergedEvidence,
            lease_expires_at: releaseLease ? null : (existing.leaseExpiresAt ?? null),
            history_json: [...existing.history, validated.success],
            time_updated: now,
          })
          .where(
            and(
              eq(TaskStateMachineTable.id, input.taskID),
              eq(TaskStateMachineTable.revision, existing.revision),
              eq(TaskStateMachineTable.fencing_token, existing.fencingToken),
            ),
          )
          .returning({ id: TaskStateMachineTable.id })
          .pipe(Effect.orDie)

        if (updated.length === 0) {
          return yield* new ConcurrencyConflictError({
            taskID: input.taskID,
            message: `Concurrent update conflicted on task ${input.taskID} revision ${existing.revision}`,
          })
        }
        return (yield* fetchTask(input.taskID))!
      })

    const reviseTaskContract: Interface["reviseTaskContract"] = (input) =>
      Effect.gen(function* () {
        const check = validateContract(input.contract)
        if (!check.valid) {
          return yield* new ValidationError({
            message: `Invalid revised contract: ${check.reasons.join("; ")}`,
            reasons: check.reasons,
          })
        }
        const now = yield* Clock.currentTimeMillis
        return yield* db.transaction((tx) =>
          Effect.gen(function* () {
            const currentRow = (yield* tx
              .select()
              .from(TaskStateMachineTable)
              .where(eq(TaskStateMachineTable.id, input.taskID))
              .limit(1)
              .pipe(Effect.orDie))[0]
            if (!currentRow) {
              return yield* new TaskNotFoundError({ taskID: input.taskID, message: `Unknown task ${input.taskID}` })
            }
            if (currentRow.state === "verified_completion" || currentRow.state === "cancelled") {
              return yield* new IllegalTransitionError({
                taskID: input.taskID,
                fromState: currentRow.state,
                toState: currentRow.state,
                message: `Cannot revise contract of terminal task ${input.taskID} (${currentRow.state})`,
              })
            }
            const nextVersion = Math.max(currentRow.contract_version + 1, input.contract.version)
            const nextContract: Orchestration.Contract = { ...input.contract, version: nextVersion }
            const nextRevision = currentRow.revision + 1

            const updated = yield* tx
              .update(TaskStateMachineTable)
              .set({
                contract_version: nextVersion,
                contract_json: nextContract,
                write_scope_json: [...nextContract.writeScope],
                revision: nextRevision,
                time_updated: now,
              })
              .where(
                and(
                  eq(TaskStateMachineTable.id, input.taskID),
                  eq(TaskStateMachineTable.revision, currentRow.revision),
                ),
              )
              .returning({ id: TaskStateMachineTable.id })
              .pipe(Effect.orDie)

            if (updated.length === 0) {
              return yield* new ConcurrencyConflictError({
                taskID: input.taskID,
                message: `Concurrent update conflicted while revising contract for task ${input.taskID}`,
              })
            }

            if (input.invalidateDependents) {
              const siblings = yield* tx
                .select()
                .from(TaskStateMachineTable)
                .where(eq(TaskStateMachineTable.run_id, currentRow.run_id))
                .pipe(Effect.orDie)

              // Collect transitive dependents in BFS order.
              const affected = new Set<Orchestration.TaskID>()
              const frontier: Array<Orchestration.TaskID> = [currentRow.id]
              while (frontier.length > 0) {
                const parentID = frontier.shift()!
                for (const row of siblings) {
                  if (row.id === currentRow.id || affected.has(row.id)) continue
                  if (!row.dependencies_json.includes(parentID)) continue
                  affected.add(row.id)
                  frontier.push(row.id)
                }
              }

              for (const row of siblings) {
                if (!affected.has(row.id)) continue
                // Never reopen terminal verified_completion or cancelled tasks, nor transition queued tasks.
                if (row.state === "cancelled" || row.state === "verified_completion" || row.state === "queued")
                  continue
                if (row.state === "recovery_replanning") continue
                const depNextRevision = row.revision + 1
                const depTransition: Orchestration.TaskStateTransition = {
                  schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
                  id: Orchestration.TaskTransitionID.create(),
                  taskID: row.id,
                  runID: row.run_id,
                  nodeID: row.node_id,
                  fromState: row.state,
                  toState: "recovery_replanning",
                  mode: row.mode,
                  attempt: row.attempt,
                  revision: depNextRevision,
                  expectedRevision: row.revision,
                  reason: `Upstream dependency ${currentRow.id} contract revised to v${nextVersion}: ${input.reason}`,
                  idempotencyKey: Orchestration.IdempotencyKey.make(
                    `invalidate:${row.id}:upstream:${currentRow.id}:v${nextVersion}`,
                  ),
                  recovery: { action: "replan", retryCount: row.attempt },
                  timestamp: now,
                }
                const depUpdated = yield* tx
                  .update(TaskStateMachineTable)
                  .set({
                    state: "recovery_replanning",
                    revision: depNextRevision,
                    fencing_token: row.fencing_token + 1,
                    lease_expires_at: null,
                    evidence_ids_json: [],
                    history_json: [...row.history_json, depTransition],
                    time_updated: now,
                  })
                  .where(and(eq(TaskStateMachineTable.id, row.id), eq(TaskStateMachineTable.revision, row.revision)))
                  .returning({ id: TaskStateMachineTable.id })
                  .pipe(Effect.orDie)
                if (depUpdated.length === 0) {
                  return yield* new ConcurrencyConflictError({
                    taskID: row.id,
                    message: `Concurrent update conflicted while invalidating dependent task ${row.id}`,
                  })
                }
              }
            }

            const refreshed = (yield* tx
              .select()
              .from(TaskStateMachineTable)
              .where(eq(TaskStateMachineTable.id, input.taskID))
              .limit(1)
              .pipe(Effect.orDie))[0]!
            return toTaskRecord(refreshed)
          }),
        ).pipe(Effect.catchTag("SqlError", (e) => Effect.die(e)))
      })

    const cancelTask: Interface["cancelTask"] = (input) =>
      Effect.gen(function* () {
        const existing = yield* fetchTask(input.taskID)
        if (!existing) {
          return yield* new TaskNotFoundError({ taskID: input.taskID, message: `Unknown task ${input.taskID}` })
        }
        if (existing.state === "cancelled") return existing
        return yield* transitionTask({
          taskID: existing.taskID,
          toState: "cancelled",
          expectedRevision: existing.revision,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
        }).pipe(
          Effect.catchTag("ExecutiveKernel.CircuitBreakerError", (error) =>
            Effect.fail(
              new IllegalTransitionError({
                taskID: existing.taskID,
                fromState: existing.state,
                toState: "cancelled",
                message: error.message,
              }),
            ),
          ),
          Effect.catchTag("ExecutiveKernel.ValidationError", (error) =>
            Effect.fail(
              new IllegalTransitionError({
                taskID: existing.taskID,
                fromState: existing.state,
                toState: "cancelled",
                message: error.message,
              }),
            ),
          ),
        )
      })

    const beginOperation: Interface["beginOperation"] = (input) =>
      Effect.gen(function* () {
        const now = input.now ?? (yield* Clock.currentTimeMillis)
        const digest = hashInput({
          runID: input.runID,
          taskID: input.taskID ?? null,
          nodeID: input.nodeID ?? null,
          commandType: input.commandType,
          payload: input.payload,
        })
        const matchesInput = (row: OpRow) =>
          row.input_hash === digest &&
          row.run_id === input.runID &&
          row.command_type === input.commandType &&
          row.task_id === (input.taskID ?? null)

        const existing = yield* fetchOperation(input.idempotencyKey)
        if (existing) {
          if (!matchesInput(existing)) {
            return yield* new IdempotencyConflictError({
              idempotencyKey: input.idempotencyKey,
              message: `Idempotency key "${input.idempotencyKey}" already recorded for a different run, command, task, or payload`,
            })
          }
          return { entry: toOperationEntry(existing), reused: true }
        }
        const operationID = input.operationID ?? Orchestration.OperationID.create()
        yield* db
          .insert(OperationLedgerTable)
          .values({
            operation_id: operationID,
            run_id: input.runID,
            task_id: input.taskID ?? null,
            node_id: input.nodeID ?? null,
            command_type: input.commandType,
            idempotency_key: input.idempotencyKey,
            input_hash: digest,
            actor: input.actor,
            status: "running",
            reversible: input.reversible ?? null,
            attempt: 1,
            max_attempts: input.maxAttempts ?? null,
            revision: 1,
            payload_json: input.payload,
            result_ref: null,
            external_ref: null,
            result_summary: null,
            error_json: null,
            recovery_json: null,
            causation_id: input.causationID ?? null,
            time_created: now,
            time_updated: now,
            time_completed: null,
          })
          .onConflictDoNothing({ target: OperationLedgerTable.idempotency_key })
          .run()
          .pipe(Effect.orDie)

        const stored = (yield* fetchOperation(input.idempotencyKey))!
        if (!matchesInput(stored)) {
          return yield* new IdempotencyConflictError({
            idempotencyKey: input.idempotencyKey,
            message: `Idempotency key "${input.idempotencyKey}" conflicted on concurrent insert`,
          })
        }
        return { entry: toOperationEntry(stored), reused: stored.operation_id !== operationID }
      })

    const completeOperation: Interface["completeOperation"] = (input) =>
      Effect.gen(function* () {
        const existing = yield* fetchOperation(input.idempotencyKey)
        if (!existing) return undefined
        if (TERMINAL_OP_STATUSES.has(existing.status)) return toOperationEntry(existing)
        const now = input.now ?? (yield* Clock.currentTimeMillis)
        yield* db
          .update(OperationLedgerTable)
          .set({
            status: "succeeded",
            result_ref: input.resultRef ?? existing.result_ref,
            external_ref: input.externalRef ?? existing.external_ref,
            result_summary: input.resultSummary ?? existing.result_summary,
            revision: existing.revision + 1,
            time_updated: now,
            time_completed: now,
          })
          .where(
            and(
              eq(OperationLedgerTable.idempotency_key, input.idempotencyKey),
              eq(OperationLedgerTable.revision, existing.revision),
            ),
          )
          .run()
          .pipe(Effect.orDie)
        const updated = yield* fetchOperation(input.idempotencyKey)
        return updated ? toOperationEntry(updated) : undefined
      })

    const failOperation: Interface["failOperation"] = (input) =>
      Effect.gen(function* () {
        const existing = yield* fetchOperation(input.idempotencyKey)
        if (!existing) return undefined
        if (TERMINAL_OP_STATUSES.has(existing.status)) return toOperationEntry(existing)
        const now = input.now ?? (yield* Clock.currentTimeMillis)
        yield* db
          .update(OperationLedgerTable)
          .set({
            status: "failed",
            error_json: input.error,
            recovery_json: input.recovery ?? existing.recovery_json,
            revision: existing.revision + 1,
            time_updated: now,
            time_completed: now,
          })
          .where(
            and(
              eq(OperationLedgerTable.idempotency_key, input.idempotencyKey),
              eq(OperationLedgerTable.revision, existing.revision),
            ),
          )
          .run()
          .pipe(Effect.orDie)
        const updated = yield* fetchOperation(input.idempotencyKey)
        return updated ? toOperationEntry(updated) : undefined
      })

    const reconcileOperation: Interface["reconcileOperation"] = (idempotencyKey, probe) =>
      Effect.gen(function* () {
        const existing = yield* fetchOperation(idempotencyKey)
        if (!existing) {
          return yield* new ValidationError({
            message: `Unknown operation idempotency key: ${idempotencyKey}`,
            reasons: ["Operation not found"],
          })
        }
        if (TERMINAL_OP_STATUSES.has(existing.status)) return toOperationEntry(existing)
        const now = yield* Clock.currentTimeMillis
        const outcome = yield* probe()
        const recovery: Orchestration.RecoveryMetadata = {
          action: "reconcile",
          failureKind: "process_restart",
          retryCount: existing.attempt,
          reconciled: outcome.existsExternally,
          ...(outcome.summary ? { diagnosis: outcome.summary } : {}),
        }
        yield* db
          .update(OperationLedgerTable)
          .set({
            status: outcome.existsExternally ? "reconciled" : "pending",
            external_ref: outcome.externalRef ?? existing.external_ref,
            result_summary: outcome.summary ?? existing.result_summary,
            recovery_json: recovery,
            revision: existing.revision + 1,
            time_updated: now,
            time_completed: outcome.existsExternally ? now : null,
          })
          .where(
            and(
              eq(OperationLedgerTable.idempotency_key, idempotencyKey),
              eq(OperationLedgerTable.revision, existing.revision),
            ),
          )
          .run()
          .pipe(Effect.orDie)
        return toOperationEntry((yield* fetchOperation(idempotencyKey))!)
      })

    const rollbackOperation: Interface["rollbackOperation"] = (input) =>
      Effect.gen(function* () {
        const existing = yield* fetchOperation(input.idempotencyKey)
        if (!existing) return undefined
        if (existing.status === "rolled_back") return toOperationEntry(existing)
        const now = input.now ?? (yield* Clock.currentTimeMillis)
        const recovery: Orchestration.RecoveryMetadata = {
          action: "rollback",
          retryCount: existing.attempt,
          rollbackRef: input.rollbackRef,
          ...(input.diagnosis ? { diagnosis: input.diagnosis } : {}),
        }
        yield* db
          .update(OperationLedgerTable)
          .set({
            status: "rolled_back",
            recovery_json: recovery,
            revision: existing.revision + 1,
            time_updated: now,
            time_completed: now,
          })
          .where(
            and(
              eq(OperationLedgerTable.idempotency_key, input.idempotencyKey),
              eq(OperationLedgerTable.revision, existing.revision),
            ),
          )
          .run()
          .pipe(Effect.orDie)
        const updated = yield* fetchOperation(input.idempotencyKey)
        return updated ? toOperationEntry(updated) : undefined
      })

    const recoverInterrupted: Interface["recoverInterrupted"] = (options) =>
      Effect.gen(function* () {
        const now = options?.now ?? (yield* Clock.currentTimeMillis)
        const taskFilter = options?.runID
          ? and(
              eq(TaskStateMachineTable.run_id, options.runID),
              inArray(TaskStateMachineTable.state, NON_TERMINAL_STATES),
            )
          : inArray(TaskStateMachineTable.state, NON_TERMINAL_STATES)

        const taskRows = yield* db
          .select()
          .from(TaskStateMachineTable)
          .where(taskFilter)
          .orderBy(asc(TaskStateMachineTable.time_created))
          .pipe(Effect.orDie)

        const tasks = taskRows.map(toTaskRecord)
        const expiredLeaseTaskIDs = tasks
          .filter((task) => task.leaseExpiresAt !== undefined && task.leaseExpiresAt <= now)
          .map((task) => task.taskID)

        const opFilter = options?.runID
          ? and(
              eq(OperationLedgerTable.run_id, options.runID),
              inArray(OperationLedgerTable.status, ["pending", "running"]),
            )
          : inArray(OperationLedgerTable.status, ["pending", "running"])

        const opRows = yield* db
          .select()
          .from(OperationLedgerTable)
          .where(opFilter)
          .orderBy(asc(OperationLedgerTable.time_created))
          .pipe(Effect.orDie)

        return {
          tasks,
          expiredLeaseTaskIDs,
          pendingOperations: opRows.map(toOperationEntry),
        }
      })

    return Service.of({
      enqueueTask,
      getTask: fetchTask,
      listTasks: (runID) =>
        db
          .select()
          .from(TaskStateMachineTable)
          .where(eq(TaskStateMachineTable.run_id, runID))
          .orderBy(asc(TaskStateMachineTable.time_created))
          .pipe(
            Effect.map((rows) => rows.map(toTaskRecord)),
            Effect.orDie,
          ),
      allocateTask,
      transitionTask,
      reviseTaskContract,
      cancelTask,
      beginOperation,
      completeOperation,
      failOperation,
      reconcileOperation,
      rollbackOperation,
      getOperation: (key) => fetchOperation(key).pipe(Effect.map((row) => (row ? toOperationEntry(row) : undefined))),
      listOperations: (query) =>
        db
          .select()
          .from(OperationLedgerTable)
          .where(
            "commandType" in query
              ? and(eq(OperationLedgerTable.command_type, query.commandType), gte(OperationLedgerTable.time_created, query.since))
              : query.nodeID
                ? and(eq(OperationLedgerTable.run_id, query.runID), eq(OperationLedgerTable.node_id, query.nodeID))
                : eq(OperationLedgerTable.run_id, query.runID),
          )
          .orderBy(asc(OperationLedgerTable.time_created))
          .pipe(
            Effect.map((rows) => rows.map(toOperationEntry)),
            Effect.orDie,
          ),
      recoverInterrupted,
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node] })
