import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210095340_registry-hold",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`registry_hold\` (
          \`repo\` text PRIMARY KEY,
          \`reasons\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
    })
  },
}

export default migration
