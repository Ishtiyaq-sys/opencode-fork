export * as Blackboard from "./blackboard.js"

import { createHash } from "node:crypto"
import { and, asc, desc, eq } from "drizzle-orm"
import { Clock, Context, Effect, Layer, Result, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Orchestration } from "@opencode/schema/orchestration"
import type { SessionID } from "@opencode/schema/session-id"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { BlackboardEntryTable } from "./sql.js"

const PROTECTED_PREFIXES: ReadonlyArray<string> = [
  "keel:",
  "keel.",
  "keel/",
  "__keel",
  "system:keel",
  "kernel:protected",
  "kernel.protected",
  "__kernel",
]

const DEFAULT_READ_LIMIT = 50
const MAX_READ_LIMIT = 200
const DEFAULT_SUMMARY_CHARS = 240
const CHARS_PER_TOKEN = 4

export class ValidationError extends Schema.TaggedError<ValidationError>()("Blackboard.ValidationError", {
  message: Schema.String,
}) {}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("Blackboard.NotFoundError", {
  id: Schema.String,
  message: Schema.String,
}) {}

export class UnauthorizedAccessError extends Schema.TaggedError<UnauthorizedAccessError>()(
  "Blackboard.UnauthorizedAccessError",
  {
    message: Schema.String,
  },
) {}

export class ConcurrencyConflictError extends Schema.TaggedError<ConcurrencyConflictError>()(
  "Blackboard.ConcurrencyConflictError",
  {
    entryID: Schema.String,
    expectedRevision: Schema.Int,
    actualRevision: Schema.Int,
    message: Schema.String,
  },
) {}

export class EvidenceRequiredError extends Schema.TaggedError<EvidenceRequiredError>()(
  "Blackboard.EvidenceRequiredError",
  {
    message: Schema.String,
  },
) {}

export class VerifiedFactProtectedError extends Schema.TaggedError<VerifiedFactProtectedError>()(
  "Blackboard.VerifiedFactProtectedError",
  {
    entryID: Schema.String,
    message: Schema.String,
  },
) {}

export class ProtectedStateError extends Schema.TaggedError<ProtectedStateError>()("Blackboard.ProtectedStateError", {
  scope: Schema.String,
  key: Schema.String,
  message: Schema.String,
}) {}

export type Error =
  | ValidationError
  | NotFoundError
  | UnauthorizedAccessError
  | ConcurrencyConflictError
  | EvidenceRequiredError
  | VerifiedFactProtectedError
  | ProtectedStateError

export const Event = {
  Written: Orchestration.LiveEvent.BlackboardWritten,
  Promoted: Orchestration.LiveEvent.BlackboardPromoted,
  Superseded: Orchestration.LiveEvent.BlackboardSuperseded,
  ContradictionDetected: Orchestration.LiveEvent.BlackboardContradiction,
}

export interface CallerContext {
  readonly projectID?: string
  readonly runID?: Orchestration.RunID
  readonly callerNodeID?: Orchestration.NodeID
  readonly callerSessionID?: SessionID
  readonly callerRole?: string
  /** Explicit cross-run authorization for orchestrator/verifier queries; defaults to false. */
  readonly allowCrossRun?: boolean
  /** Explicit operator authorization for Location-scoped human read routes. */
  readonly allowAllReaders?: boolean
}

export interface RecordEntry extends Orchestration.BlackboardEntry {
  readonly projectID?: string
  readonly authorSessionID?: SessionID
  readonly summary: string
  readonly contentHash: string
  readonly handle: Orchestration.BlackboardRef
  readonly scopedHandle: string
  readonly evidenceRefs?: ReadonlyArray<Orchestration.ResourceRef>
  readonly supersedesID?: Orchestration.BlackboardEntryID
  readonly supersededByID?: Orchestration.BlackboardEntryID
  readonly contradictsID?: Orchestration.BlackboardEntryID
  readonly observedAt: number
  readonly validUntil?: number
  readonly authorizedReaders?: ReadonlyArray<string>
  readonly handoffToNodeID?: Orchestration.NodeID
}

export interface EntrySummary {
  readonly id: Orchestration.BlackboardEntryID
  readonly runID: Orchestration.RunID
  readonly handle: Orchestration.BlackboardRef
  readonly scopedHandle: string
  readonly authorNodeID: Orchestration.NodeID
  readonly kind: Orchestration.BlackboardEntryKind
  readonly scope: string
  readonly key: string
  readonly summary: string
  readonly confidence: number
  readonly status: Orchestration.EpistemicStatus
  readonly verified: boolean
  readonly revision: number
  readonly evidenceID?: Orchestration.VerificationEvidenceID
  readonly artifactRef?: Orchestration.ResourceRef
  readonly contradictsID?: Orchestration.BlackboardEntryID
  readonly handoffToNodeID?: Orchestration.NodeID
  readonly observedAt: number
  readonly validUntil?: number
  readonly timeCreated: number
  readonly timeUpdated: number
}

export interface WriteInput {
  readonly runID: Orchestration.RunID
  readonly projectID?: string
  readonly authorNodeID: Orchestration.NodeID
  readonly authorSessionID?: SessionID
  readonly kind: Orchestration.BlackboardEntryKind
  readonly scope: string
  readonly key: string
  readonly summary?: string
  readonly value: Schema.Json
  readonly confidence?: number
  readonly verified?: boolean
  readonly status?: Orchestration.EpistemicStatus
  readonly evidenceID?: Orchestration.VerificationEvidenceID
  readonly evidenceRefs?: ReadonlyArray<Orchestration.ResourceRef>
  readonly artifactRef?: Orchestration.ResourceRef
  readonly expectedRevision?: number
  readonly observedAt?: number
  readonly validUntil?: number
  readonly authorizedReaders?: ReadonlyArray<string>
  readonly handoffToNodeID?: Orchestration.NodeID
  readonly permissionScope?: Orchestration.PermissionScope
  readonly correlation?: Orchestration.Correlation
  readonly provenance?: Orchestration.Provenance
  readonly metadata?: Orchestration.ExtensibleMetadata
  readonly now?: number
}

export interface WriteResult {
  readonly entry: RecordEntry
  readonly handle: Orchestration.BlackboardRef
  readonly scopedHandle: string
  readonly deduplicated: boolean
  readonly supersededEntryID?: Orchestration.BlackboardEntryID
  readonly contradictions: ReadonlyArray<Orchestration.BlackboardEntryID>
}

