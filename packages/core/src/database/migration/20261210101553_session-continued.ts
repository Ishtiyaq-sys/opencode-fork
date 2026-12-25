import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210101553_session-continued",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`continued_from\` text;`)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`chain_part\` integer DEFAULT 1 NOT NULL;`)
    })
  },
}

export default migration
