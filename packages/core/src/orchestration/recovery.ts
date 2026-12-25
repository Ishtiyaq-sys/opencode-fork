export * as OrchestrationRecovery from "./recovery.js"

import path from "path"
import { Effect } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import type { AgentManager } from "./agent-manager.js"
import { OrchestrationFailure } from "./failure.js"
import type { ExecutiveKernel } from "./kernel.js"
import { OrchestrationLedger } from "./ledger.js"
import { ScopeOverlap } from "./scope-overlap.js"

/**
 * `3.2` §5.5 recovery intelligence, read from what the harness already persists: failure records, node rows, Kernel
 * operations and tasks, tree locks and the capacity pool. Everything here is derived; nothing keeps state of its own.
 */

/** Kinds that show the provider's state rather than the work's. */
const PROVIDER_KINDS: ReadonlySet<Orchestration.FailureKind> = new Set(["rate_limit", "provider_outage", "auth_failure", "credential_expired", "invalid_model_response"])

/** The smoothed success share: an unseen subject is even odds, and each outcome moves it, with no threshold of its own. */
export const score = (successes: number, failures: number) => (successes + 1) / (successes + failures + 2)

const scored = (subject: string, successes: number, failures: number, kinds: ReadonlyArray<Orchestration.FailureKind>): Orchestration.ReliabilityScore => ({
  subject,
  successes,
  failures,
  score: score(successes, failures),
  kinds: [...new Set(kinds)],
})

const providerOf = (model: string | null | undefined) => (model ? model.split("/")[0] : undefined)

/**
 * Provider health: provider-caused failed attempts (rate limits, outages, rejected credentials, unusable responses) against
 * the nodes the provider served to an outcome without one. Worst first.
 */
export const providerHealth = (input: {
  readonly failures: ReadonlyArray<Orchestration.FailureRecord>
  readonly nodes: ReadonlyArray<Pick<OrchestrationLedger.NodeRow, "session_id" | "model" | "outcome">>
}): ReadonlyArray<Orchestration.ReliabilityScore> => {
  // shortcut: every attempt of a record is counted against the model the node ended on; record each attempt's model if failover mixes providers often.
  const failed = input.failures.flatMap((record) => {
    const provider = providerOf(record.model)
    const kinds = [...record.retryHistory.map((attempt) => attempt.kind), record.kind].filter((kind) => PROVIDER_KINDS.has(kind))
    return provider && kinds.length > 0 ? [{ provider, session: record.sessionID, kinds }] : []
  })
  const failedSessions = new Set(failed.flatMap((item) => (item.session ? [item.session] : [])))
  const served = input.nodes.flatMap((node) => {
    const provider = providerOf(node.model)
    return provider && node.outcome && !failedSessions.has(node.session_id) ? [provider] : []
  })
  const providers = [...new Set([...served, ...failed.map((item) => item.provider)])]
  return providers
    .map((provider) => {
      const own = failed.filter((item) => item.provider === provider)
      return scored(provider, served.filter((item) => item === provider).length, own.reduce((sum, item) => sum + item.kinds.length, 0), own.flatMap((item) => item.kinds))
    })
    .toSorted((a, b) => a.score - b.score)
}

/** Provider health and tool reliability look back this far: older outcomes say little about a provider's state now. */
export const WINDOW_MS = 24 * 60 * 60 * 1000
// shortcut: the window is read whole up to this many records; aggregate in SQL if a day ever holds more failures.
export const SCAN = 5000

/** Failure records, provider health and tool reliability over the recent window, from what the ledgers persisted. */
export const recent = (input: {
  readonly ledger: Pick<OrchestrationLedger.Interface, "failures" | "nodesSince">
  readonly kernel?: Pick<ExecutiveKernel.Interface, "listOperations">
  readonly now: number
}) =>
  Effect.gen(function* () {
    const since = input.now - WINDOW_MS
    const failures = yield* input.ledger.failures({ since }, SCAN)
    const providers = providerHealth({ failures, nodes: yield* input.ledger.nodesSince(since) })
    const operations = input.kernel ? yield* input.kernel.listOperations({ commandType: "external_call", since }) : []
    return { failures, providers, tools: toolReliability({ failures, operations }), health: new Map(providers.map((item) => [item.subject, item.score])) }
  })

