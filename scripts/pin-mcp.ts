// Pins enabled npx and uvx MCP servers in ~/.config/opencode/opencode.json to the version the registry serves today.
// Run: bun scripts/pin-mcp.ts [--dry]. The file is backed up first; only `command` arrays of enabled servers change.
import os from "os"
import path from "path"

const file = path.join(os.homedir(), ".config/opencode/opencode.json")
const dry = process.argv.includes("--dry")
const config = await Bun.file(file).json()
const mcp: Record<string, { enabled?: boolean; command?: string[] }> = config.mcp ?? {}

const npmVersion = async (pkg: string) =>
  ((await (await fetch(`https://registry.npmjs.org/${pkg.replace("/", "%2f")}/latest`)).json()) as { version: string }).version
const pypiVersion = async (pkg: string) =>
  ((await (await fetch(`https://pypi.org/pypi/${pkg}/json`)).json()) as { info: { version: string } }).info.version

const changes: string[] = []
for (const [name, server] of Object.entries(mcp)) {
  const command = server.command
  if (server.enabled === false || !command) continue
  const launcher = command[0].split("/").pop()
  // The package is the first argument that is not a flag. uvx flags with values (--with x) are not used by the enabled servers.
  const index = command.findIndex((arg, i) => i > 0 && !arg.startsWith("-"))
  if (index < 0) continue
  const spec = command[index]
  if (launcher === "npx") {
    const at = spec.lastIndexOf("@")
    const pkg = at > 0 ? spec.slice(0, at) : spec
    const version = at > 0 ? spec.slice(at + 1) : ""
    if (version && version !== "latest") continue
    command[index] = `${pkg}@${await npmVersion(pkg)}`
  } else if (launcher === "uvx") {
    if (/==|@/.test(spec)) continue
    command[index] = `${spec}@${await pypiVersion(spec)}`
  } else continue
  changes.push(`${name}: ${spec} -> ${command[index]}`)
}

if (changes.length === 0) {
  console.log("nothing to pin")
  process.exit(0)
}
console.log(changes.join("\n"))
if (dry) {
  console.log("(dry run, nothing written)")
  process.exit(0)
}
const backup = `${file}.before-pin-${new Date().toISOString().slice(0, 10)}`
await Bun.write(backup, Bun.file(file))
await Bun.write(file, JSON.stringify(config, null, 2) + "\n")
console.log(`written; backup at ${backup}`)
