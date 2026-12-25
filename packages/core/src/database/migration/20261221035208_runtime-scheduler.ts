import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221035208_runtime-scheduler",
  statements: [
    `
        CREATE TABLE \`runtime_operation\` (
          \`id\` text PRIMARY KEY,
          \`class\` text NOT NULL,
          \`label\` text NOT NULL,
          \`project_id\` text,
          \`status\` text NOT NULL,
          \`progress\` text,
          \`error\` text,
          \`time_created\` integer NOT NULL,
          \`time_started\` integer,
          \`time_ended\` integer,
          \`time_updated\` integer NOT NULL
        );
      `,
    `
        CREATE TABLE \`session_view_state\` (
          \`session_id\` text PRIMARY KEY,
          \`state\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_session_view_state_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `,
    `CREATE INDEX \`runtime_operation_status_idx\` ON \`runtime_operation\` (\`status\`,\`time_created\`);`,
    `CREATE INDEX \`runtime_operation_time_idx\` ON \`runtime_operation\` (\`time_created\`);`,
  ],
}

export default migration
