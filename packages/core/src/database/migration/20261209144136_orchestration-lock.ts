import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261209144136_orchestration-lock",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`orchestration_lock\` (
          \`directory\` text PRIMARY KEY,
          \`owner\` text NOT NULL,
          \`expires\` integer NOT NULL
        );
      `)
    })
  },
}

export default migration
