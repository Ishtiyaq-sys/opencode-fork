import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210031707_skill-pool",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`skill_load\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`name\` text NOT NULL,
          \`hash\` text NOT NULL,
          \`loaded_at\` integer NOT NULL
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`skill_registry\` (
          \`name\` text NOT NULL,
          \`hash\` text NOT NULL,
          \`source\` text NOT NULL,
          \`state\` text NOT NULL,
          \`chosen\` integer DEFAULT false NOT NULL,
          \`imported_at\` integer NOT NULL,
          CONSTRAINT \`skill_registry_pk\` PRIMARY KEY(\`name\`, \`hash\`)
        );
      `)
      yield* tx.run(`CREATE INDEX \`skill_load_session_idx\` ON \`skill_load\` (\`session_id\`);`)
      yield* tx.run(`CREATE INDEX \`skill_load_skill_idx\` ON \`skill_load\` (\`name\`,\`hash\`);`)
    })
  },
}

export default migration