/** Tool reliability: external calls the Kernel ledger settled, and failure records that name a tool. Worst first. */
export const toolReliability = (input: {
  readonly failures: ReadonlyArray<Orchestration.FailureRecord>
  readonly operations: ReadonlyArray<Orchestration.OperationLedgerEntry>
}): ReadonlyArray<Orchestration.ReliabilityScore> => {
  const outcomes = [
    ...input.operations.flatMap((entry) => {
      const tool = toolOf(entry)
      if (!tool || entry.status === "running" || entry.status === "pending") return []
      return [{ tool, ok: entry.status !== "failed", kind: "tool_error" as Orchestration.FailureKind }]
    }),
    ...input.failures.flatMap((record) => (record.tool ? [{ tool: record.tool, ok: false, kind: record.kind }] : [])),
  ]
  return [...new Set(outcomes.map((item) => item.tool))]
    .map((tool) => {
      const own = outcomes.filter((item) => item.tool === tool)
      const failed = own.filter((item) => !item.ok)
      return scored(tool, own.length - failed.length, failed.length, failed.map((item) => item.kind))
    })
    .toSorted((a, b) => a.score - b.score)
}

/** The tool an external-call operation invoked, as `externalCall` wrote it. */
export const toolOf = (entry: Orchestration.OperationLedgerEntry) => {
  const payload = entry.payload
  return entry.commandType === "external_call" && payload && typeof payload === "object" && "tool" in payload && typeof payload.tool === "string" ? payload.tool : undefined
}

/** Advisory lines for a worker's boot prompt: tools whose recorded failures outnumber their successes. */
export const toolNotes = (tools: ReadonlyArray<Orchestration.ReliabilityScore>) =>
  tools
    .filter((tool) => tool.score < 0.5)
    .map((tool) => `Tool reliability: ${tool.subject} failed ${tool.failures} of its last ${tool.failures + tool.successes} recorded calls; prefer another authorized tool for the same job when one exists.`)

/**
 * The Kernel operation of one external side effect (an app action, an MCP tool that is not read-only). Its key is stable
 * for the same call of the same node, so a retry finds the earlier outcome instead of repeating the effect.
 */
export const externalCall = (input: {
  readonly runID: Orchestration.RunID
  readonly nodeID: Orchestration.NodeID
  readonly tool: string
  readonly args: unknown
}): ExecutiveKernel.BeginOperationInput => {
  const hash = new Bun.CryptoHasher("sha256").update(JSON.stringify(input.args ?? {})).digest("hex").slice(0, 24)
  return {
    runID: input.runID,
    nodeID: input.nodeID,
    commandType: "external_call",
    idempotencyKey: Orchestration.IdempotencyKey.make(`ext:${input.runID}:${input.nodeID}:${input.tool}:${hash}`),
    actor: "agent-manager",
    payload: { tool: input.tool, args: hash },
  }
}

/**
 * Records an external call in the Kernel ledger before it runs. An identical call of the node that already succeeded is
 * refused (its result is reused, never repeated); one whose outcome is still unknown is refused until a person resolves it;
 * a failed or compensated one runs again under the next id of the same call.
 */
