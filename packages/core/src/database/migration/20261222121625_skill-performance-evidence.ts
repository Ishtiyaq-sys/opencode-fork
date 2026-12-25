import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261222121625_skill-performance-evidence",
  statements: [
    `ALTER TABLE \`skill_performance\` ADD \`workload\` text;`,
    `ALTER TABLE \`skill_performance\` ADD \`model\` text;`,
    `ALTER TABLE \`skill_performance\` ADD \`status\` text DEFAULT 'claimed' NOT NULL;`,
    `ALTER TABLE \`skill_performance\` ADD \`evidence_id\` text;`,
    `ALTER TABLE \`skill_performance\` ADD \`failure_class\` text;`,
    `ALTER TABLE \`skill_performance\` ADD \`attempt_key\` text;`,
    `CREATE UNIQUE INDEX \`skill_performance_attempt_idx\` ON \`skill_performance\` (\`attempt_key\`);`,
    `CREATE UNIQUE INDEX \`skill_performance_evidence_idx\` ON \`skill_performance\` (\`evidence_id\`);`,
  ],
}

export default migration
