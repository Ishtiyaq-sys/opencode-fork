import { ControlAudit } from "@opencode/core/control/audit"
import { ControlBackup } from "@opencode/core/control/backup"
import { ControlConnectivity } from "@opencode/core/control/connectivity"
import { ControlForget } from "@opencode/core/control/forget"
import { ControlHealth } from "@opencode/core/control/health"
import { ControlStopAll } from "@opencode/core/control/stop-all"
import { ControlTransfer } from "@opencode/core/control/transfer"
import { InvalidRequestError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpServerRequest } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"
import { originOf } from "./evolution"

/**
 * The operator's controls (`§9.3`–`§9.8`). Reads are open to every interface. Stop is refused only for Code Mode (a
 * script cannot stop the person's work), and everything that changes or removes state the person owns (resume,
 * restore, import, forgetting, offline mode, deferred work, repair) is accepted only from the trusted interface.
 */
export const ControlHandler = HttpApiBuilder.group(Api, "server.control", (handlers) =>
  Effect.gen(function* () {
    const stops = yield* ControlStopAll.Service
    const backups = yield* ControlBackup.Service
    const transfer = yield* ControlTransfer.Service
    const forget = yield* ControlForget.Service
    const connectivity = yield* ControlConnectivity.Service
    const audit = yield* ControlAudit.Service
    const health = yield* ControlHealth.Service
    const origin = HttpServerRequest.HttpServerRequest.pipe(Effect.map((request) => originOf(request.headers)))
    const invalid = (error: { readonly reason?: string; readonly id?: string }) =>
      new InvalidRequestError({ message: error.reason ?? `Not found: ${error.id ?? "unknown"}` })
    const read = <A, E>(body: Effect.Effect<A, E & { readonly reason?: string; readonly id?: string }>) =>
      response(body.pipe(Effect.mapError(invalid)))
    const trusted = <A, E>(body: Effect.Effect<A, E & { readonly reason?: string; readonly id?: string }>) =>
      response(
        origin.pipe(
          Effect.flatMap((value) =>
            value === "trusted_ui"
              ? body.pipe(Effect.mapError(invalid))
              : Effect.fail(
                  new InvalidRequestError({
                    message: "only the person's own interface (the TUI or the app) can do this",
                  }),
                ),
          ),
        ),
      )
    const notScript = <A, E>(body: Effect.Effect<A, E & { readonly reason?: string; readonly id?: string }>) =>
      response(
        origin.pipe(
          Effect.flatMap((value) =>
            value === "codemode"
              ? Effect.fail(new InvalidRequestError({ message: "a script cannot stop the person's work" }))
              : body.pipe(Effect.mapError(invalid)),
          ),
        ),
      )
    return handlers
      .handle("control.halt", () => read(stops.halt))
      .handle("control.stop", (ctx) => notScript(stops.stop(ctx.payload)))
      .handle("control.resume", () => trusted(stops.resume))
      .handle("control.stops", () => read(stops.reports()))
      .handle("control.backups", () => read(backups.list))
      .handle("control.backup", (ctx) => notScript(backups.create(ctx.payload)))
      .handle("control.verifyBackup", (ctx) => notScript(backups.verify(ctx.payload.id)))
      .handle("control.rehearseBackup", (ctx) => notScript(backups.rehearse(ctx.payload.id)))
      .handle("control.restorePreview", (ctx) => read(backups.restorePreview(ctx.params.id)))
      .handle("control.restore", (ctx) => trusted(backups.restore(ctx.payload)))
      .handle("control.exportData", (ctx) => notScript(transfer.exportData(ctx.payload)))
      .handle("control.importStage", (ctx) => trusted(transfer.stage(ctx.payload)))
      .handle("control.importApply", (ctx) => trusted(transfer.apply(ctx.payload)))
      .handle("control.forgetPreview", (ctx) => read(forget.preview(ctx.params.projectID)))
      .handle("control.forget", (ctx) => trusted(forget.forget(ctx.payload)))
      .handle("control.tombstones", () => read(forget.tombstones))
      .handle("control.connectivity", () => read(connectivity.status))
      .handle("control.checkConnectivity", () => read(connectivity.check))
      .handle("control.setOffline", (ctx) => trusted(connectivity.setOffline(ctx.payload.offline)))
      .handle("control.decideDeferred", (ctx) => trusted(connectivity.decide(ctx.payload)))
      .handle("control.audit", () => read(audit.list()))
      .handle("control.verifyAudit", () => read(audit.verify))
      .handle("control.health", () => read(health.health))
      // Absolute protected paths, session and mission ids: for the person's interface, not Code Mode or scripts.
      .handle("control.system", () => notScript(health.system))
      .handle("control.repair", (ctx) => trusted(health.repair(ctx.payload)))
      .handle("control.diagnostics", () => notScript(health.diagnostics))
  }),
)
