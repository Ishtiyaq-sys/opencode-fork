import { Doctor } from "./doctor-checks"
import { hiddenByConfig } from "./hidden-providers"
import type { LocationRef, OpenCodeClient } from "@opencode/client/promise"
import { describeTerminal, detectTerminal } from "./terminal-capability"

type DoctorClient = Pick<OpenCodeClient, "config" | "mcp" | "skill" | "plugin" | "model"> & {
  readonly experimental?: {
    readonly "server.gateway"?: {
      readonly status?: (input?: { readonly location?: { readonly directory: string } }) => Promise<{
        readonly data?: { readonly state: string; readonly kept: boolean; readonly models: number; readonly accounts: ReadonlyArray<unknown>; readonly task?: { readonly error?: string } }
      }>
    }
    readonly orchestration?: {
      readonly diagnostics?: (input?: { readonly location?: { readonly directory: string } }) => Promise<{
        readonly data?: {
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
      }>
      readonly capabilities?: (input?: {
        readonly location?: { readonly directory: string }
      }) => Promise<{ readonly data?: ReadonlyArray<CapabilityRow> }>
      readonly recoveryHistory?: (input?: { readonly location?: { readonly directory: string } }) => Promise<{
        readonly data?: {
          readonly failures: ReadonlyArray<{ readonly recovery?: { readonly status: string } }>
          readonly issues: ReadonlyArray<unknown>
        }
      }>
      readonly context?: (input?: { readonly location?: { readonly directory: string } }) => Promise<{
        readonly data?: {
          readonly totalTokens: number
          readonly modelContextWindow: number
          readonly integrityOk: boolean
          readonly integrityErrors: ReadonlyArray<string>
          readonly conflicts: ReadonlyArray<unknown>
          readonly mode: string
        } | null
      }>
    }
  }
}

export interface CapabilityRow {
  readonly id: string
  readonly kind: string
  readonly mode: string
  readonly status: string
  readonly usable: boolean
  readonly reason?: string
  readonly provision?: string
}

/** One doctor row for the capability registry: warns when a capability that is not Off cannot be used. */
export function capabilityCheck(rows: ReadonlyArray<CapabilityRow> | undefined): Doctor.DoctorCheck {
  if (rows === undefined)
    return {
      id: "capabilities",
      title: "Capabilities",
      status: "warn",
      detail: "Unable to query the capability registry",
    }
  // An MCP server the person switched off in the config is off, whatever mode its capability has.
  // Computer use is a mode the person turns on, so while it is off nothing is broken.
  const isOff = (r: CapabilityRow) => r.mode === "off" || (r.kind === "computer_use" && r.status === "missing") || (r.kind === "mcp" && r.reason?.includes("disabled in config") === true)
  const off = rows.filter(isOff)
  const broken = rows.filter((r) => !isOff(r) && !r.usable)
  const usable = rows.length - off.length - broken.length
  const names = broken
    .slice(0, 4)
    .map((r) => `${r.id}${r.provision ? " (installable)" : ""}`)
    .join(", ")
  return {
    id: "capabilities",
    title: "Capabilities",
    status: broken.some((r) => r.status === "failed") ? "fail" : broken.length > 0 ? "warn" : "ok",
    detail: `${usable} usable · ${off.length} off · ${broken.length} unusable${names ? `: ${names}${broken.length > 4 ? ", …" : ""}` : ""}`,
  }
}

/** Reads what the doctor checks need from the server. A read that fails counts as unavailable, never as healthy. */
export async function fetchDoctorChecks(client: DoctorClient, location?: LocationRef): Promise<Doctor.DoctorCheck[]> {
  const query = location ? { location: { directory: location.directory } } : undefined
  const [configEntries, modelRes, mcpRes, skillRes, pluginRes, diagnosticsOutcome, contextOutcome, capabilityRows, recoveryRes] =
    await Promise.all([
      client.config.get().catch(() => undefined),
      client.model.list(query).catch(() => undefined),
      client.mcp.list(query).catch(() => undefined),
      client.skill.list(query).catch(() => undefined),
      client.plugin.list(query).catch(() => undefined),
      client.experimental?.orchestration?.diagnostics
        ? client.experimental.orchestration
            .diagnostics(query)
            .then((res) => ({ ok: true as const, data: res?.data }))
            .catch((error: unknown) => ({
              ok: false as const,
              error: error instanceof Error ? error.message : "Failed to query blackboard/artifact diagnostics",
            }))
        : Promise.resolve(undefined),
      client.experimental?.orchestration?.context
        ? client.experimental.orchestration
            .context(query)
            .then((res) => ({ ok: true as const, data: res?.data ?? undefined }))
            .catch(() => ({ ok: false as const, data: undefined }))
        : Promise.resolve(undefined),
      client.experimental?.orchestration?.capabilities
        ? client.experimental.orchestration
            .capabilities(query)
            .then((res) => res?.data)
            .catch(() => undefined)
        : Promise.resolve(null),
      client.experimental?.orchestration?.recoveryHistory
        ? client.experimental.orchestration
            .recoveryHistory(query)
            .then((res) => res?.data)
            .catch(() => undefined)
        : Promise.resolve(undefined),
    ])
  const gateway = await client.experimental?.["server.gateway"]?.status?.(query).then((res) => res?.data, () => undefined)
  const docs = (configEntries ?? []).flatMap((entry) => (entry.type === "document" ? [entry.info] : []))
  const experimental = docs.flatMap((doc) => (doc.experimental ? [doc.experimental] : []))
  const flagNames = ["mission_state", "mcp_pin", "skill_pin", "admission", "device_rules"] as const
  const safetyFlagsOn = flagNames.filter((key) => {
    const last = experimental.findLast((item) => (item as Record<string, unknown>)[key] !== undefined)
    return last !== undefined && (last as Record<string, unknown>)[key] === true
  })
  const models = modelRes?.data ?? []
  const pluginErrors = (pluginRes?.data ?? []).flatMap((plugin) =>
    plugin.state.status === "failed" ? [{ name: plugin.id ?? "plugin", error: plugin.state.error }] : [],
  )
  const terminal = detectTerminal(process.env, {
    columns: process.stdout.columns ?? 80,
    rows: process.stdout.rows ?? 24,
  })
  const registryDiagnostics =
    diagnosticsOutcome === undefined
      ? undefined
      : diagnosticsOutcome.ok
        ? diagnosticsOutcome.data
        : {
            healthy: false,
            blackboardEntries: 0,
            artifacts: 0,
            checksumFailures: 0,
            brokenReferences: 0,
            staleArtifacts: 0,
            contradictions: 0,
            error: diagnosticsOutcome.error,
          }
  const checks = Doctor.evaluateDoctorChecks({
    serverReachable: configEntries !== undefined,
    providersConnected: new Set(models.map((model) => model.providerID)).size,
    mcpServers: (mcpRes?.data ?? []).map((item) => ({ name: item.name, status: item.status.status })),
    pluginErrors,
    skillNames: (skillRes?.data ?? []).map((skill) => skill.name),
    safetyFlagsOn,
    ...(registryDiagnostics ? { registryDiagnostics } : {}),
  })
  const contextCheck: ReadonlyArray<Doctor.DoctorCheck> =
    contextOutcome === undefined
      ? []
      : !contextOutcome.ok
        ? [
            {
              id: "context-intelligence",
              title: "Context intelligence",
              status: "warn",
              detail: "Unable to query /context diagnostics from server",
              fixCommand: "/context",
            },
          ]
        : contextOutcome.data === undefined
          ? [
              {
                id: "context-intelligence",
                title: "Context intelligence",
                status: "ok",
                detail: "Adaptive context engine ready (idle · no active session prompt assembled yet)",
                fixCommand: "/context",
              },
            ]
          : [
              {
                id: "context-intelligence",
                title: "Context intelligence",
                status: !contextOutcome.data.integrityOk
                  ? "fail"
                  : contextOutcome.data.conflicts.length > 0
                    ? "warn"
                    : "ok",
                detail: !contextOutcome.data.integrityOk
                  ? `Integrity error(s): ${contextOutcome.data.integrityErrors.join("; ")}`
                  : `${contextOutcome.data.mode} · ${contextOutcome.data.totalTokens.toLocaleString()} / ${contextOutcome.data.modelContextWindow.toLocaleString()} tokens · ${contextOutcome.data.conflicts.length} conflict(s)`,
                fixCommand: "/context",
              },
            ]
  return [
    ...checks,
    ...(models.length > 0 ? [modelCheck(docs, models)] : []),
    ...hiddenCheck(configEntries ?? []),
    ...gatewayCheck(gateway),
    ...contextCheck,
    ...(capabilityRows === null ? [] : [capabilityCheck(capabilityRows)]),
    ...(recoveryRes === undefined ? [] : [recoveryCheck(recoveryRes)]),
    {
      id: "terminal",
      title: "Terminal",
      status: terminal.color === "ascii" || terminal.tiny ? "warn" : "ok",
      detail: describeTerminal(terminal),
    } satisfies Doctor.DoctorCheck,
  ]
}

/** The OmniRoute service, once it is in use: silent while nobody has set it up. */
export function gatewayCheck(
  gateway: { readonly state: string; readonly kept: boolean; readonly models: number; readonly accounts: ReadonlyArray<unknown>; readonly task?: { readonly error?: string } } | undefined,
): Doctor.DoctorCheck[] {
  if (!gateway || (!gateway.kept && gateway.state !== "running")) return []
  const running = gateway.state === "running"
  return [
    {
      id: "gateway",
      title: "OmniRoute service",
      status: running ? "ok" : "warn",
      detail: running ? `Running · ${gateway.accounts.length} account(s) · ${gateway.models} model(s)` : (gateway.task?.error ?? "Not running; OpenCode tries to start it again"),
      ...(running ? {} : { fixLabel: "Open /omniroute", fixCommand: "/omniroute" }),
    },
  ]
}

/** A provider that is set up or signed in to, yet left out by the person's own `enabled_providers`. */
export function hiddenCheck(entries: Awaited<ReturnType<OpenCodeClient["config"]["get"]>>): Doctor.DoctorCheck[] {
  const named = new Set(entries.flatMap((entry) => (entry.type === "document" ? Object.keys(entry.info.providers ?? {}) : [])))
  const hidden = [...named].filter((id) => hiddenByConfig(entries, id))
  if (hidden.length === 0) return []
  return [
    {
      id: "hidden-providers",
      title: "Hidden models",
      status: "warn",
      detail: `Connected, but left out by enabled_providers in your config: ${hidden.join(", ")}`,
      fixLabel: "Show them, under Needs you",
      fixCommand: "/models",
    },
  ]
}

type ConfigDocument = Extract<Awaited<ReturnType<OpenCodeClient["config"]["get"]>>[number], { type: "document" }>["info"]
type Selection = string | { readonly providerID: string; readonly model: string }

/** Every model the config names that cannot be used now, with the setting that names it. */
export function modelCheck(
  docs: ReadonlyArray<ConfigDocument>,
  models: ReadonlyArray<{ readonly providerID: string; readonly id: string }>,
): Doctor.DoctorCheck {
  const last = <T,>(select: (doc: ConfigDocument) => T | undefined) => docs.map(select).findLast((value) => value !== undefined)
  const setting = <T,>(select: (settings: Exclude<NonNullable<ConfigDocument["experimental"]>["orchestration"], boolean | undefined>) => T | undefined) =>
    last((doc) => (typeof doc.experimental?.orchestration === "object" ? select(doc.experimental.orchestration) : undefined))
  const agents = new Map(docs.flatMap((doc) => Object.entries(doc.agents ?? {}).flatMap(([id, agent]) => (agent.model ? [[id, agent.model] as const] : []))))
  const named: ReadonlyArray<readonly [string, Selection | undefined]> = [
    ["model", last((doc) => doc.model)],
    ["fallback_model", last((doc) => doc.experimental?.fallback_model)],
    ...(["frontier", "mid", "cheap"] as const).flatMap((tier) => [
      [`tiers.${tier}`, setting((item) => item.tiers?.[tier])] as const,
      [`failover.${tier}`, setting((item) => item.failover?.[tier])] as const,
    ]),
    ...[...agents].map(([id, model]) => [`agent ${id}`, model] as const),
  ]
  const missing = named.flatMap(([where, value]) => {
    if (!value) return []
    const name = (typeof value === "string" ? value : `${value.providerID}/${value.model}`).split("#")[0]!
    return models.some((model) => `${model.providerID}/${model.id}` === name) ? [] : [`${where}: ${name}`]
  })
  return {
    id: "models",
    title: "Configured models",
    status: missing.length > 0 ? "warn" : "ok",
    detail:
      missing.length > 0
        ? `Not available, so another model stands in where one can: ${missing.join(", ")}`
        : `${models.length} model(s) available; every model the config names can be used`,
    ...(missing.length > 0 ? { fixLabel: "Connect a provider or pick another model", fixCommand: "/models" } : {}),
  }
}

/** `§5.6`: failed work of the last 30 days, and the part of it waiting on the person, opening /recovery history. */
export function recoveryCheck(history: {
  readonly failures: ReadonlyArray<{ readonly recovery?: { readonly status: string } }>
  readonly issues: ReadonlyArray<unknown>
}): Doctor.DoctorCheck {
  const waiting = history.failures.filter((item) => item.recovery?.status === "needs_you").length
  const open = history.failures.filter((item) => item.recovery?.status !== "recovered").length
  return {
    id: "recovery",
    title: "Recovery",
    status: waiting > 0 ? "warn" : "ok",
    detail:
      history.failures.length === 0
        ? "No failed orchestrated run in the last 30 days (a failed chat turn keeps its error in its session)"
        : `${history.failures.length >= 50 ? "50+" : history.failures.length} failure(s) in 30 days · ${open} not recovered · ${waiting} waiting for you · ${history.issues.length} filed issue(s)`,
    ...(history.failures.length > 0 || history.issues.length > 0
      ? { fixLabel: "Open /recovery history", fixCommand: "/recovery history" }
      : {}),
  }
}
