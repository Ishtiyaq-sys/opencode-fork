export * as LaptopSandbox from "./sandbox.js"

import { spawn, type ChildProcess } from "child_process"
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "http"
import { mkdirSync, renameSync, statSync, writeFileSync } from "fs"
import net from "net"
import path from "path"
import { Context, Duration, Effect, Schedule, Scope } from "effect"
import { LaptopVision } from "./vision.js"
import { HarnessFirewall } from "../../harness/firewall.js"

/**
 * Workspace resource caps (`F7`): runs commands and workspaces inside a user `systemd` transient scope with hard
 * cgroup v2 memory, CPU and task limits, kills the scope on stop, and reports live resource usage for health status.
 * (Bubblewrap filesystem sandboxing `G1` is added separately in Phase 3.)
 */

export interface ResourceLimits {
  /** Hard cgroup memory ceiling in MiB (`MemoryMax`). */
  readonly memoryMaxMb?: number
  /** Soft memory throttle threshold in MiB (`MemoryHigh`). */
  readonly memoryHighMb?: number
  /** Swap ceiling in MiB (`MemorySwapMax`). Defaults to `0` when `memoryMaxMb` is set so hogs OOM-kill cleanly instead of thrashing swap. */
  readonly memorySwapMaxMb?: number
  /** CPU quota percentage across cores (`CPUQuota`, e.g. `100` = 1 core, `200` = 2 cores). */
  readonly cpuQuotaPercent?: number
  /** Maximum tasks/threads (`TasksMax`). */
  readonly tasksMax?: number
}

export const DEFAULT_LIMITS: Required<Pick<ResourceLimits, "memoryMaxMb" | "cpuQuotaPercent" | "tasksMax">> = {
  memoryMaxMb: 2048,
  cpuQuotaPercent: 200,
  tasksMax: 256,
}

export interface ScopeStats {
  readonly unit: string
  readonly activeState: string
  readonly subState: string
  readonly memoryBytes?: number
  readonly cpuUsageNs?: number
  readonly tasksCurrent?: number
  readonly result: string
  readonly oomKilled: boolean
}

export interface ScopedProcess {
  readonly unit: string
  readonly pid: number
  readonly child: ChildProcess
  readonly stats: () => Effect.Effect<ScopeStats>
  readonly wait: () => Effect.Effect<{
    readonly code: number | null
    readonly signal: NodeJS.Signals | null
    readonly stdout: string
    readonly stderr: string
    readonly oomKilled: boolean
  }>
  readonly stop: () => Effect.Effect<void>
}

const fail = (message: string) => new LaptopVision.VisionError({ message })

/** Validates a systemd unit base name (no spaces, slashes, or shell metacharacters). */
export const validUnitName = (unit: string) => /^[A-Za-z0-9._-]{1,120}$/.test(unit)

/** Normalizes a unit name so it always ends with `.scope`. */
export const scopeUnitName = (name: string) => (name.endsWith(".scope") ? name : `${name}.scope`)

/** Builds the exact `systemd-run --user --scope` argument vector for a command and resource limits (`F7`). */
export const buildScopeArgs = (
  unit: string,
  limits: ResourceLimits,
  command: string,
  args: ReadonlyArray<string> = [],
  options: { readonly literal?: boolean } = {},
): ReadonlyArray<string> => {
  const properties: string[] = [
    "--user",
    "--scope",
    "--quiet",
    `--unit=${scopeUnitName(unit)}`,
    ...(options.literal ? ["--expand-environment=no"] : []),
    "-p",
    "MemoryAccounting=yes",
    "-p",
    "CPUAccounting=yes",
    "-p",
    "TasksAccounting=yes",
  ]
  if (limits.memoryMaxMb !== undefined && limits.memoryMaxMb > 0) {
    properties.push("-p", `MemoryMax=${Math.round(limits.memoryMaxMb)}M`)
    const swapMb = limits.memorySwapMaxMb ?? 0
    properties.push("-p", `MemorySwapMax=${swapMb <= 0 ? "0" : `${Math.round(swapMb)}M`}`)
  }
  if (limits.memoryHighMb !== undefined && limits.memoryHighMb > 0) {
    properties.push("-p", `MemoryHigh=${Math.round(limits.memoryHighMb)}M`)
  }
  if (limits.cpuQuotaPercent !== undefined && limits.cpuQuotaPercent > 0) {
    properties.push("-p", `CPUQuota=${Math.round(limits.cpuQuotaPercent)}%`)
  }
  if (limits.tasksMax !== undefined && limits.tasksMax > 0) {
    properties.push("-p", `TasksMax=${Math.round(limits.tasksMax)}`)
  }
  return [...properties, "--", command, ...args]
}

