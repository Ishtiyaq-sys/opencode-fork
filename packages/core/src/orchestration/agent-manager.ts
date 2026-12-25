export * as AgentManager from "./agent-manager.js"

import os from "os"
import { Cause, Context, Deferred, Effect, Exit, Fiber, Queue } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import { ModelRetry } from "../model-retry.js"
import type { ExecutiveKernel } from "./kernel.js"

/**
 * `2.0B`: execution management inside the orchestration spine. It decides how much independent verification a node's
 * work needs and runs ready DAG tasks as capacity frees up. It holds no state of its own and is no execution authority:
 * the Kernel, the ledger and `OrchestrationRun` keep owning contracts, permissions, records and acceptance.
 */

export type Risk = "low" | "moderate" | "high" | "critical"
/** An independent verifier's focus. A node gets one verifier per lens its facts justify; there is no fixed count. */
export type Lens = "acceptance" | "consistency" | "security" | "claims"

export interface RiskFacts {
  readonly template: "worker" | "lead"
  /** Harness-run checks, all of which passed before verification is planned. */
  readonly checks: number
  /** Acceptance criteria the caller stated explicitly (beyond the node's defaults). */
  readonly acceptance: number
  readonly writeScope: ReadonlyArray<string>
  /** Files the harness measured the worker changing; undefined when it could not measure (no git tree, or a lead). */
  readonly changed?: ReadonlyArray<string>
  /** The worker ended with its done tool rather than running out of steps. */
  readonly finished: boolean
  readonly license: boolean
  readonly physical: boolean
  /** Child results a lead's work combines (delegations and fan-out tasks). Undefined for a worker. */
  readonly children?: number
  /** A report the worker changed rests on citations (3.1). */
  readonly cited?: boolean
}

const SENSITIVE = /(^|\/)(auth|security|secrets?|credentials?|crypto|permissions?|payments?|billing|migrations?)(\/|\.|$)/i
const KINDS: ReadonlyArray<readonly [string, RegExp]> = [
  ["document", /\.(pdf|docx?|odt|typ|tex)$/i],
  ["sheet", /\.(xlsx?|ods|csv)$/i],
  ["slides", /\.(pptx?|odp|key)$/i],
  ["media", /\.(png|jpe?g|svg|gif|webp|mp4|webm|mov|mp3|wav)$/i],
  ["cad", /\.(scad|stl|step|stp|dxf)$/i],
]

const sensitive = (scope: ReadonlyArray<string>) => scope.some((glob) => SENSITIVE.test(glob))
/** Two or more kinds of deliverable (a report and a spreadsheet, say) must agree with each other. */
const multiArtifact = (scope: ReadonlyArray<string>) =>
  new Set(scope.flatMap((glob) => KINDS.filter(([, test]) => test.test(glob)).map(([kind]) => kind))).size >= 2
/** Outputs that must agree with each other: a lead combining two or more child results, or two kinds of deliverable. */
const combines = (facts: RiskFacts) => (facts.template === "lead" && (facts.children ?? 0) >= 2) || multiArtifact(facts.writeScope)

export const assessRisk = (facts: RiskFacts): Risk => {
  if (sensitive([...facts.writeScope, ...(facts.changed ?? [])])) return "critical"
  // Licensed and physical work already waits on a human sign-off or LOTO gate (`bridge.ts`): that is its release authorization.
  if (facts.license || facts.physical || combines(facts)) return "high"
  // A lead that delegated at most one child has nothing to reconcile: one independent reader judges its acceptance.
  if (facts.template === "lead") return "moderate"
  // Passing harness checks are the evidence for a small fix the worker finished and the harness saw change; anything else
  // (nothing measured, nothing changed, criteria the checks may not cover) needs an independent reader.
  if (facts.checks === 0 || facts.acceptance > 0 || !facts.finished || !facts.changed || facts.changed.length === 0) return "moderate"
  return "low"
}

export const verificationPlan = (risk: Risk, facts: RiskFacts): ReadonlyArray<Lens> => {
  // Whether a source supports a claim needs a reader, however small the change (3.1).
  if (risk === "low") return facts.cited ? ["claims"] : []
  return [
    "acceptance" as const,
    ...(combines(facts) ? ["consistency" as const] : []),
    ...(risk === "critical" ? ["security" as const] : []),
    ...(facts.cited ? ["claims" as const] : []),
  ]
}

const FOCUS: Record<Lens, string> = {
  acceptance: "Verification focus: acceptance. Judge whether the work meets every acceptance criterion of the contract.",
  consistency:
    "Verification focus: consistency. Judge whether the outputs agree with each other (figures, names and claims that appear in more than one artifact or child result) and with the harness record.",
  security:
    "Verification focus: security. Judge only safety: leaked secrets, weakened permissions or checks, unsafe input handling, and anything the contract forbids. Report a defect only when you can point to it.",
  claims:
    "Verification focus: claims. For each statement that cites a source, open the source and judge whether it says what the statement says. Fail a statement its source contradicts or does not contain, quoting both. A source you cannot open is unchecked, not wrong: name it and do not fail the work for it.",
}

