import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261214114933_executive-kernel",
  statements: [
    `
        CREATE TABLE \`operation_ledger\` (
          \`operation_id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`task_id\` text,
          \`node_id\` text,
          \`command_type\` text NOT NULL,
          \`idempotency_key\` text NOT NULL,
          \`input_hash\` text NOT NULL,
          \`actor\` text NOT NULL,
          \`status\` text NOT NULL,
          \`attempt\` integer DEFAULT 1 NOT NULL,
          \`max_attempts\` integer,
          \`revision\` integer DEFAULT 1 NOT NULL,
          \`payload_json\` text NOT NULL,
          \`result_ref\` text,
          \`external_ref\` text,
          \`result_summary\` text,
          \`error_json\` text,
          \`recovery_json\` text,
          \`causation_id\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          \`time_completed\` integer
        );
      `,
    `
        CREATE TABLE \`task_state_machine\` (
          \`id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`node_id\` text NOT NULL,
          \`session_id\` text,
          \`state\` text NOT NULL,
          \`mode\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`attempt\` integer DEFAULT 1 NOT NULL,
          \`contract_version\` integer DEFAULT 1 NOT NULL,
          \`contract_json\` text NOT NULL,
          \`idempotency_key\` text NOT NULL,
          \`assigned_agent_id\` text,
          \`fencing_token\` integer DEFAULT 0 NOT NULL,
          \`lease_expires_at\` integer,
          \`write_scope_json\` text NOT NULL,
          \`dependencies_json\` text NOT NULL,
          \`checkpoint_json\` text,
          \`evidence_ids_json\` text NOT NULL,
          \`history_json\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `CREATE UNIQUE INDEX \`operation_ledger_idempotency_key_uidx\` ON \`operation_ledger\` (\`idempotency_key\`);`,
    `CREATE INDEX \`operation_ledger_run_idx\` ON \`operation_ledger\` (\`run_id\`);`,
    `CREATE INDEX \`operation_ledger_task_idx\` ON \`operation_ledger\` (\`task_id\`);`,
    `CREATE INDEX \`task_state_machine_run_idx\` ON \`task_state_machine\` (\`run_id\`);`,
    `CREATE INDEX \`task_state_machine_state_idx\` ON \`task_state_machine\` (\`state\`);`,
  ],
}

export default migration