/** Whether `systemd-run --user --scope` is usable in this session. */
export const systemdScopeAvailable = (): Effect.Effect<boolean> =>
  !LaptopVision.which("systemd-run") || !LaptopVision.which("systemctl")
    ? Effect.succeed(false)
    : LaptopVision.exec("systemctl", ["--user", "show-environment"]).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      )

/** From version 254 on systemd-run rewrites every `$` in the command, unless it is told not to; before that it knows neither. */
const rewritesDollars = LaptopVision.exec("systemd-run", ["--version"]).pipe(
  Effect.map((out) => Number(/systemd (\d+)/.exec(out)?.[1] ?? 0) >= 254),
  Effect.orElseSucceed(() => false),
)

const parseUint = (raw: string | undefined): number | undefined => {
  if (!raw || raw === "[not set]" || raw === "infinity") return undefined
  const num = Number(raw)
  return Number.isFinite(num) && num >= 0 && num < Number.MAX_SAFE_INTEGER ? num : undefined
}

/** Parses `systemctl --user show <unit>` key=value output into structured resource usage (`F7`). */
export const parseScopeShow = (unit: string, output: string): ScopeStats => {
  const map = new Map(
    output
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .flatMap((line) => {
        const eq = line.indexOf("=")
        return eq > 0 ? [[line.slice(0, eq), line.slice(eq + 1)] as const] : []
      }),
  )
  const activeState = map.get("ActiveState") ?? "inactive"
  const subState = map.get("SubState") ?? "dead"
  const result = map.get("Result") ?? ""
  const memoryBytes = parseUint(map.get("MemoryCurrent"))
  const cpuUsageNs = parseUint(map.get("CPUUsageNSec"))
  const tasksCurrent = parseUint(map.get("TasksCurrent"))
  return {
    unit: scopeUnitName(unit),
    activeState,
    subState,
    ...(memoryBytes !== undefined ? { memoryBytes } : {}),
    ...(cpuUsageNs !== undefined ? { cpuUsageNs } : {}),
    ...(tasksCurrent !== undefined ? { tasksCurrent } : {}),
    result,
    oomKilled: result === "oom-kill",
  }
}

/** Reads live memory, CPU, task count and OOM status for a user systemd scope (`F7`, `F8`). */
export const scopeStats = (unit: string): Effect.Effect<ScopeStats> => {
  const normalized = scopeUnitName(unit)
  if (!LaptopVision.which("systemctl")) {
    return Effect.succeed({
      unit: normalized,
      activeState: "unavailable",
      subState: "unavailable",
      result: "",
      oomKilled: false,
    })
  }
  return LaptopVision.exec("systemctl", [
    "--user",
    "show",
    normalized,
    "--property=ActiveState,SubState,MemoryCurrent,CPUUsageNSec,TasksCurrent,Result",
  ]).pipe(
    Effect.map((output) => parseScopeShow(normalized, output)),
    Effect.orElseSucceed(() => ({
      unit: normalized,
      activeState: "unknown",
      subState: "unknown",
      result: "",
      oomKilled: false,
    })),
  )
}

