export * as Knowledge from "./knowledge.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/**
 * Item `3.3`: the project knowledge index over SQLite FTS5. Every hit is a retrieved, ranked source region, never a
 * verified fact; `verified` is true only for a file whose bytes match a verified artifact.
 */

/** A directory the person opened (`directory`) or the harness's own records for the project (`records`). */
export const SourceKind = Schema.Literals(["directory", "records"]).annotate({ identifier: "Knowledge.SourceKind" })
export type SourceKind = typeof SourceKind.Type

export const Provenance = Schema.Literals(["file", "artifact", "lesson", "failure", "decision"]).annotate({
  identifier: "Knowledge.Provenance",
})
export type Provenance = typeof Provenance.Type

export const DocumentStatus = Schema.Literals(["indexed", "failed", "skipped", "deleted", "forgotten"]).annotate({
  identifier: "Knowledge.DocumentStatus",
})
export type DocumentStatus = typeof DocumentStatus.Type

/** Why a document has no chunks. Nothing is extracted in its place. */
export const FailureKind = Schema.Literals([
  "malformed",
  "unsupported",
  "unavailable",
  "permission",
  "symlink",
  "too_large",
  "unreadable",
]).annotate({ identifier: "Knowledge.FailureKind" })
export type FailureKind = typeof FailureKind.Type

/** The artifact-loading selector that reopens a chunk's original region. */
export const Locator = Schema.Struct({
  full: optional(Schema.Boolean),
  lines: optional(Schema.String),
  section: optional(Schema.String),
  fields: optional(Schema.Array(Schema.String)),
  rows: optional(Schema.String),
  sheet: optional(Schema.String),
  range: optional(Schema.String),
  slides: optional(Schema.String),
  pages: optional(Schema.String),
}).annotate({ identifier: "Knowledge.Locator" })
export type Locator = typeof Locator.Type

export const Source = Schema.Struct({
  id: Schema.String,
  kind: SourceKind,
  root: Schema.String,
  active: Schema.Boolean,
  scanning: Schema.Boolean,
  generation: Schema.Number,
  cursor: optional(Schema.String),
  scanStarted: optional(Schema.Number),
  scanFinished: optional(Schema.Number),
  error: optional(Schema.String),
}).annotate({ identifier: "Knowledge.Source" })
export type Source = typeof Source.Type

export const Failure = Schema.Struct({
  documentID: Schema.String,
  path: Schema.String,
  status: DocumentStatus,
  kind: FailureKind,
  detail: Schema.String,
}).annotate({ identifier: "Knowledge.Failure" })
export type Failure = typeof Failure.Type

export const Status = Schema.Struct({
  available: Schema.Boolean,
  reason: optional(Schema.String),
  sources: Schema.Array(Source),
  documents: Schema.Record(Schema.String, Schema.Number),
  chunks: Schema.Number,
  failures: Schema.Array(Failure),
}).annotate({ identifier: "Knowledge.Status" })
export type Status = typeof Status.Type

export const Hit = Schema.Struct({
  handle: Schema.String,
  documentID: Schema.String,
  path: Schema.String,
  /** The file on disk, for directory sources. */
  absolute: optional(Schema.String),
  provenance: Provenance,
  format: Schema.String,
  label: Schema.String,
  locator: Locator,
  snippet: Schema.String,
  score: Schema.Number,
  revision: Schema.Number,
  indexedAt: Schema.Number,
  modifiedAt: optional(Schema.Number),
  /** The source changed after it was indexed; it is being reindexed. */
  stale: Schema.Boolean,
  verified: Schema.Boolean,
  artifactID: optional(Schema.String),
  /** Other documents holding the identical piece. */
  alsoIn: Schema.Array(Schema.String),
}).annotate({ identifier: "Knowledge.Hit" })
export type Hit = typeof Hit.Type

export const Contradiction = Schema.Struct({
  label: Schema.String,
  handles: Schema.Array(Schema.String),
}).annotate({ identifier: "Knowledge.Contradiction" })
export type Contradiction = typeof Contradiction.Type

export const SearchResult = Schema.Struct({
  hits: Schema.Array(Hit),
  /** The FTS5 expressions tried, in order, when the first found nothing. */
  refinements: Schema.Array(Schema.String),
  related: Schema.Array(Schema.String),
  contradictions: Schema.Array(Contradiction),
  nextCursor: optional(Schema.String),
  notice: Schema.String,
}).annotate({ identifier: "Knowledge.SearchResult" })
export type SearchResult = typeof SearchResult.Type

/** One region of an indexed document, read back from its source (the Intelligence Studio's preview, `§6.5`). */
export const ReadResult = Schema.Struct({
  documentID: Schema.String,
  path: Schema.String,
  absolute: optional(Schema.String),
  format: Schema.String,
  provenance: Provenance,
  revision: Schema.Number,
  content: Schema.String,
  unit: Schema.String,
  totalUnits: Schema.Number,
  truncated: Schema.Boolean,
  nextCursor: optional(Schema.String),
  /** The bytes differ from what was indexed; the document was reindexed now. */
  changed: Schema.Boolean,
  verified: Schema.Boolean,
}).annotate({ identifier: "Knowledge.ReadResult" })
export type ReadResult = typeof ReadResult.Type

/** What the person can do to a source: scan it again, pause its scan, or stop indexing it and remove what it added. */
export const SourceAction = Schema.Literals(["reindex", "pause", "revoke"]).annotate({
  identifier: "Knowledge.SourceAction",
})
export type SourceAction = typeof SourceAction.Type

export const SourceRequest = Schema.Struct({ sourceID: Schema.String, action: SourceAction }).annotate({
  identifier: "Knowledge.SourceRequest",
})
export type SourceRequest = typeof SourceRequest.Type

/** Forgets one document by id or path: every copy of its content goes, and its path and hash are never indexed again. */
export const ForgetRequest = Schema.Struct({
  documentID: optional(Schema.String),
  path: optional(Schema.String),
  reason: Schema.String.check(Schema.isMinLength(1)),
}).annotate({ identifier: "Knowledge.ForgetRequest" })
export type ForgetRequest = typeof ForgetRequest.Type

export const ForgetResult = Schema.Struct({ removed: Schema.Number }).annotate({ identifier: "Knowledge.ForgetResult" })
export type ForgetResult = typeof ForgetResult.Type
