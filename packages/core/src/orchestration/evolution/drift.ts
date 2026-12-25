export * as EvolutionDrift from "./drift.js"

import path from "path"
import { rename } from "fs/promises"
import { Effect } from "effect"
import type { OrchestrationVault } from "../vault.js"

/**
 * `V19`: a holdout the evolve loop never sees, and a weekly look at whether the running version slid. One vault task in five,
 * chosen by a hash of its id, is held out of every tournament. The drift check scores the running slot, the factory version
 * and the last known-good version on the holdout; when the running one is clearly worse than the best of the other two,
 * applies pause until a person looks and resumes. It never rolls anything back on its own.
 */

export const HOLDOUT_EVERY = 5
/** How far (as a fraction of holdout tasks) the running version may trail before applies pause. */
export const DROP_LIMIT = 0.1
export const WEEK = 7 * 24 * 60 * 60 * 1000

export const holdout = (task: OrchestrationVault.Task) => Number(BigInt(Bun.hash(task.id)) % BigInt(HOLDOUT_EVERY)) === 0
/** The tasks a tournament may see. */
export const visible = (tasks: ReadonlyArray<OrchestrationVault.Task>) => tasks.filter((task) => !holdout(task))

export const pauseFile = (home: string) => path.join(home, "APPLY_PAUSED.json")
const lastFile = (home: string) => path.join(home, "drift.json")

export interface Report {
  readonly at: number
  readonly tasks: number
  /** Holdout pass rate per compared version (`running` for the live slot). */
  readonly scores: Readonly<Record<string, number>>
  readonly drop: number
  readonly paused: boolean
}

export interface Deps {
  readonly home: string
  readonly now: number
  readonly tasks: ReadonlyArray<OrchestrationVault.Task>
  /** The folder of a slot to judge: `running`, or a version id such as `hv_0000`. Undefined when it cannot be had. */
  readonly slot: (version: string) => Effect.Effect<string | undefined>
  /** Pass rate of one slot on the given tasks, 0 to 1. */
  readonly score: (slotDir: string, tasks: ReadonlyArray<OrchestrationVault.Task>) => Effect.Effect<number>
  /** The versions the running one is held against, such as the factory and the last known-good. */
  readonly compare: ReadonlyArray<string>
}

/** True when a week has passed since the last check, or none ran. */
export const due = (home: string, now: number) =>
  Effect.promise(() =>
    Bun.file(lastFile(home))
      .json()
      .then(
        (last: { at?: number }) => now - (last.at ?? 0) >= WEEK,
        () => true,
      ),
  )

export const check = (deps: Deps) =>
  Effect.gen(function* () {
    const tasks = deps.tasks.filter(holdout)
    const scores: Record<string, number> = {}
    for (const version of ["running", ...deps.compare]) {
      const slot = yield* deps.slot(version)
      if (slot && tasks.length > 0) scores[version] = yield* deps.score(slot, tasks)
    }
    const others = deps.compare.flatMap((version) => (scores[version] === undefined ? [] : [scores[version]]))
    const drop = scores.running === undefined || others.length === 0 ? 0 : Math.max(...others) - scores.running
    const report: Report = { at: deps.now, tasks: tasks.length, scores, drop, paused: drop > DROP_LIMIT }
    yield* Effect.promise(() => Bun.write(lastFile(deps.home), JSON.stringify(report, null, 2)))
    if (report.paused)
      yield* Effect.promise(() =>
        Bun.write(
          pauseFile(deps.home),
          JSON.stringify({ ...report, reason: `the running version trails by ${Math.round(drop * 100)} points on the holdout` }, null, 2),
        ),
      )
    return report
  })

/** Why applies are paused, or undefined when they are not. */
export const paused = (home: string) =>
  Effect.promise(() =>
    Bun.file(pauseFile(home))
      .json()
      .then(
        (file: { reason?: string }) => file.reason ?? "applies are paused",
        () => undefined,
      ),
  )

/** Lift the pause. The file is kept, renamed with the time, so the record of why stays. */
export const resume = (home: string, now: number) =>
  Effect.promise(() =>
    rename(pauseFile(home), `${pauseFile(home)}.resumed-${now}`).then(
      () => true,
      () => false,
    ),
  )
