import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221221429_evolution-release",
  statements: [
    `
        CREATE TABLE \`evolution_release_lock\` (
          \`name\` text PRIMARY KEY,
          \`holder\` text NOT NULL,
          \`boot\` text NOT NULL,
          \`pid\` integer NOT NULL,
          \`time_acquired\` integer NOT NULL
        );
      `,
    `
        CREATE TABLE \`evolution_release\` (
          \`id\` text PRIMARY KEY,
          \`mission_id\` text NOT NULL,
          \`status\` text NOT NULL,
          \`release\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `CREATE INDEX \`evolution_release_mission_idx\` ON \`evolution_release\` (\`mission_id\`,\`time_updated\`);`,
  ],
}

export default migration
