import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261221214649_evolution-verification",
  statements: [
    `
        CREATE TABLE \`evolution_verification\` (
          \`mission_id\` text NOT NULL,
          \`tree\` text NOT NULL,
          \`commit\` text NOT NULL,
          \`status\` text NOT NULL,
          \`report\` text NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`evolution_verification_pk\` PRIMARY KEY(\`mission_id\`, \`tree\`)
        );
      `,
    `CREATE INDEX \`evolution_verification_mission_idx\` ON \`evolution_verification\` (\`mission_id\`,\`time_updated\`);`,
  ],
}

export default migration
