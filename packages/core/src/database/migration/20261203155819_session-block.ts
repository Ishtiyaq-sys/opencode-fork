import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261203155819_session-block",
  up(tx) {
    return Effect.gen(function* () {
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
      yield* tx.run(
        `CREATE INDEX \`session_block_session_outcome_idx\` ON \`session_block\` (\`session_id\`,\`outcome\`);`,
      )
    })
  },
}

export default migration
