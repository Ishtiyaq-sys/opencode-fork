export * as LaptopVirtual from "./virtual.js"

import { spawn, type ChildProcess } from "child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "fs"
import path from "path"
import { Duration, Effect, Schedule } from "effect"
import { LaptopVision } from "./vision.js"

/**
 * Zero-interference virtual desktop (`H4`, feature #11, `A1`, `A6`). The agent's apps, clicks and keystrokes land in a
 * hidden display (`Xvfb` on X11, a nested `kwin_wayland --virtual` on KDE Wayland) with its own private D-Bus session
 * bus, private AT-SPI accessibility bus, isolated XDG directories, and scrubbed environment while the user's own mouse,
 * keyboard, notifications and screen stay theirs.
 */

export type Backend = "xvfb" | "kwin"
export type WatchMode = "hidden" | "windowed"

export interface Display {
  readonly backend: Backend
  readonly mode?: WatchMode
  /** Variables that point a command at this display; `undefined` removes one. */
  readonly env: Readonly<Record<string, string | undefined>>
  readonly size: string
  readonly scale: number
  readonly pid: number
  /** Auxiliary bus daemon PIDs (private dbus-daemon, at-spi-bus-launcher, at-spi2-registryd). */
  readonly busPids: ReadonlyArray<number>
  /** Wayland socket name or X11 DISPLAY string. */
  readonly socket?: string
  /** Absolute socket file path on disk (for liveness/orphan checks). */
  readonly socketPath?: string
  /** Per-workspace isolated runtime/state directory, when created. */
  readonly stateDir?: string
  /** The apps started inside it. */
  readonly apps: ReadonlyArray<number>
}

interface Started {
  readonly child: ChildProcess
  readonly env: Record<string, string | undefined>
  readonly busPids: ReadonlyArray<number>
  readonly socket?: string
  readonly socketPath?: string
  readonly stateDir?: string
  readonly detach: () => Effect.Effect<void>
  readonly cleanup: () => Effect.Effect<void>
}

const trackedApps = new WeakMap<Display, number[]>()

const SECRET_ENV_PATTERN =
  /(^|_)(API_KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY|ACCESS_KEY|AUTH|COOKIE|SESSION_KEY)($|_)|^(AWS_|ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_API|GH_|GITHUB_TOKEN|NPM_TOKEN|SSH_AUTH_SOCK|SSH_AGENT_PID|GPG_AGENT_INFO|KUBECONFIG|DOCKER_AUTH|AZURE_|GCP_|OPENCODE_.*TOKEN|OPENCODE_.*KEY)/i

/** Removes credentials and tokens from an environment before launching isolated workspace processes (`A6`). */
export const scrubEnv = (source: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(source).flatMap(([key, value]) =>
      value === undefined || SECRET_ENV_PATTERN.test(key) ? [] : [[key, value]],
    ),
  ),
  // Marks the process for the emergency stop (`G11`).
  [LaptopVision.AGENT_MARKER]: String(process.pid),
})

/** Backends in order of preference: nested KWin first, because it takes keyboard and pointer input through EIS and Xvfb needs xdotool. */
export const available = (): ReadonlyArray<Backend> => [
  ...(LaptopVision.which("kwin_wayland") ? (["kwin"] as const) : []),
  ...(LaptopVision.which("Xvfb") ? (["xvfb"] as const) : []),
]

/** Why no backend exists, said so the agent can relay it. */
export const unavailable = () => "No virtual display tool: install Xvfb (X11) or kwin_wayland (KDE Wayland)"

const fail = (message: string) => new LaptopVision.VisionError({ message })

const alive = (pid: number) => {
  if (pid <= 0) return false
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
    const end = stat.lastIndexOf(")")
    if (end !== -1 && stat.slice(end + 2, end + 3) === "Z") return false
  } catch {
    // non-Linux or already exited between checks
  }
  return true
}

/** Whether a process ID is currently alive on this host (`A4`). */
export const isPidAlive = alive

const signal = (pid: number, sig: NodeJS.Signals) => {
  if (pid === 0) return
  try {
    process.kill(pid, sig)
  } catch {
    // already gone
  }
}

