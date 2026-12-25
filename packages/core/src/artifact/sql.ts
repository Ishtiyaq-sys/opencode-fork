import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Artifact } from "@opencode/schema/artifact"
import type { Orchestration } from "@opencode/schema/orchestration"
import type { Schema } from "effect"
import type { ProjectID } from "@opencode/schema/project-id"
import type { SessionID } from "@opencode/schema/session-id"
import { Timestamps } from "../database/schema.sql.js"

export const ArtifactTable = sqliteTable(
  "artifact",
  {
    id: text().$type<Artifact.ID>().primaryKey(),
    project_id: text().$type<ProjectID>().notNull(),
    /** The Session that published it. No foreign key: deleting that Session keeps the artifact. */
    session_id: text().$type<SessionID>(),
    directory: text().notNull(),
    provider: text().$type<Artifact.ProviderID>().notNull(),
    title: text().notNull(),
    entry: text().notNull(),
    url: text().notNull(),
    /** Null for an artifact published before providers declared their audiences. */
    visibility: text().$type<Artifact.Visibility>(),
    /** Where the provider published it, such as `cloudflare:<accountId>`. Updates and deletes refuse anywhere else. */
    destination: text(),
    manifest: text({ mode: "json" })
      .$type<Artifact.Manifest>()
      .notNull()
      .default({ spa: false, bindings: [], crons: [] }),
    /** What the provider returned, passed back to its later calls. */
    receipt: text({ mode: "json" }).$type<Schema.Json>(),
    ...Timestamps,
  },
  (table) => [
    index("artifact_project_idx").on(table.project_id, table.time_updated),
    index("artifact_session_idx").on(table.session_id),
  ],
)

/** Authoritative Unified Artifact Registry tracking versioned deliverables, SHA-256 checksums, and dependency DAG invalidation (`Phase 1.4`). */
export const ArtifactRegistryTable = sqliteTable(
  "artifact_registry",
  {
    id: text().$type<Orchestration.ArtifactRecordID>().primaryKey(),
    logical_key: text().notNull(),
    run_id: text().$type<Orchestration.RunID>().notNull(),
    project_id: text(),
    node_id: text().$type<Orchestration.NodeID>().notNull(),
    session_id: text().$type<SessionID>(),
    kind: text().$type<Orchestration.ArtifactKind>().notNull(),
    path: text().notNull(),
    uri: text().$type<Orchestration.ArtifactRef>().notNull(),
    versioned_uri: text().notNull(),
    media_type: text(),
    size_bytes: integer().notNull(),
    sha256: text().$type<Orchestration.Sha256Hex>().notNull(),
    version: integer().notNull().default(1),
    canonical: integer({ mode: "boolean" }).notNull().default(false),
    ephemeral: integer({ mode: "boolean" }).notNull().default(false),
    owner_json: text({ mode: "json" }).$type<Orchestration.ArtifactOwner>().notNull(),
    dependencies_json: text({ mode: "json" }).$type<ReadonlyArray<Orchestration.ArtifactDependency>>().notNull(),
    lifecycle: text().$type<Orchestration.ArtifactLifecycle>().notNull(),
    status_detail: text().notNull().default("generated"),
    valid: integer({ mode: "boolean" }).notNull().default(true),
    invalidation_reason: text(),
    invalidated_by_artifact_id: text().$type<Orchestration.ArtifactRecordID>(),
    regeneration_requested: integer({ mode: "boolean" }).notNull().default(false),
    evidence_ids_json: text({ mode: "json" }).$type<ReadonlyArray<Orchestration.VerificationEvidenceID>>(),
    authorized_readers_json: text({ mode: "json" }).$type<ReadonlyArray<string>>(),
    permission_scope_json: text({ mode: "json" }).$type<Orchestration.PermissionScope>(),
    provenance_json: text({ mode: "json" }).$type<Orchestration.Provenance>().notNull(),
    correlation_json: text({ mode: "json" }).$type<Orchestration.Correlation>(),
    metadata_json: text({ mode: "json" }).$type<Orchestration.ExtensibleMetadata>(),
    schema_version: integer().notNull().default(1),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [
    index("artifact_registry_run_idx").on(table.run_id, table.time_updated),
    uniqueIndex("artifact_registry_logical_version_uidx").on(table.run_id, table.logical_key, table.version),
    index("artifact_registry_sha256_idx").on(table.run_id, table.sha256),
    index("artifact_registry_project_idx").on(table.project_id, table.run_id),
    index("artifact_registry_path_idx").on(table.run_id, table.path),
    index("artifact_registry_valid_idx").on(table.run_id, table.valid, table.lifecycle),
  ],
)