export const beginExternal = (kernel: Pick<ExecutiveKernel.Interface, "beginOperation">, call: ExecutiveKernel.BeginOperationInput) => {
  const begin = (n: number): Effect.Effect<{ readonly key: Orchestration.IdempotencyKey } | { readonly refused: string }, ExecutiveKernel.IdempotencyConflictError> =>
    Effect.gen(function* () {
      const key = Orchestration.IdempotencyKey.make(n === 1 ? call.idempotencyKey : `${call.idempotencyKey}#${n}`)
      const begun = yield* kernel.beginOperation({ ...call, idempotencyKey: key })
      if (!begun.reused) return { key }
      const entry = begun.entry
      if (entry.status === "failed" || entry.status === "rolled_back") return yield* begin(n + 1)
      const tool = toolOf(entry) ?? "external"
      return {
        refused:
          entry.status === "succeeded" || entry.status === "reconciled"
            ? `This exact ${tool} call already ran for this node (operation ${entry.operationID}${entry.resultSummary ? `: ${entry.resultSummary}` : ""}); it is not repeated. Use that result.`
            : `An earlier identical ${tool} call of this node has an unknown outcome (operation ${entry.operationID}); it is not repeated until a person resolves it. Report the blocker with orchestration_escalate.`,
      }
    })
  return begin(1)
}

const UNCERTAIN = /timed? ?out|timeout|ECONNRESET|socket hang up|connection (closed|reset|lost)|network|aborted|interrupted/i

/**
 * Settles an external call: completed, or failed with a definite error (the provider's own error result, or a refusal before
 * the call was sent). A call that was sent and then failed in transport (a 5xx, a lost reply, a timeout) may have happened,
 * so it stays running: an unknown outcome that reconciliation parks for a person instead of repeating it.
 */
export const settleExternal = (
  kernel: Pick<ExecutiveKernel.Interface, "completeOperation" | "failOperation">,
  key: Orchestration.IdempotencyKey,
  outcome:
    | { readonly status: "completed"; readonly result: string }
    | { readonly status: "error"; readonly message: string; readonly maybeRan: boolean },
) => {
  if (outcome.status === "completed") return kernel.completeOperation({ idempotencyKey: key, resultSummary: outcome.result.slice(0, 500) }).pipe(Effect.asVoid)
  if (outcome.maybeRan || UNCERTAIN.test(outcome.message)) return Effect.void
  return kernel
    .failOperation({ idempotencyKey: key, error: { code: "E_TOOL", message: outcome.message.slice(0, 500) || "tool failed", retryable: true } })
    .pipe(Effect.asVoid)
}

// ---------------------------------------------------------------- replay, timeline, effectiveness

/**
 * Replays a run's recovery from its failure records: each failed attempt with the strategy taken after it and what the
 * next attempt showed. The last attempt's strategy is read from how recovery ended (park, reallocate, or the step that
 * led to a pass); a stop took none.
 */
export const steps = (records: ReadonlyArray<Orchestration.FailureRecord>): ReadonlyArray<Orchestration.RecoveryStep> =>
  records.flatMap((record) => {
    const last = {
      attempt: (record.retryHistory.at(-1)?.attempt ?? 0) + 1,
      kind: record.kind,
      fingerprint: record.fingerprint,
      strategy: FINAL_STRATEGY[record.recovery?.status ?? "irrecoverable"](record),
      timestamp: record.timestamp,
    }
    const attempts = [...record.retryHistory, last]
    return attempts.map((attempt, index): Orchestration.RecoveryStep => {
      const next = attempts[index + 1]
      return {
        failureRecordID: record.id,
        ...(record.nodeID ? { nodeID: record.nodeID } : {}),
        attempt: attempt.attempt,
        kind: attempt.kind,
        fingerprint: attempt.fingerprint,
        ...(attempt.strategy ? { strategy: attempt.strategy } : {}),
        result: next ? (next.fingerprint === attempt.fingerprint ? "repeated" : "changed") : record.recovery?.status === "recovered" ? "resolved" : "unresolved",
        timestamp: attempt.timestamp,
      }
    })
  })

const FINAL_STRATEGY: Record<Orchestration.FailureRecovery["status"], (record: Orchestration.FailureRecord) => Orchestration.RecoveryAction | undefined> = {
  recovered: (record) => record.attemptedStrategy,
  needs_you: () => "park",
  reallocated: () => "switch_skill",
  irrecoverable: () => undefined,
}

