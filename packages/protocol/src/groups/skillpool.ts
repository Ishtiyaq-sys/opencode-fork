import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }
const State = Schema.Literals(["active", "library", "disabled", "draft"])

export const SkillPoolEntry = Schema.Struct({
  name: Schema.String,
  hash: Schema.String,
  source: Schema.String,
  state: State,
  chosen: Schema.Boolean,
  importedAt: Schema.Number,
  loads: Schema.Number,
  passed: Schema.Number,
  judged: Schema.Number,
  /** Other skills a stored clash verdict says this one contradicts (`P5`). */
  conflicts: Schema.Array(Schema.String),
}).annotate({ identifier: "SkillPool.Entry" })

const Target = { name: Schema.String, hash: Schema.String }

/** `P6`: the skill pool, one row per version, and the owner's three moves on it. */
export const SkillPoolGroup = HttpApiGroup.make("server.skillpool")
  .add(
    HttpApiEndpoint.get("skillpool.list", "/api/experimental/skillpool", {
      success: Schema.Struct({ data: Schema.Array(SkillPoolEntry) }),
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.skillpool.list",
        summary: "List the skill pool",
        description: `Every skill version in the pool with its source, state, pin, how often it loaded, how those runs ended and its stored conflicts. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("skillpool.state", "/api/experimental/skillpool/:name/:hash/state", {
      params: Target,
      payload: Schema.Struct({ state: State }),
      success: Schema.Struct({ ok: Schema.Boolean }),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.skillpool.state",
        summary: "Set a skill version's state",
        description: `Make a version active, library or disabled. A draft is lifted through /admit, so setting draft is refused. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("skillpool.pin", "/api/experimental/skillpool/:name/:hash/pin", {
      params: Target,
      success: Schema.Struct({ ok: Schema.Boolean }),
      error: InvalidRequestError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.skillpool.pin",
        summary: "Pin a skill version",
        description: `Make this version the one that loads for its name. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  )
