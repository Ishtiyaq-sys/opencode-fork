import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Knowledge } from "@opencode/schema/knowledge"
import { Timestamps } from "../database/schema.sql.js"

/** `3.3`: a location the person authorized for indexing, with its crash-safe scan checkpoint. */
export const KnowledgeSourceTable = sqliteTable(
  "knowledge_source",
  {
    id: text().primaryKey(),
    project_id: text().notNull(),
    kind: text().$type<Knowledge.SourceKind>().notNull(),
    root: text().notNull(),
    active: integer({ mode: "boolean" }).notNull(),
    /** A scan in progress; a restart resumes it from `cursor` in the same `generation`. */
    scanning: integer({ mode: "boolean" }).notNull(),
    generation: integer().notNull(),
    /** The last path whose document was committed in this generation, in sorted order. */
    cursor: text(),
    scan_started: integer(),
    scan_finished: integer(),
    error: text(),
    ...Timestamps,
  },
  (table) => [index("knowledge_source_project_idx").on(table.project_id)],
)

/** One file or record: identity survives a rename (same content hash); `revision` counts content changes. */
export const KnowledgeDocumentTable = sqliteTable(
  "knowledge_document",
  {
    id: text().primaryKey(),
    project_id: text().notNull(),
    source_id: text().notNull(),
    path: text().notNull(),
    previous_path: text(),
    format: text().notNull(),
    provenance: text().$type<Knowledge.Provenance>().notNull(),
    title: text(),
    content_hash: text(),
    revision: integer().notNull(),
    size: integer(),
    mtime: integer(),
    status: text().$type<Knowledge.DocumentStatus>().notNull(),
    failure: text().$type<Knowledge.FailureKind>(),
    detail: text(),
    /** A verified artifact whose recorded sha256 matches these bytes. */
    artifact_id: text(),
    /** The scan generation that last saw it; older ones are swept as deleted when a scan completes. */
    seen: integer().notNull(),
    time_indexed: integer(),
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("knowledge_document_path_idx").on(table.source_id, table.path),
    index("knowledge_document_hash_idx").on(table.project_id, table.content_hash),
  ],
)

/** A structural piece of a document; `knowledge_fts` indexes `label`, `symbols` and `text` by this rowid. */
export const KnowledgeChunkTable = sqliteTable(
  "knowledge_chunk",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    document_id: text().notNull(),
    project_id: text().notNull(),
    ordinal: integer().notNull(),
    label: text().notNull(),
    locator: text({ mode: "json" }).$type<Knowledge.Locator>().notNull(),
    symbols: text().notNull(),
    text: text().notNull(),
    hash: text().notNull(),
  },
  (table) => [index("knowledge_chunk_document_idx").on(table.document_id), index("knowledge_chunk_hash_idx").on(table.hash)],
)

/** Forgotten content: a path or content hash that is never indexed again for the project (`3.5` forgetting). */
export const KnowledgeTombstoneTable = sqliteTable(
  "knowledge_tombstone",
  {
    project_id: text().notNull(),
    kind: text().$type<"path" | "hash">().notNull(),
    value: text().notNull(),
    reason: text().notNull(),
    time_created: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.project_id, table.kind, table.value] })],
)
