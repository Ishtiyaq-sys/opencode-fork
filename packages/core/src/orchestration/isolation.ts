export * as OrchestrationIsolation from "./isolation.js"

import { chmodSync, mkdirSync, writeFileSync } from "fs"
import path from "path"

/**
 * Where a worker runs, chosen by how much damage its write scope allows (`S8`, `I10`): in the caller's tree, in its own git
 * worktree that is merged back only when it passes, or in a container with only that worktree mounted.
 */
export type Tier = "in-place" | "worktree" | "container"

/** `high` when the scope is missing or starts at the repository root; `medium` when it is broad; otherwise `low`. */
export const risk = (scope: ReadonlyArray<string>) => {
  const directories = new Set(scope.map((glob) => glob.split("/").slice(0, -1).join("/")))
  if (scope.length === 0 || scope.some((glob) => glob.startsWith("*") || glob.startsWith("/") || !glob.includes("/"))) return "high" as const
  return scope.some((glob) => glob.includes("**")) || directories.size > 3 ? ("medium" as const) : ("low" as const)
}

export const tier = (input: { readonly scope: ReadonlyArray<string>; readonly isolateWorkers: boolean; readonly container: boolean }): Tier => {
  const level = risk(input.scope)
  if (level === "high") return input.container ? "container" : "worktree"
  if (level === "medium" || input.isolateWorkers) return "worktree"
  return "in-place"
}

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

/**
 * A wrapper named like `shell` that runs it inside a container with the workspace mounted at the same path and no other
 * host folder. The shell tool still passes `-c <command>`, so permission checks see the real command. The working
 * directory is the caller's, and no host environment variable is passed through.
 */
export const containerWrapper = (input: {
  readonly dir: string
  readonly shell: string
  readonly runtime: string
  readonly workspace: string
  readonly image: string
}) => {
  mkdirSync(input.dir, { recursive: true, mode: 0o700 })
  const file = path.join(input.dir, path.basename(input.shell))
  const head = [input.runtime, "run", "--rm", "-i", "-v", `${input.workspace}:${input.workspace}`].map(quote).join(" ")
  writeFileSync(file, `#!/bin/sh\nexec ${head} -w "$(pwd)" ${quote(input.image)} /bin/sh "$@"\n`)
  chmodSync(file, 0o700)
  return file
}
