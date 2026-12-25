// One tick of the extension scout (Part K.4): find new skills, MCP servers and plugins, vet them by reading their own words,
// and record the result in a ledger. It installs nothing and approves nothing; vetted candidates are listed for
// `bun scripts/harness-admit.ts <kind> <name> --scan <path>`.
//   bun scripts/ext-scout.ts --candidates <file-or-url> [--ledger <file>] [--known a,b,c] [--dry]
// `--candidates` is a JSON array of {kind, name, source, version, description, hosts?}. A registry that is down or returns
// nothing new ends the tick quietly (E5); only candidates with a new fingerprint are vetted.
import { rename } from "fs/promises"
import os from "os"
import path from "path"
import { ExtensionLedger } from "../packages/core/src/extension-ledger.ts"

const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const source = arg("--candidates")
if (!source) {
  console.error("usage: bun scripts/ext-scout.ts --candidates <file-or-url> [--ledger <file>] [--known a,b] [--dry]")
  process.exit(2)
}
const ledgerFile = arg("--ledger") ?? path.join(os.homedir(), ".opencode-harness/scout-ledger.json")

const raw = await (/^https?:\/\//.test(source) ? fetch(source, { signal: AbortSignal.timeout(15_000) }).then((response) => (response.ok ? response.json() : undefined)) : Bun.file(source).json()).catch(() => undefined)
if (!Array.isArray(raw)) {
  // An outage or a bad file is a quiet retry on the next tick, not a failure.
  console.log("no candidate list available; nothing to do.")
  process.exit(0)
}
const candidates = raw.filter(
  (item): item is ExtensionLedger.Candidate =>
    typeof item?.name === "string" && typeof item.source === "string" && typeof item.version === "string" && typeof item.description === "string" && ["mcp", "skill", "plugin"].includes(item.kind),
)

const ledger = ((await Bun.file(ledgerFile).json().catch(() => undefined)) ?? {}) as ExtensionLedger.Ledger
const fresh = ExtensionLedger.fresh(ledger, candidates)
if (fresh.length === 0) {
  console.log(`${candidates.length} candidate(s), none new; nothing to do.`)
  process.exit(0)
}

const known = (arg("--known") ?? "").split(",").filter(Boolean)
const entries = fresh.map((candidate) => ExtensionLedger.vet(candidate, { known, knownHosts: candidate.hosts, now: Date.now() }))
console.log(`${fresh.length} new candidate(s):`)
entries.forEach((entry) => console.log(`  ${entry.status.padEnd(8)} ${entry.id}${entry.reasons.length ? `  (${entry.reasons.join("; ")})` : ""}`))
if (entries.some((entry) => entry.status === "vetted")) console.log("Vetted candidates are not approved. Review each with: bun scripts/harness-admit.ts <kind> <name> --scan <path>")
if (process.argv.includes("--dry")) process.exit(0)

const next = entries.reduce((all, entry) => ExtensionLedger.record(all, entry), ledger)
await Bun.write(`${ledgerFile}.tmp`, JSON.stringify(next, null, 1))
await rename(`${ledgerFile}.tmp`, ledgerFile)