/** Stops a user systemd scope, killing all processes inside its cgroup, and clears failed state (`F7`). */
export const stopScope = (unit: string): Effect.Effect<void> => {
  const normalized = scopeUnitName(unit)
  if (!LaptopVision.which("systemctl")) return Effect.void
  return LaptopVision.exec("systemctl", ["--user", "stop", normalized]).pipe(
    Effect.ignore,
    Effect.andThen(LaptopVision.exec("systemctl", ["--user", "reset-failed", normalized]).pipe(Effect.ignore)),
  )
}

/**
 * Starts a command inside a scope-bound user `systemd` transient scope (`F7`).
 * Closing the Effect scope ALWAYS stops the systemd scope unit so no runaway child survives.
 */
export const startScoped = (options: {
  readonly unit?: string
  readonly limits?: ResourceLimits
  readonly command: string
  readonly args?: ReadonlyArray<string>
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string | undefined>>
}): Effect.Effect<ScopedProcess, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    const baseUnit = options.unit ?? `opencode-laptop-${process.pid}-${Date.now().toString(36)}`
    if (!validUnitName(baseUnit)) return yield* fail(`Invalid systemd scope unit name: ${baseUnit}`)
    const available = yield* systemdScopeAvailable()
    if (!available) return yield* fail("systemd user scopes are unavailable (systemd-run / systemctl --user not active)")
    const unit = scopeUnitName(baseUnit)
    const scopeArgs = buildScopeArgs(unit, options.limits ?? DEFAULT_LIMITS, options.command, options.args ?? [], { literal: yield* rewritesDollars })
    const env = options.env ? LaptopVision.mergedEnv(options.env) : LaptopVision.mergedEnv({})

    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const child = spawn("systemd-run", [...scopeArgs], {
          stdio: ["ignore", "pipe", "pipe"],
          cwd: options.cwd,
          env,
        })
        const out: string[] = []
        const err: string[] = []
        child.stdout?.on("data", (chunk: Buffer) => out.push(chunk.toString("utf8")))
        child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
        const done = new Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>((resolve) => {
          child.once("exit", (code, sig) => resolve({ code, signal: sig }))
          child.once("error", () => resolve({ code: 1, signal: null }))
        })
        const stop = () =>
          Effect.gen(function* () {
            yield* stopScope(unit)
            if (child.exitCode === null && child.pid) {
              try {
                child.kill("SIGTERM")
              } catch {
                // already exited
              }
              yield* Effect.suspend(() => (child.exitCode !== null ? Effect.void : Effect.fail("running"))).pipe(
                Effect.retry({ schedule: Schedule.spaced(Duration.millis(25)), times: 20 }),
                Effect.catch(() =>
                  Effect.sync(() => {
                    try {
                      child.kill("SIGKILL")
                    } catch {
                      // already exited
                    }
                  }),
                ),
              )
            }
            yield* Effect.sync(() => {
              child.stdout?.destroy()
              child.stderr?.destroy()
              child.unref()
            })
          })
        return {
          unit,
          pid: child.pid ?? 0,
          child,
          stats: () => scopeStats(unit),
          wait: () =>
            Effect.gen(function* () {
              const exit = yield* Effect.promise(() => done)
              const st = yield* scopeStats(unit)
              const oomKilled = st.oomKilled || exit.signal === "SIGKILL" || exit.code === 137
              return {
                code: exit.code,
                signal: exit.signal,
                stdout: out.join(""),
                stderr: err.join(""),
                oomKilled,
              }
            }),
          stop,
        } satisfies ScopedProcess
      }),
      (proc) => proc.stop(),
    )
  })

// ---- network policy: no-network isolation & allowlist proxy (G9) -----------------------------------------------------

export type NetworkPolicyMode = "none" | "allowlist" | "open"

const METADATA_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
  "169.254.169.254",
  "169.254.170.2",
  "fd00:ec2::254",
])

const isPrivateOrMetadataIPv4 = (ip: string): boolean => {
  const parts = ip.split(".").map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b] = parts as [number, number, number, number]
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true // link-local & AWS/GCP/Azure metadata
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT / Tailscale
  return false
}