/** How often each strategy, taken for each kind, ended in a pass, a different failure, or the same failure again. */
export const effectiveness = (all: ReadonlyArray<Orchestration.RecoveryStep>): ReadonlyArray<Orchestration.RecoveryEffectiveness> => {
  const taken = all.flatMap((step) => (step.strategy ? [{ ...step, strategy: step.strategy }] : []))
  return [...new Set(taken.map((step) => `${step.kind}\u0000${step.strategy}`))]
    .map((key) => {
      const own = taken.filter((step) => `${step.kind}\u0000${step.strategy}` === key)
      const count = (result: Orchestration.RecoveryStep["result"]) => own.filter((step) => step.result === result).length
      return {
        kind: own[0]!.kind,
        strategy: own[0]!.strategy,
        tried: own.length,
        resolved: count("resolved"),
        changed: count("changed"),
        repeated: count("repeated"),
        rate: count("resolved") / own.length,
      }
    })
    .toSorted((a, b) => a.kind.localeCompare(b.kind) || a.strategy.localeCompare(b.strategy))
}

/** A run's recovery in time order: node starts and ends, failed attempts with their next step, how recovery ended, and its operations. */
export const timeline = (input: {
  readonly records: ReadonlyArray<Orchestration.FailureRecord>
  readonly steps: ReadonlyArray<Orchestration.RecoveryStep>
  readonly operations: ReadonlyArray<Orchestration.OperationLedgerEntry>
  readonly nodes: ReadonlyArray<Pick<OrchestrationLedger.NodeRow, "session_id" | "node_id" | "outcome" | "time_created" | "time_updated">>
}): ReadonlyArray<Orchestration.RecoveryTimelineEntry> =>
  [
    ...input.nodes.flatMap((node): ReadonlyArray<Orchestration.RecoveryTimelineEntry> => [
      { at: node.time_created, type: "node_started", nodeID: node.node_id, summary: `${node.node_id} started`, ref: `session:${node.session_id}` },
      ...(node.outcome ? [{ at: node.time_updated, type: "node_ended" as const, nodeID: node.node_id, summary: `${node.node_id} ${node.outcome}`, ref: `session:${node.session_id}` }] : []),
    ]),
    ...input.steps.map((step): Orchestration.RecoveryTimelineEntry => ({
      at: step.timestamp,
      type: "attempt_failed",
      ...(step.nodeID ? { nodeID: step.nodeID } : {}),
      summary: `attempt ${step.attempt} failed (${step.kind})${step.strategy ? `, next: ${step.strategy}` : ""}; ${step.result}`,
      ref: step.failureRecordID,
    })),
    ...input.records.flatMap((record): ReadonlyArray<Orchestration.RecoveryTimelineEntry> =>
      record.recovery
        ? [{ at: record.timestamp, type: "recovery_ended", ...(record.nodeID ? { nodeID: record.nodeID } : {}), summary: `${record.recovery.status}: ${record.recovery.reason}`, ref: record.id }]
        : [],
    ),
    ...input.operations.map((entry): Orchestration.RecoveryTimelineEntry => ({
      at: entry.timeCreated,
      type: "operation",
      ...(entry.nodeID ? { nodeID: entry.nodeID } : {}),
      summary: `${entry.commandType}${toolOf(entry) ? ` ${toolOf(entry)}` : ""}: ${entry.status}`,
      ref: entry.idempotencyKey,
    })),
  ].toSorted((a, b) => a.at - b.at)

// ---------------------------------------------------------------- deadlock and lock contention

type LockTask = Pick<ExecutiveKernel.TaskRecord, "taskID" | "nodeID" | "state" | "dependencies" | "leaseExpiresAt" | "assignedAgentID" | "writeScope">

const TERMINAL: ReadonlySet<Orchestration.TaskState> = new Set(["verified_completion", "cancelled"])
const HOLDING: ReadonlySet<Orchestration.TaskState> = new Set(["allocated", "executing", "verifying"])

/**
 * Deadlock and resource-lock contention over the state that already exists: Kernel tasks (dependencies, leases, write
 * scopes), repository tree locks and the capacity pool. Each finding names the tasks or subjects involved.
 */
