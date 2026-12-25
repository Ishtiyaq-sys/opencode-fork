// Review and admit an MCP server, skill or plugin into the extension manifest used by the `admission` flag.
// Run: bun scripts/harness-admit.ts <mcp|skill|plugin> <name> [--scan <file-or-dir>] [--yes] [--accept-findings]
// Without --yes it only shows the change. --scan reads the extension's own text first (invisible characters, text that talks to
// the model, unlisted hosts, shell snippets, encoded blobs), shows its script hashes and token cost, and refuses --yes while
// anything blocking is found unless you also pass --accept-findings. A clean scan approves nothing by itself.
import { createHash } from "crypto"
import { readdirSync, readFileSync, statSync } from "fs"
import path from "path"
import { ExtensionManifest } from "../packages/core/src/extension-manifest"
import { ExtensionScan } from "../packages/core/src/extension-scan"

const args = process.argv.slice(2)
const [kind, name] = args
const flag = args.includes("--yes") ? "--yes" : undefined
const scanTarget = args[args.indexOf("--scan") + 1]
if ((kind !== "mcp" && kind !== "skill" && kind !== "plugin") || !name) {
  console.error("usage: bun scripts/harness-admit.ts <mcp|skill|plugin> <name> [--scan <file-or-dir>] [--yes] [--accept-findings]")
  process.exit(2)
}
const before = ExtensionManifest.current()
if (before[kind].includes(name)) {
  console.log(`${kind} ${name} is already admitted (manifest ${ExtensionManifest.hash(before).slice(0, 12)})`)
  process.exit(0)
}
const after = { ...before, [kind]: [...before[kind], name].toSorted() }
console.log(`Admission card\n  + ${kind}: ${name}\n  manifest ${ExtensionManifest.hash(before).slice(0, 12)} -> ${ExtensionManifest.hash(after).slice(0, 12)}`)
let blocked = false
if (args.includes("--scan") && scanTarget) {
  const files = (function walk(target: string): string[] {
    if (!statSync(target).isDirectory()) return [target]
    return readdirSync(target).filter((entry) => !entry.startsWith(".") && entry !== "node_modules").flatMap((entry) => walk(path.join(target, entry)))
  })(scanTarget)
  const known: string[] = []
  let chars = 0
  for (const file of files) {
    const bytes = readFileSync(file)
    const text = bytes.includes(0) ? "" : bytes.toString("utf8")
    chars += text.length
    const executable = (statSync(file).mode & 0o111) !== 0 || /\.(sh|py|js|ts|mjs)$/.test(file)
    if (executable) console.log(`  script ${path.relative(scanTarget, file) || file}  sha256 ${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`)
    for (const finding of ExtensionScan.scan(text, { knownHosts: known }))
      console.log(`  ${finding.severity === "block" ? "BLOCK" : "warn "} ${path.relative(scanTarget, file) || file}: ${finding.kind}: ${finding.detail}`)
    if (ExtensionScan.blocking(ExtensionScan.scan(text, { knownHosts: known }))) blocked = true
  }
  console.log(`  cost: about ${ExtensionScan.tokens("x".repeat(chars))} tokens of text across ${files.length} file(s)`)
}
if (flag === "--yes" && blocked && !args.includes("--accept-findings")) {
  console.error("Refused: the scan found something blocking. Read it above; pass --accept-findings only if you have.")
  process.exit(3)
}
if (flag !== "--yes") {
  console.log("Nothing changed. Run again with --yes to admit it.")
  process.exit(0)
}
// A skill admitted from a folder is pinned to that folder's SKILL.md (CH-90); without --scan there is nothing to pin.
const skillFile = kind === "skill" && scanTarget && statSync(scanTarget).isDirectory() ? path.resolve(scanTarget, "SKILL.md") : undefined
const pin = skillFile ? { file: skillFile, sha256: createHash("sha256").update(readFileSync(skillFile)).digest("hex") } : undefined
ExtensionManifest.admit(kind, name, process.env.USER ?? "unknown", pin)
console.log("Admitted.")
