export * as OrchestrationFailure from "./failure.js"

import { createHash } from "node:crypto"
import { Effect } from "effect"
import { AIError } from "@opencode/ai/effect"
import { Orchestration } from "@opencode/schema/orchestration"
import type { SessionError } from "@opencode/schema/session-error"
import type { SessionID } from "@opencode/schema/session-id"
import type { HarnessFirewall } from "../harness/firewall.js"
import { Permission } from "../permission.js"
import { AgentManager } from "./agent-manager.js"
import type { LaptopAudit } from "./laptop/audit.js"

/**
 * `3.2` deterministic failure classification. Each signal is a shape the harness already produces: an `AIError` from
 * `classifyProviderFailure`, the `SessionError` a failed Session records, a firewall denial, a failed harness check or
 * verifier verdict, an execution that timed out or was stopped, or a laptop audit step. Only affirmative evidence picks
 * a detailed kind; anything unrecognized stays `unknown`.
 */
export type Signal =
  | { readonly type: "error"; readonly error: unknown }
  | { readonly type: "session"; readonly error: SessionError.Error }
  | { readonly type: "denial"; readonly denial: HarnessFirewall.Denial }
  | {
      readonly type: "verification"
      readonly checks: ReadonlyArray<{ readonly command: string; readonly exitCode?: number; readonly output: string }>
      readonly findings: ReadonlyArray<string>
    }
  | { readonly type: "execution"; readonly kind: "timeout" | "cancelled" | "budget" }
  | { readonly type: "laptop"; readonly failureClass: LaptopAudit.FailureClass; readonly message?: string }
  | { readonly type: "message"; readonly message: string }

export interface Classification {
  readonly kind: Orchestration.FailureKind
  readonly symptoms: ReadonlyArray<string>
  /** The command, tool or operation the failure is about, when the signal names one. */
  readonly subject?: string
  /** How directly the signal shows the kind: a typed error or exit status is near-certain, a phrase match is not. */
  readonly confidence: number
  /** How long the provider asked to wait before the next request, when it said. */
  readonly retryAfterMs?: number
}

export const TYPED = 0.9
const PHRASE = 0.6
const NONE = 0.2

export const classify = (signal: Signal): Classification => {
  switch (signal.type) {
    case "error":
      return fromError(signal.error)
    case "session":
      return fromSession(signal.error)
    case "denial":
      return { kind: "permission_denied", symptoms: [signal.denial.message], subject: signal.denial.operation, confidence: TYPED }
    case "verification":
      return fromVerification(signal.checks, signal.findings)
    case "execution":
      return EXECUTION[signal.kind]
    case "laptop":
      return {
        kind: LAPTOP[signal.failureClass],
        symptoms: [signal.message ?? `laptop step failed: ${signal.failureClass}`],
        confidence: signal.failureClass === "error" ? NONE : TYPED,
      }
    case "message":
      return fromMessage(signal.message)
  }
}

/** Equal for two occurrences of the same error: ids, numbers, hashes and absolute paths do not change it. */
export const fingerprint = (classification: Classification) =>
  createHash("sha256")
    .update(`${classification.kind}\n${classification.subject ?? ""}\n${normalize(classification.symptoms[0] ?? "").slice(0, 300)}`)
    .digest("hex")
    .slice(0, 16)

/**
 * `3.2` semantic progress: the whole output of an attempt (findings, check output, what it changed) with ids, numbers,
 * hashes and paths normalized away. Two attempts with one digest produced the same result, however they were worded.
 */
export const digest = (texts: ReadonlyArray<string>) =>
  createHash("sha256")
    .update(texts.map(normalize).join("\n"))
    .digest("hex")
    .slice(0, 16)

export interface Attempt {
  readonly attempt: number
  readonly signal: Signal
  /** The recovery step taken after this attempt failed. */
  readonly strategy?: Orchestration.RecoveryAction
  /** Evidence the store issued for this attempt's failed verification, and other references (saved check logs). */
  readonly evidenceIDs?: ReadonlyArray<Orchestration.VerificationEvidenceID>
  readonly evidenceRefs?: ReadonlyArray<string>
  /** The semantic digest of the attempt's output (`digest`), for progress detection. */
  readonly digest?: string
  readonly timestamp: number
}

/**
 * The failure record of a piece of work: `failure` is its last failed attempt, `history` the earlier ones, oldest first.
 * The classifier's cause is confirmed only by evidence the store issued and only when the signal was typed; otherwise it
 * stays suspected. `redact` scrubs the stored text (symptoms, cause); the fingerprint is taken before it.
 */
