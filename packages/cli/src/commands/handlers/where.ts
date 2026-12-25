import { EOL } from "os"
import { existsSync, lstatSync, renameSync, symlinkSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Global } from "@opencode/util/global"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"

export interface Place {
  readonly label: string
  /** Where it is today. */
  readonly now: string
  /** Where the one-home layout puts it; the same as `now` when it is already there. */
  readonly target: string
}

/**
 * `V1`: every folder the harness owns, and where the one-home layout puts it (everything under the data folder; the config
 * folder keeps only settings; a project's `.opencode` keeps only its own settings). Pure, so the plan is checkable.
 */
export const places = (input: { readonly data: string; readonly config: string; readonly harnessHome?: string; readonly project: string; readonly home: string }): ReadonlyArray<Place> => {
  const harness = input.harnessHome ?? path.join(input.home, ".opencode-harness")
  const state = (name: string) => ({ label: `project ${name}`, now: path.join(input.project, ".opencode", name), target: path.join(input.data, name) })
  return [
    { label: "database", now: path.join(input.data, "opencode-local.db"), target: path.join(input.data, "opencode-local.db") },
    { label: "harness home", now: harness, target: path.join(input.data, "harness") },
    { label: "versions", now: path.join(harness, "versions"), target: path.join(input.data, "versions") },
    { label: "skill pool", now: path.join(input.data, "skills", "pool"), target: path.join(input.data, "skills", "pool") },
    { label: "chain folders", now: path.join(input.data, "chains"), target: path.join(input.data, "chains") },
    { label: "settings", now: input.config, target: input.config },
    ...["cache", "checkpoints", "learning", "ledger", "memory"].map(state),
  ]
}

/**
 * Make each planned move: rename the folder to its place in the layout and leave a link at the old path, so every loader
 * and `OPENCODE_HARNESS_HOME` keep working. Deletes nothing; a target that exists, an old path that is already a link, or a
 * move across disks is skipped with the reason. Deeper folders move first, so the versions folder leaves the harness home
 * before the home itself moves.
 */
export const move = (all: ReadonlyArray<Place>) =>
  all
    .filter((place) => place.now !== place.target && existsSync(place.now))
    .toSorted((a, b) => b.now.length - a.now.length)
    .map((place) => {
      if (lstatSync(place.now).isSymbolicLink()) return `  skip  ${place.label}: ${place.now} is already a link`
      if (existsSync(place.target)) return `  skip  ${place.label}: ${place.target} already exists`
      const failed = rename(place.now, place.target)
      if (failed) return `  skip  ${place.label}: ${failed}`
      symlinkSync(place.target, place.now, "dir")
      return `  moved ${place.label}: ${place.now} -> ${place.target} (link left at the old path)`
    })

function rename(from: string, to: string) {
  try {
    renameSync(from, to)
    return undefined
  } catch (error) {
    // EXDEV (another disk) and permission errors leave the folder where it was.
    return error instanceof Error ? error.message : String(error)
  }
}

export default Runtime.handler(
  Commands.commands.where,
  Effect.fn("cli.where")(function* (input: Runtime.Input<typeof Commands.commands.where>) {
    const global = yield* Global.Service
    const all = places({
      data: global.data,
      config: global.config,
      ...(process.env.OPENCODE_HARNESS_HOME === undefined ? {} : { harnessHome: process.env.OPENCODE_HARNESS_HOME }),
      project: process.cwd(),
      home: os.homedir(),
    })
    if (input.apply && !input.yes) {
      process.stdout.write(`--apply needs --yes. Run with --plan first to see the moves.${EOL}`)
      return
    }
    if (input.apply) {
      const done = move(all)
      process.stdout.write([...(done.length > 0 ? done : ["  nothing to move"])].join(EOL) + EOL)
      return
    }
    const lines = input.plan
      ? [
          "Plan only. Nothing is moved, copied or deleted; each move waits for your go-ahead.",
          ...all
            .filter((place) => place.now !== place.target && existsSync(place.now))
            .map((place) => `  move  ${place.label}: ${place.now} -> ${place.target}`),
          ...(all.some((place) => place.now !== place.target && existsSync(place.now)) ? [] : ["  nothing to move"]),
        ]
      : all.map((place) => `${existsSync(place.now) ? "present" : "absent "}  ${place.label.padEnd(26)} ${place.now}`)
    process.stdout.write(lines.join(EOL) + EOL)
  }),
)