/** The line put in front of a lens's verifier, as a harness record entry. */
export const focus = (lens: Lens) => FOCUS[lens]

/**
 * One verdict from several. Not a vote: a defect one lens can show fails the work. When lenses disagree the failing
 * findings stand, and the disagreement is named so the retry reproduces them before changing anything.
 */
export const combine = (results: ReadonlyArray<{ readonly lens: Lens; readonly verdict: Orchestration.Verdict }>): Orchestration.Verdict => {
  if (results.length === 0) return { pass: false, findings: ["No verification ran"] }
  if (results.length === 1) return results[0]!.verdict
  const failed = results.filter((item) => !item.verdict.pass)
  if (failed.length === 0) return { pass: true, findings: results.flatMap((item) => item.verdict.findings.map((line) => `[${item.lens}] ${line}`)) }
  const passed = results.filter((item) => item.verdict.pass).map((item) => item.lens)
  return {
    pass: false,
    findings: [
      ...failed.flatMap((item) => (item.verdict.findings.length > 0 ? item.verdict.findings : ["failed without findings"]).map((line) => `[${item.lens}] ${line}`)),
      ...(passed.length > 0
        ? [`verifiers disagreed (${passed.join(", ")} passed; ${failed.map((item) => item.lens).join(", ")} failed): reproduce each finding before changing the work`]
        : []),
    ],
  }
}

export interface Task {
  readonly id: string
  readonly dependsOn?: ReadonlyArray<string>
}

/**
 * Runs every task once its dependencies in the set have ended, at most `concurrency` at a time, critical path first: of
 * the ready tasks, the one most later tasks wait on starts first. No wave barrier: a dependent starts as soon as its own
 * dependencies end. A dependency outside the set counts as ended (a resumed task). Readiness stays the caller's: `run`
 * decides what an ended dependency's outcome means. A failing task interrupts the rest; interrupting this stops them all.
 */
export const runDag = <T extends Task, E, R>(tasks: ReadonlyArray<T>, run: (task: T) => Effect.Effect<void, E, R>, options: { readonly concurrency: number }) =>
  Effect.gen(function* () {
    const ids = new Set(tasks.map((task) => task.id))
    const deps = new Map(tasks.map((task) => [task.id, (task.dependsOn ?? []).filter((dep) => dep !== task.id ? ids.has(dep) : true)]))
    const dependents = (id: string, seen: Set<string> = new Set()): number => {
      for (const task of tasks) if (!seen.has(task.id) && deps.get(task.id)!.includes(id)) seen.add(task.id), dependents(task.id, seen)
      return seen.size
    }
    const weight = new Map(tasks.map((task) => [task.id, dependents(task.id)]))
    // A cycle would leave its tasks waiting forever: refuse it (callers validate first, so this is a defect).
    const order = new Set<string>()
    while (order.size < tasks.length) {
      const next = tasks.filter((task) => !order.has(task.id) && deps.get(task.id)!.every((dep) => order.has(dep)))
      if (next.length === 0) return yield* Effect.die(new Error(`Task dependencies form a cycle: ${tasks.filter((task) => !order.has(task.id)).map((task) => task.id).join(", ")}`))
      next.forEach((task) => order.add(task.id))
    }

    const limit = Math.max(1, options.concurrency)
    const ended = new Set<string>()
    const started = new Set<string>()
    const fibers = new Map<string, Fiber.Fiber<void>>()
    const completions = yield* Queue.unbounded<readonly [string, Exit.Exit<void, E>]>()
    while (ended.size < tasks.length) {
      const ready = tasks
        .filter((task) => !started.has(task.id) && deps.get(task.id)!.every((dep) => ended.has(dep)))
        .sort((a, b) => weight.get(b.id)! - weight.get(a.id)!)
      for (const task of ready.slice(0, limit - fibers.size)) {
        started.add(task.id)
        fibers.set(task.id, yield* run(task).pipe(Effect.exit, Effect.flatMap((exit) => Queue.offer(completions, [task.id, exit] as const)), Effect.asVoid, Effect.forkChild))
      }
      const [id, exit] = yield* Queue.take(completions)
      fibers.delete(id)
      ended.add(id)
      if (Exit.isFailure(exit)) {
        yield* Fiber.interruptAll([...fibers.values()])
        return yield* Effect.failCause(exit.cause as Cause.Cause<E>)
      }
    }
  })

/** What failed an attempt. A rate limit or an unavailable provider is the provider's state, not the work's. */
export type FailureKind = "work" | "rate_limited" | "unavailable"

const RATE_LIMITED = /\b429\b|rate[ _-]?limit|too many requests|quota|overloaded/i
const UNAVAILABLE = /\b50[234]\b|unavailable|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|network|socket hang up/i

