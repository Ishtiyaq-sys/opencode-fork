export * as LaptopDbus from "./dbus.js"

import { Effect, Schema } from "effect"
import { LaptopAudit } from "./audit.js"
import { LaptopVision } from "./vision.js"

/**
 * Controlled D-Bus tool with per-profile allowlists (`D4`), aligned with the single policy point (`X3`/`Y11`).
 * Defaults to a tiny safe allowlist, validates every D-Bus identifier strictly, blocks calls from a nested
 * workspace that would reach the host's real session bus, and records every call (allowed or refused) in the
 * tamper-evident audit log (`F9`/`G12`).
 */

export class DbusError extends Schema.TaggedError<DbusError>()("LaptopDbus.Error", { message: Schema.String }) {}

export type Profile = "workspace" | "home-ro" | "full"

export interface AllowRule {
  /** Exact service name or trailing wildcard (e.g. `org.mpris.MediaPlayer2.*`). */
  readonly service: string
  /** Exact object path or trailing wildcard (e.g. `/org/mpris/MediaPlayer2`). */
  readonly objectPath: string
  /** Exact D-Bus interface name. */
  readonly iface: string
  /** Allowed method names on that interface. */
  readonly methods: ReadonlyArray<string>
}

/** High-privilege services that are NEVER allowed by default (keychains, systemd, polkit, logind, secrets). */
export const FORBIDDEN_SERVICES: ReadonlyArray<string> = [
  "org.freedesktop.secrets",
  "org.kde.kwalletd5",
  "org.kde.kwalletd6",
  "org.freedesktop.systemd1",
  "org.freedesktop.login1",
  "org.freedesktop.PolicyKit1",
  "org.freedesktop.Accounts",
  "org.freedesktop.PackageKit",
  "org.freedesktop.NetworkManager",
]

const BASE_RULES: ReadonlyArray<AllowRule> = [
  {
    service: "org.freedesktop.DBus",
    objectPath: "/org/freedesktop/DBus",
    iface: "org.freedesktop.DBus.Peer",
    methods: ["Ping"],
  },
  {
    service: "org.freedesktop.Notifications",
    objectPath: "/org/freedesktop/Notifications",
    iface: "org.freedesktop.Notifications",
    methods: ["GetServerInformation", "GetCapabilities", "Notify"],
  },
  {
    service: "org.mpris.MediaPlayer2.*",
    objectPath: "/org/mpris/MediaPlayer2",
    iface: "org.mpris.MediaPlayer2.Player",
    methods: ["Play", "Pause", "PlayPause", "Next", "Previous", "Stop"],
  },
  {
    service: "org.mpris.MediaPlayer2.*",
    objectPath: "/org/mpris/MediaPlayer2",
    iface: "org.freedesktop.DBus.Properties",
    methods: ["Get", "GetAll"],
  },
  {
    service: "org.a11y.Bus",
    objectPath: "/org/a11y/bus",
    iface: "org.a11y.Bus",
    methods: ["GetAddress"],
  },
]

const FULL_EXTRA_RULES: ReadonlyArray<AllowRule> = [
  {
    service: "org.kde.KWin",
    objectPath: "/KWin",
    iface: "org.kde.KWin",
    methods: ["supportInformation", "currentDesktop"],
  },
]

export const rulesForProfile = (profile: Profile): ReadonlyArray<AllowRule> =>
  profile === "full" ? [...BASE_RULES, ...FULL_EXTRA_RULES] : BASE_RULES

const BUS_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]{1,254}$/
const OBJECT_PATH_RE = /^\/(?:[A-Za-z0-9_]+(?:\/[A-Za-z0-9_]+)*)?$/
const IFACE_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/
const MEMBER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const SIGNATURE_RE = /^[ybnqiuxtdhsogav(){}]*$/

export interface CallRequest {
  readonly service: string
  readonly objectPath: string
  readonly iface: string
  readonly method: string
  readonly signature?: string
  readonly args?: ReadonlyArray<string>
}

export interface PolicyCheck {
  readonly allowed: boolean
  readonly reason: string
}

const matchesPattern = (value: string, pattern: string): boolean =>
  pattern.endsWith(".*")
    ? value.startsWith(pattern.slice(0, -1)) && value.length > pattern.length - 1
    : pattern.endsWith("/*")
      ? value.startsWith(pattern.slice(0, -1))
      : value === pattern

