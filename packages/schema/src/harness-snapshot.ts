export * as HarnessSnapshot from "./harness-snapshot.js"

import { Schema } from "effect"
import { NodeID, Route, RunID } from "./orchestration.js"
import { optional } from "./schema.js"
import { SessionID } from "./session-id.js"
import { TokenUsage } from "./token-usage.js"

/** Experimental: may change without compatibility guarantees. */
export const Status = Schema.Literals(["idle", "busy", "retry", "error"]).annotate({ identifier: "HarnessSnapshot.Status" })

export const Child = Schema.Struct({
  sessionID: SessionID,
  runID: RunID,
  nodeID: NodeID,
  role: Schema.Literals(["worker", "lead", "verifier"]),
  state: Schema.Literals(["running", "passed", "failed", "escalated", "finished", "stopped"]),
}).annotate({ identifier: "HarnessSnapshot.Child" })

export const Part = Schema.Struct({
  id: Schema.String,
  text: optional(Schema.String),
  status: Schema.Literals(["open", "satisfied", "waived"]),
  evidence: optional(Schema.String),
}).annotate({ identifier: "HarnessSnapshot.Part" })

export const Choice = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
}).annotate({ identifier: "HarnessSnapshot.Choice" })

/**
 * One question waiting for a person (`G2`), whichever part of the harness asked it. `choices` is empty when the answer needs
 * a form (open it to answer); `expires` is absent when the question never times out.
 */
export const Ask = Schema.Struct({
  id: Schema.String,
  sessionID: Schema.String,
  kind: Schema.Literals(["permission", "form", "block"]),
  question: Schema.String,
  consequence: optional(Schema.String),
  choices: Schema.Array(Choice),
  since: Schema.Finite,
  expires: optional(Schema.Finite),
}).annotate({ identifier: "HarnessSnapshot.Ask" })
export type Ask = typeof Ask.Type

/**
 * What every screen shows about one session (`G1`), folded from the event stream by one producer. `revision` grows by one
 * with every change, so two screens that show the same revision show the same thing.
 */
export const Info = Schema.Struct({
  sessionID: SessionID,
  revision: Schema.Int,
  updated: Schema.Finite,
  status: Status,
  activity: Schema.Struct({
    steps: Schema.Int,
    lastStepAt: optional(Schema.Finite),
    lastFinish: optional(Schema.String),
    lastError: optional(Schema.String),
  }),
  children: Schema.Array(Child),
  progress: Schema.Struct({
    open: Schema.Int,
    satisfied: Schema.Int,
    waived: Schema.Int,
    parts: Schema.Array(Part),
  }),
  /** Tokens counted over the session's steps. */
  context: TokenUsage.Info,
  /** Spend as the session projection records it, so a screen never adds up steps itself. */
  cost: Schema.Struct({
    /** This session's own steps, title, compaction and side answers. */
    usd: Schema.Finite,
    /** Tokens this session spent on models with no known price; their cost is not in `usd`. */
    unpricedTokens: optional(Schema.Int),
    /** Everything the session started: subagents and orchestration nodes at any depth (forks are separate sessions). */
    children: optional(Schema.Struct({ sessions: Schema.Int, usd: Schema.Finite, unpricedTokens: optional(Schema.Int) })),
    /** The latest budget threshold crossed for this session's scopes, when budget caps are set. */
    budget: optional(
      Schema.Struct({
        scope: Schema.Literals(["session", "chain", "person"]),
        unit: optional(Schema.Literals(["usd", "tokens"])),
        used: Schema.Finite,
        limit: Schema.Finite,
        percent: Schema.Finite,
      }),
    ),
  }),
  checkpoint: optional(Schema.Struct({ at: Schema.Finite, reason: Schema.Literals(["auto", "manual"]) })),
  asks: Schema.Array(Ask),
  route: optional(Route),
}).annotate({ identifier: "HarnessSnapshot.Info" })
export type Info = typeof Info.Type