/** Classifies an execution error message from a provider. */
export const failureKind = (message: string): FailureKind =>
  RATE_LIMITED.test(message) ? "rate_limited" : UNAVAILABLE.test(message) ? "unavailable" : "work"

export interface RecoveryFacts {
  /** Attempts already judged at the current model tier, including the one that just failed. */
  readonly attemptsAtTier: number
  /** Attempts the role gets at one tier before recovery needs a reason to go on. */
  readonly baseAttempts: number
  /** The just-failed attempt repeated an earlier blocker, or left the tree where an earlier failed attempt left it. */
  readonly stuck: boolean
  /** A higher configured model tier exists. */
  readonly higherTier: boolean
  /** A reframed attempt (rebuilt context, a different approach) already ran at this tier. */
  readonly reframed: boolean
  /** The failed attempt left the tree in a state no earlier attempt reached: measurable progress. */
  readonly moved: boolean
  /** Extra attempts already granted at this tier because each failed differently and moved the work. */
  readonly extra: number
}

export type Recovery =
  | { readonly action: "retry"; readonly strategy: "same" | "reframe" }
  | { readonly action: "escalate" }
  | { readonly action: "stop"; readonly reason: string }

/** Extra attempts a worker that keeps failing differently, and keeps changing the tree, may take at one tier. */
export const MAX_PROGRESS_ATTEMPTS = 2

/**
 * Decides the next step after a failed attempt (`2.0B` targeted recovery). The base attempts always run. After them, a
 * repeated failure is no progress: it changes strategy (a stronger tier, else one reframed attempt from a rebuilt context)
 * and never repeats the same attempt. Distinct failures that keep moving the work earn a bounded number of extra attempts.
 */
export const recover = (facts: RecoveryFacts): Recovery => {
  if (facts.attemptsAtTier < facts.baseAttempts) return { action: "retry", strategy: facts.stuck && !facts.reframed ? "reframe" : "same" }
  if (facts.stuck) {
    if (facts.higherTier) return { action: "escalate" }
    if (!facts.reframed) return { action: "retry", strategy: "reframe" }
    return { action: "stop", reason: "the same blocker repeated after a reframed attempt, with no stronger model configured" }
  }
  if (!facts.moved) return { action: "stop", reason: "the attempt failed without measurable progress" }
  if (facts.extra < MAX_PROGRESS_ATTEMPTS) return { action: "retry", strategy: "same" }
  if (facts.higherTier) return { action: "escalate" }
  return { action: "stop", reason: `still failing after ${facts.attemptsAtTier} attempts that each changed the work` }
}

/** `3.2` kinds caused by the provider's or the network's state: retried after a pause, then on a compatible fallback model. */
const TRANSIENT: ReadonlySet<Orchestration.FailureKind> = new Set(["rate_limit", "provider_outage", "timeout"])
/** Kinds where the model is out of its depth: a stronger model (or a rebuilt, smaller context) is the remedy. */
const CAPACITY: ReadonlySet<Orchestration.FailureKind> = new Set(["model_limit", "context_exhausted", "invalid_model_response"])
/** Kinds only a person can resolve: a grant, a sign-in, or an external outcome nobody can read back. */
const PERSON: ReadonlySet<Orchestration.FailureKind> = new Set(["permission_denied", "auth_failure", "credential_expired", "unknown_external_outcome", "resource_exhausted"])

/** Pauses before retrying a transient failure on the same model; each doubles the last. */
export const MAX_BACKOFFS = 2
export const BACKOFF_MS = 500
/** Identical failures (same fingerprint) without new evidence after which a branch stops: the third is the same blocker. */
export const BREAKER_REPEATS = 2

export interface AdaptFacts {
  readonly kind: Orchestration.FailureKind
  /** Earlier failed attempts of this node with the identical fingerprint. */
  readonly repeats: number
  /** This attempt brought evidence the identical earlier ones did not: the tree moved, or a different check output. */
  readonly newEvidence: boolean
  readonly backoffs: number
  /** How long the provider asked to wait, when it said: a backoff never retries sooner. */
  readonly retryAfterMs?: number
  /** A compatible fallback model is configured for this tier and not yet used. */
  readonly failover: boolean
  readonly higherTier: boolean
  readonly reframed: boolean
  /** A Keel specialist ran this attempt and no other specialist has been tried yet. */
  readonly reallocatable: boolean
  /** Capabilities with a trusted provisioning recipe that match the failure. */
  readonly provisionable: ReadonlyArray<string>
  readonly provisioned: boolean
  readonly mode?: Orchestration.ExecutiveMode
  readonly modeEscalated: boolean
  /** External operations of this node, reconciled before any retry: an unknown outcome is never retried blindly. */
  readonly external: "none" | "reconciled" | "unknown"
  /** For a verification-class failure, the progress-aware decision of `recover`. */
  readonly verification?: Recovery
  /** No semantic progress: the attempt's normalized output matches an earlier attempt's, and it brought no new evidence. */
  readonly stalled?: boolean
}

