import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261203163320_session-clause",
  up(tx) {
    return Effect.gen(function* () {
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
    })
  },
}

export default migration
