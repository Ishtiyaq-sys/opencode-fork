import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261222170237_runtime-operation-pid",
  statements: [`ALTER TABLE \`runtime_operation\` ADD \`pid\` integer;`],
}

export default migration