export type Adaptation =
  | { readonly action: "backoff"; readonly delayMs: number; readonly reason: string }
  | { readonly action: "switch_model"; readonly target: "failover" | "higher"; readonly reason: string }
  | { readonly action: "switch_skill"; readonly reason: string }
  | { readonly action: "provision"; readonly capabilities: ReadonlyArray<string>; readonly reason: string }
  | { readonly action: "escalate_mode"; readonly to: Orchestration.ExecutiveMode; readonly reason: string }
  | { readonly action: "retry"; readonly strategy: "same" | "reframe"; readonly reason: string }
  | { readonly action: "park"; readonly reason: string }
  | { readonly action: "stop"; readonly reason: string; readonly breaker: boolean }

/**
 * `3.2` adaptive recovery: the next step for a failed attempt, chosen by its typed failure kind and the evidence around it.
 * Deterministic failures get their targeted remedy before any model or mode escalation; what only a person can resolve is
 * parked, never retried; an identical failure that keeps repeating without new evidence opens the circuit breaker.
 */
export const adapt = (facts: AdaptFacts): Adaptation => {
  const kindClass = Orchestration.FAILURE_CLASS[facts.kind]
  if (facts.external === "unknown")
    return { action: "park", reason: "an external operation of this node has an unknown outcome; it is not repeated until a person resolves it" }
  if (PERSON.has(facts.kind)) return { action: "park", reason: `${facts.kind} needs a person: it is never bypassed or retried blindly` }
  // A contract check that timed out is the work's own failure (a hang or a slow suite), judged by `recover` below.
  if (TRANSIENT.has(facts.kind) && !facts.verification) {
    if (facts.backoffs < MAX_BACKOFFS)
      return {
        action: "backoff",
        delayMs: Math.max(BACKOFF_MS * 2 ** facts.backoffs, Math.min(facts.retryAfterMs ?? 0, ModelRetry.RETRY_AFTER_MAX)),
        reason: `${facts.kind}: retry on the same model after a pause`,
      }
    if (facts.failover) return { action: "switch_model", target: "failover", reason: `${facts.kind} persisted after ${facts.backoffs} pauses: move to the compatible fallback model` }
    return { action: "stop", breaker: true, reason: `${facts.kind} persisted after ${facts.backoffs} pauses, with no unused fallback model left` }
  }
  // A stronger model is a meaningful alternative to a repeated blocker it was not yet tried on; anything else is exhausted.
  const stronger = facts.higherTier && (CAPACITY.has(facts.kind) || facts.verification?.action === "escalate")
  // The same output again is no progress: change the approach once, then stop rather than repeat it. Only for kinds whose
  // policy reframes at all; tool errors, harness defects and unknown failures keep their own (failover, then stop).
  const reframes = CAPACITY.has(facts.kind) || kindClass === "env_missing" || kindClass === "verification_fail" || kindClass === "skill_clash" || facts.verification !== undefined
  if (facts.stalled && !stronger && reframes) {
    if (!facts.reframed) return { action: "retry", strategy: "reframe", reason: `${facts.kind}: the retry produced the same output with no new evidence; change the approach` }
    return { action: "stop", breaker: true, reason: `${facts.kind}: the attempt produced the same output as an earlier one with no new evidence, after a changed approach` }
  }
  if (facts.repeats >= BREAKER_REPEATS && !facts.newEvidence && !stronger)
    return { action: "stop", breaker: true, reason: `the same ${facts.kind} failure repeated ${facts.repeats + 1} times without new evidence or progress` }
  if (CAPACITY.has(facts.kind)) {
    if (facts.higherTier) return { action: "switch_model", target: "higher", reason: `${facts.kind}: escalate to a more capable model` }
    if (facts.failover) return { action: "switch_model", target: "failover", reason: `${facts.kind}: switch to the compatible fallback model` }
    if (!facts.reframed) return { action: "retry", strategy: "reframe", reason: `${facts.kind}: rebuild a smaller context and change approach` }
    return { action: "stop", breaker: false, reason: `${facts.kind} with no stronger or fallback model left after a reframed attempt` }
  }
  if (kindClass === "env_missing") {
    if (facts.provisionable.length > 0 && !facts.provisioned)
      return { action: "provision", capabilities: facts.provisionable, reason: `${facts.kind}: provision ${facts.provisionable.join(", ")} from its trusted recipe (the person approves), then resume this node` }
    if (!facts.reframed) return { action: "retry", strategy: "reframe", reason: `${facts.kind}: repair the task environment within the write scope, or take another route` }
    return { action: "park", reason: `${facts.kind}: the environment could not be repaired from inside the task` }
  }
  if (kindClass === "skill_clash") {
    if (facts.reallocatable) return { action: "switch_skill", reason: `${facts.kind}: reallocate to a different isolated specialist` }
    if (escalable(facts)) return { action: "escalate_mode", to: "orchestrated", reason: `${facts.kind}: the work needs separate specialists` }
  }
  if (kindClass === "verification_fail" || kindClass === "skill_clash" || facts.verification) {
    const step = facts.verification
    if (step?.action === "retry") return { action: "retry", strategy: step.strategy, reason: `${facts.kind}: correct the work against the findings and verify again` }
    if (step?.action === "escalate") return { action: "switch_model", target: "higher", reason: `${facts.kind}: the same blocker repeated; escalate to a more capable model` }
    if (escalable(facts)) return { action: "escalate_mode", to: "quality_first", reason: `${facts.kind}: correction stalled; independent verification of every attempt` }
    return { action: "stop", breaker: false, reason: step?.action === "stop" ? step.reason : `${facts.kind}: no recovery alternative left` }
  }
  // tool_error, harness_defect, unknown: a different provider is the only safe alternative the harness can take by itself.
  if (facts.failover) return { action: "switch_model", target: "failover", reason: `${facts.kind}: try the compatible fallback model` }
  return { action: "stop", breaker: false, reason: facts.kind === "harness_defect" ? "harness defect: recorded for diagnosis, not retried" : `${facts.kind}: no recovery alternative left` }
}

