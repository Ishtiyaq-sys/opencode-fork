import { realpathSync, statSync } from "fs"
import path from "path"

/**
 * The directory the person started opencode from, when a launcher moved the process out of it. `bun run --cwd <this package>`
 * starts the process inside the CLI package folder but leaves `PWD` alone, so every command that reads `process.cwd()` would
 * open the source folder instead of the project. Only that exact case is corrected: the process sits in the package folder and
 * `PWD` names a different, existing directory. In every other launch `PWD` is not trusted over `process.cwd()`.
 */
export function launchDirectory(input: {
  readonly cwd: string
  readonly pwd: string | undefined
  readonly packageDir: string
  readonly argv?: ReadonlyArray<string>
}) {
  // The background service is started from the package folder on purpose (its Bun config lives there) and never works in a
  // project directory itself: locations arrive with each request.
  if (input.argv?.slice(2).find((arg) => !arg.startsWith("-")) === "serve") return undefined
  if (!input.pwd || !path.isAbsolute(input.pwd)) return undefined
  const real = (target: string) => {
    try {
      return realpathSync(target)
    } catch {
      return undefined
    }
  }
  const cwd = real(input.cwd)
  const pwd = real(input.pwd)
  if (!cwd || !pwd || cwd === pwd || cwd !== real(input.packageDir)) return undefined
  return statSync(pwd).isDirectory() ? input.pwd : undefined
}

const directory = launchDirectory({ cwd: process.cwd(), pwd: process.env.PWD, packageDir: path.resolve(import.meta.dir, ".."), argv: process.argv })
if (directory) process.chdir(directory)
