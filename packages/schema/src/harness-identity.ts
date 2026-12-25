export * as HarnessIdentity from "./harness-identity.js"

import { Schema } from "effect"
import { ascending } from "./identifier.js"
import { NodeID, RunID } from "./orchestration.js"
import { optional, statics } from "./schema.js"
import { SessionID } from "./session-id.js"

/** The one person this installation acts for. Limits that protect the person (spend, steps) count here, never only per session. */
export const PersonID = Schema.String.check(Schema.isStartingWith("per_")).pipe(
  Schema.brand("HarnessIdentity.PersonID"),
  Schema.annotate({ identifier: "HarnessIdentity.PersonID" }),
  statics((schema) => ({ create: () => schema.make("per_" + ascending()) })),
)
export type PersonID = typeof PersonID.Type

/** A conversation and everything it started: the root session and every session, run and node below it. */
export const ChainID = Schema.String.check(Schema.isStartingWith("chn_")).pipe(
  Schema.brand("HarnessIdentity.ChainID"),
  Schema.annotate({ identifier: "HarnessIdentity.ChainID" }),
  // Derived from the root session, so a chain needs no table and every process agrees on it.
  statics((schema) => ({ fromRoot: (root: SessionID) => schema.make("chn_" + root.replace(/^ses_?/, "")) })),
)
export type ChainID = typeof ChainID.Type

/**
 * The ids every event and record carries (`X1`): who, which chain, which session, and where they exist the run, node,
 * Keel task and the hashes of the skills that were loaded.
 */
export const Info = Schema.Struct({
  person: PersonID,
  chain: ChainID,
  sessionID: SessionID,
  runID: optional(RunID),
  nodeID: optional(NodeID),
  keelTask: optional(Schema.String),
  skills: optional(Schema.Array(Schema.String)),
}).annotate({ identifier: "HarnessIdentity.Info" })
export type Info = typeof Info.Type

/** The key an event's `metadata` carries the identity under. */
export const METADATA_KEY = "identity"

/** An event's metadata with the identity in it, ready for `Bus.publish(..., { metadata })`. */
export const metadata = (identity: Info) => ({ [METADATA_KEY]: identity })