const escalable = (facts: AdaptFacts) => !facts.modeEscalated && (facts.mode === "direct" || facts.mode === "specialized")

/** Every task that transitively depends on `failed`, in plan order: only these lose their input when it fails. */
export const affected = (tasks: ReadonlyArray<Task>, failed: string): ReadonlyArray<string> => {
  const byID = new Map(tasks.map((task) => [task.id, task]))
  // Walks dependencies whatever their plan order; `trail` stops a cyclic (invalid) plan from recursing forever.
  const reaches = (id: string, trail: ReadonlySet<string>): boolean =>
    (byID.get(id)?.dependsOn ?? []).some((dep) => dep === failed || (!trail.has(dep) && reaches(dep, new Set([...trail, dep]))))
  return tasks.map((task) => task.id).filter((id) => id !== failed && reaches(id, new Set([id])))
}

export interface Reconciliation {
  readonly status: "none" | "reconciled" | "unknown"
  /** Ran externally: kept, never repeated. */
  readonly reconciled: ReadonlyArray<Orchestration.IdempotencyKey>
  /** Read back as never having happened: safe to perform again. */
  readonly absent: ReadonlyArray<Orchestration.IdempotencyKey>
  /** No read-back exists for it: its outcome stays unknown and needs a person. */
  readonly unknown: ReadonlyArray<Orchestration.IdempotencyKey>
}

/**
 * Reconciles a node's unfinished ledger operations before any retry (`3.2` §5.5): each running or pending operation is
 * read back through its probe and settled in the Kernel ledger. An operation without a read-back keeps an unknown
 * outcome, so the retry waits for a person instead of repeating a possibly irreversible side effect.
 */
/** `§4` ledger records of the harness's own decisions: not side effects, so never reconciled or compensated. */
const BOOKKEEPING: ReadonlySet<Orchestration.OperationCommandType> = new Set(["capability_request", "switch_mode"])

export const reconcile = (input: {
  readonly kernel: Pick<ExecutiveKernel.Interface, "listOperations" | "reconcileOperation">
  readonly runID: Orchestration.RunID
  readonly nodeID: Orchestration.NodeID
  readonly probe: (entry: Orchestration.OperationLedgerEntry) => Effect.Effect<ExecutiveKernel.OperationReconcileProbe> | undefined
}) =>
  Effect.gen(function* () {
    const open = (yield* input.kernel.listOperations({ runID: input.runID, nodeID: input.nodeID })).filter((entry) => !BOOKKEEPING.has(entry.commandType) && (entry.status === "running" || entry.status === "pending"))
    const settled = yield* Effect.forEach(open, (entry) => {
      const probe = input.probe(entry)
      if (!probe) return Effect.succeed({ key: entry.idempotencyKey, status: "unknown" as const })
      return input.kernel.reconcileOperation(entry.idempotencyKey, () => probe).pipe(
        Effect.map((after) => ({ key: entry.idempotencyKey, status: after.status === "reconciled" ? ("reconciled" as const) : ("absent" as const) })),
        Effect.orElseSucceed(() => ({ key: entry.idempotencyKey, status: "unknown" as const })),
      )
    })
    const keys = (status: "reconciled" | "absent" | "unknown") => settled.filter((item) => item.status === status).map((item) => item.key)
    const unknown = keys("unknown")
    return {
      status: unknown.length > 0 ? "unknown" : open.length > 0 ? "reconciled" : "none",
      reconciled: keys("reconciled"),
      absent: keys("absent"),
      unknown,
    } satisfies Reconciliation
  })

export type PermitKind = "worker" | "verifier"

