import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210042202_change-record",
  up(tx) {
    return Effect.gen(function* () {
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
      yield* tx.run(
        `CREATE INDEX \`change_record_session_idx\` ON \`change_record\` (\`session_id\`,\`time_created\`);`,
      )
    })
  },
}

export default migration
