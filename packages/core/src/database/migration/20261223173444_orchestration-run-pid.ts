import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261223173444_orchestration-run-pid",
  statements: [`ALTER TABLE \`orchestration_run\` ADD \`pid\` integer;`],
}

export default migration