export interface ProviderState {
  readonly limit: number
  readonly active: number
  /** Ms epoch before which the provider is treated as unavailable. */
  readonly coolUntil: number
}

export interface CapacitySnapshot {
  /** The configured ceiling (`max_concurrent_nodes`). */
  readonly max: number
  /** The ceiling after system pressure. */
  readonly limit: number
  readonly active: number
  readonly waiting: { readonly worker: number; readonly verifier: number }
  readonly providers: Readonly<Record<string, ProviderState>>
}

export interface Capacity {
  /** Runs `effect` once a permit for its kind and provider is free. Verifiers are served before workers waiting longer. */
  readonly withPermit: (kind: PermitKind, provider: string | undefined, holder?: string) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /**
   * `§4`: while `holder` waits outside the pool (a person's approval, a specialist it asked for), its permit serves
   * independent work. `key` names the wait, so the same wait lent twice counts once. False when the holder holds no permit.
   */
  readonly lend: (holder: string, key: string) => Effect.Effect<boolean>
  /** Ends a wait; the last one takes the permit back without queueing, so a holder never waits behind work it waited for. */
  readonly reclaim: (holder: string, key: string) => Effect.Effect<void>
  /** Milliseconds `holder` has spent with its permit lent out, the current wait included: time its wall clock does not count. */
  readonly waited: (holder: string) => Effect.Effect<number>
  /** Feeds back how a provider call ended: a rate limit halves that provider's share, each success restores one slot. */
  readonly report: (provider: string, signal: "ok" | FailureKind) => Effect.Effect<void>
  /** A provider that is not cooling down after a rate limit or outage. */
  readonly healthy: (provider: string) => Effect.Effect<boolean>
  readonly snapshot: Effect.Effect<CapacitySnapshot>
  readonly resize: (max: number) => Effect.Effect<void>
}

export interface CapacityOptions {
  /** 0 is idle, 1 is saturated; at 1 or above the limit halves. Defaults to load average and free memory. */
  readonly pressure?: () => number
  readonly now?: () => number
  /** How long a rate-limited or unavailable provider cools down. */
  readonly coolMs?: number
}

/** System pressure from the load average per CPU and the free-memory share. */
export const systemPressure = () => {
  const cpus = Math.max(1, os.cpus().length)
  const load = os.loadavg()[0]! / cpus
  const memory = 1 - os.freemem() / Math.max(1, os.totalmem())
  // Memory counts only near exhaustion: the page cache keeps "free" low on a healthy machine.
  return Math.max(load / 1.5, memory > 0.95 ? 1 : 0)
}

/**
 * Adaptive execution capacity for leaf sessions (`2.0B`). One Location-wide pool: the configured `max_concurrent_nodes` is
 * a ceiling, not a target. A provider that rate-limits gets half its share (at least one) and cools down; each success
 * restores one slot. System pressure halves the pool. A freed permit goes to a waiting verifier first, so execution
 * workers never starve the verification of finished work; otherwise first come, first served. Leads hold no permit, so a
 * lead waiting on its children never deadlocks them. An interrupted waiter leaves the queue; a held permit is always released.
 */
