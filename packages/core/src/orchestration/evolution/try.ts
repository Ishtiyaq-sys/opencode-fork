export * as EvolutionTry from "./try.js"

import { mkdir, writeFile } from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { EvolutionFingerprint } from "./fingerprint.js"
import { EvolutionUpgrade } from "./upgrade.js"

/**
 * `V11`: `/try`. The upgrade pipeline with a baseline for the checks and a receipt. A check that fails on the candidate is run
 * on the stable slot too (the judge is always the stable slot's own result, never the candidate's word):
 * - the stable slot passes every time: the candidate broke it, and the check fails;
 * - the stable slot fails every time: it was already broken, so it does not count against the candidate (the receipt says so);
 * - the stable slot is mixed: the check is flaky, and the candidate gets the same number of tries to pass it once.
 */

export type Verdict = "passed" | "failed" | "flaky" | "already-broken"

export interface CheckRecord {
  readonly command: string
  readonly verdict: Verdict
  /** Exit codes, in order, of the candidate's runs and of the stable slot's baseline runs. */
  readonly candidate: ReadonlyArray<number>
  readonly baseline: ReadonlyArray<number>
}

export interface Receipt {
  readonly version: 1
  readonly at: number
  readonly goal: string
  readonly risk: "low" | "high"
  readonly checks: ReadonlyArray<CheckRecord>
  readonly outcome: EvolutionUpgrade.Outcome
}

/** The other slot: the supervisor names exactly two, `blue` and `green`, and the candidate is whichever is being worked on. */
const stableOf = (cwd: string) => path.join(path.dirname(cwd), path.basename(cwd) === "green" ? "blue" : "green")

/** Runs `request` and writes its receipt under `<home>/receipts/`; returns both. `repeats` is how many baseline runs a failing check gets (default 3). */
export const run = (deps: EvolutionUpgrade.Deps, request: EvolutionUpgrade.Request & { readonly baseline?: number }) =>
  Effect.gen(function* () {
    const records = new Map<string, { candidate: number[]; baseline: number[]; verdict: Verdict }>()
    const tries = Math.max(1, request.baseline ?? 3)
    const judged: EvolutionUpgrade.Deps["shell"] = (cwd, command) =>
      Effect.gen(function* () {
        const first = yield* deps.shell(cwd, command)
        if (!request.checks.includes(command)) return first
        const record = { candidate: [first.code], baseline: [] as number[], verdict: "passed" as Verdict }
        records.set(command, record)
        if (first.code === 0) return first
        // The stable slot decides what a failure means; stop early once it has shown both outcomes.
        const stable = stableOf(cwd)
        while (record.baseline.length < tries && !(record.baseline.includes(0) && record.baseline.some((code) => code !== 0)))
          record.baseline.push((yield* deps.shell(stable, command)).code)
        const passes = record.baseline.filter((code) => code === 0).length
        if (passes === record.baseline.length) {
          record.verdict = "failed"
          return first
        }
        if (passes === 0) {
          record.verdict = "already-broken"
          return { code: 0, output: `${command} already fails on the stable slot; not counted against the candidate` }
        }
        record.verdict = "flaky"
        for (let attempt = 0; attempt < tries; attempt++) {
          const again = yield* deps.shell(cwd, command)
          record.candidate.push(again.code)
          if (again.code === 0) return again
        }
        return first
      })
    const outcome = yield* EvolutionUpgrade.run({ ...deps, shell: judged }, request)
    const receipt: Receipt = {
      version: 1,
      at: Date.now(),
      goal: request.goal,
      risk: request.risk,
      checks: request.checks.map((command) => ({ command, ...(records.get(command) ?? { candidate: [], baseline: [], verdict: "passed" as Verdict }) })),
      outcome,
    }
    const file = path.join(deps.home, "receipts", `${new Date(receipt.at).toISOString().replace(/[:.]/g, "-")}-${EvolutionFingerprint.goalFingerprint(request.goal)}.json`)
    yield* Effect.promise(async () => {
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, JSON.stringify(receipt, null, 2))
    })
    return { outcome, receipt, file }
  })
