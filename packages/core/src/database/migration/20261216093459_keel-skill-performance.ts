import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261216093459_keel-skill-performance",
  statements: [
    `
        CREATE TABLE \`skill_performance\` (
          \`id\` text PRIMARY KEY,
          \`skill_id\` text NOT NULL,
          \`skill_version\` text,
          \`allocation_mode\` text NOT NULL,
          \`entry\` text NOT NULL,
          \`domain\` text,
          \`run_id\` text,
          \`session_id\` text,
          \`passed\` integer NOT NULL,
          \`retries\` integer NOT NULL,
          \`cost_usd\` real,
          \`latency_ms\` integer NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `,
    `CREATE INDEX \`skill_performance_skill_idx\` ON \`skill_performance\` (\`skill_id\`);`,
  ],
}

export default migration
