import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261220150753_learning-memory-meta",
  statements: [
    `
        CREATE TABLE \`learning_job\` (
          \`id\` text PRIMARY KEY,
          \`kind\` text NOT NULL,
          \`project_id\` text NOT NULL,
          \`payload\` text NOT NULL,
          \`status\` text NOT NULL,
          \`attempts\` integer NOT NULL,
          \`captured\` integer NOT NULL,
          \`error\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `ALTER TABLE \`memory_entry\` ADD \`meta\` text;`,
    `CREATE INDEX \`learning_job_status_idx\` ON \`learning_job\` (\`status\`,\`time_created\`);`,
  ],
}

export default migration