export const locks = (input: {
  readonly tasks: ReadonlyArray<LockTask>
  readonly treeLocks: ReadonlyArray<{ readonly directory: string; readonly owner: string; readonly expires: number }>
  readonly capacity?: AgentManager.CapacitySnapshot
  readonly now: number
}): ReadonlyArray<Orchestration.LockFinding> => {
  const active = input.tasks.filter((task) => !TERMINAL.has(task.state))
  const cancelled = new Set(input.tasks.filter((task) => task.state === "cancelled").map((task) => task.taskID))
  const holding = active.filter((task) => HOLDING.has(task.state))
  return [
    ...cycles(active).map((cycle): Orchestration.LockFinding => ({
      kind: "dependency_cycle",
      summary: `deadlock: ${cycle.join(" → ")} → ${cycle[0]} wait on each other`,
      taskIDs: cycle,
      subjects: [],
    })),
    ...active.flatMap((task): ReadonlyArray<Orchestration.LockFinding> => {
      const lost = task.dependencies.filter((dep) => cancelled.has(dep))
      return lost.length > 0 ? [{ kind: "orphaned_wait", summary: `${task.nodeID} waits on cancelled ${lost.join(", ")} and can never start`, taskIDs: [task.taskID, ...lost], subjects: [] }] : []
    }),
    ...holding.flatMap((task): ReadonlyArray<Orchestration.LockFinding> =>
      task.leaseExpiresAt !== undefined && task.leaseExpiresAt <= input.now
        ? [{ kind: "stale_lease", summary: `${task.nodeID} is ${task.state} under a lease that ran out; its holder ${task.assignedAgentID ?? "unknown"} is gone or stalled`, taskIDs: [task.taskID], subjects: task.assignedAgentID ? [task.assignedAgentID] : [] }]
        : [],
    ),
    ...holding.flatMap((task, index) =>
      holding.slice(index + 1).flatMap((other): ReadonlyArray<Orchestration.LockFinding> => {
        const shared = task.writeScope.filter((glob) => other.writeScope.some((theirs) => ScopeOverlap.touches(glob, theirs)))
        return shared.length > 0 ? [{ kind: "scope_contention", summary: `${task.nodeID} and ${other.nodeID} hold overlapping write scopes at once`, taskIDs: [task.taskID, other.taskID], subjects: shared }] : []
      }),
    ),
    ...input.treeLocks.map((lock): Orchestration.LockFinding => {
      const state = lock.expires <= input.now ? "its lease ran out" : !OrchestrationLedger.ownerAlive(lock.owner) ? "its owner process is gone" : `held until ${new Date(lock.expires).toISOString()}`
      return { kind: "tree_lock", summary: `repository tree lock on ${lock.directory}: ${state}`, taskIDs: [], subjects: [lock.directory, lock.owner] }
    }),
    ...capacityFindings(input.capacity, input.now),
  ]
}

function capacityFindings(capacity: AgentManager.CapacitySnapshot | undefined, now: number): ReadonlyArray<Orchestration.LockFinding> {
  if (!capacity) return []
  const waiting = capacity.waiting.worker + capacity.waiting.verifier
  const cooling = Object.entries(capacity.providers).filter((entry) => entry[1].coolUntil > now)
  if (waiting === 0 && cooling.length === 0) return []
  return [
    {
      kind: "capacity_wait",
      summary: `${capacity.waiting.worker} worker(s) and ${capacity.waiting.verifier} verifier(s) wait; ${capacity.active} of ${capacity.limit} permits in use${cooling.length > 0 ? `; cooling down: ${cooling.map((entry) => entry[0]).join(", ")}` : ""}`,
      taskIDs: [],
      subjects: cooling.map((entry) => entry[0]),
    },
  ]
}

