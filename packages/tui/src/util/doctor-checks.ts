export * as Doctor from "./doctor-checks"

/**
 * Harness diagnostics (`E2`): checks server, providers, MCP servers, plugins,
 * duplicate skills, database size, safety flags, and Keel. Every failed check
 * names its fix and only applies it after explicit approval.
 */

export type CheckStatus = "ok" | "warn" | "fail"

export interface DoctorCheck {
  readonly id: string
  readonly title: string
  readonly status: CheckStatus
  readonly detail: string
  readonly fixLabel?: string
  readonly fixCommand?: string
}

export interface DoctorSnapshot {
  readonly serverReachable: boolean
  readonly providersConnected: number
  readonly mcpServers: readonly { readonly name: string; readonly status: string; readonly error?: string }[]
  readonly pluginErrors: readonly { readonly name: string; readonly error: string }[]
  readonly skillNames: readonly string[]
  readonly databaseBytes?: number
  readonly safetyFlagsOn: readonly string[]
  readonly keelAvailable?: boolean
  readonly registryDiagnostics?: {
    readonly healthy: boolean
    readonly blackboardEntries: number
    readonly artifacts: number
    readonly checksumFailures: number
    readonly missingFiles?: number
    readonly brokenReferences: number
    readonly staleArtifacts: number
    readonly contradictions: number
    readonly error?: string
  }
}

const DB_WARN_BYTES = 500 * 1024 * 1024

