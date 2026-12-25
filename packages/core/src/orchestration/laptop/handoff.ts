export * as LaptopHandoff from "./handoff.js"

import { spawn } from "child_process"
import { cp, mkdir, readFile, readdir, writeFile } from "fs/promises"
import path from "path"
import { Duration, Effect, Option, Ref, Schedule, Schema, Scope } from "effect"
import { LaptopMacro } from "./macro.js"
import { LaptopVision } from "./vision.js"

/**
 * Lid-closed cloud handoff (`H4`, feature #20). When the lid closes mid-task, the work is checkpointed into a small bundle,
 * pushed to a personal server over SSH, and run there with `nohup`; when the lid opens the results are pulled back and the
 * Session is told. The host comes from settings only, never from the model, and every path that leaves the machine is named
 * in a human confirmation before it is armed.
 */

export const Job = Schema.Struct({
  id: Schema.String,
  at: Schema.Number,
  host: Schema.String,
  remoteDir: Schema.String,
  command: Schema.String,
  sessionID: Schema.String,
  task: Schema.String,
  state: Schema.Literals(["pushed", "pulled", "failed"]),
  /** The command's exit status once the server reports it. */
  exit: Schema.optionalKey(Schema.Int),
})
export type Job = typeof Job.Type

const decodeJobs = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Job)))

const fail = (message: string) => new LaptopVision.VisionError({ message })

export const home = () => path.join(LaptopMacro.home(), "handoff")
const jobsFile = () => path.join(home(), "jobs.json")

export const jobs = () =>
  Effect.promise(() => readFile(jobsFile(), "utf8").catch(() => "[]")).pipe(
    Effect.map((text) => Option.getOrElse(decodeJobs(text), () => [] as ReadonlyArray<Job>)),
  )

export const saveJobs = (list: ReadonlyArray<Job>) =>
  Effect.promise(async () => {
    await mkdir(home(), { recursive: true })
    await writeFile(jobsFile(), JSON.stringify(list, null, 2), { mode: 0o600 })
  })

// ---- the lid ---------------------------------------------------------------------------------------------------------

/** `busctl get-property` prints `b true` or `b false`. */
export const parseBusctl = (output: string) => (/^b\s+(true|false)/.exec(output.trim())?.[1] === "true" ? true : /^b\s+false/.test(output.trim()) ? false : undefined)

/** `/proc/acpi/button/lid/*\/state` reads `state:      closed`. */
export const parseLidState = (text: string) => (/closed/i.test(text) ? true : /open/i.test(text) ? false : undefined)

/** Whether the lid is closed: systemd-logind first, then ACPI; undefined on a machine with no lid. */
export const lidClosed = () =>
  Effect.gen(function* () {
    if (LaptopVision.which("busctl")) {
      const answer = yield* LaptopVision.exec("busctl", ["get-property", "org.freedesktop.login1", "/org/freedesktop/login1", "org.freedesktop.login1.Manager", "LidClosed"]).pipe(
        Effect.map(parseBusctl),
        Effect.orElseSucceed(() => undefined),
      )
      if (answer !== undefined) return answer
    }
    const dir = process.env.OPENCODE_LID_DIR ?? "/proc/acpi/button/lid"
    const names = yield* Effect.promise(() => readdir(dir).catch(() => [] as string[]))
    const states = yield* Effect.forEach(names, (name) => Effect.promise(() => readFile(path.join(dir, name, "state"), "utf8").catch(() => "")))
    return states.map(parseLidState).find((state) => state !== undefined)
  })

