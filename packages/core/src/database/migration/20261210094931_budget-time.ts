import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210094931_budget-time",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`budget_entry\` ADD \`ms\` integer DEFAULT 0 NOT NULL;`)
    })
  },
}

export default migration