export interface PromoteInput {
  readonly entryID: Orchestration.BlackboardEntryID
  readonly evidenceID: Orchestration.VerificationEvidenceID
  readonly actor: string
  readonly caller: CallerContext
  readonly summary?: string
  readonly value?: Schema.Json
  readonly confidence?: number
  readonly evidenceRefs?: ReadonlyArray<Orchestration.ResourceRef>
  readonly now?: number
}

export interface PromoteResult {
  readonly entry: RecordEntry
  readonly handle: Orchestration.BlackboardRef
  readonly supersededEntryID: Orchestration.BlackboardEntryID
}

export interface ReviseInput {
  readonly entryID: Orchestration.BlackboardEntryID
  readonly expectedRevision: number
  readonly authorNodeID: Orchestration.NodeID
  readonly authorSessionID?: SessionID
  readonly caller: CallerContext
  readonly kind?: Orchestration.BlackboardEntryKind
  readonly summary?: string
  readonly value: Schema.Json
  readonly confidence?: number
  readonly verified?: boolean
  readonly evidenceID?: Orchestration.VerificationEvidenceID
  readonly evidenceRefs?: ReadonlyArray<Orchestration.ResourceRef>
  readonly artifactRef?: Orchestration.ResourceRef
  readonly validUntil?: number
  readonly authorizedReaders?: ReadonlyArray<string>
  readonly handoffToNodeID?: Orchestration.NodeID
  readonly now?: number
}

export interface ReadQuery {
  readonly runID: Orchestration.RunID
  readonly scope?: string
  readonly key?: string
  readonly keys?: ReadonlyArray<string>
  readonly kinds?: ReadonlyArray<Orchestration.BlackboardEntryKind>
  readonly statuses?: ReadonlyArray<Orchestration.EpistemicStatus>
  readonly verifiedOnly?: boolean
  readonly authorNodeID?: Orchestration.NodeID
  readonly handoffToNodeID?: Orchestration.NodeID
  readonly query?: string
  readonly includeSuperseded?: boolean
  readonly includeExpired?: boolean
  readonly detail?: "summary" | "full"
  readonly limit?: number
  readonly offset?: number
  readonly maxBytes?: number
  readonly maxTokens?: number
  readonly now?: number
}

export interface ReadResult {
  readonly items: ReadonlyArray<EntrySummary | RecordEntry>
  readonly total: number
  readonly offset: number
  readonly limit: number
  readonly hasMore: boolean
  readonly truncated: boolean
}

export type ParsedHandle =
  | { readonly kind: "id"; readonly runID: Orchestration.RunID; readonly entryID: Orchestration.BlackboardEntryID }
  | { readonly kind: "scoped"; readonly scope: string; readonly key: string }

export interface ProjectListQuery {
  readonly projectID?: string
  readonly runID?: Orchestration.RunID
  readonly scope?: string
  readonly kind?: Orchestration.BlackboardEntryKind
  readonly status?: Orchestration.EpistemicStatus
  readonly query?: string
  readonly includeSuperseded?: boolean
  /** Every entry at once, for ranking them all; `limit` is then not used. */
  readonly all?: boolean
  readonly limit?: number
  readonly offset?: number
}

export interface ProjectListResult {
  readonly items: ReadonlyArray<RecordEntry>
  readonly total: number
  readonly counts: {
    readonly fact: number
    readonly assumption: number
    readonly finding: number
    readonly decision: number
    readonly artifact_ref: number
    readonly contradictions: number
  }
}

