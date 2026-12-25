export * as OrchestrationDepth from "./depth.js"

import path from "path"
import { Effect, Option, Schema } from "effect"
import type { OrchestrationEval } from "./eval.js"
import { OrchestrationEval as Eval } from "./eval.js"

/**
 * Adaptive depth (`H6.1.2`, `H1.5.3`): how many delegation levels a domain actually needs is measured, not guessed. A sweep
 * runs the frozen tasks of a domain at depth 1 to 4 and the elbow (the shallowest depth within tolerance of the best score)
 * becomes that domain's limit. Runs may only be limited *below* the configured maximum by it, never above.
 */

const Policy = Schema.Record(
  Schema.String,
  Schema.Struct({ depth: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })), at: Schema.Number, score: Schema.Number }),
)
export type Policy = typeof Policy.Type

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Policy))

export const file = (home: string) => path.join(home, "depth-policy.json")

export const read = (home: string) =>
  Effect.promise(() => Bun.file(file(home)).text().catch(() => "")).pipe(
    Effect.map((text): Policy => (text ? Option.getOrElse(decode(text), () => ({})) : {})),
  )

export const write = (home: string, policy: Policy) => Effect.promise(() => Bun.write(file(home), JSON.stringify(policy, null, 2)).then(() => undefined))

/** The occupation family of a node id: `47-2152.00` and `47-0000` are both `47`; an extension id is its own family. */
export const domainOf = (nodeID: string) => (/^(\d{2})-/.exec(nodeID)?.[1] ?? nodeID)

/** The depth a run in this domain may use: the measured elbow if there is one, never more than `max`. */
export const limitFor = (policy: Policy, nodeID: string, max: number) => Math.min(max, policy[domainOf(nodeID)]?.depth ?? max)

/** Turns one domain's sweep into a policy entry. */
export const fromSweep = (domain: string, rows: ReadonlyArray<OrchestrationEval.SweepRow>, now = Date.now(), tolerance = 0.05): Policy => {
  const depth = Eval.elbow(rows, tolerance)
  const chosen = rows.find((row) => row.depth === depth)
  return depth === undefined || !chosen ? {} : { [domain]: { depth, at: now, score: chosen.score } }
}