export const build = (input: {
  readonly runID: Orchestration.RunID
  readonly nodeID?: Orchestration.NodeID
  readonly taskID?: Orchestration.TaskID
  readonly sessionID?: SessionID
  readonly agent?: string
  readonly model?: string
  readonly skill?: string
  readonly tool?: string
  readonly operation?: string
  readonly failure: Attempt
  readonly history?: ReadonlyArray<Attempt>
  readonly recovery?: Orchestration.FailureRecovery
  readonly redact?: (text: string) => string
}): Orchestration.FailureRecord => {
  const last = input.failure
  const history = input.history ?? []
  const redact = input.redact ?? ((text: string) => text)
  const found = classify(last.signal)
  const symptoms = found.symptoms.map((line) => clip(redact(line).trim(), 2000)).filter((line) => line.length > 0)
  const operation = input.operation ?? found.subject
  const evidenceIDs = [...(last.evidenceIDs ?? [])]
  const strategies = [...history, last].flatMap((item) => (item.strategy ? [item.strategy] : []))
  return {
    schemaVersion: Orchestration.SchemaVersion.make(1),
    id: Orchestration.FailureRecordID.create(),
    runID: input.runID,
    ...(input.nodeID ? { nodeID: input.nodeID } : {}),
    ...(input.taskID ? { taskID: input.taskID } : {}),
    ...(input.sessionID ? { sessionID: input.sessionID } : {}),
    ...(input.agent ? { agent: input.agent } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.skill ? { skill: input.skill } : {}),
    ...(input.tool ? { tool: input.tool } : {}),
    ...(operation ? { operation: clip(redact(operation), 500) } : {}),
    kind: found.kind,
    failureClass: Orchestration.FAILURE_CLASS[found.kind],
    symptoms: symptoms.length > 0 ? symptoms : [found.kind],
    fingerprint: fingerprint(found),
    evidenceIDs,
    evidenceRefs: [...(last.evidenceRefs ?? [])],
    ...(strategies.length > 0 ? { attemptedStrategy: strategies[strategies.length - 1] } : {}),
    retryHistory: history.map((item) => {
      const earlier = classify(item.signal)
      return {
        attempt: item.attempt,
        kind: earlier.kind,
        fingerprint: fingerprint(earlier),
        ...(item.strategy ? { strategy: item.strategy } : {}),
        timestamp: item.timestamp,
      }
    }),
    cause: {
      summary: clip(redact(`${found.kind}${found.subject ? ` in ${found.subject}` : ""}: ${symptoms[0] ?? "no symptom recorded"}`), 500),
      confidence: found.confidence,
      status: found.confidence >= TYPED && evidenceIDs.length > 0 ? "confirmed" : "suspected",
      source: "classifier",
      evidenceIDs,
    },
    ...(input.recovery ? { recovery: { ...input.recovery, reason: clip(redact(input.recovery.reason), 500) } } : {}),
    timestamp: last.timestamp,
  }
}

/**
 * Admits a model-proposed diagnosis. Only evidence ids the store still validates are kept, and the cause is confirmed
 * only when the model asked for it and at least one of them remains; speculation stays suspected.
 */
export const admitCause = (
  proposal: { readonly summary: string; readonly confidence: number; readonly confirmed: boolean; readonly evidenceIDs: ReadonlyArray<Orchestration.VerificationEvidenceID> },
  validate: (id: Orchestration.VerificationEvidenceID) => Effect.Effect<boolean, Error>,
) =>
  Effect.gen(function* () {
    const evidenceIDs = yield* Effect.filter(proposal.evidenceIDs, (id) => validate(id).pipe(Effect.orElseSucceed(() => false)))
    return {
      summary: clip(proposal.summary, 500),
      confidence: Math.min(1, Math.max(0, proposal.confidence)),
      status: proposal.confirmed && evidenceIDs.length > 0 ? "confirmed" : "suspected",
      source: "model",
      evidenceIDs,
    } satisfies Orchestration.FailureCause
  })

// ---------------------------------------------------------------- signal shapes

const EXECUTION: Record<"timeout" | "cancelled" | "budget", Classification> = {
  timeout: { kind: "timeout", symptoms: ["the node ran past its wall-clock limit"], confidence: TYPED },
  cancelled: { kind: "interrupted", symptoms: ["the node was interrupted from outside (cancel or kill switch)"], confidence: TYPED },
  budget: { kind: "resource_exhausted", symptoms: ["the run's budget was exceeded"], confidence: TYPED },
}

