export * as LaptopDoctor from "./doctor.js"

import { accessSync, constants, existsSync, readFileSync } from "fs"
import os from "os"
import { Effect, Scope } from "effect"
import { LaptopAudit } from "./audit.js"
import { LaptopBenchmarks } from "./benchmarks.js"
import { LaptopKwin } from "./kwin.js"
import type { LaptopSettings } from "./settings.js"
import { LaptopInput } from "./input.js"
import { LaptopUinput } from "./uinput.js"
import { LaptopVirtual } from "./virtual.js"
import { LaptopSkills } from "./skills.js"
import { LaptopVision } from "./vision.js"
import { LaptopVoice } from "./voice.js"
import { LaptopWorkspace } from "./workspace.js"

/**
 * Laptop doctor (`J6`, `B5`): read-only environment probe that checks every dependency of the laptop mode plan and
 * prints a table with exact owner-run commands for every failure. Never modifies system files or installs packages.
 */

export type CheckStatus = "ok" | "warn" | "fail"

export type Category =
  | "compositor"
  | "input"
  | "capture"
  | "accessibility"
  | "sandbox"
  | "storage"
  | "virtualization"
  | "voice"
  | "permissions"

export interface CheckRow {
  readonly id: string
  readonly name: string
  readonly category: Category
  readonly status: CheckStatus
  readonly detail: string
  readonly fix?: string
}

export interface Report {
  readonly generatedAt: string
  readonly sessionType: string
  readonly checks: ReadonlyArray<CheckRow>
  readonly summary: { readonly ok: number; readonly warn: number; readonly fail: number }
}

export interface DoctorOptions {
  /** Configured laptop settings (used to check configured voice model files). */
  readonly settings?: Pick<LaptopSettings.Settings, "voice">
  /** When true, actually launches and tears down a nested `kwin_wayland --virtual` instance. */
  readonly probeNested?: boolean
  /** Injectable probes for unit tests. */
  readonly probe?: DoctorProbe
}

export interface DoctorProbe {
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly which?: (name: string) => string | undefined
  readonly exists?: (target: string) => boolean
  readonly access?: (target: string, mode: number) => boolean
  readonly readText?: (target: string) => string | undefined
  readonly exec?: (command: string, args: ReadonlyArray<string>) => Effect.Effect<string, LaptopVision.VisionError>
  readonly uinput?: () => LaptopUinput.Diagnosis
  readonly screenShot2?: () => Effect.Effect<{ readonly available: boolean; readonly version?: number; readonly reason?: string }>
  readonly nestedLaunch?: () => Effect.Effect<{ readonly ok: boolean; readonly detail: string }>
}

const defaultAccess = (target: string, mode: number) => {
  try {
    accessSync(target, mode)
    return true
  } catch {
    return false
  }
}

const defaultReadText = (target: string) => {
  try {
    return readFileSync(target, "utf8")
  } catch {
    return undefined
  }
}

const parseKwinVersion = (output: string) => {
  const match = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(output)
  if (!match) return undefined
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] ?? 0), raw: match[0] }
}

const runNestedProbe = () =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    return yield* LaptopVirtual.start({ backend: "kwin", size: "640x480" }).pipe(
      Scope.provide(scope),
      Effect.map((display) => ({
        ok: true,
        detail: `launched nested KWin socket=${display.env.WAYLAND_DISPLAY ?? "unknown"}`,
      })),
      Effect.ensuring(Scope.close(scope, { _tag: "Success", value: undefined } as never)),
      Effect.catch((error) => Effect.succeed({ ok: false, detail: error.message })),
    )
  })

