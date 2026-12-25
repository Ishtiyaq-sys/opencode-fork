import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261218085743_knowledge-index",
  statements: [
    `
        CREATE TABLE \`knowledge_chunk\` (
          \`id\` integer PRIMARY KEY AUTOINCREMENT,
          \`document_id\` text NOT NULL,
          \`project_id\` text NOT NULL,
          \`ordinal\` integer NOT NULL,
          \`label\` text NOT NULL,
          \`locator\` text NOT NULL,
          \`symbols\` text NOT NULL,
          \`text\` text NOT NULL,
          \`hash\` text NOT NULL
        );
      `,
    `
        CREATE TABLE \`knowledge_document\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`source_id\` text NOT NULL,
          \`path\` text NOT NULL,
          \`previous_path\` text,
          \`format\` text NOT NULL,
          \`provenance\` text NOT NULL,
          \`title\` text,
          \`content_hash\` text,
          \`revision\` integer NOT NULL,
          \`size\` integer,
          \`mtime\` integer,
          \`status\` text NOT NULL,
          \`failure\` text,
          \`detail\` text,
          \`artifact_id\` text,
          \`seen\` integer NOT NULL,
          \`time_indexed\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `
        CREATE TABLE \`knowledge_source\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`kind\` text NOT NULL,
          \`root\` text NOT NULL,
          \`active\` integer NOT NULL,
          \`scanning\` integer NOT NULL,
          \`generation\` integer NOT NULL,
          \`cursor\` text,
          \`scan_started\` integer,
          \`scan_finished\` integer,
          \`error\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `
        CREATE TABLE \`knowledge_tombstone\` (
          \`project_id\` text NOT NULL,
          \`kind\` text NOT NULL,
          \`value\` text NOT NULL,
          \`reason\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`knowledge_tombstone_pk\` PRIMARY KEY(\`project_id\`, \`kind\`, \`value\`)
        );
      `,
    `CREATE INDEX \`knowledge_chunk_document_idx\` ON \`knowledge_chunk\` (\`document_id\`);`,
    `CREATE INDEX \`knowledge_chunk_hash_idx\` ON \`knowledge_chunk\` (\`hash\`);`,
    `CREATE UNIQUE INDEX \`knowledge_document_path_idx\` ON \`knowledge_document\` (\`source_id\`,\`path\`);`,
    `CREATE INDEX \`knowledge_document_hash_idx\` ON \`knowledge_document\` (\`project_id\`,\`content_hash\`);`,
    `CREATE INDEX \`knowledge_source_project_idx\` ON \`knowledge_source\` (\`project_id\`);`,
  ],
}

export default migration
