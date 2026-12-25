// Writes the new frozen vault tasks as <out>/tasks/*.json. Run: bun scripts/vault-seed-build.ts <out-dir>
// Then add them to the sealed vault yourself: bun ~/.opencode-harness/revive.ts seed <out-dir>   (existing tasks are never overwritten)
import { mkdirSync, writeFileSync } from "fs"
import path from "path"
import { VaultSeed } from "../packages/core/src/orchestration/vault-seed.ts"

const out = process.argv[2]
if (!out) throw new Error("usage: bun scripts/vault-seed-build.ts <out-dir>")
mkdirSync(path.join(out, "tasks"), { recursive: true })
VaultSeed.tasks.forEach((task) => writeFileSync(path.join(out, "tasks", `${task.id}.json`), `${JSON.stringify(task, null, 2)}\n`))
console.log(`${VaultSeed.tasks.length} tasks written to ${path.join(out, "tasks")}`)