export function evaluateDoctorChecks(snapshot: DoctorSnapshot): DoctorCheck[] {
  const checks: DoctorCheck[] = []

  checks.push({
    id: "server",
    title: "Background server",
    status: snapshot.serverReachable ? "ok" : "fail",
    detail: snapshot.serverReachable ? "Server reachable" : "Server did not respond",
    ...(snapshot.serverReachable ? {} : { fixLabel: "Restart server", fixCommand: "opencode service restart" }),
  })

  checks.push({
    id: "providers",
    title: "Model sign-in",
    status: snapshot.providersConnected > 0 ? "ok" : "fail",
    detail:
      snapshot.providersConnected > 0
        ? `${snapshot.providersConnected} provider(s) connected`
        : "No model provider signed in",
    ...(snapshot.providersConnected > 0 ? {} : { fixLabel: "Sign in to a provider", fixCommand: "/setup" }),
  })

  const brokenMcp = snapshot.mcpServers.filter((s) => s.status === "failed" || s.status === "needs_auth")
  checks.push({
    id: "mcp",
    title: "MCP servers",
    status: brokenMcp.length === 0 ? "ok" : "fail",
    detail:
      brokenMcp.length === 0
        ? [
            `${snapshot.mcpServers.filter((s) => s.status !== "disabled").length} connected`,
            ...(snapshot.mcpServers.some((s) => s.status === "disabled")
              ? [`${snapshot.mcpServers.filter((s) => s.status === "disabled").length} switched off`]
              : []),
          ].join(" · ")
        : brokenMcp.map((s) => `${s.name} (${s.status})`).join(", "),
    ...(brokenMcp.length === 0 ? {} : { fixLabel: "Open /mcps to sign in or reconnect", fixCommand: "/mcps" }),
  })

  checks.push({
    id: "plugins",
    title: "Plugins",
    status: snapshot.pluginErrors.length === 0 ? "ok" : "fail",
    detail:
      snapshot.pluginErrors.length === 0
        ? "No plugin load errors"
        : snapshot.pluginErrors.map((p) => `${p.name}: ${p.error}`).join("; "),
    ...(snapshot.pluginErrors.length === 0 ? {} : { fixLabel: "Inspect /plugins", fixCommand: "/plugins" }),
  })

  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const name of snapshot.skillNames) {
    const key = name.toLowerCase()
    if (seen.has(key)) duplicates.add(name)
    seen.add(key)
  }
  checks.push({
    id: "skills",
    title: "Duplicate skills",
    status: duplicates.size === 0 ? "ok" : "warn",
    detail:
      duplicates.size === 0
        ? `${seen.size} unique skill(s)`
        : `Duplicate skill names: ${[...duplicates].sort().join(", ")}`,
    ...(duplicates.size === 0 ? {} : { fixLabel: "Review duplicate skill folders", fixCommand: "/how skills" }),
  })

  if (snapshot.databaseBytes !== undefined) {
    const mb = (snapshot.databaseBytes / (1024 * 1024)).toFixed(1)
    const large = snapshot.databaseBytes > DB_WARN_BYTES
    checks.push({
      id: "database",
      title: "Database size",
      status: large ? "warn" : "ok",
      detail: `${mb} MB`,
      ...(large ? { fixLabel: "Prune old artifacts", fixCommand: "opencode evolve gc" } : {}),
    })
  }

  checks.push({
    id: "flags",
    title: "Safety flags",
    status: snapshot.safetyFlagsOn.length > 0 ? "ok" : "warn",
    detail:
      snapshot.safetyFlagsOn.length > 0
        ? `Enabled: ${snapshot.safetyFlagsOn.join(", ")}`
        : "No opt-in safety switches enabled yet",
    ...(snapshot.safetyFlagsOn.length > 0 ? {} : { fixLabel: "Open /safety switches", fixCommand: "/safety" }),
  })

  if (snapshot.keelAvailable !== undefined) {
    checks.push({
      id: "keel",
      title: "Keel integration",
      status: snapshot.keelAvailable ? "ok" : "warn",
      detail: snapshot.keelAvailable ? "Keel binary reachable" : "Keel not detected in PATH",
      ...(snapshot.keelAvailable ? {} : { fixLabel: "Open Keel guide", fixCommand: "/how keel" }),
    })
  }

  if (snapshot.registryDiagnostics !== undefined) {
    const diag = snapshot.registryDiagnostics
    if (diag.error) {
      checks.push({
        id: "blackboard-registry",
        title: "Blackboard & Artifact DB",
        status: "fail",
        detail: diag.error,
        fixLabel: "Inspect /blackboard",
        fixCommand: "/blackboard",
      })
    }
    if (!diag.error) {
      checks.push({
        id: "blackboard-registry",
        title: "Shared Blackboard",
        status: diag.contradictions > 0 ? "warn" : "ok",
        detail:
          diag.contradictions > 0
            ? `${diag.blackboardEntries} active entries · ${diag.contradictions} contradiction(s) need review`
            : `${diag.blackboardEntries} active entries · 0 contradictions`,
        ...(diag.contradictions > 0 ? { fixLabel: "Review contradictions in /blackboard", fixCommand: "/blackboard" } : {}),
      })

      // A file the person edited or deleted since is not a fault; a record that points at nothing is.
      const missing = diag.missingFiles ?? 0
      const edited = diag.checksumFailures
      const artifactStatus: CheckStatus = diag.brokenReferences > 0 ? "warn" : "ok"
      const parts = [
        `${diag.artifacts} tracked`,
        ...(edited > 0 ? [`${edited} edited since`] : []),
        ...(missing > 0 ? [`${missing} no longer on disk`] : []),
        ...(diag.brokenReferences > 0 ? [`${diag.brokenReferences} broken reference(s)`] : []),
        ...(diag.staleArtifacts > 0 ? [`${diag.staleArtifacts} stale/outdated`] : []),
      ]
      checks.push({
        id: "artifact-integrity",
        title: "Artifact integrity",
        status: artifactStatus,
        detail: parts.length === 1 ? `${diag.artifacts} artifact(s) verified clean` : parts.join(" · "),
        ...(artifactStatus === "ok"
          ? {}
          : { fixLabel: "Inspect and refresh in /artifacts", fixCommand: "/artifacts" }),
      })
    }
  }

  return checks
}

export function formatDoctorReport(checks: readonly DoctorCheck[]): string {
  const icon = (status: CheckStatus) => (status === "ok" ? "✓" : status === "warn" ? "!" : "✗")
  return checks
    .map((check) => {
      const fix = check.fixLabel ? ` -> Fix: ${check.fixLabel} (${check.fixCommand ?? ""})` : ""
      return `${icon(check.status)} ${check.title}: ${check.detail}${fix}`
    })
    .join("\n")
}