/** Runs every read-only check and returns a structured report. */
export const run = (options: DoctorOptions = {}): Effect.Effect<Report> =>
  Effect.gen(function* () {
    const p = options.probe ?? {}
    const env = p.env ?? process.env
    const has = p.which ?? LaptopVision.which
    const exists = p.exists ?? existsSync
    const access = p.access ?? defaultAccess
    const readText = p.readText ?? defaultReadText
    const exec = p.exec ?? LaptopVision.exec
    const sessionType = env.XDG_SESSION_TYPE ?? (env.WAYLAND_DISPLAY ? "wayland" : env.DISPLAY ? "x11" : "unknown")

    const execOut = (command: string, args: ReadonlyArray<string>) =>
      exec(command, args).pipe(
        Effect.map((stdout) => ({ ok: true as const, stdout: stdout.trim() })),
        Effect.catch((error) => Effect.succeed({ ok: false as const, error: error.message })),
      )

    const checks: CheckRow[] = []

    // 1. KWin version & --virtual support
    const kwinBin = has("kwin_wayland")
    if (!kwinBin) {
      checks.push({
        id: "kwin-version",
        name: "KWin version",
        category: "compositor",
        status: "fail",
        detail: "kwin_wayland is not on PATH",
        fix: "Install KDE KWin Wayland (e.g. sudo pacman -S kwin)",
      })
    } else {
      const verOut = yield* execOut("kwin_wayland", ["--version"])
      const ver = verOut.ok ? parseKwinVersion(verOut.stdout) : undefined
      const supported = ver !== undefined && ver.major >= 6
      checks.push({
        id: "kwin-version",
        name: "KWin version",
        category: "compositor",
        status: supported ? "ok" : "warn",
        detail: ver ? `kwin ${ver.raw} (${supported ? "supports --virtual" : "requires Plasma 6+"})` : verOut.ok ? verOut.stdout : verOut.error,
        ...(supported ? {} : { fix: "Upgrade to KDE Plasma / KWin 6.0+ for --virtual nested desktops" }),
      })
    }

    // 2. Nested KWin launch readiness (and optional live probe)
    const runtimeDir = env.XDG_RUNTIME_DIR
    const hasDbus = has("dbus-daemon") !== undefined
    if (!kwinBin || !runtimeDir) {
      checks.push({
        id: "nested-kwin",
        name: "Nested KWin launch",
        category: "compositor",
        status: "fail",
        detail: !kwinBin ? "kwin_wayland missing" : "XDG_RUNTIME_DIR is not set",
        fix: !kwinBin ? "Install kwin_wayland (sudo pacman -S kwin)" : "Run inside a desktop login session with XDG_RUNTIME_DIR set",
      })
    } else if (options.probeNested) {
      const result = yield* (p.nestedLaunch ?? runNestedProbe)()
      checks.push({
        id: "nested-kwin",
        name: "Nested KWin launch",
        category: "compositor",
        status: result.ok ? "ok" : "fail",
        detail: result.detail,
        ...(result.ok ? {} : { fix: "Run `kwin_wayland --virtual --socket test-kwin --width 800 --height 600` to inspect errors" }),
      })
    } else {
      checks.push({
        id: "nested-kwin",
        name: "Nested KWin launch",
        category: "compositor",
        status: hasDbus ? "ok" : "warn",
        detail: hasDbus
          ? `kwin_wayland + XDG_RUNTIME_DIR (${runtimeDir}) + dbus-daemon present (pass probeNested: true to launch live)`
          : `kwin_wayland + XDG_RUNTIME_DIR present, but dbus-daemon missing (nested KWin will share host D-Bus)`,
        ...(hasDbus ? {} : { fix: "Install dbus (e.g. sudo pacman -S dbus)" }),
      })
    }

    // 3. Input drivers (one row per driver with target and reason)
    const uinputDiag = (p.uinput ?? (() => LaptopUinput.diagnose({ env })))()
    checks.push({
      id: "driver-uinput",
      name: "Input driver: uinput (real)",
      category: "input",
      status: uinputDiag.ok ? "ok" : "fail",
      detail: uinputDiag.reason,
      ...(uinputDiag.fixCommands.length > 0 ? { fix: uinputDiag.fixCommands.join(" && ") } : {}),
    })

    const hasLibei = has("ei-debug-events") !== undefined || exists("/usr/lib/libei.so") || exists("/usr/lib/libei.so.1") || exists("/usr/lib64/libei.so.1")
    const hasEisPlugin = exists("/usr/lib/qt6/plugins/kwin/plugins/eis.so") || exists("/usr/lib64/qt6/plugins/kwin/plugins/eis.so")
    checks.push({
      id: "driver-eis",
      name: "Input driver: eis (nested)",
      category: "input",
      status: hasLibei && hasEisPlugin ? "ok" : "warn",
      detail:
        hasLibei && hasEisPlugin
          ? "libei and the KWin EIS plugin are installed; nested KWin workspaces get pointer and keyboard input"
          : `nested desktop input unavailable: ${[hasLibei ? "" : "libei missing", hasEisPlugin ? "" : "KWin EIS plugin missing"].filter(Boolean).join(", ")}`,
      ...(hasLibei && hasEisPlugin ? {} : { fix: "sudo pacman -S libei kwin" }),
    })

    const portalProbe = has("busctl")
      ? yield* execOut("busctl", ["--user", "introspect", "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.portal.RemoteDesktop"])
      : { ok: false as const, error: "busctl is not on PATH" }
    checks.push({
      id: "driver-portal",
      name: "Input driver: portal (real)",
      category: "input",
      status: portalProbe.ok ? "ok" : "fail",
      detail: portalProbe.ok
        ? "org.freedesktop.portal.RemoteDesktop available on session bus (driver wiring in B2)"
        : `RemoteDesktop portal unavailable: ${portalProbe.error}`,
      ...(portalProbe.ok ? {} : { fix: "Install xdg-desktop-portal and xdg-desktop-portal-kde (sudo pacman -S xdg-desktop-portal xdg-desktop-portal-kde)" }),
    })

    const hasYdotool = has("ydotool") !== undefined
    checks.push({
      id: "driver-ydotool",
      name: "Input driver: ydotool (real)",
      category: "input",
      status: hasYdotool ? "ok" : "warn",
      detail: hasYdotool ? "ydotool installed (requires ydotoold daemon)" : "ydotool is not installed",
      ...(hasYdotool ? {} : { fix: "Install ydotool and enable its daemon: sudo pacman -S ydotool && systemctl --user enable --now ydotool" }),
    })

    const hasDotool = has("dotool") !== undefined
    checks.push({
      id: "driver-dotool",
      name: "Input driver: dotool (real, keyboard)",
      category: "input",
      status: hasDotool ? "ok" : "warn",
      detail: hasDotool ? "dotool installed (keyboard-only)" : "dotool is not installed (optional keyboard fallback)",
      ...(hasDotool ? {} : { fix: "Optional: install dotool from AUR or distro packages" }),
    })

    const hasWtype = has("wtype") !== undefined
    checks.push({
      id: "driver-wtype",
      name: "Input driver: wtype (real, keyboard)",
      category: "input",
      status: hasWtype ? "ok" : "warn",
      detail: hasWtype ? "wtype installed (Wayland keyboard-only; KWin may not support virtual-keyboard)" : "wtype is not installed (optional keyboard fallback)",
      ...(hasWtype ? {} : { fix: "Optional: sudo pacman -S wtype" }),
    })

    const hasXdotool = has("xdotool") !== undefined
    checks.push({
      id: "driver-xdotool",
      name: "Input driver: xdotool (x11/xvfb)",
      category: "input",
      status: hasXdotool ? "ok" : sessionType === "x11" ? "fail" : "warn",
      detail: hasXdotool ? "xdotool installed (X11 / Xvfb)" : "xdotool is not installed (needed for X11 / Xvfb displays)",
      ...(hasXdotool ? {} : { fix: "sudo pacman -S xdotool" }),
    })

    // `B3`: what the input layer would actually use for each target, straight from its probe, so the doctor and `pick` never disagree.
    const targets = [
      { id: "input-real", name: "Input on your desktop", rows: LaptopInput.probe(env) },
      { id: "input-nested", name: "Input on the agent's nested desktop", rows: LaptopInput.probe(env, { virtual: true, eisReady: hasLibei && hasEisPlugin }) },
    ]
    targets.forEach((target) => {
      const pointer = target.rows.find((row) => row.ok && row.pointer)
      const usable = target.rows.filter((row) => row.ok).map((row) => row.driver)
      const refused = target.rows.filter((row) => !row.ok).map((row) => `${row.driver}: ${row.reason}`)
      checks.push({
        id: target.id,
        name: target.name,
        category: "input",
        status: pointer ? "ok" : "warn",
        detail: [
          pointer ? `pointer and keys go through ${pointer.driver}` : "no driver can move the pointer here",
          usable.length > 0 ? `usable: ${usable.join(", ")}` : "",
          refused.length > 0 ? `not usable: ${refused.join("; ")}` : "",
        ]
          .filter(Boolean)
          .join(". "),
      })
    })

    // 4. Capture methods
    const ss2 = yield* (p.screenShot2 ?? LaptopKwin.probeScreenShot2)()
    checks.push({
      id: "capture-screenshot2",
      name: "Capture: KWin ScreenShot2",
      category: "capture",
      status: ss2.available ? "ok" : "warn",
      detail: ss2.available
        ? `org.kde.KWin.ScreenShot2 v${ss2.version ?? "?"} reachable`
        : `ScreenShot2 unavailable: ${ss2.reason ?? "unknown"}`,
      ...(ss2.available ? {} : { fix: "Ensure KDE Plasma 6 KWin and python-gobject are installed (sudo pacman -S kwin python-gobject)" }),
    })

    const fallbackGrabbers = (["spectacle", "grim", "import"] as const).filter((name) => has(name) !== undefined)
    checks.push({
      id: "capture-cli",
      name: "Capture: CLI fallbacks",
      category: "capture",
      status: fallbackGrabbers.length > 0 ? "ok" : "fail",
      detail: fallbackGrabbers.length > 0 ? `available: ${fallbackGrabbers.join(", ")}` : "none of spectacle, grim, or import found",
      ...(fallbackGrabbers.length > 0 ? {} : { fix: "sudo pacman -S spectacle grim imagemagick" }),
    })

    // 5. AT-SPI accessibility bindings
    const atspiCheck = has("python3")
      ? yield* execOut("python3", ["-c", 'import gi; gi.require_version("Atspi", "2.0"); from gi.repository import Atspi; print("ok")'])
      : { ok: false as const, error: "python3 is not on PATH" }
    checks.push({
      id: "atspi",
      name: "AT-SPI Python bindings",
      category: "accessibility",
      status: atspiCheck.ok ? "ok" : "fail",
      detail: atspiCheck.ok ? "python3 gi Atspi 2.0 importable" : `AT-SPI unavailable: ${atspiCheck.error}`,
      ...(atspiCheck.ok ? {} : { fix: "sudo pacman -S python-gobject at-spi2-core" }),
    })

    // 6. /dev/uinput device detail (B5)
    checks.push({
      id: "dev-uinput",
      name: "Device: /dev/uinput",
      category: "permissions",
      status: uinputDiag.ok ? "ok" : "fail",
      detail: uinputDiag.reason,
      ...(uinputDiag.fixCommands.length > 0 ? { fix: uinputDiag.fixCommands.join(" && ") } : {}),
    })

    // 7. /dev/kvm & QEMU (for K1/K2 VM tier)
    const kvmExists = exists("/dev/kvm")
    const kvmRW = kvmExists && access("/dev/kvm", constants.R_OK | constants.W_OK)
    const cpuinfo = readText("/proc/cpuinfo") ?? ""
    const hasVirt = /\b(vmx|svm)\b/.test(cpuinfo)
    const hasQemu = has("qemu-system-x86_64") !== undefined
    checks.push({
      id: "dev-kvm",
      name: "Device: /dev/kvm & QEMU",
      category: "virtualization",
      status: kvmRW && hasQemu ? "ok" : "warn",
      detail: !kvmExists
        ? hasVirt
          ? "CPU supports virtualization (vmx/svm) but /dev/kvm is missing"
          : "/dev/kvm missing and CPU vmx/svm flag not detected"
        : !kvmRW
          ? "/dev/kvm exists but is not readable/writable by this user"
          : hasQemu
            ? "/dev/kvm accessible and qemu-system-x86_64 installed"
            : "/dev/kvm accessible, but qemu-system-x86_64 is not installed (needed for Phase 6 K1/K2)",
      ...(!kvmExists
        ? { fix: "Enable VT-x/AMD-V in BIOS, then run: sudo modprobe kvm_intel (or kvm_amd) && sudo pacman -S qemu-full" }
        : !kvmRW
          ? { fix: 'sudo usermod -aG kvm "$USER"  # then log out and back in' }
          : !hasQemu
            ? { fix: "sudo pacman -S qemu-full virt-viewer" }
            : {}),
    })

    // 8. Bubblewrap sandbox (G1)
    const hasBwrap = has("bwrap") !== undefined
    checks.push({
      id: "bwrap",
      name: "Sandbox: bwrap",
      category: "sandbox",
      status: hasBwrap ? "ok" : "fail",
      detail: hasBwrap ? "bubblewrap (bwrap) installed" : "bwrap is not installed",
      ...(hasBwrap ? {} : { fix: "sudo pacman -S bubblewrap" }),
    })

    // 9. Snapper / btrfs snapshots (G3)
    const hasSnapper = has("snapper") !== undefined
    if (!hasSnapper) {
      checks.push({
        id: "snapper",
        name: "Snapshots: snapper",
        category: "storage",
        status: "warn",
        detail: "snapper is not installed (needed for Phase 3 G3 rollback)",
        fix: "sudo pacman -S snapper",
      })
    } else {
      const listOut = yield* execOut("snapper", ["list-configs"])
      const configs = listOut.ok
        ? listOut.stdout
            .split("\n")
            .slice(2)
            .map((line) => line.trim())
            .filter(Boolean)
        : []
      checks.push({
        id: "snapper",
        name: "Snapshots: snapper",
        category: "storage",
        status: configs.length > 0 ? "ok" : "warn",
        detail: configs.length > 0
          ? `snapper installed with ${configs.length} config(s)`
          : listOut.ok
            ? "snapper installed, but no snapper configs found (home subvolume unconfigured)"
            : `snapper installed; could not list configs (${listOut.error})`,
        ...(configs.length > 0 ? {} : { fix: "sudo snapper -c home create-config /home  # adjust subvolume as needed" }),
      })
    }

    // 10. Voice models (H8)
    const hasWhisper = has("whisper-cli") !== undefined || has("whisper") !== undefined
    const hasPiper = has("piper") !== undefined
    const whisperModel = options.settings?.voice.whisperModel
    const piperVoice = options.settings?.voice.piperVoice
    const whisperModelOk = whisperModel !== undefined && exists(whisperModel)
    const piperVoiceOk = piperVoice !== undefined && exists(piperVoice)
    const voiceAllOk = hasWhisper && hasPiper && whisperModelOk && piperVoiceOk
    const voiceParts = [
      `whisper-cli=${hasWhisper ? "ok" : "missing"}`,
      `piper=${hasPiper ? "ok" : "missing"}`,
      `whisper_model=${whisperModel ? (whisperModelOk ? "ok" : "missing") : "unset"}`,
      `piper_voice=${piperVoice ? (piperVoiceOk ? "ok" : "missing") : "unset"}`,
    ]
    const voiceFixes = [
      ...(hasWhisper ? [] : ["Install whisper.cpp (whisper-cli)"]),
      ...(hasPiper ? [] : ["Install piper TTS (piper)"]),
      ...(whisperModelOk ? [] : ["Set experimental.laptop.voice.whisper_model to a ggml model path"]),
      ...(piperVoiceOk ? [] : ["Set experimental.laptop.voice.piper_voice to a .onnx voice path"]),
    ]
    checks.push({
      id: "voice",
      name: "Voice: whisper & piper",
      category: "voice",
      status: voiceAllOk ? "ok" : "warn",
      detail: voiceParts.join(", "),
      ...(voiceFixes.length > 0 ? { fix: voiceFixes.join("; ") } : {}),
    })

    // 11. User groups (input, kvm)
    const groupsOut = yield* execOut("id", ["-Gn"])
    const groups = groupsOut.ok ? new Set(groupsOut.stdout.split(/\s+/).filter(Boolean)) : new Set<string>()
    const missingGroups = (["input", "kvm"] as const).filter((group) => !groups.has(group))
    checks.push({
      id: "groups",
      name: "Groups: input & kvm",
      category: "permissions",
      status: !groupsOut.ok ? "warn" : missingGroups.length === 0 ? "ok" : "warn",
      detail: !groupsOut.ok
        ? `Could not read groups: ${groupsOut.error}`
        : missingGroups.length === 0
          ? "user is in input and kvm groups"
          : `missing optional groups: ${missingGroups.join(", ")} (current: ${[...groups].join(", ")})`,
      ...(missingGroups.length > 0
        ? { fix: `sudo usermod -aG ${missingGroups.join(",")} "$USER"  # then log out and back in` }
        : {}),
    })

    const summary = {
      ok: checks.filter((item) => item.status === "ok").length,
      warn: checks.filter((item) => item.status === "warn").length,
      fail: checks.filter((item) => item.status === "fail").length,
    }

    return {
      generatedAt: new Date().toISOString(),
      sessionType,
      checks,
      summary,
    } satisfies Report
  })

