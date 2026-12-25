import { existsSync } from "node:fs"
import path from "node:path"

/**
 * Every place a missing package can appear for this importer: beside it, and in each folder up to the nearest
 * package.json, which is where a package manager installs. Watching only that last one misses a package put beside the
 * plugin whenever some folder above, such as the home folder, has a package.json.
 */
export function missingPackageTargets(specifier: string, importer: string): string[] {
  if (specifier.startsWith("#")) return []
  const parts = specifier.split("/")
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!
  const start = path.dirname(importer)
  const targets: string[] = []
  for (let directory = start; ; directory = path.dirname(directory)) {
    targets.push(path.join(directory, "node_modules", name))
    if (existsSync(path.join(directory, "package.json"))) return targets
    if (path.dirname(directory) === directory) return targets.slice(0, 1)
  }
}
