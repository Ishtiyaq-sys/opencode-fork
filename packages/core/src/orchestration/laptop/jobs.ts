export * as LaptopJobs from "./jobs.js"

import { mkdirSync, readFileSync, rmSync } from "fs"
import path from "path"
import { Effect, Exit, Scope } from "effect"
import { LaptopAudit } from "./audit.js"
import { LaptopDaemon } from "./daemon.js"
import { LaptopSandbox } from "./sandbox.js"
import type { LaptopTriggers } from "./triggers.js"

const RUNNER = `
beat() { n=$((n + 1)); printf '{"taskID":"%s","sessionID":"%s","step":%d,"at":%s000,"pid":%d,"status":"%s"}' "$3" "$4" "$n" "$(date +%s)" "$$" "$5" > "$2.tmp" && mv "$2.tmp" "$2"; }
n=0; size=-1
cd "$6" || exit 1
beat "$1" "$2" "$3" "$4" running
sh -c "$5" >> "$1" 2>&1 &
child=$!
while kill -0 "$child" 2>/dev/null; do
  now=$(wc -c < "$1")
  if [ "$now" != "$size" ]; then size=$now; beat "$1" "$2" "$3" "$4" running; fi
  sleep 1
done
wait "$child"; code=$?
if [ "$code" = 0 ]; then beat "$1" "$2" "$3" "$4" completed; fi
exit "$code"
`

export interface Job {
  readonly id: string
  readonly command: string
  readonly status: () => Effect.Effect<LaptopDaemon.SupervisorStatus>
  readonly stop: (reason?: string) => Effect.Effect<void>
  readonly wait: () => Effect.Effect<LaptopDaemon.SupervisorStatus>
  readonly tail: () => string
}

export const start = (input: {
  readonly id: string
  readonly sessionID: string
  readonly command: string
  readonly dir: string
  /** Where the command runs; default `dir`. */
  readonly cwd?: string
  readonly sandbox?: ReadonlyArray<string>
  readonly silentMs?: number
  readonly maxRestarts?: number
  readonly budget?: LaptopTriggers.BudgetLimits
}): Effect.Effect<Job> =>
  Effect.gen(function* () {
    const log = path.join(input.dir, `${input.id}.log`)
    const heartbeatFile = path.join(input.dir, `${input.id}.beat.json`)
    yield* Effect.sync(() => mkdirSync(input.dir, { recursive: true, mode: 0o700 }))
    const argv = [
      ...(input.sandbox ? [...input.sandbox, "--"] : []),
      ...["sh", "-c", RUNNER, "sh", log, heartbeatFile, input.id, input.sessionID, input.command, input.cwd ?? input.dir],
    ]
    const supervisor = yield* LaptopDaemon.createSupervisor({
      heartbeatFile,
      heartbeatTimeoutMs: input.silentMs ?? 10 * 60_000,
      pollIntervalMs: 500,
      maxRestarts: input.maxRestarts ?? 0,
      ...(input.budget ? { budget: input.budget } : {}),
      spawnAgent: (attempt) =>
        Effect.gen(function* () {
          yield* Effect.sync(() => rmSync(heartbeatFile, { force: true }))
          const scope = yield* Scope.make()
          return yield* LaptopSandbox.startScoped({ unit: `opencode-${input.id}-${attempt}`, command: argv[0]!, args: argv.slice(1), cwd: input.dir }).pipe(
            Scope.provide(scope),
            Effect.map((running): LaptopDaemon.SupervisedAgent => ({
              pid: running.pid,
              isAlive: () => running.child.exitCode === null && running.child.signalCode === null,
              kill: () => Scope.close(scope, Exit.void),
            })),
            Effect.catch(() => LaptopDaemon.spawnChildAgent(argv[0]!, argv.slice(1), { cwd: input.dir })),
          )
        }),
    })
    yield* supervisor.start()
    return {
      id: input.id,
      command: input.command,
      status: supervisor.status,
      stop: supervisor.stop,
      wait: supervisor.waitForExit,
      tail: () => {
        try {
          return LaptopAudit.redactText(readFileSync(log, "utf8").slice(-4000))
        } catch {
          return ""
        }
      },
    }
  })

export const describe = (job: Job, status: LaptopDaemon.SupervisorStatus) =>
  [
    `${job.id}: ${status.state === "stopped" ? (status.stopReason === "completed" ? "finished" : `ended (${status.stopReason ?? "unknown"})`) : status.state}${status.restarts > 0 ? `, started again ${status.restarts} time(s)` : ""}`,
    `command: ${LaptopAudit.redactText(job.command).slice(0, 200)}`,
    `last output:\n${job.tail() || "(none yet)"}`,
  ].join("\n")