/** The laptop audit's own vocabulary, read as the shared kinds where they overlap. */
const LAPTOP: Record<LaptopAudit.FailureClass, Orchestration.FailureKind> = {
  not_found: "tool_error",
  stale_ref: "stale_input",
  no_effect: "tool_error",
  blocked_by_dialog: "interrupted",
  timeout: "timeout",
  permission_denied: "permission_denied",
  policy_denied: "permission_denied",
  injection_blocked: "permission_denied",
  budget_exceeded: "resource_exhausted",
  loop_detected: "deadlock",
  stall_detected: "deadlock",
  error: "unknown",
}

/** `AIError` reasons, as `classifyProviderFailure` assigns them. */
const PROVIDER: Record<AIError["reason"]["_tag"], Orchestration.FailureKind> = {
  RateLimit: "rate_limit",
  QuotaExceeded: "rate_limit",
  ContextOverflow: "context_exhausted",
  PayloadTooLarge: "context_exhausted",
  MediaLimit: "context_exhausted",
  InvalidReasoning: "invalid_model_response",
  InvalidRequest: "harness_defect",
  Authentication: "auth_failure",
  ContentFilter: "invalid_model_response",
  Provider: "provider_outage",
  InvalidOutput: "invalid_model_response",
  Timeout: "timeout",
  Network: "provider_outage",
  Unsupported: "incompatible_version",
  ProviderConfiguration: "env_missing",
  Incomplete: "invalid_model_response",
  StructuredOutput: "invalid_model_response",
  JobIncomplete: "provider_outage",
}

/** `SessionError.Error.type` values written by `toSessionError`. */
const SESSION: Record<string, Orchestration.FailureKind> = {
  "provider.rate-limit": "rate_limit",
  "provider.quota": "rate_limit",
  "provider.free-limit": "rate_limit",
  "provider.go-limit": "rate_limit",
  "provider.chatgpt-limit": "rate_limit",
  "provider.chatgpt-workspace-limit": "rate_limit",
  "provider.budget-limit": "resource_exhausted",
  "provider.model-budget-limit": "resource_exhausted",
  "provider.auth": "auth_failure",
  "provider.go-access": "auth_failure",
  "provider.go-active": "auth_failure",
  "provider.content-filter": "invalid_model_response",
  "provider.invalid-output": "invalid_model_response",
  "provider.internal": "provider_outage",
  "provider.unknown": "provider_outage",
  "provider.transport": "provider_outage",
  "provider.timeout": "timeout",
  "provider.unsupported-operation": "incompatible_version",
  "provider.no-route": "env_missing",
  "permission.rejected": "permission_denied",
}

const EXPIRED = /\bexpired?\b.*\b(token|credential|session|key|grant|login)|\b(token|credential|session|key|grant|login)\b.*\bexpired?\b/i
const AUTH = /\b401\b|unauthori[sz]ed|invalid (api )?key|authentication failed/i
// shortcut: a few common overflow phrases; a typed `AIError` (ContextOverflow) is authoritative when the error object is at hand.
const OVERFLOW = /context[ _](length|window)|maximum context|prompt is too long|too many tokens|exceeds? the model'?s? (context|maximum)/i
const DENIED = /Harness protection refused|permission denied|EACCES|EPERM|operation not permitted/i
const RESOURCES = /ENOSPC|no space left|out of memory|heap out of memory|ENOMEM|EMFILE|too many open files/i
const NO_COMMAND = /command not found|not recognized as an internal or external command/i
const MISSING = new RegExp(`${NO_COMMAND.source}|ENOENT|No such file or directory`, "i")
// A check runs the worker's code, so only the host's own limits are the environment's; a heap blowup or SIGKILL is the code's.
const HOST_RESOURCES = /ENOSPC|no space left|ENOMEM|EMFILE|too many open files/i
const DEPENDENCY = /cannot find module|module not found|could not resolve|unresolved import|failed to resolve import|ERESOLVE|no matching version|missing dependency|package .* not found/i
// An unresolved relative or absolute specifier is the worker's own import, not a missing package.
const LOCAL_IMPORT = /(cannot find module|module not found|could not resolve|can't resolve|failed to resolve import)\W+\.{0,2}\//i
const VERSION = /EBADENGINE|unsupported engine|incompatible (node|engine|version)|peer dep|requires .*version|version mismatch/i
const TIMED_OUT = /timed out|timeout/i
const TEST_COMMAND = /\btest\b|\bjest\b|\bvitest\b|\bpytest\b|\bmocha\b|\bspec\b/i
const BUILD_COMMAND = /\bbuild\b|\btsc\b|typecheck|\bcompile\b|\bmake\b|\blint\b|\bcheck\b|cargo (build|check)|go (build|vet)/i
const OUT_OF_SCOPE = /outside the write scope/i

function fromError(error: unknown): Classification {
  if (error instanceof AIError)
    return {
      kind: PROVIDER[error.reason._tag],
      symptoms: [error.reason.message],
      subject: error.reason._tag,
      confidence: TYPED,
      ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }),
    }
  if (error instanceof Permission.BlockedError || error instanceof Permission.CorrectedError || error instanceof Permission.DeclinedError)
    return { kind: "permission_denied", symptoms: [error.message || "permission declined"], subject: error instanceof Permission.BlockedError ? error.permission : undefined, confidence: TYPED }
  return fromMessage(error instanceof Error ? error.message : String(error))
}