const stopPid = (pid: number) =>
  Effect.gen(function* () {
    if (!alive(pid)) return
    signal(-pid, "SIGTERM")
    signal(pid, "SIGTERM")
    yield* Effect.suspend(() => (!alive(pid) ? Effect.void : Effect.fail("still running"))).pipe(
      Effect.retry({ schedule: Schedule.spaced(Duration.millis(25)), times: 20 }),
      Effect.catch(() =>
        Effect.sync(() => {
          signal(-pid, "SIGKILL")
          signal(pid, "SIGKILL")
        }),
      ),
    )
  })

/** Terminates a persisted/detached virtual display by PID, cleans up private buses, apps, and stale sockets (`A4`). */
export const terminateByPids = (input: {
  readonly pid: number
  readonly busPids?: ReadonlyArray<number>
  readonly appPids?: ReadonlyArray<number>
  readonly socketPath?: string
  readonly runtimeDir?: string
}) =>
  Effect.gen(function* () {
    const apps = input.appPids ?? []
    apps.forEach((pid) => {
      signal(-pid, "SIGTERM")
      signal(pid, "SIGTERM")
    })
    if (input.pid > 0) yield* stopPid(input.pid)
    yield* Effect.forEach([...(input.busPids ?? [])].toReversed(), stopPid, { discard: true })
    apps.filter(alive).forEach((pid) => {
      signal(-pid, "SIGKILL")
      signal(pid, "SIGKILL")
    })
    yield* Effect.sync(() => {
      if (input.socketPath) {
        removePath(input.socketPath)
        removePath(`${input.socketPath}.lock`)
      }
      if (input.runtimeDir) removePath(input.runtimeDir)
    })
  })

/** Attaches to an already-running virtual display without starting a new compositor (`A4`). */
export const attach = (spec: {
  readonly backend: Backend
  readonly env: Readonly<Record<string, string | undefined>>
  readonly size: string
  readonly scale: number
  readonly pid: number
  readonly busPids?: ReadonlyArray<number>
  readonly socket?: string
  readonly socketPath?: string
  readonly stateDir?: string
  readonly apps?: ReadonlyArray<number>
}): Effect.Effect<Display, LaptopVision.VisionError> =>
  Effect.gen(function* () {
    if (!alive(spec.pid)) return yield* fail(`Compositor pid ${spec.pid} is not alive`)
    if (spec.socketPath && !existsSync(spec.socketPath)) {
      return yield* fail(`Display socket ${spec.socketPath} does not exist`)
    }
    const apps = [...(spec.apps ?? [])]
    const display: Display = {
      backend: spec.backend,
      env: spec.env,
      size: spec.size,
      scale: spec.scale,
      pid: spec.pid,
      busPids: spec.busPids ?? [],
      ...(spec.socket ? { socket: spec.socket } : {}),
      ...(spec.socketPath ? { socketPath: spec.socketPath } : {}),
      ...(spec.stateDir ? { stateDir: spec.stateDir } : {}),
      apps,
    }
    trackedApps.set(display, apps)
    return display
  })

