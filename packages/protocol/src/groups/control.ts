import { Control } from "@opencode/schema/control"
import { Location } from "@opencode/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }
const annotate = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier, summary, description: `${description} ${EXPERIMENTAL}`, ...tagged })

/** `§9.3`–`§9.8`: Stop-All, backups and restore, export and import, forgetting, offline mode, audit and health. */
export const ControlGroup = HttpApiGroup.make("server.control")
  .add(
    HttpApiEndpoint.get("control.halt", "/api/experimental/control/halt", {
      query: LocationQuery,
      success: Location.response(Control.HaltState),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.halt",
          "Read the halt",
          "Whether a Stop-All holds background work, since when and why.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.stop", "/api/experimental/control/stop", {
      query: LocationQuery,
      payload: Control.StopRequest,
      success: Location.response(Control.StopReport),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.stop",
          "Stop all or one session",
          "Stop-All by priority, or one session tree; reports what stopped, what could not be interrupted and what is uncertain. Refused for Code Mode.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.resume", "/api/experimental/control/resume", {
      query: LocationQuery,
      success: Location.response(Control.HaltState),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.resume",
          "Resume background work",
          "Lifts a Stop-All's halt. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.stops", "/api/experimental/control/stops", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Control.StopReport)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.control.stops", "List stop reports", "The newest Stop-All and session stop reports."),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.backups", "/api/experimental/control/backups", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Control.BackupInfo)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.backups",
          "List backups",
          "Every backup, newest first, with its verification and rehearsal.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.backup", "/api/experimental/control/backup", {
      query: LocationQuery,
      payload: Control.BackupRequest,
      success: Location.response(Control.BackupInfo),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.backup",
          "Take a backup",
          "A manual or nightly encrypted backup, run as a background operation.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.verifyBackup", "/api/experimental/control/backup/verify", {
      query: LocationQuery,
      payload: Control.BackupID,
      success: Location.response(Control.BackupInfo),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.verifyBackup",
          "Verify a backup",
          "Re-reads every file of a backup against its sealed manifest.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.rehearseBackup", "/api/experimental/control/backup/rehearse", {
      query: LocationQuery,
      payload: Control.BackupID,
      success: Location.response(Control.BackupInfo),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.rehearseBackup",
          "Rehearse a restore",
          "Restores a backup into an isolated folder and checks its database there.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.restorePreview", "/api/experimental/control/backup/:id/restore-preview", {
      params: { id: Schema.String },
      query: LocationQuery,
      success: Location.response(Control.RestorePlan),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.restorePreview",
          "Preview a restore",
          "What a restore brings back, and the projects forgotten since that it removes again.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.restore", "/api/experimental/control/backup/restore", {
      query: LocationQuery,
      payload: Control.RestoreRequest,
      success: Location.response(Control.RestorePlan),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.restore",
          "Restore a backup",
          "Confirmed by typing the backup's id; applied at the next start after a safety backup. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.exportData", "/api/experimental/control/export", {
      query: LocationQuery,
      payload: Control.ExportRequest,
      success: Location.response(Control.ExportInfo),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.exportData",
          "Export data",
          "Full or selective export of projects' rows and redacted config into a folder.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.importStage", "/api/experimental/control/import/stage", {
      query: LocationQuery,
      payload: Control.ImportStageRequest,
      success: Location.response(Control.ImportPreview),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.importStage",
          "Stage an import",
          "Copies an export into staging and previews new rows and conflicts. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.importApply", "/api/experimental/control/import/apply", {
      query: LocationQuery,
      payload: Control.ImportApplyRequest,
      success: Location.response(Control.ImportResult),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.importApply",
          "Apply an import",
          "Applies a staged import in one transaction, skipping or replacing conflicts. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.forgetPreview", "/api/experimental/control/forget/:projectID", {
      params: { projectID: Schema.String },
      query: LocationQuery,
      success: Location.response(Control.ForgetPreview),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.forgetPreview",
          "Preview forgetting a project",
          "Every table, row count and folder that forgetting the project removes.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.forget", "/api/experimental/control/forget", {
      query: LocationQuery,
      payload: Control.ForgetRequest,
      success: Location.response(Control.ForgetPreview),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.forget",
          "Forget a project",
          "Removes the project everywhere and keeps a tombstone; confirmed by typing its id. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.tombstones", "/api/experimental/control/tombstones", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Control.Tombstone)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.tombstones",
          "List forgotten projects",
          "The tombstones restores and imports honour.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.connectivity", "/api/experimental/control/connectivity", {
      query: LocationQuery,
      success: Location.response(Control.Connectivity),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.connectivity",
          "Read connectivity",
          "Online state, offline mode, local Ollama, blockers and deferred network work.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.checkConnectivity", "/api/experimental/control/connectivity/check", {
      query: LocationQuery,
      success: Location.response(Control.Connectivity),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.control.checkConnectivity", "Check connectivity", "Probes the network and Ollama now."),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.setOffline", "/api/experimental/control/connectivity/offline", {
      query: LocationQuery,
      payload: Control.OfflineRequest,
      success: Location.response(Control.Connectivity),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.setOffline",
          "Set offline mode",
          "Turns the person's offline mode on or off. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.decideDeferred", "/api/experimental/control/connectivity/deferred", {
      query: LocationQuery,
      payload: Control.DeferredDecision,
      success: Location.response(Control.DeferredWork),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.decideDeferred",
          "Decide deferred work",
          "Confirms or drops one deferred network item. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.audit", "/api/experimental/control/audit", {
      query: LocationQuery,
      success: Location.response(Schema.Array(Control.AuditEntry)),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate("experimental.control.audit", "Read the audit log", "The newest operator actions, newest first."),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.verifyAudit", "/api/experimental/control/audit/verify", {
      query: LocationQuery,
      success: Location.response(Control.AuditCheck),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.verifyAudit",
          "Verify the audit log",
          "Checks the hash chain, every seal and the head.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.health", "/api/experimental/control/health", {
      query: LocationQuery,
      success: Location.response(Control.Health),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.health",
          "Read system health",
          "Database integrity, orphans, half-done work, config, policy, audit, backups, halt and connectivity.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.get("control.system", "/api/experimental/control/system", {
      query: LocationQuery,
      success: Location.response(Control.System),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.system",
          "Read security and resource state",
          "The firewall's protected roots, its recent recorded denials, live evolution grants, confined sessions, whether the OS sandbox can start, and this process's memory, uptime and database size.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.repair", "/api/experimental/control/health/repair", {
      query: LocationQuery,
      payload: Control.RepairRequest,
      success: Location.response(Control.HealthItem),
      error: InvalidRequestError,
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.repair",
          "Repair",
          "Removes orphan rows or half-done staging folders. Trusted interface only.",
        ),
      ),
  )
  .add(
    HttpApiEndpoint.post("control.diagnostics", "/api/experimental/control/diagnostics", {
      query: LocationQuery,
      success: Location.response(Control.Diagnostics),
    })
      .annotateMerge(locationQueryOpenApi)
      .annotateMerge(
        annotate(
          "experimental.control.diagnostics",
          "Collect diagnostics",
          "Gathers health, system facts, redacted logs, stops and audit into a folder.",
        ),
      ),
  )
