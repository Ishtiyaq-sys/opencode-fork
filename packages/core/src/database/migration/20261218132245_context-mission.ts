import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261218132245_context-mission",
  statements: [
    `
        CREATE TABLE \`context_mission\` (
          \`session_id\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`project_id\` text NOT NULL,
          \`objective\` text NOT NULL,
          \`mode\` text,
          \`requirements\` text NOT NULL,
          \`assumptions\` text NOT NULL,
          \`amendment\` text NOT NULL,
          \`actor\` text NOT NULL,
          \`changed\` text NOT NULL,
          \`impact\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`context_mission_pk\` PRIMARY KEY(\`session_id\`, \`revision\`)
        );
      `,
  ],
}

export default migration