/** Renders the doctor report as a readable markdown table with exact fix commands. */
export const formatTable = (report: Report): string => {
  const esc = (value: string) => value.replaceAll("|", "\\|").replaceAll("\n", " ")
  const badge: Record<CheckStatus, string> = { ok: "OK", warn: "WARN", fail: "FAIL" }
  const lines = [
    `Laptop doctor (session=${report.sessionType}): ${report.summary.ok} ok, ${report.summary.warn} warn, ${report.summary.fail} fail`,
    "",
    "| Check | Category | Status | Detail | Fix |",
    "| --- | --- | --- | --- | --- |",
    ...report.checks.map(
      (row) => `| ${esc(row.name)} | ${row.category} | ${badge[row.status]} | ${esc(row.detail)} | ${row.fix ? `\`${esc(row.fix)}\`` : "—"} |`,
    ),
  ]
  return lines.join("\n")
}

/** How past work on the computer went, from the local records alone. */
export const history = (input: { readonly voice: Parameters<typeof LaptopVoice.probeVoice>[0]; readonly task?: string; readonly workspacePids: ReadonlyArray<number> }) =>
  Effect.gen(function* () {
    const used = LaptopWorkspace.measureProcessRssMb(input.workspacePids)
    return {
      log: yield* LaptopAudit.verifyChain(),
      work: yield* LaptopAudit.computeTelemetry(),
      ...(input.task ? { task: yield* LaptopAudit.diagnoseTask(input.task) } : {}),
      benchmarks: LaptopBenchmarks.readHistory().slice(-5),
      voice: yield* LaptopVoice.probeVoice(input.voice),
      skills: LaptopSkills.listSkills(),
      reading: LaptopVision.cacheStats(),
      desktops: { usedMb: used, most: LaptopWorkspace.recommendedMaxParallel({ availableRamMb: Math.floor(os.freemem() / 1_048_576), measuredPerWorkspaceMb: used || 400 }) },
    }
  })

export const formatHistory = (report: Effect.Success<ReturnType<typeof history>>) =>
  [
    `Log: ${report.log.checkedEntries} entries, ${report.log.ok ? "unchanged since they were written" : `changed at entry ${report.log.brokenAtIndex}: ${report.log.reason}`}`,
    `Work: ${report.work.totalTasks} tasks, ${Math.round(report.work.overallSuccessRate * 100)}% without a failed step${report.work.weakestTaskTypes[0] ? `; weakest: ${report.work.weakestTaskTypes[0].taskType} (${Math.round(report.work.weakestTaskTypes[0].successRate * 100)}%)` : ""}`,
    ...(report.task ? [`Task ${report.task.taskID}: ${report.task.summary}`] : []),
    ...report.benchmarks.map((item) => `Benchmark ${item.suite} ${item.recordedAt}: ${item.passed} of ${item.total}`),
    `Voice: ${report.voice.readyForListen ? "can listen" : "cannot listen"}, ${report.voice.readyForSpeak ? "can speak" : "cannot speak"}`,
    `Skills from demonstrations: ${report.skills.admitted.length} in use, ${report.skills.drafts.length} drafts`,
    `Hidden desktops that fit in memory now: ${report.desktops.most}`,
  ].join("\n")