export const makeCapacity = (max: number, options: CapacityOptions = {}): Capacity => {
  const pressure = options.pressure ?? systemPressure
  const now = options.now ?? Date.now
  const coolMs = options.coolMs ?? 30_000
  let ceiling = Math.max(1, max)
  let active = 0
  const providers = new Map<string, { limit: number; active: number; coolUntil: number }>()
  const waiting: Array<{ readonly kind: PermitKind; readonly provider: string | undefined; readonly gate: Deferred.Deferred<void> }> = []
  // Permits held on behalf of a named holder, and the waits for which each is lent out.
  const holders = new Map<string, { readonly provider: string | undefined; readonly lent: Set<string>; since: number; total: number }>()
  const limit = () => (pressure() >= 1 ? Math.max(1, Math.floor(ceiling / 2)) : ceiling)
  const provider = (id: string) => {
    const found = providers.get(id)
    if (found) return found
    const fresh = { limit: ceiling, active: 0, coolUntil: 0 }
    providers.set(id, fresh)
    return fresh
  }
  const take = (id: string | undefined) => {
    active++
    if (id !== undefined) provider(id).active++
  }
  const pump = () => {
    // Pressure is read once per pass, not once per waiter.
    const ceilingNow = limit()
    const room = (id: string | undefined) => active < ceilingNow && (id === undefined || provider(id).active < provider(id).limit)
    // Verifiers first, then arrival order; a waiter whose provider is full does not block one whose provider has room.
    for (const kind of ["verifier", "worker"] as const)
      for (let index = 0; index < waiting.length; ) {
        const item = waiting[index]!
        if (item.kind !== kind || !room(item.provider)) {
          index++
          continue
        }
        waiting.splice(index, 1)
        take(item.provider)
        Deferred.doneUnsafe(item.gate, Effect.void)
      }
  }
  const release = (id: string | undefined) =>
    Effect.sync(() => {
      active--
      if (id !== undefined) provider(id).active--
      pump()
    })
  return {
    withPermit: (kind, id, holder) => (effect) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const gate = Deferred.makeUnsafe<void>()
          const entry = { kind, provider: id, gate }
          yield* Effect.sync(() => {
            waiting.push(entry)
            pump()
          })
          yield* restore(Deferred.await(gate)).pipe(
            Effect.onInterrupt(() =>
              Effect.suspend(() => {
                const index = waiting.indexOf(entry)
                if (index >= 0) return Effect.sync(() => void waiting.splice(index, 1))
                // Granted between the wake-up and the interrupt: hand the permit back.
                return release(id)
              }),
            ),
          )
          if (holder !== undefined) holders.set(holder, { provider: id, lent: new Set(), since: 0, total: 0 })
          return yield* restore(effect).pipe(
            Effect.ensuring(
              Effect.suspend(() => {
                const held = holder === undefined ? undefined : holders.get(holder)
                if (holder !== undefined) holders.delete(holder)
                // A permit still lent out was already handed back.
                return held && held.lent.size > 0 ? Effect.void : release(id)
              }),
            ),
          )
        }),
      ),
    lend: (holder, key) =>
      Effect.suspend(() => {
        const held = holders.get(holder)
        if (!held) return Effect.succeed(false)
        if (held.lent.has(key)) return Effect.succeed(true)
        held.lent.add(key)
        if (held.lent.size > 1) return Effect.succeed(true)
        held.since = now()
        return release(held.provider).pipe(Effect.as(true))
      }),
    reclaim: (holder, key) =>
      Effect.sync(() => {
        const held = holders.get(holder)
        if (!held || !held.lent.delete(key) || held.lent.size > 0) return
        held.total += now() - held.since
        // shortcut: taken back past the ceiling when others filled it meanwhile; the pool settles as they finish.
        take(held.provider)
      }),
    waited: (holder) =>
      Effect.sync(() => {
        const held = holders.get(holder)
        if (!held) return 0
        return held.total + (held.lent.size > 0 ? now() - held.since : 0)
      }),
    report: (id, signal) =>
      Effect.sync(() => {
        const state = provider(id)
        if (signal === "ok") {
          if (state.coolUntil <= now()) state.limit = Math.min(ceiling, state.limit + 1)
        } else if (signal === "rate_limited" || signal === "unavailable") {
          // One halving per cool-down window: a burst of in-flight 429s is one signal, not eight.
          if (state.coolUntil <= now()) state.limit = Math.max(1, Math.floor(state.limit / 2))
          state.coolUntil = now() + coolMs
        }
        pump()
      }),
    healthy: (id) => Effect.sync(() => (providers.get(id)?.coolUntil ?? 0) <= now()),
    snapshot: Effect.sync(() => ({
      max: ceiling,
      limit: limit(),
      active,
      waiting: { worker: waiting.filter((item) => item.kind === "worker").length, verifier: waiting.filter((item) => item.kind === "verifier").length },
      providers: Object.fromEntries([...providers].map(([id, state]) => [id, { ...state }])),
    })),
    resize: (next) =>
      Effect.sync(() => {
        const previous = ceiling
        ceiling = Math.max(1, next)
        // A healthy provider at the old ceiling follows the new one; a narrowed or cooling provider keeps its own limit.
        for (const state of providers.values())
          state.limit = state.limit === previous && state.coolUntil <= now() ? ceiling : Math.min(state.limit, ceiling)
        pump()
      }),
  }
}

/**
 * Provider-aware placement: among candidates whose provider is not cooling down after a rate limit or outage, the one with
 * the best health from persisted outcomes (`3.2` provider health, a smoothed success share; an unseen provider counts as
 * even odds), in configured order on a tie. With none healthy the first candidate stays, so execution continues on the
 * configured model rather than stopping.
 */
export const pickModel = <M extends { readonly providerID: string }>(candidates: ReadonlyArray<M>, capacity: Capacity, health?: ReadonlyMap<string, number>) =>
  Effect.gen(function* () {
    const healthy = yield* Effect.filter(candidates, (candidate) => capacity.healthy(candidate.providerID))
    const score = (candidate: M) => health?.get(candidate.providerID) ?? 0.5
    return healthy.toSorted((a, b) => score(b) - score(a))[0] ?? candidates[0]
  })

/**
 * `3.2` safe compensation: after a node failed, each of its finished operations the ledger marks reversible is undone
 * through `undo` and settled as rolled back. Everything else, and anything without an undo, is kept as it is: a successful
 * external operation is preserved, never repeated or reversed by guesswork.
 */
