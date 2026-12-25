export * as OrchestrationFanout from "./fanout.js"

import { Effect, Schema } from "effect"
import { ChildProcess } from "effect/process"
import type { AppProcess } from "@opencode/util/process"
import { HarnessFirewall } from "../harness/firewall.js"
import { OrchestrationKeel } from "./keel.js"
import { gitExecutable } from "../util/git-executable.js"

export class FanoutError extends Schema.TaggedError<FanoutError>()("OrchestrationFanout.FanoutError", {
  message: Schema.String,
}) {}

export interface Task {
  readonly id: string
  readonly nodeID: string
  readonly task: string
  readonly writeScope?: ReadonlyArray<string>
  readonly acceptance?: ReadonlyArray<string>
  readonly skills?: ReadonlyArray<string>
  readonly checks?: ReadonlyArray<string>
  readonly dependsOn?: ReadonlyArray<string>
}

export interface Output {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

// Commits the spine makes for dependency hand-off and shadow state carry a fixed identity, never the user's.
const IDENTITY = [
  "-c",
  "user.name=opencode-orchestration",
  "-c",
  "user.email=orchestration@opencode.local",
  "-c",
  "commit.gpgsign=false",
]

/** Runs git in a directory; a non-zero exit is data, a process failure is a FanoutError. */
export const git = (
  proc: AppProcess.Interface,
  cwd: string,
  args: ReadonlyArray<string>,
  env?: Readonly<Record<string, string>>,
): Effect.Effect<Output, FanoutError> => {
  // Item 0.6: orchestration never writes to the harness's own repository during a normal task.
  const denial = HarnessFirewall.gitDenial({ cwd, args, roots: HarnessFirewall.inventory() })
  if (denial) {
    HarnessFirewall.record(denial, { tool: "orchestration.git" })
    return Effect.fail(new FanoutError({ message: denial.message }))
  }
  return proc
    .run(
      ChildProcess.make(gitExecutable(), [...IDENTITY, ...args], {
        cwd,
        extendEnv: true,
        stdin: "ignore",
        ...(env ? { env: { ...env } } : {}),
      }),
    )
    .pipe(
      Effect.map((result) => ({
        exitCode: result.exitCode,
        stdout: result.stdout.toString("utf8"),
        stderr: result.stderr.toString("utf8"),
      })),
      Effect.mapError(
        (error) => new FanoutError({ message: `git ${args[0] ?? ""} failed to start: ${error.message}` }),
      ),
    )
}

/** Runs git and fails unless it exits 0. */
export const gitOk = (
  proc: AppProcess.Interface,
  cwd: string,
  args: ReadonlyArray<string>,
  env?: Readonly<Record<string, string>>,
) =>
  git(proc, cwd, args, env).pipe(
    Effect.flatMap((output) =>
      output.exitCode === 0
        ? Effect.succeed(output)
        : Effect.fail(
            new FanoutError({ message: `git ${args.join(" ")}: ${(output.stderr || output.stdout).trim()}` }),
          ),
    ),
  )

/** Runs the integration gate command through the shell in a directory. */
export const shell = (proc: AppProcess.Interface, cwd: string, command: string, session?: string): Effect.Effect<Output, FanoutError> => {
  // A command the harness runs for a model (a check written into a mission) passes the same Keel gate as the model's own shell call,
  // and runs under the same Keel identity: the run's session, never the shared default.
  const refused = OrchestrationKeel.refusal({ tool: "shell", input: { command }, cwd })
  if (refused) return Effect.succeed({ exitCode: 126, stdout: "", stderr: refused })
  // The text gate cannot see what a script or a test file does, so the command also runs in the sandbox of the model's own shell.
  return HarnessFirewall.confineLocalShell(Bun.which("sh") ?? "/bin/sh", session).pipe(
    Effect.flatMap((sh) => proc.run(ChildProcess.make(sh, ["-c", command], { cwd, env: OrchestrationKeel.commandEnvironment(session), extendEnv: true, stdin: "ignore" }))),
    Effect.map((result) => ({
      exitCode: result.exitCode,
      stdout: result.stdout.toString("utf8"),
      stderr: result.stderr.toString("utf8"),
    })),
    Effect.mapError((error) => new FanoutError({ message: `gate failed to start: ${error.message}` })),
  )
}

/**
 * Validates the task graph and returns it in dependency order: unique ids, known dependencies, no cycles (`H6.1.3`).
 * Ties keep the caller's order, so the same request always schedules the same way.
 */
export const order = (tasks: ReadonlyArray<Task>): ReadonlyArray<Task> | FanoutError => {
  const ids = tasks.map((task) => task.id.trim())
  if (ids.some((id) => id.length === 0)) return new FanoutError({ message: "Every fan-out task needs an id" })
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index)
  if (duplicate) return new FanoutError({ message: `Duplicate fan-out task id: ${duplicate}` })
  const unknown = tasks.flatMap((task) => (task.dependsOn ?? []).filter((dep) => !ids.includes(dep)))
  if (unknown.length > 0) return new FanoutError({ message: `Unknown dependency: ${unknown[0]}` })
  const visit = (placed: ReadonlyArray<Task>): ReadonlyArray<Task> | FanoutError => {
    if (placed.length === tasks.length) return placed
    const next = tasks.find(
      (task) => !placed.includes(task) && (task.dependsOn ?? []).every((dep) => placed.some((item) => item.id === dep)),
    )
    if (!next) return new FanoutError({ message: "Fan-out tasks depend on each other in a cycle" })
    return visit([...placed, next])
  }
  return visit([])
}

export const tail = (text: string, max = 2000) => (text.length <= max ? text : `... ${text.slice(-max)}`)
