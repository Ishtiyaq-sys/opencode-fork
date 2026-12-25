export * as OrchestrationBeside from "./beside.js"

import { existsSync } from "fs"
import path from "path"
import { Effect } from "effect"
import type { AppProcess } from "@opencode/util/process"
import { HarnessFirewall } from "../harness/firewall.js"
import { OrchestrationWorkspace } from "./workspace.js"

/** An agent at work in a folder. Several work in one folder at the same time, so each knows the others it met there. */
export interface Watch {
  readonly directory: string
  /** What it may write; empty for an agent without a write scope. */
  readonly scope: ReadonlyArray<string>
  point?: OrchestrationWorkspace.Checkpoint
  depth: number
  base: ReadonlyMap<string, string>
  readonly beside: Set<Watch>
  /** The files its own tool calls changed. */
  readonly own: Set<string>
}

/** Each protected file is a mount of its own, and a command line has a length limit. */
const MAX_SHIELDED = 1_000
/** The files a glob matches now, read only up to the limit: listing `packages/**` in full held the server for a second at each shell command. */
const existing = (glob: string, cwd: string) => {
  const found: string[] = []
  for (const file of new Bun.Glob(glob).scanSync({ cwd, dot: true })) if (found.push(file) >= MAX_SHIELDED) break
  return found
}

export const scopes = (watch: Watch) => [...new Set([...watch.beside].flatMap((other) => other.scope))]

/** What the others wrote and this agent did not. */
export const written = (watch: Watch) => [...new Set([...watch.beside].flatMap((other) => [...other.own]))].filter((file) => !watch.own.has(file))

/** What an agent's shell must not touch: files the others wrote, and those their scopes name. What they wrote comes first under the limit. */
const shielded = (watch: Watch) =>
  [...new Set([...written(watch), ...scopes(watch).flatMap((glob) => (/[*?[{]/.test(glob) ? existing(glob, watch.directory) : [glob]))])]
    .filter((file) => !watch.own.has(file) && !OrchestrationWorkspace.inScope(file, watch.scope))
    .map((file) => path.join(watch.directory, file))
    .filter((file) => existsSync(file))
    .slice(0, MAX_SHIELDED)

export const make = (proc: AppProcess.Interface) => {
  const watches = new Map<string, Watch>()
  return {
    get: (sessionID: string) => watches.get(sessionID),
    /** `group` keeps agents of different conversations apart; only those of one group meet. */
    join: (sessionID: string, input: Pick<Watch, "directory" | "scope" | "own" | "point">, group: (other: string) => boolean = () => true) => {
      const watch: Watch = { ...input, depth: 0, base: new Map(), beside: new Set() }
      watches.forEach((other, id) => {
        if (other.directory !== watch.directory || !group(id)) return
        ;[other, ...other.beside].forEach((item) => watch.beside.add(item))
        other.beside.add(watch)
      })
      watches.set(sessionID, watch)
      HarnessFirewall.shield(sessionID, () => shielded(watch))
    },
    leave: (sessionID: string) => {
      watches.delete(sessionID)
      HarnessFirewall.unshield(sessionID)
    },
    /** Nested and parallel calls (Code Mode's `tools.*` inside `execute`) count as one span from the first start to the last end. */
    call: (sessionID: string, phase: "before" | "after") =>
      Effect.gen(function* () {
        const watch = watches.get(sessionID)
        if (!watch) return
        if (phase === "before") {
          if (watch.depth++ > 0) return
          if (!watch.point) watch.point = yield* OrchestrationWorkspace.checkpoint(proc, watch.directory)
          watch.base = watch.point ? yield* OrchestrationWorkspace.fingerprint(proc, watch.directory, watch.point) : new Map()
          return
        }
        if (watch.depth === 0 || --watch.depth > 0 || !watch.point) return
        const now = yield* OrchestrationWorkspace.fingerprint(proc, watch.directory, watch.point)
        const theirs = scopes(watch)
        const taken = new Set(written(watch))
        OrchestrationWorkspace.listed(watch.base, now)
          .filter((file) => OrchestrationWorkspace.inScope(file, watch.scope) || (!OrchestrationWorkspace.inScope(file, theirs) && !taken.has(file)))
          .forEach((file) => watch.own.add(file))
      }),
  }
}