export const compensate = (input: {
  readonly kernel: Pick<ExecutiveKernel.Interface, "listOperations" | "rollbackOperation">
  readonly runID: Orchestration.RunID
  readonly nodeID: Orchestration.NodeID
  readonly undo: (entry: Orchestration.OperationLedgerEntry) => Effect.Effect<string, Error> | undefined
}) =>
  Effect.gen(function* () {
    const finished = (yield* input.kernel.listOperations({ runID: input.runID, nodeID: input.nodeID })).filter(
      (entry) => !BOOKKEEPING.has(entry.commandType) && (entry.status === "succeeded" || entry.status === "reconciled"),
    )
    const settled = yield* Effect.forEach(finished, (entry) => {
      const undo = entry.reversible ? input.undo(entry) : undefined
      if (!undo) return Effect.succeed({ key: entry.idempotencyKey, compensated: false })
      return undo.pipe(
        Effect.flatMap((rollbackRef) => input.kernel.rollbackOperation({ idempotencyKey: entry.idempotencyKey, rollbackRef, diagnosis: "compensated after the node failed" })),
        Effect.map(() => ({ key: entry.idempotencyKey, compensated: true })),
        Effect.orElseSucceed(() => ({ key: entry.idempotencyKey, compensated: false })),
      )
    })
    return {
      compensated: settled.filter((item) => item.compensated).map((item) => item.key),
      kept: settled.filter((item) => !item.compensated).map((item) => item.key),
    }
  })

/** The harness facts a verification rests on, kept beside the evidence: which check ran, its commands and exits, and on what tree. */
export interface CheckFacts {
  readonly checkID: string
  readonly commands: ReadonlyArray<{ readonly command: string; readonly exitCode: number }>
  readonly commit?: string
  readonly tree?: string
}

export type EvidenceInput = Omit<Orchestration.VerificationEvidence, "id" | "schemaVersion" | "timeCreated"> & { readonly check?: CheckFacts }

/**
 * The verification evidence store (item 3.1; `OrchestrationEvidence.layer` persists it in `verification_evidence`). Without
 * it a passed node's Blackboard result stays unverified. With it the flow is: the verifiers' outcome is persisted as
 * evidence, the store validates the id it issued, and only then is the result promoted to verified.
 */
export interface EvidenceStoreInterface {
  readonly record: (evidence: EvidenceInput) => Effect.Effect<Orchestration.VerificationEvidenceID, Error>
  /** True only for evidence the store holds and still trusts. */
  readonly validate: (id: Orchestration.VerificationEvidenceID) => Effect.Effect<boolean, Error>
}
export class EvidenceStore extends Context.Service<EvidenceStore, EvidenceStoreInterface>()("@opencode/VerificationEvidenceStore") {}

/** The evidence a passed node's verification amounts to, for the store. Model verifiers are rubric checks; harness checks are deterministic. */
export const evidenceOf = (input: {
  readonly runID: Orchestration.RunID
  readonly nodeID: Orchestration.NodeID
  readonly acceptance: ReadonlyArray<string>
  readonly goal: string
  readonly lenses: ReadonlyArray<Lens>
  readonly checks: number
  readonly verdict: Orchestration.Verdict
  readonly verifierModel?: string
  readonly check?: CheckFacts
}): EvidenceInput => ({
  runID: input.runID,
  nodeID: input.nodeID,
  verifierKind: input.lenses.length > 0 ? "rubric" : "deterministic",
  acceptanceCriteria: input.acceptance.length > 0 ? [...input.acceptance] : [input.goal],
  method:
    input.lenses.length > 0
      ? `independent verifier sessions (${input.lenses.join(", ")}) after ${input.checks} passing harness check(s)`
      : input.verdict.pass
        ? `${input.checks} passing harness check(s) on measured changes`
        : `${input.checks} harness check(s) on measured changes, not all passing`,
  verdict: input.verdict.pass ? "pass" : "fail",
  passed: input.verdict.pass,
  summary: input.verdict.findings.slice(0, 3).join("; "),
  findings: input.verdict.findings.filter((line) => line.trim().length > 0).map((message) => ({ severity: input.verdict.pass ? "info" : "error", message })),
  supportingRefs: [],
  independent: input.lenses.length > 0,
  ...(input.verifierModel ? { verifierModel: input.verifierModel } : {}),
  ...(input.check ? { check: input.check } : {}),
})

/**
 * Publishes a passed node's Blackboard result as verified: the evidence is persisted by the store, the store validates the
 * id it issued, and only then is the entry promoted. Any refusal or error leaves the entry unverified (`undefined`).
 */
export const publishVerified = <H>(input: {
  readonly store: EvidenceStoreInterface
  readonly promote: (evidenceID: Orchestration.VerificationEvidenceID) => Effect.Effect<H, Error>
  readonly evidence: EvidenceInput
}) =>
  Effect.gen(function* () {
    if (!input.evidence.passed) return undefined
    const evidenceID = yield* input.store.record(input.evidence)
    if (!(yield* input.store.validate(evidenceID))) return undefined
    return yield* input.promote(evidenceID)
  }).pipe(Effect.orElseSucceed(() => undefined))
