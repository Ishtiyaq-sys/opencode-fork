import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261218041809_recovery-issue",
  statements: [
    `
        CREATE TABLE \`recovery_issue\` (
          \`key\` text PRIMARY KEY,
          \`kind\` text NOT NULL,
          \`record_json\` text NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `ALTER TABLE \`operation_ledger\` ADD \`reversible\` integer;`,
    `CREATE INDEX \`failure_record_time_idx\` ON \`failure_record\` (\`time_created\`);`,
  ],
}

export default migration