/** Validates identifiers, host-bus isolation, forbidden services, and per-profile allowlist (`D4`). */
export const evaluate = (
  request: CallRequest,
  options: {
    readonly profile?: Profile
    readonly extraRules?: ReadonlyArray<AllowRule>
    readonly requireIsolatedBus?: boolean
    readonly targetBusAddress?: string
    readonly hostBusAddress?: string
  } = {},
): PolicyCheck => {
  if (!BUS_NAME_RE.test(request.service)) return { allowed: false, reason: `Invalid D-Bus service name: ${request.service}` }
  if (!OBJECT_PATH_RE.test(request.objectPath)) return { allowed: false, reason: `Invalid D-Bus object path: ${request.objectPath}` }
  if (!IFACE_RE.test(request.iface)) return { allowed: false, reason: `Invalid D-Bus interface: ${request.iface}` }
  if (!MEMBER_RE.test(request.method)) return { allowed: false, reason: `Invalid D-Bus method: ${request.method}` }
  if (request.signature !== undefined && !SIGNATURE_RE.test(request.signature)) {
    return { allowed: false, reason: `Invalid D-Bus signature: ${request.signature}` }
  }

  if (options.requireIsolatedBus) {
    if (!options.targetBusAddress) {
      return { allowed: false, reason: "Refused: nested workspace has no isolated DBUS_SESSION_BUS_ADDRESS" }
    }
    if (options.hostBusAddress && options.targetBusAddress === options.hostBusAddress) {
      return { allowed: false, reason: "Refused: D-Bus call from nested workspace targets the host session bus" }
    }
  }

  if (FORBIDDEN_SERVICES.some((forbidden) => request.service === forbidden || request.service.startsWith(`${forbidden}.`))) {
    return { allowed: false, reason: `Refused: D-Bus service ${request.service} is forbidden` }
  }

  const profile = options.profile ?? "workspace"
  const rules = [...rulesForProfile(profile), ...(options.extraRules ?? [])]
  const matched = rules.some(
    (rule) =>
      matchesPattern(request.service, rule.service) &&
      matchesPattern(request.objectPath, rule.objectPath) &&
      rule.iface === request.iface &&
      rule.methods.includes(request.method),
  )
  if (!matched) {
    return {
      allowed: false,
      reason: `Refused: ${request.service} ${request.objectPath} ${request.iface}.${request.method} is outside the ${profile} D-Bus allowlist`,
    }
  }
  return { allowed: true, reason: `Allowed by ${profile} D-Bus allowlist` }
}

/** Executes an allowlisted D-Bus call via `busctl --user call` and logs every attempt (allowed or refused) to `LaptopAudit` (`D4`). */
export const call = (
  request: CallRequest,
  options: {
    readonly profile?: Profile
    readonly extraRules?: ReadonlyArray<AllowRule>
    readonly requireIsolatedBus?: boolean
    readonly displayEnv?: Readonly<Record<string, string | undefined>>
    readonly hostBusAddress?: string
    readonly sessionID?: string
    readonly taskID?: string
    readonly workspaceID?: string
    readonly auditFile?: string
  } = {},
): Effect.Effect<string, DbusError> =>
  Effect.gen(function* () {
    const started = Date.now()
    const targetBus = options.displayEnv?.DBUS_SESSION_BUS_ADDRESS
    const hostBus = options.hostBusAddress ?? process.env.DBUS_SESSION_BUS_ADDRESS
    const verdict = evaluate(request, {
      profile: options.profile,
      extraRules: options.extraRules,
      requireIsolatedBus: options.requireIsolatedBus,
      targetBusAddress: targetBus,
      hostBusAddress: hostBus,
    })

    const audit = (passed: boolean, observed: string, failureClass?: LaptopAudit.FailureClass) =>
      LaptopAudit.append(
        {
          at: new Date().toISOString(),
          sessionID: options.sessionID ?? "dbus",
          taskID: options.taskID ?? "dbus",
          stepID: `dbus-${Date.now().toString(36)}`,
          ...(options.workspaceID ? { workspaceID: options.workspaceID } : {}),
          tool: "laptop_dbus",
          action: `${request.service}:${request.iface}.${request.method}`,
          expected: `D-Bus call ${request.iface}.${request.method} permitted`,
          observed: observed.slice(0, 400),
          passed,
          ...(failureClass ? { failureClass } : {}),
          durationMs: Math.max(0, Date.now() - started),
        },
        options.auditFile ? { file: options.auditFile } : {},
      ).pipe(Effect.ignore)

    if (!verdict.allowed) {
      yield* audit(false, verdict.reason, "policy_denied")
      return yield* new DbusError({ message: verdict.reason })
    }

    if (!LaptopVision.which("busctl")) {
      const msg = "busctl is not installed"
      yield* audit(false, msg, "error")
      return yield* new DbusError({ message: msg })
    }

    const argv = [
      "--user",
      "call",
      request.service,
      request.objectPath,
      request.iface,
      request.method,
      ...(request.signature ? [request.signature, ...(request.args ?? [])] : []),
    ]

    const result = yield* LaptopVision.exec("busctl", argv).pipe(
      options.displayEnv ? Effect.provideService(LaptopVision.DisplayEnv, options.displayEnv) : (e) => e,
      Effect.mapError((error) => new DbusError({ message: error.message })),
      Effect.tap((output) => audit(true, output || "(ok)")),
      Effect.tapError((error) => audit(false, error.message, "error")),
    )
    return result.trim()
  })