function fromSession(error: SessionError.Error): Classification {
  const typed = SESSION[error.type]
  const symptoms = [error.message, ...(error.status ? [`HTTP ${error.status}`] : [])]
  if (typed === "auth_failure" && EXPIRED.test(error.message)) return { kind: "credential_expired", symptoms, subject: error.type, confidence: TYPED }
  if (typed) return { kind: typed, symptoms, subject: error.type, confidence: TYPED, ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }) }
  // `toSessionError` folds context overflow into invalid-request; anything else it rejected is a request the harness built wrong.
  if (error.type === "provider.invalid-request")
    return OVERFLOW.test(`${error.message}\n${error.response?.body ?? ""}`)
      ? { kind: "context_exhausted", symptoms, subject: error.type, confidence: PHRASE }
      : { kind: "harness_defect", symptoms, subject: error.type, confidence: PHRASE }
  const message = fromMessage(error.message)
  if (error.type === "tool.execution") return { ...message, kind: message.kind === "unknown" ? "tool_error" : message.kind, subject: error.type }
  return { ...message, subject: error.type }
}

function fromVerification(
  checks: ReadonlyArray<{ readonly command: string; readonly exitCode?: number; readonly output: string }>,
  findings: ReadonlyArray<string>,
): Classification {
  const failed = checks[0]
  if (failed) return { ...fromCheck(failed.command, failed.exitCode, failed.output), subject: failed.command }
  const scope = findings.find((line) => OUT_OF_SCOPE.test(line))
  if (scope) return { kind: "ownership_conflict", symptoms: [scope], confidence: TYPED }
  return { kind: "verification_fail", symptoms: findings.length > 0 ? [...findings] : ["the verifier rejected the work"], confidence: TYPED }
}

function fromCheck(command: string, exitCode: number | undefined, output: string): Classification {
  const symptoms = [output || `\`${command}\` exited ${exitCode ?? "without starting"}`]
  const kind = ((): Orchestration.FailureKind => {
    if (exitCode === undefined) return TIMED_OUT.test(output) ? "timeout" : "env_missing"
    // A missing file in a test's own output is the test's failure, so only a missing command means the environment.
    if (exitCode === 127 || NO_COMMAND.test(output)) return "env_missing"
    if (exitCode === 124) return "timeout"
    if (HOST_RESOURCES.test(output)) return "resource_exhausted"
    if (DEPENDENCY.test(output) && !LOCAL_IMPORT.test(output)) return "invalid_dependency"
    if (VERSION.test(output)) return "incompatible_version"
    if (TEST_COMMAND.test(command)) return "test_failed"
    if (BUILD_COMMAND.test(command)) return "build_failed"
    return "verification_fail"
  })()
  return { kind, symptoms, confidence: TYPED }
}

function fromMessage(message: string): Classification {
  const symptoms = [message || "no message"]
  const phrase = (kind: Orchestration.FailureKind): Classification => ({ kind, symptoms, confidence: PHRASE })
  if (DENIED.test(message)) return phrase("permission_denied")
  if (EXPIRED.test(message)) return phrase("credential_expired")
  if (AUTH.test(message)) return phrase("auth_failure")
  if (OVERFLOW.test(message)) return phrase("context_exhausted")
  if (RESOURCES.test(message)) return phrase("resource_exhausted")
  // The capacity pool's own reading of provider messages, so both agree on what a rate limit or an outage looks like.
  const provider = AgentManager.failureKind(message)
  if (provider === "rate_limited") return phrase("rate_limit")
  if (provider === "unavailable") return phrase("provider_outage")
  if (TIMED_OUT.test(message)) return phrase("timeout")
  if (MISSING.test(message)) return phrase("env_missing")
  return { kind: "unknown", symptoms, confidence: NONE }
}

function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>")
    .replace(/\b[a-z]{2,4}_[a-z0-9]{8,}\b/g, "<id>")
    .replace(/\b[0-9a-f]{7,}\b/g, "<hash>")
    .replace(/(?:[a-z]:)?[\\/][^\s:'"`)]+/g, "<path>")
    .replace(/[0-9]+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