/** Each dependency cycle among unfinished tasks, once, starting from its first task in plan order. */
function cycles(active: ReadonlyArray<LockTask>) {
  const byID = new Map(active.map((task) => [task.taskID, task]))
  const found = new Map<string, ReadonlyArray<Orchestration.TaskID>>()
  const walk = (id: Orchestration.TaskID, trail: ReadonlyArray<Orchestration.TaskID>): void => {
    const at = trail.indexOf(id)
    if (at >= 0) {
      const cycle = trail.slice(at)
      const key = [...cycle].sort().join(",")
      if (!found.has(key)) found.set(key, cycle)
      return
    }
    ;(byID.get(id)?.dependencies ?? []).filter((dep) => byID.has(dep)).forEach((dep) => walk(dep, [...trail, id]))
  }
  active.forEach((task) => walk(task.taskID, []))
  return [...found.values()]
}

// ---------------------------------------------------------------- issues and proposals

/**
 * The issue a failure record raises, if any: a harness defect always files a diagnostic issue (never self-development);
 * a skill whose work failed with the same fingerprint before gets an advisory refinement proposal. `prior` are earlier
 * records of the same fingerprint.
 */
export const issueFor = (record: Orchestration.FailureRecord, prior: ReadonlyArray<Orchestration.FailureRecord>): Orchestration.RecoveryIssue | undefined => {
  const base = {
    failureKind: record.kind,
    fingerprint: record.fingerprint,
    occurrences: 1,
    runIDs: [record.runID],
    failureRecordIDs: [record.id],
    evidenceIDs: [...record.evidenceIDs],
    symptoms: record.symptoms.slice(0, 3),
    timeCreated: record.timestamp,
    timeUpdated: record.timestamp,
  }
  const cause = record.cause?.summary ?? record.symptoms[0]!
  if (record.kind === "harness_defect")
    return {
      ...base,
      key: `harness_defect:${record.fingerprint}`,
      kind: "harness_defect",
      summary: `Harness defect met by a task: ${cause}`.slice(0, 500),
      proposal:
        "The task was not retried against it and no self-development was started. Confirm the defect from the symptoms and evidence, then fix it through an evolution you authorize, or dismiss it.",
    }
  const earlier = record.skill ? prior.filter((item) => item.id !== record.id && item.skill === record.skill) : []
  if (!record.skill || earlier.length === 0) return undefined
  return {
    ...base,
    key: `skill_refinement:${record.skill}:${record.fingerprint}`,
    kind: "skill_refinement",
    skill: record.skill,
    occurrences: earlier.length + 1,
    runIDs: [...new Set([record.runID, ...earlier.map((item) => item.runID)])],
    failureRecordIDs: [record.id, ...earlier.map((item) => item.id)],
    summary: `Skill ${record.skill} failed the same way ${earlier.length + 1} times (${record.kind}): ${cause}`.slice(0, 500),
    proposal: `Consider refining ${record.skill} for this case (its instructions, checks or applicability). Advisory only: the skill was not changed.`,
  }
}

// ---------------------------------------------------------------- model-assisted investigation

/** A failure the classifier could only guess at: no typed signal, so its cause stays a suspicion worth investigating. */
export const ambiguous = (record: Orchestration.FailureRecord) =>
  record.cause !== undefined && record.cause.status === "suspected" && record.cause.confidence < OrchestrationFailure.TYPED

const PACKAGE = /(?:cannot find module|module not found|could not resolve|can't resolve|failed to resolve import|package)[\s'"`:]+((?:@[\w.-]+\/)?[\w.-]+)|((?:@[\w.-]+\/)?[\w.-]+)@\d+\.\d+/gi

/** Package names a failure's symptoms mention (never relative imports). */
export const packagesIn = (symptoms: ReadonlyArray<string>) =>
  [...new Set(symptoms.flatMap((line) => [...line.matchAll(PACKAGE)].map((match) => match[1] ?? match[2] ?? "")))].filter(
    (name) => name.length > 0 && !name.startsWith("."),
  )

/** What the project declares for each package and what is installed in its `node_modules`. */
export const dependencyVersions = (workdir: string, names: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    if (names.length === 0) return []
    const manifest = await Bun.file(path.join(workdir, "package.json"))
      .json()
      .catch(() => ({}))
    const declared = (name: string) =>
      ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].map((field) => manifest?.[field]?.[name]).find((value) => typeof value === "string")
    return Promise.all(
      names.map(async (name) => {
        const installed = await Bun.file(path.join(workdir, "node_modules", name, "package.json"))
          .json()
          .then((pkg) => (typeof pkg?.version === "string" ? pkg.version : undefined))
          .catch(() => undefined)
        return `${name}: declared ${declared(name) ?? "nowhere in package.json"}, installed ${installed ?? "not in node_modules"}`
      }),
    )
  })