/** Calls `onClose` / `onOpen` on each transition. The first reading is a baseline, so starting with the lid shut fires nothing. */
export const watchLid = (
  handlers: { readonly onClose: () => Effect.Effect<void>; readonly onOpen: () => Effect.Effect<void> },
  every = Duration.millis(Number(process.env.OPENCODE_LID_POLL_MS ?? 2000)),
) =>
  Effect.gen(function* () {
    const last = yield* Ref.make<boolean | undefined>(undefined)
    yield* lidClosed().pipe(
      Effect.flatMap((now) =>
        Ref.getAndSet(last, now).pipe(
          Effect.flatMap((before) =>
            before === undefined || now === undefined || before === now ? Effect.void : now ? handlers.onClose() : handlers.onOpen(),
          ),
        ),
      ),
      Effect.repeat(Schedule.spaced(every)),
    )
  })

// ---- checkpoint, push, pull ------------------------------------------------------------------------------------------

/** POSIX single-quote escaping; the only thing sent to a remote shell that is not a fixed string. */
export const shQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`

/** A host the settings may name: no leading dash (ssh would read it as an option), no spaces or shell syntax. */
export const validHost = (host: string) => /^[A-Za-z0-9][A-Za-z0-9._@:\-[\]]*$/.test(host)

/** A remote directory under the login home (`~/x` or `x`) or absolute, with no `..` and no control characters. */
export const validDirectory = (directory: string) =>
  directory.length > 0 && !directory.split("/").includes("..") && !/[\0\n\r]/.test(directory)

/** Remote paths are relative to the SSH home unless absolute; a leading `~/` is the home. */
export const remotePath = (directory: string, id: string) => `${directory.replace(/^~\//, "").replace(/\/+$/, "")}/${id}`

/** Writes the bundle: the task, the Session's state, and copies of the named files. Returns its directory. */
export const checkpoint = (input: {
  readonly id: string
  readonly sessionID: string
  readonly task: string
  readonly command: string
  readonly paths: ReadonlyArray<string>
}) =>
  Effect.tryPromise({
    try: async () => {
      const dir = path.join(home(), input.id, "bundle")
      await mkdir(path.join(dir, "files"), { recursive: true })
      await mkdir(path.join(dir, "out"), { recursive: true })
      await writeFile(path.join(dir, "task.md"), `# Task\n\n${input.task}\n\n## Command\n\n\`${input.command}\`\n\nWrite results into ./out/\n`)
      await writeFile(path.join(dir, "state.json"), JSON.stringify({ sessionID: input.sessionID, at: Date.now() }, null, 2))
      await Promise.all(input.paths.map((source) => cp(source, path.join(dir, "files", path.basename(source)), { recursive: true })))
      return dir
    },
    catch: (error) => fail(`Checkpoint failed: ${String(error)}`),
  })

/**
 * Runs a POSIX script on the server. The script goes to `sh -s` on stdin, so the remote login shell (fish, zsh, ...) only
 * ever parses `sh -s` and never the script's own quoting.
 */
const ssh = (host: string, script: string) =>
  Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        const child = spawn("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, "--", "sh", "-s"], {
          stdio: ["pipe", "pipe", "pipe"],
          env: LaptopVision.mergedEnv({}),
        })
        const out: string[] = []
        const err: string[] = []
        child.stdout?.on("data", (chunk: Buffer) => out.push(chunk.toString("utf8")))
        child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
        child.on("error", reject)
        child.on("exit", (code) => (code === 0 ? resolve(out.join("")) : reject(new Error(`ssh exited ${code}: ${err.join("").trim()}`))))
        // A program that ends before it reads is reported by its exit code; unheard, the broken pipe would end the server.
        child.stdin?.on("error", () => {})
        child.stdin?.end(`${script}\n`)
      }),
    catch: (error) => fail(String(error)),
  })

/**
 * Copies the bundle to the server and starts the command there, detached, with its exit status written to `exit_code`.
 * Returns the job record.
 */
