import { Session } from "@opencode/schema/session"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { SessionNotFoundError, UnknownError } from "../errors.js"
import { PublicSessionTransfer } from "./session.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const ChainMember = Schema.Struct({
  sessionID: Session.ID,
  parentID: Schema.optional(Session.ID),
  part: Schema.Int,
  title: Schema.String,
  directory: Schema.String,
}).annotate({ identifier: "Chain.Member" })

/** `X20`: operations on every session of a chain (its rollover parts and their subagents) at once. */
export const ChainGroup = HttpApiGroup.make("server.chain")
  .add(
    HttpApiEndpoint.get("chain.members", "/api/experimental/chain/:sessionID", {
      params: { sessionID: Session.ID },
      success: Schema.Struct({ data: Schema.Array(ChainMember) }),
      error: SessionNotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.chain.members",
        summary: "List the sessions of a chain",
        description: `Every session sharing the given session's chain: its rollover parts first, then subagents. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("chain.interrupt", "/api/experimental/chain/:sessionID/interrupt", {
      params: { sessionID: Session.ID },
      success: Schema.Struct({ members: Schema.Int, interrupted: Schema.Int }),
      error: SessionNotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.chain.interrupt",
        summary: "Stop a whole chain",
        description: `Interrupt every session of the chain that this process is running. Idle sessions are untouched. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("chain.export", "/api/experimental/chain/:sessionID/export", {
      params: { sessionID: Session.ID },
      query: Schema.Struct({ sanitize: Schema.optional(Schema.Literals(["true", "false"])) }),
      success: Schema.Struct({ data: Schema.Array(PublicSessionTransfer) }),
      error: [SessionNotFoundError, UnknownError],
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.chain.export",
        summary: "Export a whole chain",
        description: `Export every session of the chain as projected transcripts, parts first. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "chain" }))
