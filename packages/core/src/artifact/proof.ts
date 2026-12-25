export * as ArtifactProof from "./proof.js"

import { Effect } from "effect"
import type { Orchestration } from "@opencode/schema/orchestration"
import type { ArtifactRegistry } from "./registry.js"

/**
 * A verifier's pass reaches the files it was about: what the proven sessions registered counts as verified, with that
 * evidence. A file that changed since, or was made from one that is out of date, is refused by the registry and stays as it is.
 */
export const settle = Effect.fn("ArtifactProof.settle")(function* (registry: ArtifactRegistry.Interface, input: {
  readonly projectID: string
  readonly sessionIDs: ReadonlySet<string>
  readonly evidenceID: Orchestration.VerificationEvidenceID
  readonly workspaceRoot: string
}) {
  const listed = yield* registry.listProject({ projectID: input.projectID, limit: 1_000 })
  const mine = listed.items.filter((item) => item.sessionID !== undefined && input.sessionIDs.has(item.sessionID) && item.statusDetail !== "verified")
  const marked = yield* Effect.forEach(mine, (item) =>
    registry
      .markVerified({ artifactID: item.id, evidenceIDs: [input.evidenceID], workspaceRoot: input.workspaceRoot, caller: { projectID: input.projectID, allowCrossRun: true, allowAllReaders: true } })
      .pipe(Effect.as(1), Effect.catch((error) => Effect.logInfo("a proven file stays unmarked", { path: item.path, reason: error.message }).pipe(Effect.as(0)))),
  )
  return marked.reduce((sum, one) => sum + one, 0)
})
