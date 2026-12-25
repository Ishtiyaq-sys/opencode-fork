import { Learning } from "@opencode/schema/learning"
import { Location } from "@opencode/schema/location"
import { optional } from "@opencode/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }
const annotate = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description: `${description} ${EXPERIMENTAL}`, ...tagged })

/** `§7`: continuous learning — the background queue, what was learned, and the person's corrections and teaching. */
export const LearningGroup = HttpApiGroup.make("server.learning")
  .add(
    HttpApiEndpoint.get("learning.status", "/api/experimental/learning/status", {
      query: LocationQuery,
      success: Location.response(Learning.Status),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.status",
          "Get learning status",
          "Whether advisory learning is on for the location, whether the queue is paused or yielding to foreground work or machine load, job counts and the newest jobs, learned entry counts by trust and the reuse evidence.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("learning.entries", "/api/experimental/learning/entries", {
      query: Schema.Struct({
        ...LocationQuery.fields,
        kind: optional(Learning.ExperienceKind),
        trust: optional(Learning.Trust),
      }),
      success: Location.response(Schema.Array(Learning.Entry)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.entries",
          "List learned entries",
          "Every learned entry of the location's project, newest first, with kind, trust, precedence tier, provenance, applicability, evidence and reuse counts.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("learning.control", "/api/experimental/learning/job", {
      query: LocationQuery,
      payload: Learning.JobControlRequest,
      success: Location.response(Learning.Job),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.control",
          "Pause, resume or cancel a learning job",
          "Changes one background learning job; a finished job is returned unchanged.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("learning.pause", "/api/experimental/learning/pause", {
      query: LocationQuery,
      payload: Learning.PauseRequest,
      success: Location.response(Learning.Status),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.pause",
          "Pause or resume background learning",
          "Pauses or resumes the whole background learning queue; the setting survives restarts.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("learning.correct", "/api/experimental/learning/correct", {
      query: LocationQuery,
      payload: Learning.TeachRequest,
      success: Location.response(Learning.Job),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.correct",
          "Correct the harness",
          "Queues a correction the person made; it is stored as confirmed, ranks as a historical preference and never as a rule, permission or tool.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("learning.teach", "/api/experimental/learning/teach", {
      query: LocationQuery,
      payload: Learning.TeachRequest,
      success: Location.response(Learning.Job),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.teach",
          "Teach the harness",
          "Queues material the person teaches (an explanation, a procedure, an example); it is stored as confirmed advisory knowledge.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("learning.procedures", "/api/experimental/learning/procedures", {
      query: Schema.Struct({ ...LocationQuery.fields, status: optional(Learning.ProcedureStatus) }),
      success: Location.response(Schema.Array(Learning.Procedure)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.procedures",
          "List learned procedures",
          "The current version of every learned procedure of the location's project (Keel's learned namespace), newest first, with status, confidence, reuse counts and applicability.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("learning.procedure", "/api/experimental/learning/procedure", {
      query: Schema.Struct({ ...LocationQuery.fields, id: Schema.String }),
      success: Location.response(Learning.ProcedureDetail),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.procedure",
          "Get a learned procedure",
          "A learned procedure's current version, every earlier version and its whole evaluation history.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("learning.procedureAction", "/api/experimental/learning/procedure", {
      query: LocationQuery,
      payload: Learning.ProcedureActionRequest,
      success: Location.response(Learning.Procedure),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.procedureAction",
          "Act on a learned procedure",
          "The person approves, quarantines, restores, retires, corrects (a new version that is evaluated again) or rolls back a learned procedure; returns its new current version.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("learning.consolidate", "/api/experimental/learning/consolidate", {
      query: LocationQuery,
      success: Location.response(Learning.Job),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.learning.consolidate",
          "Consolidate learned items",
          "Queues a background job that turns verified and confirmed learned items into candidate procedures.",
        ),
      ),
  )
