import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210051359_harness-version",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`harness_version\` (
          \`id\` text PRIMARY KEY,
          \`parent\` text,
          \`kind\` text NOT NULL,
          \`what\` text NOT NULL,
          \`why\` text NOT NULL,
          \`made_by\` text NOT NULL,
          \`snapshot\` text,
          \`score_before\` real,
          \`score_after\` real,
          \`status\` text NOT NULL,
          \`time_created\` integer NOT NULL
        );
      `)
      yield* tx.run(`CREATE INDEX \`harness_version_time_idx\` ON \`harness_version\` (\`time_created\`);`)
    })
  },
}

export default migration
