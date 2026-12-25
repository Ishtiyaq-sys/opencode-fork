// Cache hit ratio per step from your own sessions (B-19): is a step after a batch of parallel tool calls re-reading the
// conversation at full price? Read-only.   bun scripts/cache-report.ts [--db <file>] [--days 14] [--batch 3]
import { Database } from "bun:sqlite"
import os from "os"
import path from "path"
import { CacheReport } from "../packages/core/src/cache-report.ts"

const arg = (name: string, fallback: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1]! : fallback)
const dbFile = arg("--db", path.join(os.homedir(), ".local/share/opencode/opencode-local.db"))
const days = Number(arg("--days", "14"))
const batch = Number(arg("--batch", "3"))
if (!(await Bun.file(dbFile).exists()) || Bun.file(dbFile).size === 0) {
  console.error(`no database at ${dbFile}; pass --db <file>`)
  process.exit(1)
}

const db = new Database(dbFile, { readonly: true })
const rows = db
  .query("select session_id, data from session_message where type = 'assistant' and time_created > ? order by session_id, seq")
  .all(Date.now() - days * 86_400_000) as Array<{ session_id: string; data: string }>
const steps = rows.flatMap((row) => {
  const message = JSON.parse(row.data) as { tokens?: { input?: number; cache?: { read?: number; write?: number } }; content?: Array<{ type: string }> }
  if (!message.tokens) return []
  return [
    {
      session: row.session_id,
      tokens: { input: message.tokens.input ?? 0, cache: { read: message.tokens.cache?.read ?? 0, write: message.tokens.cache?.write ?? 0 } },
      tools: (message.content ?? []).filter((part) => part.type === "tool").length,
    },
  ]
})

const result = CacheReport.report(steps, { batch })
const pct = (group: CacheReport.Group) => (group.ratio === undefined ? "n/a (no tokens recorded)" : `${(group.ratio * 100).toFixed(1)}%`)
console.log(`${steps.length} assistant steps in the last ${days} day(s)`)
console.log(`  all steps after the first      ${pct(result.all)}  (${result.all.steps} steps)`)
console.log(`  after a message with < ${batch} calls  ${pct(result.afterSingle)}  (${result.afterSingle.steps} steps)`)
console.log(`  after a message with >= ${batch} calls ${pct(result.afterBatch)}  (${result.afterBatch.steps} steps)`)
console.log(
  result.suspect
    ? "Steps after a batch of parallel calls hit the cache clearly less often. Add a second tail breakpoint (see B-19)."
    : "No clear gap, or too few steps to say. Providers that report no cache tokens show as n/a.",
)
