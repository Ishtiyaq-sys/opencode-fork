import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221030819_keel-procedures",
  statements: [
    `
        CREATE TABLE \`keel_procedure_eval\` (
          \`id\` text PRIMARY KEY,
          \`procedure_id\` text NOT NULL,
          \`version\` integer NOT NULL,
          \`kind\` text NOT NULL,
          \`passed\` integer,
          \`workload\` text,
          \`run_id\` text,
          \`evidence\` text NOT NULL,
          \`detail\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `,
    `
        CREATE TABLE \`keel_procedure\` (
          \`id\` text NOT NULL,
          \`version\` integer NOT NULL,
          \`project_id\` text NOT NULL,
          \`name\` text NOT NULL,
          \`purpose\` text NOT NULL,
          \`polarity\` text NOT NULL,
          \`applicability\` text NOT NULL,
          \`prerequisites\` text NOT NULL,
          \`capabilities\` text NOT NULL,
          \`steps\` text NOT NULL,
          \`limitations\` text NOT NULL,
          \`failure_conditions\` text NOT NULL,
          \`verification\` text NOT NULL,
          \`evidence\` text NOT NULL,
          \`sources\` text NOT NULL,
          \`origin\` text NOT NULL,
          \`confidence\` real NOT NULL,
          \`status\` text NOT NULL,
          \`uses\` integer NOT NULL,
          \`successes\` integer NOT NULL,
          \`failures\` integer NOT NULL,
          \`parent_version\` integer,
          \`superseded_from\` text,
          \`reason\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`keel_procedure_pk\` PRIMARY KEY(\`id\`, \`version\`)
        );
      `,
    `CREATE INDEX \`keel_procedure_eval_procedure_idx\` ON \`keel_procedure_eval\` (\`procedure_id\`,\`time_created\`);`,
    `CREATE INDEX \`keel_procedure_project_idx\` ON \`keel_procedure\` (\`project_id\`,\`status\`);`,
  ],
}

export default migration