/** The evidence an investigator starts from, as the claim it examines. Every id it may cite is listed. */
export const brief = (input: {
  readonly record: Orchestration.FailureRecord
  readonly prior: ReadonlyArray<Orchestration.FailureRecord>
  readonly lessons: ReadonlyArray<string>
  readonly reproduction: ReadonlyArray<{ readonly command: string; readonly passed: boolean; readonly line: string }>
  readonly reproductionID?: Orchestration.VerificationEvidenceID
  readonly versions: ReadonlyArray<string>
  readonly citable: ReadonlyArray<Orchestration.VerificationEvidenceID>
}) =>
  [
    `A node failed and the classifier could only suspect why: ${input.record.kind} (confidence ${input.record.cause?.confidence ?? 0}).`,
    `## Symptoms\n${input.record.symptoms.map((line) => `- ${line}`).join("\n")}`,
    input.record.evidenceRefs.length > 0 ? `## Saved logs and references (read them)\n${input.record.evidenceRefs.map((ref) => `- ${ref}`).join("\n")}` : "",
    input.reproduction.length > 0
      ? `## Reproduction (the harness re-ran the contract checks on the tree the node left${input.reproductionID ? `; evidence ${input.reproductionID}` : ""})\n${input.reproduction.map((item) => `- ${item.passed ? "passes now" : "still fails"}: ${item.line}`).join("\n")}`
      : "",
    input.versions.length > 0 ? `## Installed dependency versions\n${input.versions.map((line) => `- ${line}`).join("\n")}` : "",
    input.prior.length > 0
      ? `## Earlier occurrences of this failure\n${input.prior.map((item) => `- run ${item.runID}: ${item.cause ? `${item.cause.status} cause: ${item.cause.summary}` : "no cause"}${item.recovery ? `; recovery ${item.recovery.status}` : ""}`).join("\n")}`
      : "",
    input.lessons.length > 0 ? `## Lessons kept from earlier failures\n${input.lessons.map((line) => `- ${line}`).join("\n")}` : "",
    `## Evidence ids you may cite\n${input.citable.length > 0 ? input.citable.map((id) => `- ${id}`).join("\n") : "- none"}`,
  ]
    .filter((part) => part.length > 0)
    .join("\n\n")

/** The contract an investigator works under: read-only diagnosis, not a fix. */
export const INVESTIGATION_ACCEPTANCE = [
  "Investigate with read-only tools: read the files and logs named, re-run the failing command, inspect installed dependency versions, compare earlier occurrences and alternatives.",
  "Pass only when the root cause is established; the first finding states it in one sentence, and further findings cite the evidence ids that show it.",
  "State your confidence as `confidence: 0.N` in a finding. A cause without a cited evidence id stays a suspicion.",
]

/**
 * Reads an investigator's verdict as a diagnosis proposal for `OrchestrationFailure.admitCause`: only ids from `citable`
 * that the findings mention are kept, and a pass is a request to confirm, which admission grants only with valid evidence.
 */
export const proposalOf = (verdict: Orchestration.Verdict, citable: ReadonlyArray<Orchestration.VerificationEvidenceID>, fallback: number) => {
  const summary = verdict.findings.find((line) => line.trim().length > 0)
  if (!summary) return undefined
  const text = verdict.findings.join("\n")
  const stated = Number(/confidence[:=]\s*([01](?:\.\d+)?|\.\d+)/i.exec(text)?.[1])
  return {
    summary,
    confidence: Number.isFinite(stated) ? stated : fallback,
    confirmed: verdict.pass,
    evidenceIDs: citable.filter((id) => text.includes(id)),
  }
}