/** Whether `host` targets loopback, RFC1918 local networks, link-local, or cloud metadata endpoints (`G9`). */
export const isBlockedNetworkAddress = (rawHost: string): boolean => {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "")
  if (!host) return true
  if (METADATA_HOSTS.has(host) || host.endsWith(".local") || host.endsWith(".internal")) return true
  if (net.isIPv4(host)) return isPrivateOrMetadataIPv4(host)
  if (net.isIPv6(host)) {
    if (host === "::1" || host === "::" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return true
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host)?.[1]
    if (mapped && isPrivateOrMetadataIPv4(mapped)) return true
  }
  return false
}

// ---- access profiles (G2) ------------------------------------------------------------------------------------------

export type AccessProfile = "workspace" | "home-ro" | "full"

/** Paths a profile hides even when it can read the home directory: credentials, tokens and browser profiles. */
export const SECRET_PATHS: ReadonlyArray<string> = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".netrc",
  ".docker",
  ".password-store",
  ".local/share/keyrings",
  ".config/gh",
  ".config/gcloud",
  ".config/google-chrome",
  ".config/chromium",
  ".config/BraveSoftware",
  ".mozilla",
  ".claude",
  ".opencode-harness",
]

export interface AccessPolicy {
  readonly profile: AccessProfile
  /** Paths the agent may write. */
  readonly readWrite: ReadonlyArray<string>
  /** Paths the agent may only read. */
  readonly readOnly: ReadonlyArray<string>
  /** Paths hidden inside readable trees. */
  readonly hidden: ReadonlyArray<string>
  readonly network: NetworkPolicyMode
}

const RANK: Readonly<Record<AccessProfile, number>> = { workspace: 0, "home-ro": 1, full: 2 }

/** True when `requested` reaches more than `granted`, so the owner must approve it. */
export const widens = (granted: AccessProfile, requested: AccessProfile) => RANK[requested] > RANK[granted]

/**
 * Exactly what a profile reaches (`G2`). `workspace`: the workspace folder and the named folders, nothing else of home.
 * `home-ro`: all of home read-only minus secrets, writes only to the workspace folder. `full`: home read-write minus
 * secrets. Secrets stay hidden in every profile: an agent never needs the owner's keys to operate a desktop.
 */
export const accessPolicy = (
  profile: AccessProfile,
  options: { readonly home: string; readonly workspaceDir: string; readonly folders?: ReadonlyArray<string> },
): AccessPolicy => {
  const hidden = SECRET_PATHS.map((item) => path.join(options.home, item))
  const network = defaultNetworkPolicyForProfile(profile)
  if (profile === "workspace")
    return { profile, readWrite: [options.workspaceDir, ...(options.folders ?? [])], readOnly: [], hidden, network }
  if (profile === "home-ro") return { profile, readWrite: [options.workspaceDir], readOnly: [options.home], hidden, network }
  return { profile, readWrite: [options.home, options.workspaceDir], readOnly: [], hidden, network }
}

// ---- process sandbox (G1) ------------------------------------------------------------------------------------------

/**
 * Whether the agent's processes are confined. Only test fixtures, whose fake apps live in temp folders, provide `false`;
 * it is a code-level reference, so nothing the agent or its environment sets can turn the sandbox off.
 */
export class Enforce extends Context.Reference<boolean>("@opencode/LaptopSandbox/Enforce", { defaultValue: () => true }) {}

export type PathKind = "dir" | "file" | undefined

const kindOf = (file: string): PathKind => {
  try {
    return statSync(file).isDirectory() ? "dir" : "file"
  } catch {
    return undefined
  }
}

/**
 * bubblewrap arguments that confine one process to `policy` (`G1`). The home directory starts empty; the policy's paths
 * are mounted shallowest first, so a deeper mount wins: a secret inside a readable home stays hidden, and the workspace
 * folder inside a hidden directory stays reachable. `extra` keeps the sockets a GUI app needs (the nested display, its
 * private buses) at their real paths. The system tree is read-only, `/tmp` is private, and `none` network unshares it.
 */
