import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261218033231_failure-record",
  statements: [
    `
        CREATE TABLE \`failure_record\` (
          \`id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`node_id\` text,
          \`session_id\` text,
          \`kind\` text NOT NULL,
          \`failure_class\` text NOT NULL,
          \`fingerprint\` text NOT NULL,
          \`record_json\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `,
    `CREATE INDEX \`failure_record_run_idx\` ON \`failure_record\` (\`run_id\`);`,
    `CREATE INDEX \`failure_record_fingerprint_idx\` ON \`failure_record\` (\`fingerprint\`,\`time_created\`);`,
  ],
}

export default migration
