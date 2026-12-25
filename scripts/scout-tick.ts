// One tick of the failure scout (CH-93), run by an `every` shell automation or cron:
//   bun scripts/scout-tick.ts [--state <file>] [--db <file>] [--dry]
// It reads the lessons the harness recorded from failed runs (orchestration_lesson) and failed runs themselves, groups the
// ones that repeat, and wakes the read-only `explore` agent once per new group to find the root cause and propose a fix. It
// never changes anything itself. Seen groups and the last run time are kept in the state file, so a group is raised once.
import { Database } from "bun:sqlite"
import { rename } from "fs/promises"
import os from "os"
import path from "path"
import { ScoutTick } from "../packages/core/src/orchestration/evolution/scout-tick.ts"

const arg = (name: string) => process.argv[process.argv.indexOf(name) + 1]
const dry = process.argv.includes("--dry")
const stateFile = process.argv.includes("--state") ? arg("--state") : path.join(os.homedir(), ".opencode-harness/scout-state.json")
const data = path.join(os.homedir(), ".local/share/opencode")
const dbFile = process.argv.includes("--db") ? arg("--db") : [path.join(data, "opencode-local.db"), path.join(data, "opencode.db")].find((file) => Bun.file(file).size > 0)
if (!dbFile) {
  console.error("no opencode database found; pass --db <file>")
  process.exit(1)
}

const db = new Database(dbFile, { readonly: true })
const since = Date.now() - 7 * 86_400_000
const rows = (sql: string) => {
  try {
    return db.query(sql).all(since) as Array<{ text: string; at: number }>
  } catch {
    // A database from before the orchestration tables has nothing to scout.
    return []
  }
}
const pains = [
  ...rows("select text, time_created as at from orchestration_lesson where time_created > ?"),
  ...rows("select (outcome || ': ' || coalesce(reason, '')) as text, time_created as at from orchestration_run where outcome = 'failed' and reason <> 'completed' and time_created > ?"),
]

const previous = (await Bun.file(stateFile).json().catch(() => undefined)) as ScoutTick.Input["state"]
const result = ScoutTick.tick({ state: previous, now: Date.now(), args: { pains, subagent: "explore" } })
console.log(`${pains.length} failure record(s) in the last 7 days; ${result.send ? "new repeated failures found" : "nothing new"}.`)
if (result.send) console.log(result.send.prompt)
if (dry) process.exit(0)

await Bun.write(`${stateFile}.tmp`, JSON.stringify(result.state))
await rename(`${stateFile}.tmp`, stateFile)
// Read-only agent: the prompt asks for a root cause and a proposal, and `explore` cannot edit.
if (result.send) Bun.spawn(["opencode", "run", "--agent", "explore", result.send.prompt], { stdio: ["ignore", "ignore", "ignore"] }).unref()
