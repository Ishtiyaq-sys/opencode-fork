import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221210239_evolution-development",
  statements: [
    `
        CREATE TABLE \`evolution_step\` (
          \`mission_id\` text NOT NULL,
          \`name\` text NOT NULL,
          \`index\` integer NOT NULL,
          \`status\` text NOT NULL,
          \`attempts\` integer NOT NULL,
          \`summary\` text,
          \`evidence\` text NOT NULL,
          \`contract_revision\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`evolution_step_pk\` PRIMARY KEY(\`mission_id\`, \`name\`)
        );
      `,
    `ALTER TABLE \`evolution_mission\` ADD \`development_session_id\` text;`,
    `ALTER TABLE \`evolution_mission\` ADD \`confined_sessions\` text;`,
    `ALTER TABLE \`evolution_mission\` ADD \`contract_revision\` integer DEFAULT 0 NOT NULL;`,
  ],
}

export default migration
