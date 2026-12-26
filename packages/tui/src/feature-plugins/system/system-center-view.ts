import type {
  ControlBackupInfo,
  ControlConnectivity,
  ControlHaltState,
  ControlHealth,
  ControlSystem,
  ControlTombstone,
  RuntimeStatus,
} from "@opencode/client"

/** `§9.9`: the System Center's sections, in the order the spec lists them. */
export const SECTIONS = [
  { id: "health", label: "System health" },
  { id: "runtime", label: "Runtime health" },
  { id: "policy", label: "Security policy" },
  { id: "protected", label: "Protected resources" },
  { id: "grants", label: "Active grants" },
  { id: "apps", label: "App permissions" },
  { id: "denied", label: "Denied operations" },
  { id: "backups", label: "Backup history" },
  { id: "integrity", label: "Backup integrity" },
  { id: "restore", label: "Restore" },
  { id: "transfer", label: "Export / import" },
  { id: "forget", label: "Project forgetting" },
  { id: "offline", label: "Offline capabilities" },
  { id: "resources", label: "Resource usage" },
  { id: "jobs", label: "Background jobs" },
  { id: "emergency", label: "Emergency controls" },
  { id: "doctor", label: "Doctor diagnostics" },
] as const
export type SectionID = (typeof SECTIONS)[number]["id"]

/** `§9.9`: the status indicator distinguishes verified, pending, unavailable, degraded, failed and unknown. */
export type Indicator = "verified" | "pending" | "unavailable" | "degraded" | "failed" | "unknown" | "ready"
export const INDICATOR_GLYPH: Record<Indicator, string> = {
  verified: "✓",
  pending: "◐",
  unavailable: "–",
  degraded: "!",
  failed: "✗",
  unknown: "?",
  ready: "·",
}

/** What the sections are judged from: each field is a real read, undefined while it loads and `null` when it failed. */
export type Reads = {
  readonly health?: ControlHealth | null
  readonly system?: ControlSystem | null
  readonly runtime?: RuntimeStatus | null
  readonly backups?: ReadonlyArray<ControlBackupInfo> | null
  readonly connectivity?: ControlConnectivity | null
  readonly halt?: ControlHaltState | null
  readonly audit?: { readonly ok: boolean; readonly problem?: string } | null
  readonly apps?: ReadonlyArray<unknown> | null
  readonly mcp?: ReadonlyArray<{ readonly status: { readonly status: string } }> | null
  readonly tombstones?: ReadonlyArray<ControlTombstone> | null
  readonly diagnostics?: { readonly path: string } | null
}

/** Files over the size limit are left out on purpose and listed; the backup is whole without them. */
const faults = (backup: ControlBackupInfo) => backup.problems.filter((problem) => !/\(over \d+ [KMG]B\)$/.test(problem))

const at = (backup: ControlBackupInfo) => (typeof backup.at === "number" && Number.isFinite(backup.at) ? backup.at : 0)

/** The newest backup that finished (the one a restore would use first). */
export const newestComplete = (backups: ReadonlyArray<ControlBackupInfo>) =>
  backups.filter((backup) => backup.status === "complete").toSorted((a, b) => at(b) - at(a))[0]

/**
 * The failed or interrupted work that still needs a look. The same work finishing or waiting again settles it, and an interrupted
 * evolve step is left to its mission, which /evolve shows as paused or blocked with the reason.
 */
export const unsettled = (operations: RuntimeStatus["operations"]) =>
  operations.filter(
    (operation) =>
      (operation.status === "failed" || (operation.status === "interrupted" && operation.class !== "evolution")) &&
      !operations.some(
        (later) =>
          (later.status === "done" || later.status === "queued" || later.status === "running") &&
          later.class === operation.class &&
          later.label === operation.label &&
          later.projectID === operation.projectID &&
          later.timeCreated > operation.timeCreated,
      ),
  )

/**
 * `§9.9`: each section's indicator from the state behind it. A read that failed is "unavailable"; one still loading is
 * "unknown"; otherwise the enforcement, persistence or runtime fact decides.
 */