export const bwrapArgs = (
  policy: AccessPolicy,
  options: {
    readonly home: string
    /** Sockets and runtime folders bound read-write at their real paths. */
    readonly extra?: ReadonlyArray<string>
    /** Executables bound read-only, so an app installed under home still starts. */
    readonly programs?: ReadonlyArray<string>
    readonly kind?: (file: string) => PathKind
    /** The harness firewall's roots (item 0.6); the process inventory when absent. */
    readonly protectedRoots?: ReadonlyArray<HarnessFirewall.Root>
  },
): ReadonlyArray<string> => {
  const kind = options.kind ?? kindOf
  const depth = (file: string) => path.resolve(file).split(path.sep).filter(Boolean).length
  const masks = policy.hidden.flatMap((file) => {
    const found = kind(file)
    if (found === undefined) return []
    return [{ file, order: 1, args: found === "dir" ? ["--tmpfs", file] : ["--ro-bind", "/dev/null", file] }]
  })
  const tail = HarnessFirewall.sandboxTail([...policy.readWrite, ...(options.extra ?? [])], options.protectedRoots ?? HarnessFirewall.inventory(), policy.hidden)
  const rebound = tail.filter((_, index) => index % 3 === 1)
  const mounts = [
    ...policy.readOnly.map((file) => ({ file, order: 0, args: ["--ro-bind-try", file, file] })),
    ...policy.readWrite.map((file) => ({ file, order: 0, args: ["--bind-try", file, file] })),
    ...(options.extra ?? []).map((file) => ({ file, order: 0, args: ["--bind-try", file, file] })),
    ...(options.programs ?? []).map((file) => ({ file, order: 2, args: ["--ro-bind-try", file, file] })),
    ...masks,
  ].toSorted((a, b) => depth(a.file) - depth(b.file) || a.order - b.order)
  return [
    "--die-with-parent",
    "--new-session",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    ...(policy.network === "none" ? ["--unshare-net"] : []),
    "--ro-bind", "/usr", "/usr",
    ...["/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", "/sys", "/run/systemd/resolve"].flatMap((dir) => ["--ro-bind-try", dir, dir]),
    "--proc", "/proc",
    "--dev", "/dev",
    "--dev-bind-try", "/dev/dri", "/dev/dri",
    "--tmpfs", "/tmp",
    "--tmpfs", options.home,
    ...mounts.flatMap((mount) => mount.args),
    // Last, so a protected root stays read-only even inside a writable folder of this profile.
    ...tail,
    // A folder bound again above covers the masks inside it, so they are applied once more.
    ...masks.filter((mask) => within(HarnessFirewall.canonical(mask.file), rebound)).flatMap((mask) => mask.args),
  ]
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

// A SIGTERM that lands before the inner `env` restores default handling is ignored there, so the wrapper catches it and
// sends it to its process group again while bwrap runs (the caller spawns it detached, so the group is its own).
// shortcut: a command that exits 129-159 by itself is reported as killed by signal (status - 128), as a shell reports it too.
const relayScript = (env: string, bwrap: ReadonlyArray<string>, shell: string) => `#!/bin/sh
t=0
trap 't=1' TERM
${[env, "--ignore-signal=TERM", ...bwrap, env, "--default-signal", shell].map(quote).join(" ")} "$@" 0<&0 &
c=$!
alive() { read -r _ _ st _ 2>/dev/null < /proc/$c/stat && [ "$st" != Z ]; }
# bwrap --new-session moves the command out of this process group, so a group signal never reaches it: signal the tree.
# No "kill --" and no negative pid: dash (Ubuntu's /bin/sh) takes "--" for an illegal number and signals nothing.
tree() { for p in $(cat /proc/$1/task/*/children 2>/dev/null); do echo "$p"; tree "$p"; done; }
s=
while :; do
  # bash can reap the child during a wait a trap interrupted, then call it unknown (127): keep the earlier status.
  wait "$c" 2>/dev/null; r=$?
  if [ "$r" != 127 ] || [ -z "$s" ]; then s=$r; fi
  [ "$t" = 1 ] || break
  t=0; trap '' TERM; n=0
  while [ $n -lt 50 ] && alive; do sleep 0.02; kill -TERM 0 2>/dev/null; kill -TERM $c $(tree $c) 2>/dev/null; n=$((n + 1)); done
  trap 't=1' TERM
done
if [ "$s" -gt 128 ] && [ "$s" -lt 160 ]; then trap - TERM; kill -$((s - 128)) $$; fi
exit "$s"
`

/**
 * A wrapper named like `shell` that runs it under bubblewrap (`G1`). The shell tool passes its usual arguments
 * (`-c <command>`), so permission checks still see the real command, never the wrapper.
 */
export const shellWrapper = (options: {
  readonly dir: string
  readonly shell: string
  readonly bwrap: string
  readonly args: ReadonlyArray<string>
  /**
   * GNU `env` (coreutils 9+). Set, the shell keeps its own SIGTERM handling: bwrap cannot forward signals, and with
   * `--die-with-parent` a SIGTERM that kills bwrap kills the command at once. So bwrap ignores SIGTERM, the command (same
   * process group) gets it with default handling restored, and a command killed by a signal is reported as such.
   */
  readonly relayTerm?: string
}) => {
  mkdirSync(options.dir, { recursive: true, mode: 0o700 })
  const file = path.join(options.dir, path.basename(options.shell))
  const bwrap = [options.bwrap, ...options.args, "--"]
  // Written aside and renamed in, so a shell another call is starting never reads a half-written script.
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`
  writeFileSync(
    temporary,
    options.relayTerm ? relayScript(options.relayTerm, bwrap, options.shell) : `#!/bin/sh\nexec ${[...bwrap, options.shell].map(quote).join(" ")} "$@"\n`,
    { mode: 0o700 },
  )
  renameSync(temporary, file)
  return file
}

