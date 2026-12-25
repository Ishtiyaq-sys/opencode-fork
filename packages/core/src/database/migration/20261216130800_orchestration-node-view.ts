import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261216130800_orchestration-node-view",
  statements: [
    `ALTER TABLE \`orchestration_node\` ADD \`skill\` text;`,
    `ALTER TABLE \`orchestration_node\` ADD \`model\` text;`,
    `ALTER TABLE \`orchestration_node\` ADD \`summary\` text;`,
    `ALTER TABLE \`orchestration_node\` ADD \`recovery\` text;`,
  ],
}

export default migration