export const indicator = (section: SectionID, reads: Reads): Indicator => {
  const pick = <T>(value: T | null | undefined, judge: (value: T) => Indicator): Indicator =>
    value === null ? "unavailable" : value === undefined ? "unknown" : judge(value)
  if (section === "health")
    return pick(reads.health, (health) =>
      health.items.some((item) => item.status === "problem")
        ? "failed"
        : health.items.some((item) => item.status === "warning")
          ? "degraded"
          : "verified",
    )
  if (section === "runtime" || section === "jobs")
    return pick(reads.runtime, (runtime) =>
      unsettled(runtime.operations).length > 0
        ? "degraded"
        : runtime.operations.some((operation) => operation.status === "running" || operation.status === "queued")
          ? "pending"
          : "verified",
    )
  if (section === "policy") {
    if (reads.audit && !reads.audit.ok) return "failed"
    return pick(reads.system, (system) =>
      system.sandbox.available ? (reads.audit ? "verified" : "pending") : "degraded",
    )
  }
  if (section === "protected")
    return pick(reads.system, (system) => (system.roots.length > 0 ? "verified" : "degraded"))
  if (section === "grants" || section === "denied" || section === "resources")
    return pick(reads.system, () => "verified")
  // Connected applications and saved permissions: a server that failed or waits for a sign-in degrades it.
  if (section === "apps")
    return pick(reads.apps, () =>
      reads.mcp === null ||
      (reads.mcp ?? []).some((server) => server.status.status === "failed" || server.status.status === "needs_auth")
        ? "degraded"
        : "verified",
    )
  if (section === "backups")
    return pick(reads.backups, (backups) => {
      const newest = backups.toSorted((a, b) => at(b) - at(a))[0]
      if (!newest) return "pending"
      if (newest.status === "running") return "pending"
      if (newest.status === "failed" || newest.status === "corrupt") return "failed"
      return newestComplete(backups) ? "verified" : "degraded"
    })
  if (section === "integrity")
    return pick(reads.backups, (backups) => {
      const newest = newestComplete(backups)
      if (!newest) return "pending"
      if (newest.rehearsal?.ok === false) return "failed"
      if (faults(newest).length > 0) return "degraded"
      return newest.verifiedAt && newest.rehearsal?.ok ? "verified" : "pending"
    })
  // Restore: a backup to restore from, and whether the newest one is known to restore cleanly.
  if (section === "restore")
    return pick(reads.backups, (backups) => {
      const newest = newestComplete(backups)
      if (!newest) return "unavailable"
      if (faults(newest).length > 0 || newest.rehearsal?.ok === false) return "degraded"
      return newest.rehearsal?.ok ? "verified" : "pending"
    })
  // Export/import: half-done transfers left behind show in health's "interrupted" check.
  if (section === "transfer")
    return pick(reads.health, (health) => {
      const left = health.items.find((item) => item.area === "interrupted")
      if (!left) return "unknown"
      return left.status === "ok" ? "verified" : left.status === "warning" ? "degraded" : "failed"
    })
  if (section === "forget") return pick(reads.tombstones, () => "verified")
  if (section === "offline")
    return pick(reads.connectivity, (now) =>
      // Failed only when no model can answer; a local model that still answers leaves it degraded.
      now.blockers.some((line) => line.startsWith("no model can answer"))
        ? "failed"
        : !now.online || now.offlineMode
          ? "degraded"
          : "verified",
    )
  if (section === "emergency") return pick(reads.halt, (halt) => (halt.halted ? "degraded" : "verified"))
  return reads.diagnostics === null ? "unavailable" : reads.diagnostics ? "verified" : "ready"
}

export const bytes = (value: number) =>
  value >= 1024 ** 3
    ? `${(value / 1024 ** 3).toFixed(1)} GB`
    : value >= 1024 ** 2
      ? `${(value / 1024 ** 2).toFixed(1)} MB`
      : value >= 1024
        ? `${Math.round(value / 1024)} KB`
        : `${value} B`

export const duration = (seconds: number) =>
  seconds >= 86400
    ? `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`
    : seconds >= 3600
      ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
      : `${Math.floor(seconds / 60)}m ${seconds % 60}s`

/** `/security`, `/backup`, `/restore`, `/export`, `/import`, `/forget`, `/offline`, `/stop-all`: the section each opens. */
export const COMMAND_SECTION = {
  system: "health",
  security: "policy",
  backup: "backups",
  restore: "restore",
  export: "transfer",
  import: "transfer",
  forget: "forget",
  offline: "offline",
  "stop-all": "emergency",
} as const satisfies Record<string, SectionID>