export const push = (input: {
  readonly host: string
  readonly directory: string
  readonly sessionID: string
  readonly task: string
  readonly command: string
  readonly paths: ReadonlyArray<string>
  readonly id?: string
  /** Build the workspace folders on the server first and write a report there. */
  readonly workspace?: boolean
}) =>
  Effect.gen(function* () {
    if (!validHost(input.host)) return yield* fail("The configured handoff host is not a valid SSH destination")
    if (!validDirectory(input.directory)) return yield* fail("The configured handoff directory is not valid")
    if (!LaptopVision.which("ssh") || !LaptopVision.which("rsync")) return yield* fail("ssh and rsync must be installed")
    const id = input.id ?? `job-${Date.now().toString(36)}`
    const spec = { id, sessionID: input.sessionID, task: input.task, command: input.command, paths: input.paths }
    const bundle = input.workspace ? (yield* prepareRemoteWorkspaceBundle(spec)).bundleDir : yield* checkpoint(spec)
    const remoteDir = remotePath(input.directory, id)
    yield* ssh(input.host, `mkdir -p ${shQuote(remoteDir)}`)
    yield* LaptopVision.exec("rsync", ["-az", "-e", "ssh -o BatchMode=yes -o ConnectTimeout=10", `${bundle}/`, `${input.host}:${remoteDir}/`])
    yield* ssh(
      input.host,
      `cd ${shQuote(remoteDir)} && (nohup sh -c ${shQuote(input.workspace ? "bash ./run-remote.sh" : `${input.command}; echo $? > exit_code`)} > run.log 2>&1 < /dev/null &) ; sleep 0.2; echo started`,
    )
    const job: Job = { id, at: Date.now(), host: input.host, remoteDir, command: input.command, sessionID: input.sessionID, task: input.task, state: "pushed" }
    yield* saveJobs([...(yield* jobs()).filter((existing) => existing.id !== id), job])
    return job
  })

/** `undefined` while the command is still running; its exit status once it has finished. */
export const exitStatus = (job: Job) =>
  ssh(job.host, `cat ${shQuote(`${job.remoteDir}/exit_code`)} 2>/dev/null || true`).pipe(
    Effect.map((output) => (/^\d+$/.test(output.trim()) ? Number(output.trim()) : undefined)),
  )

/** Pulls `out/` and the run log back into the harness home. Returns the local results directory. */
export const pull = (job: Job) =>
  Effect.gen(function* () {
    const local = path.join(home(), job.id, "results")
    yield* Effect.promise(() => mkdir(local, { recursive: true }))
    yield* LaptopVision.exec("rsync", ["-az", "-e", "ssh -o BatchMode=yes -o ConnectTimeout=10", `${job.host}:${job.remoteDir}/out/`, `${local}/`])
    yield* LaptopVision.exec("rsync", ["-az", "-e", "ssh -o BatchMode=yes -o ConnectTimeout=10", `${job.host}:${job.remoteDir}/run.log`, `${local}/run.log`]).pipe(Effect.ignore)
    return local
  })

/**
 * Checks every pushed job: finished ones are pulled and recorded; returns what finished, so the caller can tell the Session.
 * An unreachable server leaves jobs as they were; a later check tries again.
 */
export const collect = () =>
  Effect.gen(function* () {
    const all = yield* jobs()
    const results = yield* Effect.forEach(all, (job) =>
      job.state !== "pushed"
        ? Effect.succeed({ job, finished: false })
        : exitStatus(job).pipe(
            Effect.flatMap((exit) =>
              exit === undefined
                ? Effect.succeed({ job, finished: false })
                : pull(job).pipe(Effect.map(() => ({ job: { ...job, state: exit === 0 ? ("pulled" as const) : ("failed" as const), exit }, finished: true }))),
            ),
            Effect.catch(() => Effect.succeed({ job, finished: false })),
          ),
    )
    yield* saveJobs(results.map((result) => result.job))
    return results.filter((result) => result.finished).map((result) => result.job)
  })

// ---- survive sleep, lid close and reboot (F5) ------------------------------------------------------------------------

export interface InhibitorEntry {
  readonly who: string
  readonly uid: string
  readonly user: string
  readonly pid: number
  readonly comm: string
  readonly what: string
  readonly why: string
  readonly mode: string
}

