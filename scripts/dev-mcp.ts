// Adds the developer MCP servers (Sentry, Linear, database, Figma) to the opencode config, all disabled.
// Run: bun scripts/dev-mcp.ts [--config <file>] [--yes]
// Without --yes it only lists what it would add. The file is backed up first; an entry that already exists is left alone.
// Then enable one by hand ("enabled": true), and for the database and Figma set DATABASE_URL / FIGMA_API_KEY.
import { copyFileSync } from "fs"
import os from "os"
import path from "path"
import { DevMcp } from "../packages/core/src/dev-mcp.ts"

const has = (name: string) => process.argv.includes(name)
const file = has("--config") ? process.argv[process.argv.indexOf("--config") + 1] : path.join(os.homedir(), ".config/opencode/opencode.json")
const config = await Bun.file(file).json()
const add = DevMcp.missing(config.mcp)
console.log(add.length === 0 ? "nothing to add: all four are already configured" : add.map(([name, server]) => `+ ${name} (${server.type}, disabled)`).join("\n"))
if (!has("--yes") || add.length === 0) {
  if (add.length > 0) console.log("Nothing changed. Run again with --yes to add them.")
  process.exit(0)
}
copyFileSync(file, `${file}.before-dev-mcp`)
await Bun.write(file, `${JSON.stringify({ ...config, mcp: { ...config.mcp, ...Object.fromEntries(add) } }, null, 2)}\n`)
console.log(`Added. Backup: ${file}.before-dev-mcp`)
