import { Runtime } from "@opencode/schema/runtime"
import { Session } from "@opencode/schema/session"
import { optional } from "@opencode/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError, SessionNotFoundError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }
const annotate = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description: `${description} ${EXPERIMENTAL}`, ...tagged })

/** `§10`–`§11`: the shared runtime's scheduled operations, and each session's presentational interface state. */
export const RuntimeGroup = HttpApiGroup.make("server.runtime")
  .add(
    HttpApiEndpoint.get("runtime.status", "/api/experimental/runtime/status", {
      success: Schema.Struct({ data: Runtime.Status }),
    }).annotateMerge(
      annotate(
        "experimental.runtime.status",
        "Get runtime scheduling status",
        "Whether interactive work is running, the machine's current capacity, each priority class's running and queued operations and why it waits, and the newest operations.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("runtime.operations", "/api/experimental/runtime/operations", {
      query: Schema.Struct({ status: optional(Runtime.OperationStatus) }),
      success: Schema.Struct({ data: Schema.Array(Runtime.Operation) }),
    }).annotateMerge(annotate("experimental.runtime.operations", "List runtime operations", "Durable background operations, newest first, with their progress.")),
  )
  .add(
    HttpApiEndpoint.post("runtime.cancel", "/api/experimental/runtime/operation/:operationID/cancel", {
      params: { operationID: Schema.String },
      success: Schema.Struct({ cancelled: Schema.Boolean }),
      error: InvalidRequestError,
    }).annotateMerge(
      annotate(
        "experimental.runtime.cancel",
        "Cancel a runtime operation",
        "Cancels a queued or running background operation; a finished one is left as it is. Refused for Code Mode, and for a release in progress (a release stops between its steps when the harness is halted, and is resumed or abandoned from /evolve).",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.post("runtime.prioritize", "/api/experimental/runtime/prioritize", {
      payload: Runtime.PrioritizeRequest,
      success: Schema.Struct({ data: Runtime.Status }),
      error: InvalidRequestError,
    }).annotateMerge(
      annotate(
        "experimental.runtime.prioritize",
        "Prioritize a runtime class",
        "Boosts or unboosts a priority class, for example to let a person's evolution session run beside interactive work.",
      ),
    ),
  )
  .add(
    HttpApiEndpoint.get("runtime.viewState", "/api/experimental/session/:sessionID/view", {
      params: { sessionID: Session.ID },
      success: Schema.Struct({ data: Runtime.ViewStateRecord }),
      error: SessionNotFoundError,
    }).annotateMerge(annotate("experimental.runtime.viewState", "Get session view state", "The session's saved interface state (panel, sidebar, tab, focus, …) and its revision.")),
  )
  .add(
    HttpApiEndpoint.put("runtime.saveViewState", "/api/experimental/session/:sessionID/view", {
      params: { sessionID: Session.ID },
      payload: Runtime.ViewStateUpdate,
      success: Schema.Struct({ data: Runtime.ViewStateWrite }),
      error: SessionNotFoundError,
    }).annotateMerge(
      annotate(
        "experimental.runtime.saveViewState",
        "Save session view state",
        "Saves the session's interface state if `revision` is still current; otherwise returns the current record unsaved, so a terminal adopts another terminal's newer choice.",
      ),
    ),
  )
