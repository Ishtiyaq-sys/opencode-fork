import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221042121_evolution-missions",
  statements: [
    `
        CREATE TABLE \`evolution_mission\` (
          \`id\` text PRIMARY KEY,
          \`project_id\` text NOT NULL,
          \`status\` text NOT NULL,
          \`revision\` integer NOT NULL,
          \`branch\` text NOT NULL,
          \`base\` text,
          \`contract\` text NOT NULL,
          \`pins\` text,
          \`snapshot\` text,
          \`candidate\` text,
          \`operation_id\` text,
          \`reason\` text,
          \`authorized_at\` integer,
          \`authorization_expires_at\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `CREATE INDEX \`evolution_mission_status_idx\` ON \`evolution_mission\` (\`status\`,\`time_updated\`);`,
  ],
}

export default migration
