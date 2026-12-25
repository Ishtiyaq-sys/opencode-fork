import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261212102004_session-unpriced",
  statements: [`ALTER TABLE \`session_v2\` ADD \`tokens_unpriced\` integer DEFAULT 0 NOT NULL;`],
}

export default migration
