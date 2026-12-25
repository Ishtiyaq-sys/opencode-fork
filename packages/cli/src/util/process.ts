import { existsSync } from "node:fs"
import path from "node:path"

const entrypoint = process.argv[1] ? path.resolve(process.argv[1]) : undefined

export function selfCommand() {
  const runtime = path.basename(process.execPath, path.extname(process.execPath)).toLowerCase()
  if (runtime !== "bun" && runtime !== "node" && runtime !== "nodejs") return [process.execPath]
  if (!entrypoint) throw new Error("Failed to resolve CLI entrypoint")
  if (runtime === "node" || runtime === "nodejs") return [process.execPath, ...nodeFlags(), entrypoint]
  // Bun reads bunfig.toml (the Solid JSX preload) from its working directory. The service must not depend on where the
  // person happened to start opencode, so a source run is pinned to the package folder that holds the bunfig.
  const home = bunfigDirectory(entrypoint)
  return home ? [process.execPath, "--cwd", home, entrypoint] : [process.execPath, entrypoint]
}

/** The nearest folder above `file` (up to three levels) that holds a bunfig.toml, or undefined for an installed build. */
export function bunfigDirectory(file: string) {
  const start = path.dirname(file)
  return [start, path.dirname(start), path.dirname(path.dirname(start))].find((dir) => existsSync(path.join(dir, "bunfig.toml")))
}

function nodeFlags() {
  return process.execArgv.flatMap((arg, index, args) => {
    if (index > 0 && args[index - 1] === "--conditions") return []
    if (arg === "--conditions") return args[index + 1] ? [arg, args[index + 1]] : []
    if (arg.startsWith("--conditions=")) return [arg]
    if (
      arg === "--experimental-ffi" ||
      arg === "--use-system-ca" ||
      arg === "--enable-source-maps" ||
      arg === "--no-addons"
    )
      return [arg]
    if (arg === "--no-warnings" || arg.startsWith("--disable-warning=")) return [arg]
    return []
  })
}
