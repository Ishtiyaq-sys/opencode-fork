import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221212656_evolution-runtime",
  statements: [`ALTER TABLE \`evolution_mission\` ADD \`runtime\` text;`],
}

export default migration
