// Read-only health check for the harness setup. Changes nothing. Run: bun scripts/harness-doctor.ts [projectDir]
import { existsSync, readdirSync, statSync } from "fs"
import os from "os"
import path from "path"

type Level = "pass" | "warn" | "fail"
const rows: Array<[Level, string]> = []
const report = (level: Level, text: string) => rows.push([level, text])

const project = path.resolve(process.argv[2] ?? process.cwd())
const config = path.join(os.homedir(), ".config/opencode/opencode.json")

// Tool versions, newest requirement first. Optional tools only warn.
const tools: Array<[string, string[], boolean]> = [
  ["bun", ["bun", "--version"], true],
  ["git", ["git", "--version"], true],
  ["gh", ["gh", "--version"], true],
  ["ffprobe", ["ffprobe", "-version"], false],
  ["pdftotext", ["pdftotext", "-v"], false],
  ["tesseract", ["tesseract", "--version"], false],
]
for (const [name, cmd, required] of tools) {
  const ok = Bun.which(cmd[0]) !== null
  report(ok ? "pass" : required ? "fail" : "warn", `${name} ${ok ? "found" : "missing"}`)
}

// MCP servers: enabled ones that launch unpinned code, and how many are enabled at all.
if (existsSync(config)) {
  const mcp: Record<string, { enabled?: boolean; command?: string[]; url?: string }> =
    (await Bun.file(config).json()).mcp ?? {}
  const enabled = Object.entries(mcp).filter(([, server]) => server.enabled !== false)
  report("pass", `${enabled.length} of ${Object.keys(mcp).length} MCP servers enabled`)
  for (const [name, server] of enabled) {
    const command = server.command ?? []
    const launcher = command[0]?.split("/").pop()
    // A package launcher without a version after the package name runs whatever the registry serves next.
    const spec = launcher === "npx" ? command.find((arg) => !arg.startsWith("-") && arg !== "npx") : undefined
    const unpinnedNpx = spec !== undefined && !/.@[^@]+$/.test(spec)
    const unpinnedUvx = launcher === "uvx" && !command.some((arg) => /==|@/.test(arg))
    if (spec?.endsWith("@latest") || unpinnedNpx || unpinnedUvx) report("warn", `MCP ${name} launches unpinned code: ${command.join(" ")}`)
  }
} else report("warn", `no ${config}`)

// Skills: folders with no SKILL.md never load, and duplicates across project and user dirs shadow each other.
const skillRoots = [path.join(project, ".opencode/skills"), path.join(os.homedir(), ".config/opencode/skills")]
const seen = new Map<string, string>()
for (const root of skillRoots) {
  if (!existsSync(root)) continue
  const folders = readdirSync(root).filter((entry) => !entry.startsWith(".") && statSync(path.join(root, entry)).isDirectory())
  const empty = folders.filter((entry) => !existsSync(path.join(root, entry, "SKILL.md")))
  if (empty.length > 0) report("warn", `${root}: ${empty.length} of ${folders.length} folders have no SKILL.md`)
  for (const entry of folders.filter((entry) => !empty.includes(entry))) {
    if (seen.has(entry)) report("warn", `skill ${entry} exists in ${seen.get(entry)} and ${root}`)
    seen.set(entry, root)
  }
}

// Harness home: supervisor files present, kill switch absent.
const home = path.join(os.homedir(), ".opencode-harness")
if (existsSync(home)) {
  report("pass", "harness home present")
  if (existsSync(path.join(home, "KILL"))) report("warn", "KILL file present: the supervisor is stopped")
} else report("warn", "no ~/.opencode-harness")

// Database and write-ahead log size.
for (const file of [path.join(project, "opencode-local.db"), path.join(os.homedir(), ".local/share/opencode/opencode.db")]) {
  const wal = `${file}-wal`
  if (existsSync(wal) && statSync(wal).size > 256 * 1024 * 1024)
    report("warn", `${wal} is ${Math.round(statSync(wal).size / 1024 / 1024)} MiB`)
}

for (const [level, text] of rows) console.log(`${level.toUpperCase().padEnd(4)}  ${text}`)
process.exitCode = rows.some(([level]) => level === "fail") ? 1 : 0
