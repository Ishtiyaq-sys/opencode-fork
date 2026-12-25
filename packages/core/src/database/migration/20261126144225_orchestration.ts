import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261126144225_orchestration",
  up(tx) {
    return Effect.gen(function* () {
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
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`CREATE INDEX \`orchestration_lesson_node_idx\` ON \`orchestration_lesson\` (\`node_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_node_run_idx\` ON \`orchestration_node\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_run_caller_idx\` ON \`orchestration_run\` (\`caller_session_id\`);`)
    })
  },
}

export default migration