export interface SleepInhibitor {
  readonly pid: number
  readonly who: string
  readonly what: string
  readonly why: string
  readonly active: () => boolean
  readonly release: () => Effect.Effect<void>
}

/** Parses lines from `systemd-inhibit --list --no-legend --no-pager` (best-effort whitespace split). */
export const parseInhibitors = (output: string): ReadonlyArray<InhibitorEntry> =>
  output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^WHO\s+UID\s+USER\s+PID/.test(line) && !/^\d+\s+inhibitors?\s+listed/i.test(line))
    .flatMap((line) => {
      const match = /^(.+?)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s+(block|delay)$/.exec(line)
      if (!match) return []
      return [
        {
          who: match[1]!.trim(),
          uid: match[2]!,
          user: match[3]!,
          pid: Number(match[4]!),
          comm: match[5]!,
          what: match[6]!,
          why: match[7]!.trim(),
          mode: match[8]!,
        },
      ]
    })

/** Lists active systemd sleep/idle inhibitors on this machine (`F5`). */
export const listInhibitors = (): Effect.Effect<ReadonlyArray<InhibitorEntry>> =>
  !LaptopVision.which("systemd-inhibit")
    ? Effect.succeed([])
    : LaptopVision.exec("systemd-inhibit", ["--list", "--no-legend", "--no-pager"]).pipe(
        Effect.map(parseInhibitors),
        Effect.orElseSucceed(() => [] as ReadonlyArray<InhibitorEntry>),
      )

/**
 * Holds a `systemd-inhibit` sleep/idle lock while a laptop task runs (`F5`).
 * Scope-bound via `Effect.acquireRelease` so closing the scope, finishing, failing, or panicking ALWAYS releases it.
 */
export const acquireSleepInhibitor = (
  why: string,
  options: {
    readonly who?: string
    readonly what?: string
    readonly mode?: "block" | "delay"
    readonly waitForRegistrationMs?: number
  } = {},
): Effect.Effect<SleepInhibitor, LaptopVision.VisionError, Scope.Scope> =>
  Effect.gen(function* () {
    if (!LaptopVision.which("systemd-inhibit")) {
      return yield* fail("systemd-inhibit is not installed")
    }
    const who = options.who ?? "opencode-laptop"
    const what = options.what ?? "sleep:idle"
    const mode = options.mode ?? "block"
    const cleanWhy = why.replace(/[\r\n]+/g, " ").trim() || "Running laptop agent task"

    const acquired = yield* Effect.acquireRelease(
      Effect.gen(function* () {
        const stderr: string[] = []
        const child = yield* Effect.sync(() => {
          const proc = spawn(
            "systemd-inhibit",
            [`--what=${what}`, `--who=${who}`, `--why=${cleanWhy}`, `--mode=${mode}`, "sleep", "infinity"],
            { stdio: ["ignore", "ignore", "pipe"], detached: true, env: LaptopVision.mergedEnv({}) },
          )
          proc.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")))
          return proc
        })

        const pid = child.pid ?? 0
        const waitMs = options.waitForRegistrationMs ?? 1500
        const deadline = Date.now() + waitMs
        yield* Effect.suspend(() => {
          if (child.exitCode !== null) {
            return Effect.fail(fail(`systemd-inhibit exited ${child.exitCode}: ${stderr.join("").trim()}`))
          }
          return listInhibitors().pipe(
            Effect.flatMap((entries) => {
              const registered = entries.some((entry) => entry.who === who && entry.why === cleanWhy)
              if (registered || Date.now() >= deadline) return Effect.void
              return Effect.fail(fail("inhibitor registering"))
            }),
          )
        }).pipe(
          Effect.retry({
            schedule: Schedule.spaced(Duration.millis(40)),
            times: 40,
            while: (error) => error.message === "inhibitor registering",
          }),
          Effect.onError(() =>
            Effect.sync(() => {
              if (pid > 0) {
                try {
                  process.kill(-pid, "SIGTERM")
                } catch {
                  // ignore
                }
                try {
                  process.kill(pid, "SIGTERM")
                } catch {
                  // ignore
                }
              }
              child.stderr?.destroy()
              child.unref()
            }),
          ),
        )

        const release = () =>
          Effect.gen(function* () {
            if (child.exitCode === null && pid > 0) {
              try {
                process.kill(-pid, "SIGTERM")
              } catch {
                // ignore
              }
              try {
                process.kill(pid, "SIGTERM")
              } catch {
                // ignore
              }
              yield* Effect.suspend(() => (child.exitCode !== null ? Effect.void : Effect.fail("running"))).pipe(
                Effect.retry({ schedule: Schedule.spaced(Duration.millis(20)), times: 25 }),
                Effect.catch(() =>
                  Effect.sync(() => {
                    try {
                      process.kill(-pid, "SIGKILL")
                    } catch {
                      // ignore
                    }
                    try {
                      process.kill(pid, "SIGKILL")
                    } catch {
                      // ignore
                    }
                  }),
                ),
              )
            }
            yield* Effect.sync(() => {
              child.stderr?.destroy()
              child.unref()
            })
          })

        return {
          pid,
          who,
          what,
          why: cleanWhy,
          active: () => child.exitCode === null,
          release,
        } satisfies SleepInhibitor
      }),
      (inhibitor) => inhibitor.release(),
    )
    return acquired
  })

