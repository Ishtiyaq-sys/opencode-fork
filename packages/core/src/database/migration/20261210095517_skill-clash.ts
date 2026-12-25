import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210095517_skill-clash",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`skill_clash\` (
          \`key\` text PRIMARY KEY,
          \`clashes\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
    })
  },
}

export default migration
