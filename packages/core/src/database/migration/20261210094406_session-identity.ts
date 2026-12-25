import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261210094406_session-identity",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`chain_id\` text;`)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`person_id\` text;`)
      // Existing sessions get their chain from the root of their parent links, the same rule as HarnessIdentity.ChainID.fromRoot.
      yield* tx.run(`
        WITH RECURSIVE r(id, root) AS (
          SELECT id, id FROM session_v2 WHERE parent_id IS NULL
          UNION ALL
          SELECT s.id, r.root FROM session_v2 s JOIN r ON s.parent_id = r.id
        )
        UPDATE session_v2 SET chain_id = 'chn_' || CASE
          WHEN substr(r.root, 1, 4) = 'ses_' THEN substr(r.root, 5)
          WHEN substr(r.root, 1, 3) = 'ses' THEN substr(r.root, 4)
          ELSE r.root END
        FROM r WHERE session_v2.id = r.id;
      `)
    })
  },
}

export default migration