/**
 * The host sockets an app on the real desktop needs to show a window, play sound and expose its accessibility tree.
 * The session bus is among them, so such an app can reach host D-Bus services; apps in the nested workspace get its
 * private buses instead.
 */
export const hostDisplaySockets = (env: Readonly<Record<string, string | undefined>> = process.env): ReadonlyArray<string> => {
  const runtime = env.XDG_RUNTIME_DIR
  const wayland = env.WAYLAND_DISPLAY
  return [
    "/tmp/.X11-unix",
    ...(runtime
      ? [
          ...(wayland ? [path.isAbsolute(wayland) ? wayland : path.join(runtime, wayland)] : []),
          path.join(runtime, "pulse"),
          path.join(runtime, "pipewire-0"),
          path.join(runtime, "bus"),
          path.join(runtime, "at-spi"),
        ]
      : []),
  ]
}

/** A shell named `name` that runs nothing and prints why (`G1`): the fail-closed stand-in when sandboxing is impossible. */
export const refusingShell = (dir: string, name: string, message: string) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, `refuse-${name}`)
  writeFileSync(file, `#!/bin/sh\necho ${quote(`Refused: ${message}`)} >&2\nexit 126\n`, { mode: 0o700 })
  return file
}

/** Whether `file` lies inside one of `roots`. */
export const within = (file: string, roots: ReadonlyArray<string>) =>
  roots.some((root) => {
    const relative = path.relative(path.resolve(root), path.resolve(file))
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
  })

export const defaultNetworkPolicyForProfile = (profile: "workspace" | "home-ro" | "full"): NetworkPolicyMode =>
  profile === "workspace" ? "allowlist" : profile === "home-ro" ? "allowlist" : "open"

