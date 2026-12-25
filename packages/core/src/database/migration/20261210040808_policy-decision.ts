import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210040808_policy-decision",
  up(tx) {
    return Effect.gen(function* () {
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
      yield* tx.run(
        `CREATE INDEX \`policy_decision_session_idx\` ON \`policy_decision\` (\`session_id\`,\`time_created\`);`,
      )
    })
  },
}

export default migration
