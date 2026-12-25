import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210050541_budget-ledger",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`budget_entry\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`chain\` text NOT NULL,
          \`person\` text NOT NULL,
          \`cost\` real NOT NULL,
          \`tokens\` integer NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`CREATE INDEX \`budget_entry_session_idx\` ON \`budget_entry\` (\`session_id\`);`)
      yield* tx.run(`CREATE INDEX \`budget_entry_chain_idx\` ON \`budget_entry\` (\`chain\`);`)
      yield* tx.run(`CREATE INDEX \`budget_entry_person_idx\` ON \`budget_entry\` (\`person\`,\`time_created\`);`)
    })
  },
}

export default migration