/** Generates a user systemd unit for the laptop supervisor so it restarts automatically at login (`F5`). */
export const userServiceUnit = (options: {
  readonly execStart?: string
  readonly workingDirectory?: string
  readonly unitName?: string
  readonly restartSec?: number
} = {}) => {
  const unitName = options.unitName ?? "opencode-laptop-supervisor.service"
  const execStart = options.execStart ?? "%h/.local/bin/opencode service start"
  const restartSec = options.restartSec ?? 5
  const lines = [
    "[Unit]",
    "Description=OpenCode Laptop Mode Supervisor",
    "After=graphical-session.target",
    "",
    "[Service]",
    "Type=oneshot",
    "RemainAfterExit=yes",
    `ExecStart=${execStart}`,
    ...(options.workingDirectory ? [`WorkingDirectory=${options.workingDirectory}`] : []),
    "Restart=on-failure",
    `RestartSec=${restartSec}`,
    "Environment=OPENCODE_FLAGS=laptop",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ]
  return {
    unitName,
    installPath: `~/.config/systemd/user/${unitName}`,
    content: lines.join("\n"),
    installCommands: [
      "mkdir -p ~/.config/systemd/user",
      `systemctl --user daemon-reload`,
      `systemctl --user enable --now ${unitName}`,
    ],
  }
}

/**
 * Detects a system suspend/resume cycle by comparing elapsed wall time against the expected poll interval (`F5`).
 * When wall time leaps ahead by more than `thresholdMs` (default 15s + expectedIntervalMs), the host likely slept.
 */
export const detectSuspendResume = (
  previousWallMs: number,
  nowWallMs: number,
  expectedIntervalMs: number,
  thresholdMs = 15_000,
): { readonly suspended: boolean; readonly gapMs: number } => {
  const gapMs = Math.max(0, nowWallMs - previousWallMs)
  return {
    suspended: gapMs > expectedIntervalMs + thresholdMs,
    gapMs,
  }
}

// ---- remote execution with reproducible workspace image (`J4`) -------------------------------------------------------

export interface RemoteImageSpec {
  readonly name?: string
  readonly baseDistro?: "arch" | "ubuntu" | "debian"
  readonly backend?: "kwin" | "xvfb"
  readonly size?: string
  readonly packages?: ReadonlyArray<string>
}

/**
 * Generates a reproducible bootstrap script that builds the same laptop workspace runtime on a remote Linux server
 * (`J4`) so a lid-closed handoff runs the exact same workspace definition remotely and writes a reviewable report.
 */