/** Checks whether a destination host is permitted under `policy` and `allowedDomains` (`G9`). */
export const evaluateNetworkTarget = (
  rawHost: string,
  options: {
    readonly policy: NetworkPolicyMode
    readonly allowedDomains?: ReadonlyArray<string>
    readonly allowBlockedAddresses?: boolean
  },
): { readonly allowed: boolean; readonly host: string; readonly reason?: string } => {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "")
  if (!host) return { allowed: false, host, reason: "Empty destination host" }
  if (options.policy === "none") return { allowed: false, host, reason: "Network policy is none" }
  if (!options.allowBlockedAddresses && isBlockedNetworkAddress(host)) {
    return { allowed: false, host, reason: `Blocked local or cloud metadata address: ${host}` }
  }
  if (options.policy === "open") return { allowed: true, host }
  const allowed = (options.allowedDomains ?? []).some((pattern) => {
    const p = pattern.trim().toLowerCase()
    if (!p) return false
    return p.startsWith("*.") ? host === p.slice(2) || host.endsWith(`.${p.slice(2)}`) : host === p
  })
  return allowed
    ? { allowed: true, host }
    : { allowed: false, host, reason: `Domain "${host}" is not in the workspace network allowlist` }
}

export interface NetworkProxyDecision {
  readonly at: number
  readonly method: string
  readonly host: string
  readonly port: number
  readonly allowed: boolean
  readonly reason?: string
}

export interface AllowlistProxy {
  readonly port: number
  readonly url: string
  readonly proxyEnv: Readonly<Record<string, string>>
  readonly decisions: () => ReadonlyArray<NetworkProxyDecision>
}

/**
 * Starts a local HTTP + HTTPS CONNECT allowlist proxy on `127.0.0.1:0` (`G9`).
 * Denies cloud metadata, local/private IPs, and unlisted domains with HTTP 403; forwards allowed domains only.
 */
export const startAllowlistProxy = (options: {
  readonly allowedDomains: ReadonlyArray<string>
  readonly policy?: NetworkPolicyMode
  /** Only for local unit/integration tests that forward to a loopback test server. Never enable in production. */
  readonly allowBlockedAddresses?: boolean
  readonly onDecision?: (decision: NetworkProxyDecision) => void
}): Effect.Effect<AllowlistProxy, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    const policy = options.policy ?? "allowlist"
    const history: NetworkProxyDecision[] = []
    const record = (decision: NetworkProxyDecision) => {
      history.push(decision)
      options.onDecision?.(decision)
    }

    const handleHttp = (req: IncomingMessage, res: ServerResponse) => {
      const rawUrl = req.url ?? ""
      let parsed: URL
      try {
        parsed = new URL(rawUrl.startsWith("http") ? rawUrl : `http://${req.headers.host ?? ""}${rawUrl}`)
      } catch {
        res.writeHead(400, { "x-opencode-blocked": "invalid-url" }).end("Bad proxy request URL")
        return
      }
      const host = parsed.hostname
      const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
      const verdict = evaluateNetworkTarget(host, {
        policy,
        allowedDomains: options.allowedDomains,
        allowBlockedAddresses: options.allowBlockedAddresses,
      })
      record({ at: Date.now(), method: req.method ?? "GET", host, port, allowed: verdict.allowed, ...(verdict.reason ? { reason: verdict.reason } : {}) })
      if (!verdict.allowed) {
        res.writeHead(403, { "content-type": "text/plain", "x-opencode-blocked": verdict.reason ?? "denied" }).end(verdict.reason ?? "Blocked by workspace network policy")
        return
      }
      const headers = { ...req.headers }
      delete headers["proxy-connection"]
      const upstream = httpRequest(
        { hostname: host, port, method: req.method, path: `${parsed.pathname}${parsed.search}`, headers },
        (upRes) => {
          res.writeHead(upRes.statusCode ?? 502, upRes.headers)
          upRes.pipe(res)
        },
      )
      upstream.on("error", (error) => {
        if (!res.headersSent) res.writeHead(502).end(String(error))
      })
      req.pipe(upstream)
    }

    const server = createServer(handleHttp)
    server.on("connect", (req, clientSocket, head) => {
      const target = req.url ?? ""
      const lastColon = target.lastIndexOf(":")
      const host = lastColon > 0 ? target.slice(0, lastColon) : target
      const port = lastColon > 0 ? Number(target.slice(lastColon + 1)) || 443 : 443
      const verdict = evaluateNetworkTarget(host, {
        policy,
        allowedDomains: options.allowedDomains,
        allowBlockedAddresses: options.allowBlockedAddresses,
      })
      record({ at: Date.now(), method: "CONNECT", host: verdict.host, port, allowed: verdict.allowed, ...(verdict.reason ? { reason: verdict.reason } : {}) })
      if (!verdict.allowed) {
        clientSocket.write(`HTTP/1.1 403 Forbidden\r\nX-Opencode-Blocked: ${verdict.reason ?? "denied"}\r\n\r\n`)
        clientSocket.destroy()
        return
      }
      const upstream = net.connect(port, verdict.host, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
        if (head.length > 0) upstream.write(head)
        upstream.pipe(clientSocket)
        clientSocket.pipe(upstream)
      })
      upstream.on("error", () => {
        clientSocket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n")
        clientSocket.destroy()
      })
      clientSocket.on("error", () => upstream.destroy())
    })

    const port = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          new Promise<number>((resolve, reject) => {
            server.once("error", reject)
            server.listen(0, "127.0.0.1", () => {
              const addr = server.address()
              resolve(typeof addr === "object" && addr ? addr.port : 0)
            })
          }),
        catch: (error) => fail(`Failed to start allowlist proxy: ${String(error)}`),
      }),
      () => Effect.promise(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())))),
    )
    const url = `http://127.0.0.1:${port}`
    return {
      port,
      url,
      proxyEnv: {
        HTTP_PROXY: url,
        HTTPS_PROXY: url,
        http_proxy: url,
        https_proxy: url,
        NO_PROXY: "",
        no_proxy: "",
      },
      decisions: () => [...history],
    } satisfies AllowlistProxy
  })

