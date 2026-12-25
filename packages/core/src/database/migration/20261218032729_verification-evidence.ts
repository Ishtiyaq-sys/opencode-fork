import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261218032729_verification-evidence",
  statements: [
    `
        CREATE TABLE \`verification_evidence\` (
          \`id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`node_id\` text NOT NULL,
          \`task_id\` text,
          \`artifact_id\` text,
          \`check_id\` text,
          \`verifier_kind\` text NOT NULL,
          \`verifier_model\` text,
          \`method\` text NOT NULL,
          \`commands_json\` text NOT NULL,
          \`verdict\` text NOT NULL,
          \`passed\` integer NOT NULL,
          \`summary\` text NOT NULL,
          \`commit_sha\` text,
          \`tree_hash\` text,
          \`evidence_json\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `,
    `CREATE INDEX \`verification_evidence_run_idx\` ON \`verification_evidence\` (\`run_id\`,\`node_id\`);`,
    `CREATE INDEX \`verification_evidence_artifact_idx\` ON \`verification_evidence\` (\`artifact_id\`);`,
  ],
}

export default migration