const stopChild = (child: ChildProcess) =>
  Effect.gen(function* () {
    const pid = child.pid ?? 0
    const exited = () => child.exitCode !== null || child.signalCode !== null || !alive(pid)
    const terminate = (sig: NodeJS.Signals) => {
      if (pid <= 0) return
      // Kill the child's process group first (reaps grandchildren like Xwayland/dbus helpers), then the pid itself.
      signal(-pid, sig)
      signal(pid, sig)
    }
    if (!exited()) {
      terminate("SIGTERM")
      yield* Effect.suspend(() => (exited() ? Effect.void : Effect.fail("still running"))).pipe(
        Effect.retry({ schedule: Schedule.spaced(Duration.millis(25)), times: 20 }),
        Effect.catch(() =>
          Effect.gen(function* () {
            terminate("SIGKILL")
            yield* Effect.suspend(() => (exited() ? Effect.void : Effect.fail("still running"))).pipe(
              Effect.retry({ schedule: Schedule.spaced(Duration.millis(25)), times: 20 }),
              Effect.ignore,
            )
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

const removePath = (target: string) => {
  try {
    rmSync(target, { recursive: true, force: true })
  } catch {
    // ignore cleanup errors on exit
  }
}

const findHelper = (names: ReadonlyArray<string>) =>
  names.find((candidate) => (path.isAbsolute(candidate) ? existsSync(candidate) : LaptopVision.which(candidate) !== undefined))

/** `Xvfb -displayfd 3` writes the display number it picked to fd 3 once it is ready to accept clients. */
const startXvfb = (size: string) =>
  Effect.tryPromise({
    try: () =>
      new Promise<Started>((resolve, reject) => {
        const child = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", `${size}x24`, "-nolisten", "tcp"], {
          stdio: ["ignore", "ignore", "pipe", "pipe"],
          detached: true,
          env: scrubEnv(process.env),
        })
        const chunks: string[] = []
        const err: string[] = []
        child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
        child.stdio[3]?.on("data", (chunk: Buffer) => {
          chunks.push(chunk.toString("utf8"))
          const number = /^(\d+)\s/.exec(chunks.join(""))?.[1]
          if (number)
            resolve({
              child,
              env: { DISPLAY: `:${number}`, WAYLAND_DISPLAY: undefined, XDG_SESSION_TYPE: "x11" },
              busPids: [],
              socket: `:${number}`,
              socketPath: `/tmp/.X11-unix/X${number}`,
              detach: () =>
                Effect.sync(() => {
                  child.stderr?.destroy()
                  ;(child.stdio[3] as NodeJS.ReadableStream & { destroy?: () => void } | null)?.destroy?.()
                  child.unref()
                }),
              cleanup: () => Effect.void,
            })
        })
        child.on("error", reject)
        child.on("close", (code) => {
          const detail = err.join("").trim()
          reject(new Error(`Xvfb exited ${code} before it was ready${detail ? `: ${detail}` : ""}`))
        })
      }),
    catch: (error) => fail(String(error)),
  })

/**
 * Starts a private D-Bus session daemon and an isolated AT-SPI accessibility bus (`A6`) inside the workspace directory
 * so nested apps cannot send notifications to the host desktop and AT-SPI lists only nested apps.
 */
const startPrivateBuses = (wsDir: string, baseEnv: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    if (!LaptopVision.which("dbus-daemon")) return undefined
    const busSocket = path.join(wsDir, "bus")
    const busAddress = `unix:path=${busSocket}`
    const dbusChild = yield* Effect.sync(() =>
      spawn("dbus-daemon", ["--session", `--address=${busAddress}`, "--nofork", "--nopidfile"], {
        stdio: ["ignore", "ignore", "pipe"],
        detached: true,
        env: baseEnv,
      }),
    )
    const dbusReady = yield* Effect.suspend(() =>
      existsSync(busSocket)
        ? Effect.void
        : dbusChild.exitCode !== null
          ? Effect.fail(fail(`dbus-daemon exited ${dbusChild.exitCode} before it was ready`))
          : Effect.fail(fail("dbus-daemon is not ready yet")),
    ).pipe(
      Effect.retry({ schedule: Schedule.spaced(Duration.millis(25)), times: 80, while: (error) => error.message.endsWith("ready yet") }),
      Effect.as(true),
      Effect.catch(() => stopChild(dbusChild).pipe(Effect.as(false))),
    )
    if (!dbusReady) return undefined

    const extraChildren: ChildProcess[] = []
    let a11yAddress: string | undefined

    const launcherBin = findHelper(["/usr/lib/at-spi-bus-launcher", "/usr/libexec/at-spi-bus-launcher", "at-spi-bus-launcher"])
    const registryBin = findHelper(["/usr/lib/at-spi2-registryd", "/usr/libexec/at-spi2-registryd", "at-spi2-registryd"])
    const busEnv: Record<string, string> = { ...baseEnv, DBUS_SESSION_BUS_ADDRESS: busAddress }
    delete busEnv.AT_SPI_BUS_ADDRESS

    if (launcherBin && LaptopVision.which("busctl")) {
      const launcher = yield* Effect.sync(() =>
        spawn(launcherBin, ["--launch-immediately"], {
          stdio: ["ignore", "ignore", "pipe"],
          detached: true,
          env: busEnv,
        }),
      )
      extraChildren.push(launcher)
      const resolved = yield* LaptopVision.exec("busctl", [
        "--user",
        "call",
        "org.a11y.Bus",
        "/org/a11y/bus",
        "org.a11y.Bus",
        "GetAddress",
      ]).pipe(
        Effect.provideService(LaptopVision.DisplayEnv, {
          XDG_RUNTIME_DIR: wsDir,
          DBUS_SESSION_BUS_ADDRESS: busAddress,
          AT_SPI_BUS_ADDRESS: undefined,
        }),
        Effect.flatMap((out) => {
          const match = /"(unix:[^"]+)"/.exec(out)
          return match?.[1] ? Effect.succeed(match[1]) : Effect.fail(fail("at-spi bus address not ready yet"))
        }),
        Effect.retry({ schedule: Schedule.spaced(Duration.millis(40)), times: 40 }),
        Effect.option,
      )
      if (resolved._tag === "Some") {
        a11yAddress = resolved.value
        yield* LaptopVision.exec("busctl", [
          "--user",
          "set-property",
          "org.a11y.Bus",
          "/org/a11y/bus",
          "org.a11y.Status",
          "IsEnabled",
          "b",
          "true",
        ]).pipe(
          Effect.provideService(LaptopVision.DisplayEnv, {
            XDG_RUNTIME_DIR: wsDir,
            DBUS_SESSION_BUS_ADDRESS: busAddress,
            AT_SPI_BUS_ADDRESS: a11yAddress,
          }),
          Effect.ignore,
        )
        if (registryBin) {
          const registry = yield* Effect.sync(() =>
            spawn(registryBin, [], {
              stdio: ["ignore", "ignore", "pipe"],
              detached: true,
              env: { ...busEnv, AT_SPI_BUS_ADDRESS: a11yAddress, DBUS_SESSION_BUS_ADDRESS: a11yAddress },
            }),
          )
          extraChildren.push(registry)
        }
      }
    }

    const busPids = [dbusChild.pid ?? 0, ...extraChildren.map((proc) => proc.pid ?? 0)].filter((pid) => pid > 0)

    const detach = () =>
      Effect.sync(() => {
        for (const proc of [dbusChild, ...extraChildren]) {
          proc.stdout?.destroy()
          proc.stderr?.destroy()
          proc.unref()
        }
      })

    const cleanup = () =>
      Effect.gen(function* () {
        yield* Effect.forEach(extraChildren.toReversed(), stopChild, { discard: true })
        yield* stopChild(dbusChild)
      })

    return { busAddress, a11yAddress, busPids, detach, cleanup }
  })

/** Builds `kwin_wayland` CLI arguments for hidden (`--virtual`) or windowed watch mode (`A1`, `A3`). */
export const buildKwinArgs = (input: {
  readonly mode: WatchMode
  readonly socket: string
  readonly width: string
  readonly height: string
  readonly scale: number
  readonly hostWaylandDisplay?: string
}): ReadonlyArray<string> => [
  ...(input.mode === "windowed" && input.hostWaylandDisplay
    ? ["--wayland-display", input.hostWaylandDisplay]
    : ["--virtual"]),
  "--socket",
  input.socket,
  "--width",
  input.width,
  "--height",
  input.height,
  ...(input.scale !== 1 ? ["--scale", String(input.scale)] : []),
  "--no-lockscreen",
]

/** `kwin_wayland` in hidden (`--virtual`) or windowed (`--wayland-display`, `A3`) mode under an isolated `$XDG_RUNTIME_DIR` child. */
const startKwin = (size: string, scale: number, mode: WatchMode = "hidden"): Effect.Effect<Started, LaptopVision.VisionError> =>
  Effect.gen(function* () {
    const hostRuntime = process.env.XDG_RUNTIME_DIR
    if (!hostRuntime) return yield* fail("XDG_RUNTIME_DIR is not set")
    const hostWayland = process.env.WAYLAND_DISPLAY
    if (mode === "windowed" && !hostWayland) {
      return yield* fail("Windowed watch mode requires a host WAYLAND_DISPLAY session")
    }
    const wsDir = yield* Effect.sync(() => {
      const dir = mkdtempSync(path.join(hostRuntime, "opencode-ws-"))
      chmodSync(dir, 0o700)
      mkdirSync(path.join(dir, "at-spi"), { recursive: true })
      mkdirSync(path.join(dir, "config"), { recursive: true })
      mkdirSync(path.join(dir, "data"), { recursive: true })
      mkdirSync(path.join(dir, "cache"), { recursive: true })
      // In windowed watch mode, expose ONLY the parent Wayland display socket inside wsDir so nested kwin
      // opens as a normal host window while keeping nested apps/D-Bus/AT-SPI isolated (`A3`, `A6`).
      if (mode === "windowed" && hostWayland) {
        const hostSocket = path.join(hostRuntime, hostWayland)
        if (existsSync(hostSocket)) {
          try {
            symlinkSync(hostSocket, path.join(dir, hostWayland))
          } catch {
            // ignore if already present
          }
        }
      }
      return dir
    })
    const socket = `opencode-virtual-${process.pid}-${Date.now().toString(36)}`
    const socketPath = path.join(wsDir, socket)
    const [width, height] = size.split("x")
    const xdgOverrides = {
      XDG_RUNTIME_DIR: wsDir,
      XDG_CONFIG_HOME: path.join(wsDir, "config"),
      XDG_DATA_HOME: path.join(wsDir, "data"),
      XDG_CACHE_HOME: path.join(wsDir, "cache"),
    }
    const baseEnv = { ...scrubEnv(process.env), ...xdgOverrides }
    const buses = yield* startPrivateBuses(wsDir, baseEnv)
    const spawnEnv: Record<string, string> = {
      ...baseEnv,
      ...(buses ? { DBUS_SESSION_BUS_ADDRESS: buses.busAddress } : {}),
      ...(buses?.a11yAddress ? { AT_SPI_BUS_ADDRESS: buses.a11yAddress } : {}),
    }
    delete spawnEnv.DISPLAY
    delete spawnEnv.WAYLAND_DISPLAY
    if (!buses?.a11yAddress) delete spawnEnv.AT_SPI_BUS_ADDRESS

    const kwinArgs = buildKwinArgs({
      mode,
      socket,
      width: width ?? "1280",
      height: height ?? "800",
      scale,
      hostWaylandDisplay: hostWayland,
    })
    const stderr: string[] = []
    const child = yield* Effect.sync(() => {
      const proc = spawn("kwin_wayland", kwinArgs, { stdio: ["ignore", "ignore", "pipe"], detached: true, env: spawnEnv })
      proc.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")))
      return proc
    })
    const detach = () =>
      Effect.gen(function* () {
        yield* Effect.sync(() => {
          child.stderr?.destroy()
          child.unref()
        })
        if (buses) yield* buses.detach()
      })
    const cleanup = () =>
      Effect.gen(function* () {
        yield* stopChild(child)
        if (buses) yield* buses.cleanup()
        removePath(socketPath)
        removePath(`${socketPath}.lock`)
        removePath(wsDir)
      })
    yield* Effect.suspend(() => {
      if (existsSync(socketPath)) return Effect.void
      if (child.exitCode !== null) {
        const detail = stderr.join("").trim()
        return Effect.fail(fail(`kwin_wayland exited ${child.exitCode} before it was ready${detail ? `: ${detail}` : ""}`))
      }
      return Effect.fail(fail("kwin_wayland is not ready yet"))
    }).pipe(
      Effect.retry({ schedule: Schedule.spaced(Duration.millis(50)), times: 100, while: (error) => error.message.endsWith("ready yet") }),
      Effect.onError(() => cleanup()),
    )
    return {
      child,
      busPids: buses?.busPids ?? [],
      socket,
      socketPath,
      stateDir: wsDir,
      env: {
        ...xdgOverrides,
        WAYLAND_DISPLAY: socket,
        DISPLAY: undefined,
        XDG_SESSION_TYPE: "wayland",
        ...(buses ? { DBUS_SESSION_BUS_ADDRESS: buses.busAddress } : {}),
        ...(buses?.a11yAddress ? { AT_SPI_BUS_ADDRESS: buses.a11yAddress } : { AT_SPI_BUS_ADDRESS: undefined }),
      },
      detach,
      cleanup,
    } satisfies Started
  })

/** Starts a hidden or windowed watch display (`A1`, `A3`); the scope-bound handle stops it (or detaches when `keepAliveOnDetach` is set). */
export const start = (
  options: {
    readonly backend?: Backend
    readonly mode?: WatchMode
    readonly size?: string
    readonly scale?: number
    readonly keepAliveOnDetach?: boolean
  } = {},
) =>
  Effect.gen(function* () {
    const backend = options.backend ?? available()[0]
    if (!backend || !available().includes(backend)) return yield* fail(unavailable())
    const size = options.size ?? "1280x800"
    const scale = options.scale ?? 1
    const mode: WatchMode = options.mode ?? "hidden"
    return yield* Effect.acquireRelease(
      (backend === "xvfb" ? startXvfb(size) : startKwin(size, scale, mode)).pipe(
        Effect.map(({ child, env, busPids, socket, socketPath, stateDir, detach, cleanup }) => {
          const apps: number[] = []
          const display: Display = {
            backend,
            mode,
            env,
            size,
            scale,
            pid: child.pid ?? 0,
            busPids,
            ...(socket ? { socket } : {}),
            ...(socketPath ? { socketPath } : {}),
            ...(stateDir ? { stateDir } : {}),
            apps,
          }
          trackedApps.set(display, apps)
          return { display, child, detach, cleanup } as const
        }),
      ),
      ({ display, child, detach, cleanup }) =>
        options.keepAliveOnDetach
          ? detach()
          : Effect.gen(function* () {
              const pids = trackedApps.get(display) ?? []
              pids.forEach((pid) => signal(-pid, "SIGTERM"))
              yield* stopChild(child)
              yield* cleanup()
              pids.filter(alive).forEach((pid) => signal(-pid, "SIGKILL"))
            }),
    ).pipe(Effect.map(({ display }) => display))
  })

/**
 * Toolkits expose their accessibility tree only when asked (KDE ships with it off): apps the agent starts always publish
 * one, so the L2 layer can drive them by element name instead of falling back to pixels (`C3`).
 */
export const ACCESSIBLE: Readonly<Record<string, string>> = {
  QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1",
  QT_ACCESSIBILITY: "1",
  NO_AT_BRIDGE: "0",
  GTK_A11Y: "atk",
  GTK_MODULES: "gail:atk-bridge",
  ACCESSIBILITY_ENABLED: "1",
  ELECTRON_FORCE_ACCESSIBILITY: "1",
}

/** Starts an application inside the display with a scrubbed environment, detached from the agent; returns its pid. */
/** Starts an app in the display; `sandbox` is a bubblewrap command line (binary first) that confines it (`G1`). */
export const launchIn = (
  display: Display,
  command: string,
  args: ReadonlyArray<string> = [],
  sandbox?: ReadonlyArray<string>,
) =>
  Effect.try({
    try: () => {
      if (!(path.isAbsolute(command) ? existsSync(command) : LaptopVision.which(command)))
        throw new Error(`${command} is not on PATH`)
      const base = scrubEnv(process.env)
      const env = Object.fromEntries(
        Object.entries({ ...base, ...ACCESSIBLE, ...display.env }).flatMap((entry) =>
          entry[1] === undefined ? [] : [[entry[0], entry[1]]],
        ),
      )
      const argv = sandbox && sandbox.length > 0 ? [...sandbox, "--", command, ...args] : [command, ...args]
      const child = spawn(argv[0]!, argv.slice(1), {
        stdio: "ignore",
        detached: true,
        env,
      })
      child.on("error", () => {})
      child.unref()
      const pid = child.pid ?? 0
      if (pid > 0) trackedApps.get(display)?.push(pid)
      return pid
    },
    catch: (error) => fail(String(error)),
  })
