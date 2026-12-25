export * as ArtifactProofPlugin from "./artifact-proof.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { and, desc, eq } from "drizzle-orm"
import { Effect, Stream } from "effect"
import { ArtifactProof } from "../artifact/proof.js"
import { ArtifactRegistry } from "../artifact/registry.js"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { Location } from "../location.js"
import { VerificationEvidenceTable } from "../orchestration/sql.js"

/** A worker whose verifier passed it: the files it registered are verified by the same evidence. */
export const Plugin = define({
  id: "opencode.artifact.proof",
  effect: Effect.fn("ArtifactProofPlugin")(function* () {
    const bus = yield* Bus.Service
    const registry = yield* ArtifactRegistry.Service
    const location = yield* Location.Service
    const db = (yield* Database.Service).db
    yield* bus.subscribe(Orchestration.Event.NodeEnded).pipe(
      Stream.filter((event) => event.data.outcome === "passed"),
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          const row = yield* db
            .select({ id: VerificationEvidenceTable.id })
            .from(VerificationEvidenceTable)
            .where(and(eq(VerificationEvidenceTable.run_id, event.data.runID), eq(VerificationEvidenceTable.passed, true)))
            .orderBy(desc(VerificationEvidenceTable.time_created))
            .get()
          if (row) yield* ArtifactProof.settle(registry, { projectID: location.project.id, sessionIDs: new Set([event.data.sessionID]), evidenceID: row.id, workspaceRoot: location.directory })
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("verified files could not be marked", { cause }))),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
  }),
})
