import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261126150454_orchestration-gates",
  up(tx) {
    return Effect.gen(function* () {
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
      yield* tx.run(`CREATE INDEX \`orchestration_signoff_run_idx\` ON \`orchestration_signoff\` (\`run_id\`);`)
      yield* tx.run(`CREATE INDEX \`orchestration_work_order_run_idx\` ON \`orchestration_work_order\` (\`run_id\`);`)
    })
  },
}

export default migration
