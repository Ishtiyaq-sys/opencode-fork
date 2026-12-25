import { Effect } from "effect"
import type { DatabaseMigration } from "./migration.js"

const schema: Omit<DatabaseMigration.Imperative, "id"> = {
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`account_state\` (
          \`id\` integer PRIMARY KEY,
          \`active_account_id\` text,
          \`active_org_id\` text,
          CONSTRAINT \`fk_account_state_active_account_id_account_id_fk\` FOREIGN KEY (\`active_account_id\`) REFERENCES \`account\`(\`id\`) ON DELETE SET NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`account\` (
          \`id\` text PRIMARY KEY,
          \`email\` text NOT NULL,
          \`url\` text NOT NULL,
          \`access_token\` text NOT NULL,
          \`refresh_token\` text NOT NULL,
          \`token_expiry\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`control_account\` (
          \`email\` text NOT NULL,
          \`url\` text NOT NULL,
          \`access_token\` text NOT NULL,
          \`refresh_token\` text NOT NULL,
          \`token_expiry\` integer,
          \`active\` integer NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`control_account_pk\` PRIMARY KEY(\`email\`, \`url\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`artifact_registry\` (
          \`id\` text PRIMARY KEY,
          \`logical_key\` text NOT NULL,
          \`run_id\` text NOT NULL,
          \`project_id\` text,
          \`node_id\` text NOT NULL,
          \`session_id\` text,
          \`kind\` text NOT NULL,
          \`path\` text NOT NULL,
          \`uri\` text NOT NULL,
          \`versioned_uri\` text NOT NULL,
          \`media_type\` text,
          \`size_bytes\` integer NOT NULL,
          \`sha256\` text NOT NULL,
          \`version\` integer DEFAULT 1 NOT NULL,
          \`canonical\` integer DEFAULT false NOT NULL,
          \`ephemeral\` integer DEFAULT false NOT NULL,
          \`owner_json\` text NOT NULL,
          \`dependencies_json\` text NOT NULL,
          \`lifecycle\` text NOT NULL,
          \`status_detail\` text DEFAULT 'generated' NOT NULL,
          \`valid\` integer DEFAULT true NOT NULL,
          \`invalidation_reason\` text,
          \`invalidated_by_artifact_id\` text,
          \`regeneration_requested\` integer DEFAULT false NOT NULL,
          \`evidence_ids_json\` text,
          \`authorized_readers_json\` text,
          \`permission_scope_json\` text,
          \`provenance_json\` text NOT NULL,
          \`correlation_json\` text,
          \`metadata_json\` text,
          \`schema_version\` integer DEFAULT 1 NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`artifact\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`session_id\` text,
          \`directory\` text NOT NULL,
          \`provider\` text NOT NULL,
          \`title\` text NOT NULL,
          \`entry\` text NOT NULL,
          \`url\` text NOT NULL,
          \`visibility\` text,
          \`destination\` text,
          \`manifest\` text DEFAULT '{"spa":false,"bindings":[],"crons":[]}' NOT NULL,
          \`receipt\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`automation\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`session_id\` text,
          \`directory\` text NOT NULL,
          \`name\` text NOT NULL,
          \`trigger\` text NOT NULL,
          \`tz\` text NOT NULL,
          \`action\` text NOT NULL,
          \`status\` text DEFAULT 'active' NOT NULL,
          \`next_due_at\` integer,
          \`expires_at\` integer,
          \`run_count\` integer DEFAULT 0 NOT NULL,
          \`failures\` integer DEFAULT 0 NOT NULL,
          \`last_run_at\` integer,
          \`last_message_id\` text,
          \`last_outcome\` text,
          \`last_output\` text,
          \`timeout\` text,
          \`retry_at\` integer,
          \`state\` text,
          \`event_position\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`blob_v2\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text,
          \`hash\` text NOT NULL,
          \`mime\` text NOT NULL,
          \`bytes\` integer NOT NULL,
          \`name\` text,
          \`width\` integer,
          \`height\` integer,
          \`duration_ms\` integer,
          \`metadata\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`budget_entry\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`chain\` text NOT NULL,
          \`person\` text NOT NULL,
          \`cost\` real NOT NULL,
          \`tokens\` integer NOT NULL,
          \`ms\` integer DEFAULT 0 NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`change_record\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`call_id\` text NOT NULL,
          \`chain\` text NOT NULL,
          \`tool\` text NOT NULL,
          \`directory\` text NOT NULL,
          \`before_tree\` text NOT NULL,
          \`after_tree\` text NOT NULL,
          \`paths\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`codemode_repl_blob_ref\` (
          \`session_id\` text NOT NULL,
          \`hash\` text NOT NULL,
          CONSTRAINT \`codemode_repl_blob_ref_pk\` PRIMARY KEY(\`session_id\`, \`hash\`),
          CONSTRAINT \`fk_codemode_repl_blob_ref_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`codemode_repl_blob\` (
          \`hash\` text PRIMARY KEY,
          \`bytes\` integer NOT NULL,
          \`data\` blob NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`codemode_repl_session\` (
          \`session_id\` text PRIMARY KEY,
          \`visible_seq\` integer NOT NULL,
          \`root_blob\` blob NOT NULL,
          \`bytes\` integer NOT NULL,
          \`metadata\` text,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_codemode_repl_session_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`credential\` (
          \`id\` text PRIMARY KEY,
          \`integration_id\` text,
          \`label\` text NOT NULL,
          \`value\` text NOT NULL,
          \`connector_id\` text,
          \`method_id\` text,
          \`active\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`env_secret\` (
          \`id\` text PRIMARY KEY,
          \`name\` text NOT NULL,
          \`scope\` text NOT NULL,
          \`scope_key\` text NOT NULL,
          \`project_id\` text,
          \`value\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_env_secret_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`event_sequence\` (
          \`aggregate_id\` text PRIMARY KEY,
          \`seq\` integer NOT NULL,
          \`owner_id\` text
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`event\` (
          \`id\` text PRIMARY KEY,
          \`aggregate_id\` text NOT NULL,
          \`seq\` integer NOT NULL,
          \`created\` integer DEFAULT 0 NOT NULL,
          \`type\` text NOT NULL,
          \`data\` text NOT NULL,
          CONSTRAINT \`fk_event_aggregate_id_event_sequence_aggregate_id_fk\` FOREIGN KEY (\`aggregate_id\`) REFERENCES \`event_sequence\`(\`aggregate_id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`evolution_mission\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`status\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`branch\` text NOT NULL,
          \`base\` text,
          \`contract\` text NOT NULL,
          \`pins\` text,
          \`snapshot\` text,
          \`candidate\` text,
          \`operation_id\` text,
          \`development_session_id\` text,
          \`confined_sessions\` text,
          \`contract_revision\` integer DEFAULT 0 NOT NULL,
          \`runtime\` text,
          \`reason\` text,
          \`authorized_at\` integer,
          \`authorization_expires_at\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`evolution_release_lock\` (
          \`name\` text PRIMARY KEY,
          \`holder\` text NOT NULL,
          \`boot\` text NOT NULL,
          \`pid\` integer NOT NULL,
          \`time_acquired\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`evolution_release\` (
          \`id\` text PRIMARY KEY,
          \`mission_id\` text NOT NULL,
          \`status\` text NOT NULL,
          \`release\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`evolution_step\` (
          \`mission_id\` text NOT NULL,
          \`name\` text NOT NULL,
          \`index\` integer NOT NULL,
          \`status\` text NOT NULL,
          \`attempts\` integer NOT NULL,
          \`summary\` text,
          \`evidence\` text NOT NULL,
          \`contract_revision\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`evolution_step_pk\` PRIMARY KEY(\`mission_id\`, \`name\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`evolution_verification\` (
          \`mission_id\` text NOT NULL,
          \`tree\` text NOT NULL,
          \`commit\` text NOT NULL,
          \`status\` text NOT NULL,
          \`report\` text NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`evolution_verification_pk\` PRIMARY KEY(\`mission_id\`, \`tree\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`job\` (
          \`notification_id\` text PRIMARY KEY,
          \`id\` text NOT NULL,
          \`session_id\` text NOT NULL,
          \`child_session_id\` text,
          \`kind\` text NOT NULL,
          \`title\` text,
          \`status\` text NOT NULL,
          \`output\` text,
          \`error\` text,
          \`recovery\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
        CREATE TABLE \`knowledge_tombstone\` (
          \`project_id\` text NOT NULL,
          \`kind\` text NOT NULL,
          \`value\` text NOT NULL,
          \`reason\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`knowledge_tombstone_pk\` PRIMARY KEY(\`project_id\`, \`kind\`, \`value\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`kv\` (
          \`key\` text PRIMARY KEY,
          \`value\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
        CREATE TABLE \`machine\` (
          \`id\` text PRIMARY KEY,
          \`key\` text,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`memory_entry\` (
          \`scope\` text NOT NULL,
          \`key\` text NOT NULL,
          \`value\` text NOT NULL,
          \`source\` text NOT NULL,
          \`meta\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`memory_entry_pk\` PRIMARY KEY(\`scope\`, \`key\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`blackboard_entry\` (
          \`id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`project_id\` text,
          \`author_node_id\` text NOT NULL,
          \`author_session_id\` text,
          \`kind\` text NOT NULL,
          \`scope\` text NOT NULL,
          \`key\` text NOT NULL,
          \`summary\` text NOT NULL,
          \`value_json\` text NOT NULL,
          \`content_hash\` text NOT NULL,
          \`confidence\` real NOT NULL,
          \`status\` text NOT NULL,
          \`verified\` integer DEFAULT false NOT NULL,
          \`evidence_id\` text,
          \`evidence_refs_json\` text,
          \`artifact_ref\` text,
          \`revision\` integer DEFAULT 1 NOT NULL,
          \`previous_revision\` integer,
          \`supersedes_id\` text,
          \`superseded_by_id\` text,
          \`contradicts_id\` text,
          \`observed_at\` integer NOT NULL,
          \`valid_until\` integer,
          \`authorized_readers_json\` text,
          \`handoff_to_node_id\` text,
          \`permission_scope_json\` text,
          \`correlation_json\` text,
          \`provenance_json\` text,
          \`metadata_json\` text,
          \`schema_version\` integer DEFAULT 1 NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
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
          \`reversible\` integer,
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
      `)
      yield* tx.run(`
        CREATE TABLE \`orchestration_lesson\` (
          \`id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`node_id\` text NOT NULL,
          \`paths\` text NOT NULL,
          \`text\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`orchestration_lock\` (
          \`directory\` text PRIMARY KEY,
          \`owner\` text NOT NULL,
          \`expires\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`orchestration_node\` (
          \`session_id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`parent_session_id\` text NOT NULL,
          \`node_id\` text NOT NULL,
          \`template\` text NOT NULL,
          \`tier\` text NOT NULL,
          \`hops\` integer NOT NULL,
          \`tainted\` integer DEFAULT false NOT NULL,
          \`outcome\` text,
          \`attempts\` integer,
          \`contract_version\` integer,
          \`verifier_session_ids\` text,
          \`skill\` text,
          \`model\` text,
          \`summary\` text,
          \`recovery\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`orchestration_run\` (
          \`id\` text PRIMARY KEY,
          \`caller_session_id\` text NOT NULL,
          \`mission\` text NOT NULL,
          \`route\` text NOT NULL,
          \`outcome\` text,
          \`reason\` text,
          \`directory\` text,
          \`pid\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`orchestration_signoff\` (
          \`id\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`node_id\` text NOT NULL,
          \`gate\` text NOT NULL,
          \`decision\` text NOT NULL,
          \`caller_session_id\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`orchestration_work_order\` (
          \`key\` text PRIMARY KEY,
          \`run_id\` text NOT NULL,
          \`session_id\` text NOT NULL,
          \`node_id\` text NOT NULL,
          \`title\` text NOT NULL,
          \`steps\` text NOT NULL,
          \`safety\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`recovery_issue\` (
          \`key\` text PRIMARY KEY,
          \`kind\` text NOT NULL,
          \`record_json\` text NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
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
      `)
      yield* tx.run(`
        CREATE TABLE \`permission\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`action\` text NOT NULL,
          \`resource\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_permission_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`policy_decision\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`chain\` text NOT NULL,
          \`action\` text NOT NULL,
          \`resources\` text NOT NULL,
          \`decision\` text NOT NULL,
          \`stage\` text NOT NULL,
          \`reason\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`project_directory\` (
          \`project_id\` text NOT NULL,
          \`directory\` text NOT NULL,
          \`type\` text,
          \`strategy\` text,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`project_directory_pk\` PRIMARY KEY(\`project_id\`, \`directory\`),
          CONSTRAINT \`fk_project_directory_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`project\` (
          \`id\` text PRIMARY KEY,
          \`worktree\` text NOT NULL,
          \`vcs\` text,
          \`name\` text,
          \`icon_url\` text,
          \`icon_url_override\` text,
          \`icon_color\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          \`time_initialized\` integer,
          \`time_active\` integer DEFAULT 0 NOT NULL,
          \`time_archived\` integer,
          \`sandboxes\` text NOT NULL,
          \`commands\` text
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`registry_hold\` (
          \`repo\` text PRIMARY KEY,
          \`reasons\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`skill_clash\` (
          \`key\` text PRIMARY KEY,
          \`clashes\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`runtime_operation\` (
          \`id\` text PRIMARY KEY,
          \`class\` text NOT NULL,
          \`label\` text NOT NULL,
          \`project_id\` text,
          \`status\` text NOT NULL,
          \`progress\` text,
          \`error\` text,
          \`pid\` integer,
          \`time_created\` integer NOT NULL,
          \`time_started\` integer,
          \`time_ended\` integer,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_view_state\` (
          \`session_id\` text PRIMARY KEY,
          \`state\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_session_view_state_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`blob_ref_v2\` (
          \`session_id\` text NOT NULL,
          \`message_id\` text NOT NULL,
          \`blob_id\` text NOT NULL,
          \`seq\` integer NOT NULL,
          CONSTRAINT \`blob_ref_v2_pk\` PRIMARY KEY(\`session_id\`, \`message_id\`, \`blob_id\`),
          CONSTRAINT \`fk_blob_ref_v2_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_blob_ref_v2_blob_id_blob_v2_id_fk\` FOREIGN KEY (\`blob_id\`) REFERENCES \`blob_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`instruction_blob\` (
          \`hash\` text PRIMARY KEY,
          \`value\` text
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`instruction_entry\` (
          \`session_id\` text NOT NULL,
          \`key\` text NOT NULL,
          \`value\` text,
          \`removed\` integer DEFAULT false NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`instruction_entry_pk\` PRIMARY KEY(\`session_id\`, \`key\`),
          CONSTRAINT \`fk_instruction_entry_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`instruction_state\` (
          \`session_id\` text PRIMARY KEY,
          \`epoch_start\` integer NOT NULL,
          \`through_seq\` integer NOT NULL,
          \`initial_values\` text NOT NULL,
          \`current_values\` text NOT NULL,
          CONSTRAINT \`fk_instruction_state_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`blob_ref\` (
          \`session_id\` text NOT NULL,
          \`message_id\` text NOT NULL,
          \`hash\` text NOT NULL,
          \`seq\` integer NOT NULL,
          CONSTRAINT \`blob_ref_pk\` PRIMARY KEY(\`session_id\`, \`message_id\`, \`hash\`),
          CONSTRAINT \`fk_blob_ref_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_blob_ref_hash_blob_hash_fk\` FOREIGN KEY (\`hash\`) REFERENCES \`blob\`(\`hash\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`blob\` (
          \`hash\` text PRIMARY KEY,
          \`mime\` text NOT NULL,
          \`bytes\` integer NOT NULL,
          \`width\` integer,
          \`height\` integer,
          \`data\` blob NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`context_mission\` (
          \`session_id\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`project_id\` text NOT NULL,
          \`objective\` text NOT NULL,
          \`mode\` text,
          \`requirements\` text NOT NULL,
          \`assumptions\` text NOT NULL,
          \`amendment\` text NOT NULL,
          \`actor\` text NOT NULL,
          \`changed\` text NOT NULL,
          \`impact\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`context_mission_pk\` PRIMARY KEY(\`session_id\`, \`revision\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_asset\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`message_id\` text NOT NULL,
          \`seq\` integer NOT NULL,
          \`position\` integer NOT NULL,
          \`call_id\` text,
          \`source\` text NOT NULL,
          \`type\` text NOT NULL,
          \`mime\` text NOT NULL,
          \`name\` text,
          \`key\` text NOT NULL,
          \`blob_id\` text,
          \`path\` text,
          \`environment_id\` text,
          \`bytes\` integer,
          \`width\` integer,
          \`height\` integer,
          \`duration_ms\` integer,
          \`text\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_session_asset_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_session_asset_blob_id_blob_v2_id_fk\` FOREIGN KEY (\`blob_id\`) REFERENCES \`blob_v2\`(\`id\`) ON DELETE SET NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_block\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`call_id\` text,
          \`tool\` text,
          \`kind\` text NOT NULL,
          \`summary\` text NOT NULL,
          \`permission\` text,
          \`outcome\` text,
          \`time_created\` integer NOT NULL,
          \`time_resolved\` integer,
          CONSTRAINT \`fk_session_block_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_clause\` (
          \`session_id\` text NOT NULL,
          \`id\` text NOT NULL,
          \`text\` text NOT NULL,
          \`status\` text NOT NULL,
          \`evidence\` text,
          \`seq\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`session_clause_pk\` PRIMARY KEY(\`session_id\`, \`id\`),
          CONSTRAINT \`fk_session_clause_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_inbox\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`type\` text NOT NULL,
          \`payload\` text NOT NULL,
          \`delivery\` text NOT NULL,
          \`wake_on_restart\` integer DEFAULT false NOT NULL,
          \`enqueued_seq\` integer NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`fk_session_inbox_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_message\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`type\` text NOT NULL,
          \`seq\` integer NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          \`data\` text NOT NULL,
          CONSTRAINT \`fk_session_message_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_part\` (
          \`message_id\` text NOT NULL,
          \`session_id\` text NOT NULL,
          \`ordinal\` integer NOT NULL,
          \`type\` text NOT NULL,
          \`call_id\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          \`data\` text NOT NULL,
          CONSTRAINT \`session_part_pk\` PRIMARY KEY(\`message_id\`, \`ordinal\`),
          CONSTRAINT \`fk_session_part_message_id_session_message_id_fk\` FOREIGN KEY (\`message_id\`) REFERENCES \`session_message\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_session_part_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_v2\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`workspace_id\` text,
          \`parent_id\` text,
          \`chain_id\` text,
          \`person_id\` text,
          \`continued_from\` text,
          \`chain_part\` integer DEFAULT 1 NOT NULL,
          \`fork_session_id\` text,
          \`fork_boundary\` text,
          \`slug\` text NOT NULL,
          \`directory\` text NOT NULL,
          \`path\` text,
          \`title\` text,
          \`version\` text NOT NULL,
          \`share_url\` text,
          \`summary_additions\` integer,
          \`summary_deletions\` integer,
          \`summary_files\` integer,
          \`summary_diffs\` text,
          \`metadata\` text,
          \`cost\` real DEFAULT 0 NOT NULL,
          \`tokens_input\` integer DEFAULT 0 NOT NULL,
          \`tokens_output\` integer DEFAULT 0 NOT NULL,
          \`tokens_reasoning\` integer DEFAULT 0 NOT NULL,
          \`tokens_cache_read\` integer DEFAULT 0 NOT NULL,
          \`tokens_cache_write\` integer DEFAULT 0 NOT NULL,
          \`tokens_unpriced\` integer DEFAULT 0 NOT NULL,
          \`revert\` text,
          \`permission\` text,
          \`agent\` text,
          \`model\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          \`time_busy\` integer,
          \`time_idle\` integer,
          \`time_viewed\` integer,
          \`idle_outcome\` text,
          \`time_compacting\` integer,
          \`time_archived\` integer,
          \`time_suspended\` integer,
          \`resume_attempts\` integer DEFAULT 0 NOT NULL,
          \`doorbell\` integer DEFAULT false NOT NULL,
          CONSTRAINT \`fk_session_v2_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`skill_load\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`name\` text NOT NULL,
          \`hash\` text NOT NULL,
          \`loaded_at\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`skill_performance\` (
          \`id\` text PRIMARY KEY,
          \`skill_id\` text NOT NULL,
          \`skill_version\` text,
          \`allocation_mode\` text NOT NULL,
          \`entry\` text NOT NULL,
          \`domain\` text,
          \`workload\` text,
          \`model\` text,
          \`status\` text DEFAULT 'claimed' NOT NULL,
          \`evidence_id\` text,
          \`failure_class\` text,
          \`attempt_key\` text,
          \`run_id\` text,
          \`session_id\` text,
          \`passed\` integer NOT NULL,
          \`retries\` integer NOT NULL,
          \`cost_usd\` real,
          \`latency_ms\` integer NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`skill_registry\` (
          \`name\` text NOT NULL,
          \`hash\` text NOT NULL,
          \`source\` text NOT NULL,
          \`state\` text NOT NULL,
          \`chosen\` integer DEFAULT false NOT NULL,
          \`imported_at\` integer NOT NULL,
          CONSTRAINT \`skill_registry_pk\` PRIMARY KEY(\`name\`, \`hash\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`space\` (
          \`space\` text NOT NULL,
          \`key\` text NOT NULL,
          \`value\` text,
          \`revision\` integer NOT NULL,
          CONSTRAINT \`space_pk\` PRIMARY KEY(\`space\`, \`key\`)
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`harness_version\` (
          \`id\` text PRIMARY KEY,
          \`parent\` text,
          \`kind\` text NOT NULL,
          \`what\` text NOT NULL,
          \`why\` text NOT NULL,
          \`made_by\` text NOT NULL,
          \`snapshot\` text,
          \`score_before\` real,
          \`score_after\` real,
          \`status\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`workspace\` (
          \`id\` text PRIMARY KEY,
          \`provider\` text NOT NULL,
          \`binding\` text,
          \`created_at\` integer NOT NULL,
          \`last_used_at\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`worktree\` (
          \`project_id\` text NOT NULL,
          \`directory\` text NOT NULL,
          \`strategy\` text,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`worktree_pk\` PRIMARY KEY(\`project_id\`, \`directory\`),
          CONSTRAINT \`fk_worktree_project_id_project_id_fk\` FOREIGN KEY (\`project_id\`) REFERENCES \`project\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(
        `CREATE INDEX \`artifact_registry_run_idx\` ON \`artifact_registry\` (\`run_id\`,\`time_updated\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`artifact_registry_logical_version_uidx\` ON \`artifact_registry\` (\`run_id\`,\`logical_key\`,\`version\`);`,
      )
      yield* tx.run(`CREATE INDEX \`artifact_registry_sha256_idx\` ON \`artifact_registry\` (\`run_id\`,\`sha256\`);`)
      yield* tx.run(
        `CREATE INDEX \`artifact_registry_project_idx\` ON \`artifact_registry\` (\`project_id\`,\`run_id\`);`,
      )
      yield* tx.run(`CREATE INDEX \`artifact_registry_path_idx\` ON \`artifact_registry\` (\`run_id\`,\`path\`);`)
      yield* tx.run(
        `CREATE INDEX \`artifact_registry_valid_idx\` ON \`artifact_registry\` (\`run_id\`,\`valid\`,\`lifecycle\`);`,
      )
      yield* tx.run(`CREATE INDEX \`artifact_project_idx\` ON \`artifact\` (\`project_id\`,\`time_updated\`);`)
      yield* tx.run(`CREATE INDEX \`artifact_session_idx\` ON \`artifact\` (\`session_id\`);`)
      yield* tx.run(`CREATE INDEX \`automation_project_idx\` ON \`automation\` (\`project_id\`);`)
      yield* tx.run(`CREATE INDEX \`automation_session_idx\` ON \`automation\` (\`session_id\`);`)
      yield* tx.run(
        `CREATE INDEX \`automation_active_idx\` ON \`automation\` (\`next_due_at\`) WHERE "automation"."status" = 'active';`,
      )
      yield* tx.run(`CREATE INDEX \`blob_v2_hash_idx\` ON \`blob_v2\` (\`hash\`);`)
      yield* tx.run(`CREATE INDEX \`blob_v2_session_hash_idx\` ON \`blob_v2\` (\`session_id\`,\`hash\`);`)
      yield* tx.run(
        `CREATE INDEX \`blob_v2_session_idx\` ON \`blob_v2\` (\`session_id\`,\`time_created\`) WHERE "blob_v2"."session_id" is not null;`,
      )
      yield* tx.run(`CREATE INDEX \`budget_entry_session_idx\` ON \`budget_entry\` (\`session_id\`);`)
      yield* tx.run(`CREATE INDEX \`budget_entry_chain_idx\` ON \`budget_entry\` (\`chain\`);`)
      yield* tx.run(`CREATE INDEX \`budget_entry_person_idx\` ON \`budget_entry\` (\`person\`,\`time_created\`);`)
      yield* tx.run(
        `CREATE INDEX \`change_record_session_idx\` ON \`change_record\` (\`session_id\`,\`time_created\`);`,
      )
      yield* tx.run(`CREATE INDEX \`codemode_repl_blob_ref_hash_idx\` ON \`codemode_repl_blob_ref\` (\`hash\`);`)
      yield* tx.run(`CREATE UNIQUE INDEX \`env_secret_scope_key_name_idx\` ON \`env_secret\` (\`scope_key\`,\`name\`);`)
      yield* tx.run(`CREATE UNIQUE INDEX \`event_aggregate_seq_idx\` ON \`event\` (\`aggregate_id\`,\`seq\`);`)
      yield* tx.run(`CREATE INDEX \`event_aggregate_type_seq_idx\` ON \`event\` (\`aggregate_id\`,\`type\`,\`seq\`);`)
      yield* tx.run(
        `CREATE INDEX \`evolution_mission_status_idx\` ON \`evolution_mission\` (\`status\`,\`time_updated\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`evolution_release_mission_idx\` ON \`evolution_release\` (\`mission_id\`,\`time_updated\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`evolution_verification_mission_idx\` ON \`evolution_verification\` (\`mission_id\`,\`time_updated\`);`,
      )
      yield* tx.run(`CREATE INDEX \`job_session_idx\` ON \`job\` (\`session_id\`);`)
      yield* tx.run(`CREATE INDEX \`job_child_session_idx\` ON \`job\` (\`child_session_id\`);`)
      yield* tx.run(`CREATE INDEX \`job_id_idx\` ON \`job\` (\`id\`);`)
      yield* tx.run(`CREATE INDEX \`knowledge_chunk_document_idx\` ON \`knowledge_chunk\` (\`document_id\`);`)
      yield* tx.run(`CREATE INDEX \`knowledge_chunk_hash_idx\` ON \`knowledge_chunk\` (\`hash\`);`)
      yield* tx.run(
        `CREATE UNIQUE INDEX \`knowledge_document_path_idx\` ON \`knowledge_document\` (\`source_id\`,\`path\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`knowledge_document_hash_idx\` ON \`knowledge_document\` (\`project_id\`,\`content_hash\`);`,
      )
      yield* tx.run(`CREATE INDEX \`knowledge_source_project_idx\` ON \`knowledge_source\` (\`project_id\`);`)
      yield* tx.run(
        `CREATE INDEX \`keel_procedure_eval_procedure_idx\` ON \`keel_procedure_eval\` (\`procedure_id\`,\`time_created\`);`,
      )
      yield* tx.run(`CREATE INDEX \`keel_procedure_project_idx\` ON \`keel_procedure\` (\`project_id\`,\`status\`);`)
      yield* tx.run(`CREATE INDEX \`learning_job_status_idx\` ON \`learning_job\` (\`status\`,\`time_created\`);`)
      yield* tx.run(`CREATE UNIQUE INDEX \`machine_key_idx\` ON \`machine\` (\`key\`);`)
      yield* tx.run(`CREATE INDEX \`blackboard_entry_run_idx\` ON \`blackboard_entry\` (\`run_id\`,\`time_updated\`);`)
      yield* tx.run(
        `CREATE INDEX \`blackboard_entry_run_scope_key_idx\` ON \`blackboard_entry\` (\`run_id\`,\`scope\`,\`key\`,\`revision\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`blackboard_entry_project_idx\` ON \`blackboard_entry\` (\`project_id\`,\`run_id\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`blackboard_entry_kind_status_idx\` ON \`blackboard_entry\` (\`run_id\`,\`kind\`,\`status\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`blackboard_entry_content_hash_idx\` ON \`blackboard_entry\` (\`run_id\`,\`scope\`,\`key\`,\`content_hash\`);`,
      )
      yield* tx.run(`CREATE INDEX \`failure_record_run_idx\` ON \`failure_record\` (\`run_id\`);`)
      yield* tx.run(
        `CREATE INDEX \`failure_record_fingerprint_idx\` ON \`failure_record\` (\`fingerprint\`,\`time_created\`);`,
      )
      yield* tx.run(`CREATE INDEX \`failure_record_time_idx\` ON \`failure_record\` (\`time_created\`);`)
      yield* tx.run(
        `CREATE UNIQUE INDEX \`operation_ledger_idempotency_key_uidx\` ON \`operation_ledger\` (\`idempotency_key\`);`,
      )
      yield* tx.run(`CREATE INDEX \`operation_ledger_run_idx\` ON \`operation_ledger\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`operation_ledger_task_idx\` ON \`operation_ledger\` (\`task_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_lesson_node_idx\` ON \`orchestration_lesson\` (\`node_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_node_run_idx\` ON \`orchestration_node\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_run_caller_idx\` ON \`orchestration_run\` (\`caller_session_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_signoff_run_idx\` ON \`orchestration_signoff\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_work_order_run_idx\` ON \`orchestration_work_order\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`task_state_machine_run_idx\` ON \`task_state_machine\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`task_state_machine_state_idx\` ON \`task_state_machine\` (\`state\`);`)
      yield* tx.run(
        `CREATE INDEX \`verification_evidence_run_idx\` ON \`verification_evidence\` (\`run_id\`,\`node_id\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`verification_evidence_artifact_idx\` ON \`verification_evidence\` (\`artifact_id\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`permission_project_action_resource_idx\` ON \`permission\` (\`project_id\`,\`action\`,\`resource\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`policy_decision_session_idx\` ON \`policy_decision\` (\`session_id\`,\`time_created\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`runtime_operation_status_idx\` ON \`runtime_operation\` (\`status\`,\`time_created\`);`,
      )
      yield* tx.run(`CREATE INDEX \`runtime_operation_time_idx\` ON \`runtime_operation\` (\`time_created\`);`)
      yield* tx.run(`CREATE INDEX \`blob_ref_v2_blob_idx\` ON \`blob_ref_v2\` (\`blob_id\`);`)
      yield* tx.run(`CREATE INDEX \`blob_ref_v2_session_seq_idx\` ON \`blob_ref_v2\` (\`session_id\`,\`seq\`);`)
      yield* tx.run(`CREATE INDEX \`blob_ref_hash_idx\` ON \`blob_ref\` (\`hash\`);`)
      yield* tx.run(`CREATE INDEX \`blob_ref_session_seq_idx\` ON \`blob_ref\` (\`session_id\`,\`seq\`);`)
      yield* tx.run(
        `CREATE INDEX \`session_asset_session_seq_idx\` ON \`session_asset\` (\`session_id\`,\`seq\`,\`position\`);`,
      )
      yield* tx.run(`CREATE INDEX \`session_asset_session_key_idx\` ON \`session_asset\` (\`session_id\`,\`key\`);`)
      yield* tx.run(`CREATE INDEX \`session_asset_blob_idx\` ON \`session_asset\` (\`blob_id\`);`)
      yield* tx.run(
        `CREATE INDEX \`session_block_session_outcome_idx\` ON \`session_block\` (\`session_id\`,\`outcome\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_inbox_session_delivery_seq_idx\` ON \`session_inbox\` (\`session_id\`,\`delivery\`,\`enqueued_seq\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`session_inbox_session_enqueued_seq_idx\` ON \`session_inbox\` (\`session_id\`,\`enqueued_seq\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`session_message_session_seq_idx\` ON \`session_message\` (\`session_id\`,\`seq\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_message_session_type_seq_idx\` ON \`session_message\` (\`session_id\`,\`type\`,\`seq\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_message_session_time_created_id_idx\` ON \`session_message\` (\`session_id\`,\`time_created\`,\`id\`);`,
      )
      yield* tx.run(`CREATE INDEX \`session_message_time_created_idx\` ON \`session_message\` (\`time_created\`);`)
      yield* tx.run(
        `CREATE INDEX \`session_part_session_message_idx\` ON \`session_part\` (\`session_id\`,\`message_id\`,\`ordinal\`);`,
      )
      yield* tx.run(`CREATE INDEX \`session_v2_project_idx\` ON \`session_v2\` (\`project_id\`);`)
      yield* tx.run(`CREATE INDEX \`session_v2_workspace_idx\` ON \`session_v2\` (\`workspace_id\`);`)
      yield* tx.run(
        `CREATE INDEX \`session_v2_parent_time_updated_idx\` ON \`session_v2\` (\`parent_id\`,\`time_updated\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_v2_time_suspended_idx\` ON \`session_v2\` (\`time_suspended\`) WHERE "session_v2"."time_suspended" is not null;`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_v2_doorbell_idx\` ON \`session_v2\` (\`id\`) WHERE "session_v2"."doorbell" = 1;`,
      )
      yield* tx.run(`CREATE INDEX \`skill_load_session_idx\` ON \`skill_load\` (\`session_id\`);`)
      yield* tx.run(`CREATE INDEX \`skill_load_skill_idx\` ON \`skill_load\` (\`name\`,\`hash\`);`)
      yield* tx.run(`CREATE INDEX \`skill_performance_skill_idx\` ON \`skill_performance\` (\`skill_id\`);`)
      yield* tx.run(`CREATE UNIQUE INDEX \`skill_performance_attempt_idx\` ON \`skill_performance\` (\`attempt_key\`);`)
      yield* tx.run(
        `CREATE UNIQUE INDEX \`skill_performance_evidence_idx\` ON \`skill_performance\` (\`evidence_id\`);`,
      )
      yield* tx.run(`CREATE INDEX \`space_revision_idx\` ON \`space\` (\`space\`,\`revision\`);`)
      yield* tx.run(
        `CREATE INDEX \`space_live_idx\` ON \`space\` (\`space\`,\`revision\`) WHERE "space"."value" is not null;`,
      )
      yield* tx.run(
        `CREATE INDEX \`space_tombstone_idx\` ON \`space\` (\`space\`,\`revision\`,\`value\`) WHERE "space"."value" is null;`,
      )
      yield* tx.run(`CREATE INDEX \`harness_version_time_idx\` ON \`harness_version\` (\`time_created\`);`)
    })
  },
}

export default schema