export interface Interface {
  readonly write: (input: WriteInput) => Effect.Effect<WriteResult, Error>
  readonly promote: (input: PromoteInput) => Effect.Effect<PromoteResult, Error>
  readonly revise: (input: ReviseInput) => Effect.Effect<WriteResult, Error>
  readonly get: (id: Orchestration.BlackboardEntryID, caller: CallerContext) => Effect.Effect<RecordEntry, Error>
  readonly read: (query: ReadQuery, caller: CallerContext) => Effect.Effect<ReadResult, Error>
  readonly listProject: (query: ProjectListQuery) => Effect.Effect<ProjectListResult>
  readonly resolveHandle: (handle: string, caller: CallerContext) => Effect.Effect<RecordEntry, Error>
  readonly history: (
    runID: Orchestration.RunID,
    scope: string,
    key: string,
    caller: CallerContext,
  ) => Effect.Effect<ReadonlyArray<RecordEntry>, Error>
  readonly contradictions: (
    runID: Orchestration.RunID,
    caller: CallerContext,
  ) => Effect.Effect<ReadonlyArray<RecordEntry>, Error>
  readonly handoffs: (
    runID: Orchestration.RunID,
    targetNodeID: Orchestration.NodeID,
    caller: CallerContext,
  ) => Effect.Effect<ReadonlyArray<RecordEntry>, Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Blackboard") {}

export function formatHandle(runID: Orchestration.RunID, entryID: Orchestration.BlackboardEntryID): Orchestration.BlackboardRef {
  return Orchestration.BlackboardRef.make(`blackboard://${runID}/${entryID}`)
}

export function formatScopedHandle(scope: string, key: string): string {
  return `blackboard://${scope}/${key}`
}

export function parseHandle(raw: string): ParsedHandle | undefined {
  const trimmed = raw.trim()
  if (!trimmed.startsWith("blackboard://")) return undefined
  const body = trimmed.slice("blackboard://".length)
  const slash = body.indexOf("/")
  if (slash <= 0 || slash === body.length - 1) return undefined
  const first = body.slice(0, slash)
  const second = body.slice(slash + 1)
  if (/^orn_[A-Za-z0-9_-]+$/.test(first) && /^blk_[A-Za-z0-9_-]+$/.test(second)) {
    return {
      kind: "id",
      runID: Orchestration.RunID.make(first),
      entryID: Orchestration.BlackboardEntryID.make(second),
    }
  }
  if (first.includes("..") || second.includes("..")) return undefined
  return { kind: "scoped", scope: first, key: second }
}

export function isProtectedNamespace(scope: string, key: string): boolean {
  const normalizedScope = scope.trim().toLowerCase()
  const normalizedKey = key.trim().toLowerCase()
  return PROTECTED_PREFIXES.some((prefix) => {
    const bare = prefix.replace(/[:./]$/, "")
    return (
      normalizedScope === bare ||
      normalizedScope.startsWith(prefix) ||
      normalizedKey === bare ||
      normalizedKey.startsWith(prefix)
    )
  })
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>).toSorted(([a], [b]) => a.localeCompare(b))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(",")}}`
}

function computeContentHash(kind: string, scope: string, key: string, value: Schema.Json): string {
  return createHash("sha256")
    .update(`${kind}\0${scope}\0${key}\0${canonicalStringify(value)}`)
    .digest("hex")
}

function deriveSummary(summary: string | undefined, key: string, value: Schema.Json): string {
  const trimmed = summary?.trim()
  if (trimmed && trimmed.length > 0) return trimmed.slice(0, DEFAULT_SUMMARY_CHARS)
  const serialized = typeof value === "string" ? value : JSON.stringify(value)
  const text = `${key}: ${serialized}`
  return text.length <= DEFAULT_SUMMARY_CHARS ? text : `${text.slice(0, DEFAULT_SUMMARY_CHARS - 3)}...`
}

type TableRow = typeof BlackboardEntryTable.$inferSelect

function toRecord(row: TableRow): RecordEntry {
  const handle = formatHandle(row.run_id, row.id)
  return {
    schemaVersion: Orchestration.SchemaVersion.make(row.schema_version),
    id: row.id,
    runID: row.run_id,
    ...(row.project_id === null ? {} : { projectID: row.project_id }),
    authorNodeID: row.author_node_id,
    ...(row.author_session_id === null ? {} : { authorSessionID: row.author_session_id }),
    kind: row.kind,
    scope: row.scope,
    key: row.key,
    summary: row.summary,
    value: row.value_json,
    contentHash: row.content_hash,
    confidence: Orchestration.UnitInterval.make(row.confidence),
    status: row.status,
    verified: row.verified,
    ...(row.evidence_id === null ? {} : { evidenceID: row.evidence_id }),
    ...(row.evidence_refs_json === null ? {} : { evidenceRefs: row.evidence_refs_json }),
    ...(row.artifact_ref === null ? {} : { artifactRef: row.artifact_ref }),
    revision: Orchestration.Revision.make(row.revision),
    ...(row.previous_revision === null ? {} : { previousRevision: row.previous_revision }),
    ...(row.supersedes_id === null ? {} : { supersedesID: row.supersedes_id }),
    ...(row.superseded_by_id === null ? {} : { supersededByID: row.superseded_by_id }),
    ...(row.contradicts_id === null ? {} : { contradictsID: row.contradicts_id }),
    observedAt: row.observed_at,
    ...(row.valid_until === null ? {} : { validUntil: row.valid_until }),
    ...(row.authorized_readers_json === null ? {} : { authorizedReaders: row.authorized_readers_json }),
    ...(row.handoff_to_node_id === null ? {} : { handoffToNodeID: row.handoff_to_node_id }),
    ...(row.permission_scope_json === null ? {} : { permissionScope: row.permission_scope_json }),
    ...(row.correlation_json === null ? {} : { correlation: row.correlation_json }),
    ...(row.provenance_json === null ? {} : { provenance: row.provenance_json }),
    ...(row.metadata_json === null ? {} : { metadata: row.metadata_json }),
    handle,
    scopedHandle: formatScopedHandle(row.scope, row.key),
    timeCreated: row.time_created,
    timeUpdated: row.time_updated,
  }
}

function toSummary(entry: RecordEntry): EntrySummary {
  return {
    id: entry.id,
    runID: entry.runID,
    handle: entry.handle,
    scopedHandle: entry.scopedHandle,
    authorNodeID: entry.authorNodeID,
    kind: entry.kind,
    scope: entry.scope,
    key: entry.key,
    summary: entry.summary,
    confidence: entry.confidence,
    status: entry.status,
    verified: entry.verified,
    revision: entry.revision,
    ...(entry.evidenceID === undefined ? {} : { evidenceID: entry.evidenceID }),
    ...(entry.artifactRef === undefined ? {} : { artifactRef: entry.artifactRef }),
    ...(entry.contradictsID === undefined ? {} : { contradictsID: entry.contradictsID }),
    ...(entry.handoffToNodeID === undefined ? {} : { handoffToNodeID: entry.handoffToNodeID }),
    observedAt: entry.observedAt,
    ...(entry.validUntil === undefined ? {} : { validUntil: entry.validUntil }),
    timeCreated: entry.timeCreated,
    timeUpdated: entry.timeUpdated,
  }
}

function isAuthorized(entry: RecordEntry, caller: CallerContext): boolean {
  if (entry.projectID !== undefined && caller.projectID !== entry.projectID) return false
  if (!caller.allowCrossRun && caller.runID !== undefined && caller.runID !== entry.runID) return false
  if (caller.allowAllReaders) return true
  if (entry.authorizedReaders === undefined || entry.authorizedReaders.length === 0) return true
  if (entry.authorizedReaders.includes("*")) return true
  if (caller.callerNodeID !== undefined && caller.callerNodeID === entry.authorNodeID) return true
  if (caller.callerSessionID !== undefined && caller.callerSessionID === entry.authorSessionID) return true
  const identities = [caller.callerNodeID, caller.callerSessionID, caller.callerRole].filter(
    (item): item is string => item !== undefined && item.length > 0,
  )
  return identities.some((identity) => entry.authorizedReaders?.includes(identity) ?? false)
}

function assertAuthorized(entry: RecordEntry, caller: CallerContext): Effect.Effect<void, UnauthorizedAccessError> {
  if (isAuthorized(entry, caller)) return Effect.void
  return Effect.fail(
    new UnauthorizedAccessError({
      message: `Unauthorized access to blackboard entry ${entry.id} in scope "${entry.scope}"`,
    }),
  )
}

function validateSchemaEntry(entry: RecordEntry): Effect.Effect<void, ValidationError> {
  const checked = Orchestration.decodeValidated(Orchestration.BlackboardEntry, entry)
  if (Result.isFailure(checked)) {
    return Effect.fail(new ValidationError({ message: checked.failure.message }))
  }
  return Effect.void
}

function normalizeAuthorizedReaders(
  readers: ReadonlyArray<string> | undefined,
  authorNodeID: Orchestration.NodeID,
  handoffToNodeID: Orchestration.NodeID | undefined,
): ReadonlyArray<string> | undefined {
  if (readers === undefined) return undefined
  const cleaned = readers.map((item) => item.trim()).filter((item) => item.length > 0)
  if (cleaned.length === 0) return undefined
  if (cleaned.includes("*")) return ["*"]
  return [...new Set([...cleaned, authorNodeID, ...(handoffToNodeID ? [handoffToNodeID] : [])])]
}

function matchesSearch(entry: RecordEntry, query: string): boolean {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
  if (tokens.length === 0) return true
  const haystack = `${entry.scope} ${entry.key} ${entry.summary} ${JSON.stringify(entry.value)}`.toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

function applyBudget<T>(
  items: ReadonlyArray<T>,
  maxBytes: number | undefined,
  maxTokens: number | undefined,
): { readonly items: ReadonlyArray<T>; readonly truncated: boolean } {
  const limitBytes =
    maxBytes !== undefined && maxTokens !== undefined
      ? Math.min(maxBytes, maxTokens * CHARS_PER_TOKEN)
      : maxBytes !== undefined
        ? maxBytes
        : maxTokens !== undefined
          ? maxTokens * CHARS_PER_TOKEN
          : undefined
  if (limitBytes === undefined) return { items, truncated: false }
  const kept: Array<T> = []
  let used = 0
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item), "utf8")
    if (kept.length > 0 && used + size > limitBytes) {
      return { items: kept, truncated: true }
    }
    kept.push(item)
    used += size
  }
  return { items: kept, truncated: false }
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const bus = yield* Bus.Service
    const db = database.db

    const write = Effect.fn("Blackboard.write")(function* (input: WriteInput) {
      const scope = input.scope.trim()
      const key = input.key.trim()
      if (scope.length === 0 || key.length === 0) {
        return yield* new ValidationError({ message: "Blackboard scope and key must be non-empty" })
      }
      if (isProtectedNamespace(scope, key)) {
        return yield* new ProtectedStateError({
          scope,
          key,
          message: `Blackboard scope "${scope}" / key "${key}" targets protected Keel or kernel state`,
        })
      }

      const confidence = input.confidence ?? (input.kind === "assumption" ? 0.5 : 0.75)
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        return yield* new ValidationError({ message: `Confidence must be within [0, 1], received ${confidence}` })
      }

      // Deterministic epistemic enforcement: assumptions are never verified on initial write, and verified facts require evidence.
      if (input.status === "superseded") {
        return yield* new ValidationError({
          message: 'Cannot write a new blackboard entry directly with status "superseded"',
        })
      }
      const requestedVerified = input.verified === true || input.status === "verified"
      if (input.kind === "assumption" && requestedVerified) {
        return yield* new EvidenceRequiredError({
          message: "Assumptions cannot be marked verified directly; use promote() with verification evidence",
        })
      }
      if (requestedVerified && input.evidenceID === undefined) {
        return yield* new EvidenceRequiredError({
          message: "Verified blackboard entries require a valid evidenceID; record as an assumption or unverified finding first",
        })
      }
      if (input.kind === "artifact_ref" && input.artifactRef === undefined) {
        return yield* new ValidationError({
          message: "Blackboard entries of kind artifact_ref must provide artifactRef",
        })
      }

      const verified = requestedVerified
      const requestedStatus: Orchestration.EpistemicStatus =
        input.status ?? (verified ? "verified" : "unverified")
      const now = input.now ?? (yield* Clock.currentTimeMillis)
      const observedAt = input.observedAt ?? now
      if (input.validUntil !== undefined && input.validUntil < observedAt) {
        return yield* new ValidationError({ message: "validUntil cannot precede observedAt" })
      }

      const summary = deriveSummary(input.summary, key, input.value)
      const contentHash = computeContentHash(input.kind, scope, key, input.value)
      const authorizedReaders = normalizeAuthorizedReaders(
        input.authorizedReaders,
        input.authorNodeID,
        input.handoffToNodeID,
      )
      const provenance: Orchestration.Provenance = input.provenance ?? {
        source: "specialist",
        actor: input.authorNodeID,
        nodeID: input.authorNodeID,
        ...(input.authorSessionID ? { sessionID: input.authorSessionID } : {}),
        ...(input.evidenceRefs && input.evidenceRefs.length > 0 ? { sourceRefs: [...input.evidenceRefs] } : {}),
      }

      const txResult = yield* db
        .transaction((tx) =>
          Effect.gen(function* () {
            const existingRows = yield* tx
              .select()
              .from(BlackboardEntryTable)
              .where(
                and(
                  eq(BlackboardEntryTable.run_id, input.runID),
                  eq(BlackboardEntryTable.scope, scope),
                  eq(BlackboardEntryTable.key, key),
                ),
              )
              .orderBy(desc(BlackboardEntryTable.revision), desc(BlackboardEntryTable.time_created))
              .all()

            const activeRows = existingRows.filter((row) => row.status !== "superseded")
            const latest = existingRows[0]

            // Duplicate detection: identical active content deduplicates cleanly without inflating history.
            if (input.expectedRevision === undefined) {
              const duplicate = activeRows.find(
                (row) =>
                  row.kind === input.kind &&
                  row.content_hash === contentHash &&
                  row.verified === verified &&
                  row.evidence_id === (input.evidenceID ?? null),
              )
              if (duplicate) {
                const record = toRecord(duplicate)
                return {
                  entry: record,
                  handle: record.handle,
                  scopedHandle: record.scopedHandle,
                  deduplicated: true,
                  contradictions: [] as ReadonlyArray<Orchestration.BlackboardEntryID>,
                  supersededEntryID: undefined as Orchestration.BlackboardEntryID | undefined,
                  contradictedID: undefined as Orchestration.BlackboardEntryID | undefined,
                }
              }
            }

            if (input.expectedRevision !== undefined) {
              const actualRevision = latest?.revision ?? 0
              if (actualRevision !== input.expectedRevision) {
                return yield* new ConcurrencyConflictError({
                  entryID: latest?.id ?? `${input.runID}/${scope}/${key}`,
                  expectedRevision: input.expectedRevision,
                  actualRevision,
                  message: `Expected revision ${input.expectedRevision} for ${scope}/${key}, found ${actualRevision}`,
                })
              }
            }

            const existingVerifiedFact = activeRows.find((row) => row.verified && row.kind === "fact")
            const conflictingOtherAuthor = activeRows.find(
              (row) => row.author_node_id !== input.authorNodeID && row.content_hash !== contentHash,
            )
            const sameAuthorActive = activeRows.find((row) => row.author_node_id === input.authorNodeID)

            // No silent replacement of verified facts: replacing a verified fact requires expectedRevision, verified: true, and new evidenceID.
            if (existingVerifiedFact && existingVerifiedFact.content_hash !== contentHash) {
              const isExplicitRevision =
                input.expectedRevision !== undefined && verified && input.evidenceID !== undefined
              const isDifferentAuthorClaim =
                input.authorNodeID !== existingVerifiedFact.author_node_id && input.expectedRevision === undefined
              if (!isExplicitRevision && (!isDifferentAuthorClaim || input.kind === "fact")) {
                return yield* new VerifiedFactProtectedError({
                  entryID: existingVerifiedFact.id,
                  message: `Cannot silently replace verified fact ${existingVerifiedFact.id}; use revise() with expectedRevision, verified: true, and new evidenceID`,
                })
              }
            }

            const revision = (latest?.revision ?? 0) + 1
            const previousRevision = latest ? latest.revision : undefined
            const supersedeTarget =
              input.expectedRevision !== undefined && latest && latest.status !== "superseded"
                ? latest
                : sameAuthorActive && !sameAuthorActive.verified
                  ? sameAuthorActive
                  : undefined
            const shouldSupersede = supersedeTarget !== undefined

            const contradictedRow =
              input.expectedRevision === undefined && conflictingOtherAuthor ? conflictingOtherAuthor : undefined

            const finalVerified = contradictedRow ? false : verified
            const finalStatus: Orchestration.EpistemicStatus = contradictedRow
              ? "disputed"
              : finalVerified
                ? "verified"
                : requestedStatus

            const entryID = Orchestration.BlackboardEntryID.create()
            const newRow: TableRow = {
              id: entryID,
              run_id: input.runID,
              project_id: input.projectID ?? null,
              author_node_id: input.authorNodeID,
              author_session_id: input.authorSessionID ?? null,
              kind: input.kind,
              scope,
              key,
              summary,
              value_json: input.value,
              content_hash: contentHash,
              confidence,
              status: finalStatus,
              verified: finalVerified,
              evidence_id: input.evidenceID ?? null,
              evidence_refs_json: input.evidenceRefs ?? null,
              artifact_ref: input.artifactRef ?? null,
              revision,
              previous_revision: previousRevision ?? null,
              supersedes_id: supersedeTarget ? supersedeTarget.id : null,
              superseded_by_id: null,
              contradicts_id: contradictedRow ? contradictedRow.id : null,
              observed_at: observedAt,
              valid_until: input.validUntil ?? null,
              authorized_readers_json: authorizedReaders ?? null,
              handoff_to_node_id: input.handoffToNodeID ?? null,
              permission_scope_json: input.permissionScope ?? null,
              correlation_json: input.correlation ?? null,
              provenance_json: provenance,
              metadata_json: input.metadata ?? null,
              schema_version: Orchestration.CURRENT_SCHEMA_VERSION,
              time_created: now,
              time_updated: now,
            }

            const record = toRecord(newRow)
            yield* validateSchemaEntry(record)

            yield* tx.insert(BlackboardEntryTable).values(newRow).run()

            if (shouldSupersede && supersedeTarget) {
              yield* tx
                .update(BlackboardEntryTable)
                .set({
                  status: "superseded",
                  superseded_by_id: entryID,
                  time_updated: now,
                })
                .where(eq(BlackboardEntryTable.id, supersedeTarget.id))
                .run()
            }

            return {
              entry: record,
              handle: record.handle,
              scopedHandle: record.scopedHandle,
              deduplicated: false,
              supersededEntryID: shouldSupersede && supersedeTarget ? supersedeTarget.id : undefined,
              contradictedID: contradictedRow?.id,
              contradictions: contradictedRow ? [contradictedRow.id] : ([] as ReadonlyArray<Orchestration.BlackboardEntryID>),
            }
          }),
        )
        .pipe(
          Effect.catch((error) =>
            error instanceof ValidationError ||
            error instanceof ConcurrencyConflictError ||
            error instanceof VerifiedFactProtectedError ||
            error instanceof EvidenceRequiredError ||
            error instanceof ProtectedStateError
              ? Effect.fail(error)
              : Effect.die(error),
          ),
        )

      // Publish committed events AFTER SQLite transaction commits so subscribers never observe rolled-back rows.
      if (!txResult.deduplicated) {
        const sessionField = txResult.entry.authorSessionID ? { sessionID: txResult.entry.authorSessionID } : {}
        yield* bus.publish(Event.Written, {
          runID: txResult.entry.runID,
          ...sessionField,
          entryID: txResult.entry.id,
          kind: txResult.entry.kind,
          scope: txResult.entry.scope,
          key: txResult.entry.key,
          revision: txResult.entry.revision,
          status: txResult.entry.status,
          verified: txResult.entry.verified,
          handle: txResult.handle,
        })
        if (txResult.supersededEntryID) {
          yield* bus.publish(Event.Superseded, {
            runID: txResult.entry.runID,
            ...sessionField,
            previousEntryID: txResult.supersededEntryID,
            replacementEntryID: txResult.entry.id,
            revision: txResult.entry.revision,
          })
        }
        if (txResult.contradictedID) {
          yield* bus.publish(Event.ContradictionDetected, {
            runID: txResult.entry.runID,
            ...sessionField,
            entryID: txResult.entry.id,
            contradictsEntryID: txResult.contradictedID,
            scope: txResult.entry.scope,
            key: txResult.entry.key,
            authorNodeID: txResult.entry.authorNodeID,
          })
        }
      }

      return {
        entry: txResult.entry,
        handle: txResult.handle,
        scopedHandle: txResult.scopedHandle,
        deduplicated: txResult.deduplicated,
        ...(txResult.supersededEntryID ? { supersededEntryID: txResult.supersededEntryID } : {}),
        contradictions: txResult.contradictions,
      }
    })

    const fetchRowByID = (id: Orchestration.BlackboardEntryID) =>
      db
        .select()
        .from(BlackboardEntryTable)
        .where(eq(BlackboardEntryTable.id, id))
        .get()
        .pipe(
          Effect.orDie,
          Effect.flatMap((row) =>
            row ? Effect.succeed(toRecord(row)) : Effect.fail(new NotFoundError({ id, message: `Blackboard entry not found: ${id}` })),
          ),
        )

    const promote = Effect.fn("Blackboard.promote")(function* (input: PromoteInput) {
      const existing = yield* fetchRowByID(input.entryID)
      yield* assertAuthorized(existing, input.caller)
      if (existing.status === "superseded") {
        return yield* new ConcurrencyConflictError({
          entryID: existing.id,
          expectedRevision: existing.revision,
          actualRevision: existing.revision + 1,
          message: `Cannot promote superseded blackboard entry ${existing.id}`,
        })
      }

      const now = input.now ?? (yield* Clock.currentTimeMillis)
      const value = input.value ?? existing.value
      const summary = deriveSummary(input.summary ?? existing.summary, existing.key, value)
      const confidence = input.confidence ?? 1
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        return yield* new ValidationError({ message: `Confidence must be within [0, 1], received ${confidence}` })
      }
      const contentHash = computeContentHash("fact", existing.scope, existing.key, value)

      const promoted = yield* db
        .transaction((tx) =>
          Effect.gen(function* () {
            const latest = yield* tx
              .select()
              .from(BlackboardEntryTable)
              .where(
                and(
                  eq(BlackboardEntryTable.run_id, existing.runID),
                  eq(BlackboardEntryTable.scope, existing.scope),
                  eq(BlackboardEntryTable.key, existing.key),
                ),
              )
              .orderBy(desc(BlackboardEntryTable.revision))
              .limit(1)
              .get()

            const currentTarget = yield* tx
              .select()
              .from(BlackboardEntryTable)
              .where(eq(BlackboardEntryTable.id, input.entryID))
              .get()
            if (!currentTarget || currentTarget.status === "superseded") {
              return yield* new ConcurrencyConflictError({
                entryID: input.entryID,
                expectedRevision: existing.revision,
                actualRevision: latest?.revision ?? existing.revision,
                message: `Blackboard entry ${input.entryID} was concurrently superseded`,
              })
            }

            const newID = Orchestration.BlackboardEntryID.create()
            const revision = (latest?.revision ?? existing.revision) + 1
            const newRow: TableRow = {
              id: newID,
              run_id: existing.runID,
              project_id: existing.projectID ?? null,
              author_node_id: input.caller.callerNodeID ?? existing.authorNodeID,
              author_session_id: input.caller.callerSessionID ?? existing.authorSessionID ?? null,
              kind: "fact",
              scope: existing.scope,
              key: existing.key,
              summary,
              value_json: value,
              content_hash: contentHash,
              confidence,
              status: "verified",
              verified: true,
              evidence_id: input.evidenceID,
              evidence_refs_json: input.evidenceRefs ?? existing.evidenceRefs ?? null,
              artifact_ref: existing.artifactRef ?? null,
              revision,
              previous_revision: existing.revision,
              supersedes_id: existing.id,
              superseded_by_id: null,
              contradicts_id: null,
              observed_at: now,
              valid_until: existing.validUntil ?? null,
              authorized_readers_json: existing.authorizedReaders ?? null,
              handoff_to_node_id: existing.handoffToNodeID ?? null,
              permission_scope_json: existing.permissionScope ?? null,
              correlation_json: existing.correlation ?? null,
              provenance_json: {
                source: "verifier",
                actor: input.actor,
                ...(input.caller.callerNodeID ? { nodeID: input.caller.callerNodeID } : {}),
                ...(input.caller.callerSessionID ? { sessionID: input.caller.callerSessionID } : {}),
              },
              metadata_json: existing.metadata ?? null,
              schema_version: Orchestration.CURRENT_SCHEMA_VERSION,
              time_created: now,
              time_updated: now,
            }

            const record = toRecord(newRow)
            yield* validateSchemaEntry(record)

            yield* tx.insert(BlackboardEntryTable).values(newRow).run()
            yield* tx
              .update(BlackboardEntryTable)
              .set({
                status: "superseded",
                superseded_by_id: newID,
                time_updated: now,
              })
              .where(eq(BlackboardEntryTable.id, existing.id))
              .run()

            return record
          }),
        )
        .pipe(
          Effect.catch((error) =>
            error instanceof ValidationError || error instanceof ConcurrencyConflictError
              ? Effect.fail(error)
              : Effect.die(error),
          ),
        )

      const promotedSessionID = promoted.authorSessionID ?? input.caller.callerSessionID
      yield* bus.publish(Event.Promoted, {
        runID: promoted.runID,
        ...(promotedSessionID === undefined ? {} : { sessionID: promotedSessionID }),
        entryID: promoted.id,
        supersededEntryID: existing.id,
        evidenceID: input.evidenceID,
        revision: promoted.revision,
        handle: promoted.handle,
      })

      return {
        entry: promoted,
        handle: promoted.handle,
        supersededEntryID: existing.id,
      }
    })

    const revise = Effect.fn("Blackboard.revise")(function* (input: ReviseInput) {
      const existing = yield* fetchRowByID(input.entryID)
      yield* assertAuthorized(existing, input.caller)
      if (existing.revision !== input.expectedRevision) {
        return yield* new ConcurrencyConflictError({
          entryID: existing.id,
          expectedRevision: input.expectedRevision,
          actualRevision: existing.revision,
          message: `Revision mismatch on ${existing.id}: expected ${input.expectedRevision}, actual ${existing.revision}`,
        })
      }
      if (existing.status === "superseded") {
        return yield* new ConcurrencyConflictError({
          entryID: existing.id,
          expectedRevision: input.expectedRevision,
          actualRevision: existing.revision + 1,
          message: `Cannot revise already superseded entry ${existing.id}`,
        })
      }

      const kind = input.kind ?? existing.kind
      const verified = input.verified ?? existing.verified
      if (existing.verified && !verified) {
        return yield* new VerifiedFactProtectedError({
          entryID: existing.id,
          message: `Cannot downgrade verified blackboard entry ${existing.id} to unverified via revise()`,
        })
      }
      if (kind === "assumption" && verified) {
        return yield* new EvidenceRequiredError({
          message: "Assumptions cannot be marked verified directly; use promote() with verification evidence",
        })
      }
      if (verified && input.evidenceID === undefined) {
        return yield* new EvidenceRequiredError({
          message: "Revising a verified blackboard entry requires a valid evidenceID",
        })
      }

      const confidence = input.confidence ?? existing.confidence
      if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        return yield* new ValidationError({ message: `Confidence must be within [0, 1], received ${confidence}` })
      }

      const now = input.now ?? (yield* Clock.currentTimeMillis)
      const summary = deriveSummary(input.summary ?? existing.summary, existing.key, input.value)
      const contentHash = computeContentHash(kind, existing.scope, existing.key, input.value)
      const authorizedReaders = normalizeAuthorizedReaders(
        input.authorizedReaders ?? existing.authorizedReaders,
        input.authorNodeID,
        input.handoffToNodeID ?? existing.handoffToNodeID,
      )

      const revised = yield* db
        .transaction((tx) =>
          Effect.gen(function* () {
            const currentTarget = yield* tx
              .select()
              .from(BlackboardEntryTable)
              .where(eq(BlackboardEntryTable.id, input.entryID))
              .get()
            if (!currentTarget || currentTarget.status === "superseded" || currentTarget.revision !== input.expectedRevision) {
              return yield* new ConcurrencyConflictError({
                entryID: input.entryID,
                expectedRevision: input.expectedRevision,
                actualRevision: currentTarget?.revision ?? existing.revision,
                message: `Blackboard entry ${input.entryID} was concurrently modified`,
              })
            }

            const latest = yield* tx
              .select()
              .from(BlackboardEntryTable)
              .where(
                and(
                  eq(BlackboardEntryTable.run_id, existing.runID),
                  eq(BlackboardEntryTable.scope, existing.scope),
                  eq(BlackboardEntryTable.key, existing.key),
                ),
              )
              .orderBy(desc(BlackboardEntryTable.revision))
              .limit(1)
              .get()

            const newID = Orchestration.BlackboardEntryID.create()
            const revision = (latest?.revision ?? existing.revision) + 1
            const newRow: TableRow = {
              id: newID,
              run_id: existing.runID,
              project_id: existing.projectID ?? null,
              author_node_id: input.authorNodeID,
              author_session_id: input.authorSessionID ?? existing.authorSessionID ?? null,
              kind,
              scope: existing.scope,
              key: existing.key,
              summary,
              value_json: input.value,
              content_hash: contentHash,
              confidence,
              status: verified ? "verified" : "unverified",
              verified,
              evidence_id: input.evidenceID ?? null,
              evidence_refs_json: input.evidenceRefs ?? existing.evidenceRefs ?? null,
              artifact_ref: input.artifactRef ?? existing.artifactRef ?? null,
              revision,
              previous_revision: existing.revision,
              supersedes_id: existing.id,
              superseded_by_id: null,
              contradicts_id: null,
              observed_at: now,
              valid_until: input.validUntil ?? existing.validUntil ?? null,
              authorized_readers_json: authorizedReaders ?? null,
              handoff_to_node_id: input.handoffToNodeID ?? existing.handoffToNodeID ?? null,
              permission_scope_json: existing.permissionScope ?? null,
              correlation_json: existing.correlation ?? null,
              provenance_json: {
                source: "specialist",
                actor: input.authorNodeID,
                nodeID: input.authorNodeID,
                ...(input.authorSessionID ? { sessionID: input.authorSessionID } : {}),
              },
              metadata_json: existing.metadata ?? null,
              schema_version: Orchestration.CURRENT_SCHEMA_VERSION,
              time_created: now,
              time_updated: now,
            }

            const record = toRecord(newRow)
            yield* validateSchemaEntry(record)

            yield* tx.insert(BlackboardEntryTable).values(newRow).run()
            yield* tx
              .update(BlackboardEntryTable)
              .set({
                status: "superseded",
                superseded_by_id: newID,
                time_updated: now,
              })
              .where(eq(BlackboardEntryTable.id, existing.id))
              .run()

            return record
          }),
        )
        .pipe(
          Effect.catch((error) =>
            error instanceof ValidationError || error instanceof ConcurrencyConflictError
              ? Effect.fail(error)
              : Effect.die(error),
          ),
        )

      const revisedSessionID = revised.authorSessionID ?? input.caller.callerSessionID
      yield* bus.publish(Event.Written, {
        runID: revised.runID,
        ...(revisedSessionID === undefined ? {} : { sessionID: revisedSessionID }),
        entryID: revised.id,
        kind: revised.kind,
        scope: revised.scope,
        key: revised.key,
        revision: revised.revision,
        status: revised.status,
        verified: revised.verified,
        handle: revised.handle,
      })
      yield* bus.publish(Event.Superseded, {
        runID: revised.runID,
        ...(revisedSessionID === undefined ? {} : { sessionID: revisedSessionID }),
        previousEntryID: existing.id,
        replacementEntryID: revised.id,
        revision: revised.revision,
      })

      return {
        entry: revised,
        handle: revised.handle,
        scopedHandle: revised.scopedHandle,
        deduplicated: false,
        supersededEntryID: existing.id,
        contradictions: [],
      }
    })

    const get = Effect.fn("Blackboard.get")(function* (
      id: Orchestration.BlackboardEntryID,
      caller: CallerContext,
    ) {
      const record = yield* fetchRowByID(id)
      yield* assertAuthorized(record, caller)
      return record
    })

    const read = Effect.fn("Blackboard.read")(function* (query: ReadQuery, caller: CallerContext) {
      if (!caller.allowCrossRun && caller.runID !== undefined && caller.runID !== query.runID) {
        return yield* new UnauthorizedAccessError({
          message: `Cross-run blackboard read denied: caller run ${caller.runID} cannot read run ${query.runID}`,
        })
      }
      const now = query.now ?? (yield* Clock.currentTimeMillis)
      const conditions = [
        eq(BlackboardEntryTable.run_id, query.runID),
        ...(query.scope === undefined ? [] : [eq(BlackboardEntryTable.scope, query.scope.trim())]),
        ...(query.key === undefined ? [] : [eq(BlackboardEntryTable.key, query.key.trim())]),
        ...(query.authorNodeID === undefined ? [] : [eq(BlackboardEntryTable.author_node_id, query.authorNodeID)]),
        ...(query.handoffToNodeID === undefined
          ? []
          : [eq(BlackboardEntryTable.handoff_to_node_id, query.handoffToNodeID)]),
      ]
      const rows = yield* db
        .select()
        .from(BlackboardEntryTable)
        .where(and(...conditions))
        .orderBy(desc(BlackboardEntryTable.time_updated), desc(BlackboardEntryTable.revision))
        .all()
        .pipe(Effect.orDie)

      const keySet = query.keys && query.keys.length > 0 ? new Set(query.keys) : undefined
      const kindSet = query.kinds && query.kinds.length > 0 ? new Set(query.kinds) : undefined
      const statusSet = query.statuses && query.statuses.length > 0 ? new Set(query.statuses) : undefined

      const filtered = rows
        .map(toRecord)
        .filter((entry) => isAuthorized(entry, caller))
        .filter((entry) => (query.includeSuperseded ? true : entry.status !== "superseded"))
        .filter((entry) =>
          query.includeExpired ? true : entry.validUntil === undefined || entry.validUntil > now,
        )
        .filter((entry) => (keySet ? keySet.has(entry.key) : true))
        .filter((entry) => (kindSet ? kindSet.has(entry.kind) : true))
        .filter((entry) => (statusSet ? statusSet.has(entry.status) : true))
        .filter((entry) => (query.verifiedOnly ? entry.verified : true))
        .filter((entry) => (query.query ? matchesSearch(entry, query.query) : true))

      const offset = Math.max(0, query.offset ?? 0)
      const limit = Math.min(MAX_READ_LIMIT, Math.max(1, query.limit ?? DEFAULT_READ_LIMIT))
      const paged = filtered.slice(offset, offset + limit)
      const detail = query.detail ?? "summary"
      const projected = detail === "summary" ? paged.map(toSummary) : paged
      const budgeted = applyBudget(projected, query.maxBytes, query.maxTokens)

      return {
        items: budgeted.items,
        total: filtered.length,
        offset,
        limit,
        hasMore: offset + budgeted.items.length < filtered.length,
        truncated: budgeted.truncated,
      }
    })

    const resolveHandle = Effect.fn("Blackboard.resolveHandle")(function* (
      handle: string,
      caller: CallerContext,
    ) {
      const parsed = parseHandle(handle)
      if (!parsed) {
        return yield* new ValidationError({ message: `Invalid blackboard handle: ${handle}` })
      }
      if (parsed.kind === "id") {
        const entry = yield* fetchRowByID(parsed.entryID)
        if (entry.runID !== parsed.runID) {
          return yield* new NotFoundError({
            id: handle,
            message: `Blackboard entry ${parsed.entryID} does not belong to run ${parsed.runID}`,
          })
        }
        yield* assertAuthorized(entry, caller)
        return entry
      }
      if (!caller.runID) {
        return yield* new ValidationError({
          message: `Scoped blackboard handle "${handle}" requires an active runID in caller context`,
        })
      }
      const rows = yield* db
        .select()
        .from(BlackboardEntryTable)
        .where(
          and(
            eq(BlackboardEntryTable.run_id, caller.runID),
            eq(BlackboardEntryTable.scope, parsed.scope),
            eq(BlackboardEntryTable.key, parsed.key),
          ),
        )
        .orderBy(desc(BlackboardEntryTable.revision), desc(BlackboardEntryTable.time_updated))
        .all()
        .pipe(Effect.orDie)

      const active = rows.map(toRecord).find((entry) => entry.status !== "superseded")
      if (!active) {
        return yield* new NotFoundError({
          id: handle,
          message: `No active blackboard entry found for ${handle}`,
        })
      }
      yield* assertAuthorized(active, caller)
      return active
    })

    const history = Effect.fn("Blackboard.history")(function* (
      runID: Orchestration.RunID,
      scope: string,
      key: string,
      caller: CallerContext,
    ) {
      if (!caller.allowCrossRun && caller.runID !== undefined && caller.runID !== runID) {
        return yield* new UnauthorizedAccessError({
          message: `Cross-run blackboard history denied for run ${runID}`,
        })
      }
      const rows = yield* db
        .select()
        .from(BlackboardEntryTable)
        .where(
          and(
            eq(BlackboardEntryTable.run_id, runID),
            eq(BlackboardEntryTable.scope, scope.trim()),
            eq(BlackboardEntryTable.key, key.trim()),
          ),
        )
        .orderBy(asc(BlackboardEntryTable.revision), asc(BlackboardEntryTable.time_created))
        .all()
        .pipe(Effect.orDie)
      return rows.map(toRecord).filter((entry) => isAuthorized(entry, caller))
    })

    const contradictions = Effect.fn("Blackboard.contradictions")(function* (
      runID: Orchestration.RunID,
      caller: CallerContext,
    ) {
      const result = yield* read(
        { runID, statuses: ["disputed"], detail: "full", limit: MAX_READ_LIMIT },
        caller,
      )
      return result.items as ReadonlyArray<RecordEntry>
    })

    const handoffs = Effect.fn("Blackboard.handoffs")(function* (
      runID: Orchestration.RunID,
      targetNodeID: Orchestration.NodeID,
      caller: CallerContext,
    ) {
      const result = yield* read(
        { runID, handoffToNodeID: targetNodeID, detail: "full", limit: MAX_READ_LIMIT },
        caller,
      )
      return result.items as ReadonlyArray<RecordEntry>
    })

    const listProject = Effect.fn("Blackboard.listProject")(function* (query: ProjectListQuery) {
      const conditions = [
        ...(query.projectID === undefined ? [] : [eq(BlackboardEntryTable.project_id, query.projectID)]),
        ...(query.runID === undefined ? [] : [eq(BlackboardEntryTable.run_id, query.runID)]),
        ...(query.scope === undefined ? [] : [eq(BlackboardEntryTable.scope, query.scope.trim())]),
      ]
      const rows = yield* db
        .select()
        .from(BlackboardEntryTable)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(BlackboardEntryTable.time_updated), desc(BlackboardEntryTable.revision))
        .all()
        .pipe(Effect.orDie)

      const active = rows
        .map(toRecord)
        .filter((entry) => (query.includeSuperseded ? true : entry.status !== "superseded"))

      const counts = {
        fact: active.filter((entry) => entry.kind === "fact").length,
        assumption: active.filter((entry) => entry.kind === "assumption").length,
        finding: active.filter((entry) => entry.kind === "finding").length,
        decision: active.filter((entry) => entry.kind === "decision").length,
        artifact_ref: active.filter((entry) => entry.kind === "artifact_ref").length,
        contradictions: active.filter((entry) => entry.status === "disputed").length,
      }

      const filtered = active
        .filter((entry) => (query.kind === undefined ? true : entry.kind === query.kind))
        .filter((entry) => (query.status === undefined ? true : entry.status === query.status))
        .filter((entry) => (query.query ? matchesSearch(entry, query.query) : true))

      const offset = Math.max(0, query.offset ?? 0)
      const limit = query.all ? filtered.length : Math.min(MAX_READ_LIMIT, Math.max(1, query.limit ?? DEFAULT_READ_LIMIT))

      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        counts,
      }
    })

    return Service.of({
      write,
      promote,
      revise,
      get,
      read,
      listProject,
      resolveHandle,
      history,
      contradictions,
      handoffs,
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Bus.node],
})
