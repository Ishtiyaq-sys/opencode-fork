export * as EvolutionAsset from "./asset.js"

import { cp, mkdir, readFile, writeFile } from "fs/promises"
import { createHash } from "crypto"
import path from "path"
import { Effect } from "effect"
import { OrchestrationEval } from "../eval.js"

/**
 * `V14`: skills, settings and memory evolve as versions, not only code. A change is one file. Both variants run the same code
 * slot: one against the live copy of that file, one against the file changed, each in a candidate environment (`V18`) seeded from
 * the live folders, so the live files are not touched until the tournament keeps the change. A kept change is written, its
 * previous text backed up, and a version recorded that names the file and the backup, so `undo` puts it back.
 */

export interface Change {
  readonly kind: "config" | "skill" | "memory"
  /** Absolute path of the file in the live folders. */
  readonly file: string
  readonly content: string
}

export type Outcome =
  | { readonly status: "kept"; readonly version: string; readonly backup: string }
  | { readonly status: "rejected"; readonly reasons: ReadonlyArray<string> }
  | { readonly status: "refused"; readonly reasons: ReadonlyArray<string> }

export const LIMIT = 200_000

/** Settings that widen what the harness may do: a candidate never changes them, a person does. */
const GUARDED_CONFIG = ["permission", "plugins", "mcp"]

/** Why the change may not be tried at all; undefined when it may. Reads nothing from disk. */
export const refusal = (change: Change): string | undefined => {
  if (change.content.length > LIMIT) return `the file is over ${LIMIT} characters`
  if (!path.isAbsolute(change.file)) return "the file must be an absolute path"
  if (change.kind === "skill" && path.basename(change.file) !== "SKILL.md") return "a skill change must be its SKILL.md"
  if (change.kind === "config") {
    const parsed = (() => {
      try {
        return JSON.parse(change.content) as unknown
      } catch {
        return undefined
      }
    })()
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "a config change must be a JSON object"
    const touched = GUARDED_CONFIG.filter((key) => key in parsed)
    if (touched.length > 0) return `a person changes ${touched.join(", ")}, not an upgrade`
  }
  return undefined
}

/** Where the live file sits inside a candidate environment: the same path below the live root, rebased onto the scratch root. */
export const mapInto = (file: string, live: string, scratch: string) => path.join(scratch, path.relative(live, file))

/**
 * Seeds a candidate environment for one variant with just that file, at the same path below the scratch root: the live text,
 * or for the changed variant the new text. Everything else in the candidate's folders is left to its defaults: copying whole
 * config or harness folders would carry slots, caches and credentials into a trial.
 */
export const seed = async (input: { readonly live: string; readonly scratch: string; readonly file: string; readonly change?: Change }) => {
  const target = mapInto(input.file, input.live, input.scratch)
  await mkdir(path.dirname(target), { recursive: true })
  if (input.change) return writeFile(target, input.change.content)
  await cp(input.file, target).catch(() => undefined)
}

export const run = (input: {
  readonly change: Change
  readonly risk: "low" | "high"
  /** The tournament's per-task results for one variant; the same tasks and the same code for both. */
  readonly results: (variant: "live" | "changed") => Effect.Effect<ReadonlyArray<OrchestrationEval.TaskResult>>
  readonly home: string
  readonly repeats?: number
  readonly approve?: () => Effect.Effect<boolean>
  readonly record: (entry: {
    readonly kind: "skill" | "config" | "memory"
    readonly what: string
    readonly why: string
    readonly snapshot: string
    readonly scoreBefore: number
    readonly scoreAfter: number
  }) => Effect.Effect<{ readonly id: string }>
}): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const refused = refusal(input.change)
    if (refused) return { status: "refused", reasons: [refused] } satisfies Outcome
    const live = yield* Effect.promise(() => readFile(input.change.file, "utf8").catch(() => ""))
    if (live === input.change.content) return { status: "refused", reasons: ["the file already has this text"] } satisfies Outcome
    const rounds = yield* Effect.forEach(Array.from({ length: Math.max(1, input.repeats ?? 3) }), () =>
      Effect.all({ blue: input.results("live"), green: input.results("changed") }),
    )
    const decision = OrchestrationEval.decideRepeated(rounds.map((round) => round.blue), rounds.map((round) => round.green), input.risk)
    if (decision.kind === "reject") return { status: "rejected", reasons: decision.reasons } satisfies Outcome
    if (decision.kind === "approval" && !(input.approve && (yield* input.approve()))) return { status: "rejected", reasons: [...decision.reasons, "a person did not approve it"] } satisfies Outcome
    const blue = OrchestrationEval.scorecard(rounds.flatMap((round) => round.blue))
    const green = OrchestrationEval.scorecard(rounds.flatMap((round) => round.green))
    const backup = path.join(input.home, "asset-backups", `${createHash("sha256").update(live).digest("hex").slice(0, 16)}.txt`)
    yield* Effect.promise(async () => {
      await mkdir(path.dirname(backup), { recursive: true })
      await writeFile(backup, live)
      await mkdir(path.dirname(input.change.file), { recursive: true })
      await writeFile(input.change.file, input.change.content)
    })
    const entry = yield* input.record({
      kind: input.change.kind,
      what: `${input.change.kind} changed: ${input.change.file}`,
      why: "evolved: the tournament kept it",
      snapshot: JSON.stringify({ file: input.change.file, backup }),
      scoreBefore: blue.score,
      scoreAfter: green.score,
    })
    return { status: "kept", version: entry.id, backup } satisfies Outcome
  })

/** Puts a kept change back from the snapshot its version recorded; false when the snapshot or the backup cannot be read. */
export const undo = (snapshot: string) =>
  Effect.promise(async () => {
    try {
      const { file, backup } = JSON.parse(snapshot) as { file: string; backup: string }
      await writeFile(file, await readFile(backup, "utf8"))
      return true
    } catch {
      return false
    }
  })
