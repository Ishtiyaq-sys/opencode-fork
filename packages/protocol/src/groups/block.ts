import { SessionEvent } from "@opencode/schema/session-event"
import { SessionID } from "@opencode/schema/session-id"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { BlockNotFoundError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

export const Block = Schema.Struct({
  id: Schema.String,
  sessionID: SessionID,
  callID: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  kind: SessionEvent.Capability.Kind,
  summary: Schema.String,
  outcome: Schema.optional(SessionEvent.Capability.Outcome),
  created: Schema.Number,
  resolved: Schema.optional(Schema.Number),
}).annotate({ identifier: "Block" })

export const BlockGroup = HttpApiGroup.make("server.block")
  .add(
    HttpApiEndpoint.get("block.list", "/api/experimental/block", {
      query: Schema.Struct({
        sessionID: Schema.optional(SessionID),
        open: Schema.optional(Schema.Literals(["true", "false"])),
      }),
      success: Schema.Array(Block),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.block.list",
        summary: "List session blocks",
        description: `Tool calls that stopped for something only a person or a later load can supply, oldest first. open=true lists only those still waiting. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("block.answer", "/api/experimental/block/:blockID/answer", {
      params: { blockID: Schema.String },
      payload: Schema.Struct({ outcome: SessionEvent.Capability.Outcome }),
      success: Schema.Struct({ block: Block, settled: Schema.Boolean }),
      error: BlockNotFoundError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.block.answer",
        summary: "Answer a session block",
        description: `Settle a block once. The first answer admits one note that wakes the parked session; answering again changes nothing and reports settled false. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .annotateMerge(OpenApi.annotations({ title: "block" }))