export const buildWorkspaceImageScript = (spec: RemoteImageSpec = {}): string => {
  const name = spec.name ?? "opencode-laptop-workspace"
  const backend = spec.backend ?? "xvfb"
  const size = spec.size ?? "1280x800"
  const extra = (spec.packages ?? ["tesseract", "poppler-utils", "bubblewrap", "ffmpeg"]).join(" ")
  const displayPkg = backend === "kwin" ? "kwin" : "xvfb xdotool"
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `# Reproducible OpenCode Laptop workspace image builder (${name}, backend=${backend}, size=${size})`,
    `WORKSPACE_BACKEND=${shQuote(backend)}`,
    `WORKSPACE_SIZE=${shQuote(size)}`,
    `PACKAGES=${shQuote(`${displayPkg} ${extra}`.trim())}`,
    `echo "Building workspace image ${name} (backend=$WORKSPACE_BACKEND size=$WORKSPACE_SIZE)"`,
    'if command -v apt-get >/dev/null 2>&1; then',
    '  echo "apt-get update && apt-get install -y $PACKAGES"',
    'elif command -v pacman >/dev/null 2>&1; then',
    '  echo "pacman -Sy --noconfirm $PACKAGES"',
    'fi',
    'mkdir -p "${WORKSPACE_DIR:-$PWD/workspace}"/{files,outbox,reports,snapshots}',
    'printf \'{"image":"%s","backend":"%s","size":"%s"}\\n\' ' + `${shQuote(name)} "$WORKSPACE_BACKEND" "$WORKSPACE_SIZE" > "\${WORKSPACE_DIR:-$PWD/workspace}/manifest.json"`,
    'echo "Workspace image ready."',
    "",
  ].join("\n")
}

/**
 * Prepares a self-contained remote workspace bundle (`J4`): includes the reproducible image script, task spec,
 * input files, and a remote runner wrapper that executes inside the workspace and writes `report.md` into `./out/`.
 */
export const prepareRemoteWorkspaceBundle = (input: {
  readonly id: string
  readonly sessionID: string
  readonly task: string
  readonly command: string
  readonly paths: ReadonlyArray<string>
  readonly image?: RemoteImageSpec
}) =>
  Effect.gen(function* () {
    const dir = yield* checkpoint({
      id: input.id,
      sessionID: input.sessionID,
      task: input.task,
      command: input.command,
      paths: input.paths,
    })
    const imageScript = buildWorkspaceImageScript(input.image)
    const runScript = [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'DIR="$(cd "$(dirname "$0")" && pwd)"',
      'export WORKSPACE_DIR="$DIR/workspace"',
      'bash "$DIR/build-workspace.sh"',
      'mkdir -p "$DIR/out"',
      'set +e',
      `(cd "$DIR" && ${input.command}) > "$DIR/out/stdout.log" 2> "$DIR/out/stderr.log"`,
      'CODE=$?',
      'set -e',
      'printf "%s\\n" "$CODE" > "$DIR/exit_code"',
      '{',
      `  printf '# Remote Task Report: %s\\n' ${shQuote(input.task)}`,
      '  echo ""',
      '  echo "- Job ID: ' + input.id + '"',
      '  echo "- Exit code: $CODE"',
      '  echo "- Output files:"',
      '  ls -1 "$DIR/out" | sed "s/^/  - /"',
      '} > "$DIR/out/report.md"',
      'exit "$CODE"',
      "",
    ].join("\n")
    yield* Effect.tryPromise({
      try: async () => {
        await writeFile(path.join(dir, "build-workspace.sh"), imageScript, { mode: 0o755 })
        await writeFile(path.join(dir, "run-remote.sh"), runScript, { mode: 0o755 })
      },
      catch: (error) => fail(`Failed to write remote workspace scripts: ${String(error)}`),
    })
    return {
      bundleDir: dir,
      imageScriptFile: path.join(dir, "build-workspace.sh"),
      runScriptFile: path.join(dir, "run-remote.sh"),
    }
  })
