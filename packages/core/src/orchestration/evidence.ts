export * as OrchestrationEvidence from "./evidence.js"

import { eq } from "drizzle-orm"
import { Clock, Effect, Layer, Result } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Orchestration } from "@opencode/schema/orchestration"
import { Database } from "../database/database.js"
import { AgentManager } from "./agent-manager.js"
import { VerificationEvidenceTable } from "./sql.js"

/**
 * `M2`: the durable verification evidence store (item 3.1's minimal half). It persists what a verification rested on
 * and issues the id; only ids it issued validate. The output-specific verifiers of 3.1 are not here: callers record the
 * outcome of the checks and reviews they already ran.
 */
export const layer = Layer.effect(
  AgentManager.EvidenceStore,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    return AgentManager.EvidenceStore.of({
      record: (input) =>
        Effect.gen(function* () {
          const { check, ...fields } = input
          const evidence: Orchestration.VerificationEvidence = {
            ...fields,
            schemaVersion: Orchestration.SchemaVersion.make(1),
            id: Orchestration.VerificationEvidenceID.create(),
            timeCreated: yield* Clock.currentTimeMillis,
          }
          const checked = Orchestration.decodeValidated(Orchestration.VerificationEvidence, evidence)
          if (Result.isFailure(checked)) return yield* Effect.fail(new Error(checked.failure.message))
          yield* db
            .insert(VerificationEvidenceTable)
            .values({
              id: evidence.id,
              run_id: evidence.runID,
              node_id: evidence.nodeID,
              task_id: evidence.taskID ?? null,
              artifact_id: evidence.artifactID ?? null,
              check_id: check?.checkID ?? null,
              verifier_kind: evidence.verifierKind,
              verifier_model: evidence.verifierModel ?? null,
              method: evidence.method,
              commands_json: check?.commands ?? [],
              verdict: evidence.verdict,
              passed: evidence.passed,
              summary: evidence.summary,
              commit_sha: check?.commit ?? null,
              tree_hash: check?.tree ?? null,
              evidence_json: checked.success,
              time_created: evidence.timeCreated,
            })
            .run()
            .pipe(Effect.orDie)
          return evidence.id
        }),
      validate: (id) =>
        db
          .select({ id: VerificationEvidenceTable.id })
          .from(VerificationEvidenceTable)
          .where(eq(VerificationEvidenceTable.id, id))
          .get()
          .pipe(
            Effect.orDie,
            Effect.map((row) => row !== undefined),
          ),
    })
  }),
)

export const node = makeGlobalNode({
  service: AgentManager.EvidenceStore,
  layer,
  deps: [Database.node],
})