// ---- container backend assessment (`K4`) -----------------------------------------------------------------------------

export interface ContainerDecision {
  readonly decision: "deferred"
  readonly reason: string
  readonly activeTiers: ReadonlyArray<string>
  readonly probedRuntimes: {
    readonly bwrap?: string
    readonly systemdNspawn?: string
    readonly podman?: string
    readonly docker?: string
  }
  readonly reopenWhen: ReadonlyArray<string>
}

/**
 * Architectural decision for `K4` (optional container backend):
 * Probes available container tools (`bwrap`, `systemd-nspawn`, `podman`, `docker`) and records why a heavy container
 * tier is intentionally deferred unless Bubblewrap (`G1`) + systemd cgroups (`F7`) + VM tier (`K1`) prove insufficient.
 */
export const containerBackendDecision = (): ContainerDecision => ({
  decision: "deferred",
  reason:
    "Bubblewrap (G1) + systemd cgroup v2 scopes (F7) + nested KWin (A1) provide fast, workspace-visible isolation, and the QEMU/KVM VM tier (K1) covers kernel-level isolation. Containers add image overhead without visibility into host/workspace files, so K4 stays deferred unless G1 proves insufficient.",
  activeTiers: ["bwrap + systemd-run --user --scope (G1/F7/G9)", "nested kwin_wayland --virtual (A1/A6)", "QEMU/KVM + QMP VM tier (K1)"],
  probedRuntimes: {
    ...(LaptopVision.which("bwrap") ? { bwrap: LaptopVision.which("bwrap") } : {}),
    ...(LaptopVision.which("systemd-nspawn") ? { systemdNspawn: LaptopVision.which("systemd-nspawn") } : {}),
    ...(LaptopVision.which("podman") ? { podman: LaptopVision.which("podman") } : {}),
    ...(LaptopVision.which("docker") ? { docker: LaptopVision.which("docker") } : {}),
  },
  reopenWhen: [
    "A workload requires full rootfs/distro package isolation without the latency/RAM cost of a KVM guest.",
    "Bubblewrap (G1) fails to contain a specific class of Linux desktop application.",
  ],
})
