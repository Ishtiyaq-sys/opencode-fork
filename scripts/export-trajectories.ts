// Export sessions as chat-format JSONL, one session per line: { session, model, messages }.
// Run: bun scripts/export-trajectories.ts [--db <database>] [--out <file>] [--session <id>] [--limit <n>] [--min-messages <n>]
// Reads the database read-only. Credential shapes are masked, but the text is still yours: read the file before sharing it.
import { Database } from "bun:sqlite"
import { existsSync, statSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { Trajectory } from "../packages/core/src/trajectory.ts"

const has = (name: string) => process.argv.includes(name)
const arg = (name: string) => (has(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
// A dev or source run keeps its data in opencode-local.db; opencode.db is the installed channel's and may be empty.
const data = path.join(os.homedir(), ".local/share/opencode")
const found = ["opencode.db", "opencode-local.db"].map((name) => path.join(data, name)).find((file) => existsSync(file) && statSync(file).size > 0)
const db = new Database(arg("--db") ?? found ?? path.join(data, "opencode.db"), { readonly: true })
const limit = has("--limit") ? Number(arg("--limit")) : 1000
const minimum = has("--min-messages") ? Number(arg("--min-messages")) : 2

const ids = has("--session")
  ? [arg("--session")]
  : (db.query("select id from session_v2 order by time_created desc limit ?").all(limit) as Array<{ id: string }>).map((row) => row.id)

const records = ids.flatMap((id) => {
  const rows = (db.query("select type, data from session_message where session_id = ? and type in ('user','assistant') order by seq").all(id) as Array<{ type: string; data: string }>).map(
    (row) => ({ type: row.type, data: JSON.parse(row.data) as unknown }),
  )
  const messages = Trajectory.convert(rows)
  if (messages.length < minimum) return []
  const model = rows.findLast((row) => row.type === "assistant")?.data as { model?: { id?: string } } | undefined
  return [JSON.stringify({ session: id, model: model?.model?.id ?? null, messages })]
})

const out = arg("--out")
if (!out) console.log(records.join("\n"))
else {
  writeFileSync(out, records.map((line) => `${line}\n`).join(""))
  console.log(`${records.length} session(s) written to ${out}`)
}
