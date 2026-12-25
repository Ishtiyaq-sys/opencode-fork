// How well the harness really works, read from what it stored. Read-only, no model, a few seconds.
//   bun scripts/measure.ts [days] [--db <file>] [--json]        days: how far back (default 14)
import { Database } from "bun:sqlite"
import os from "os"
import path from "path"

const args = process.argv.slice(2)
const file = args.includes("--db") ? args[args.indexOf("--db") + 1]! : path.join(os.homedir(), ".local/share/opencode/opencode-local.db")
const days = Number(args.find((arg) => /^\d+$/.test(arg)) ?? 14)
const since = Date.now() - days * 86_400_000
const db = new Database(file, { readonly: true })
const rows = <T>(sql: string) => db.query(sql).all({ $since: since }) as T[]
const one = (sql: string) => Number(Object.values(rows<Record<string, number>>(sql)[0] ?? { n: 0 })[0] ?? 0)
const share = (part: number, whole: number) => (whole === 0 ? undefined : Math.round((1000 * part) / whole) / 10)

const turns = rows<{ outcome: string | null; n: number }>("select json_extract(data, '$.outcome') outcome, count(*) n from session_message where type = 'idle' and time_created >= $since group by 1")
const turnTotal = turns.reduce((sum, row) => sum + row.n, 0)
const tools = rows<{ session: string; name: string; input: string | null; status: string; at: number }>(
  "select session_id session, json_extract(data, '$.name') name, json_extract(data, '$.state.input') input, json_extract(data, '$.state.status') status, time_created at from session_part where type = 'tool' and time_created >= $since order by session_id, time_created",
)
const last = new Map<string, string>()
const failing = new Set<string>()
const count = { repeated: 0, failed: 0, broken: 0, recovered: 0 }
for (const call of tools) {
  const same = `${call.name} ${call.input}`
  if (last.get(call.session) === same) count.repeated++
  last.set(call.session, same)
  const at = `${call.session} ${call.name}`
  if (call.status === "error") {
    count.failed++
    if (!failing.has(at)) count.broken++
    failing.add(at)
  }
  if (call.status === "completed" && failing.delete(at)) count.recovered++
}
const steps = one("select count(*) n from session_message where type = 'assistant' and time_created >= $since")
const tokens = rows<{ input: number; output: number; cached: number; written: number }>("select sum(tokens_input) input, sum(tokens_output + tokens_reasoning) output, sum(tokens_cache_read) cached, sum(tokens_cache_write) written from session_v2 where time_updated >= $since")[0]!
const read = (tokens.input ?? 0) + (tokens.cached ?? 0) + (tokens.written ?? 0)
const evidence = rows<{ passed: number; n: number }>("select passed, count(*) n from verification_evidence where time_created >= $since group by 1")
const judged = evidence.reduce((sum, row) => sum + row.n, 0)
const runs = rows<{ outcome: string | null; n: number }>("select outcome, count(*) n from orchestration_run where time_created >= $since group by 1")
const runTotal = runs.reduce((sum, row) => sum + row.n, 0)
const skills = rows<{ skill: string; n: number }>("select coalesce(json_extract(data, '$.state.input.id'), json_extract(data, '$.state.input.name')) skill, count(*) n from session_part where type = 'tool' and json_extract(data, '$.name') = 'skill' and time_created >= $since group by 1 order by n desc limit 8")
const models = rows<{ model: string; n: number }>("select json_extract(data, '$.model.id') model, count(*) n from session_message where type = 'assistant' and time_created >= $since group by 1 order by n desc limit 8")

const report = {
  days,
  sessions: one("select count(*) n from session_v2 where time_updated >= $since"),
  turns: { total: turnTotal, succeeded: share(turns.find((row) => row.outcome === "succeeded")?.n ?? 0, turnTotal), outcomes: Object.fromEntries(turns.map((row) => [row.outcome ?? "unknown", row.n])) },
  tools: { calls: tools.length, perTurn: turnTotal ? Math.round((10 * tools.length) / turnTotal) / 10 : undefined, failed: share(count.failed, tools.length), repeatedInARow: share(count.repeated, tools.length), recoveredAfterFailure: share(count.recovered, count.broken) },
  tokens: { read, output: tokens.output ?? 0, fromCache: share(tokens.cached ?? 0, read), readPerStep: steps ? Math.round(read / steps) : undefined },
  verification: { checks: judged, passed: share(evidence.find((row) => row.passed)?.n ?? 0, judged) },
  runs: { total: runTotal, outcomes: Object.fromEntries(runs.map((row) => [row.outcome ?? "open", row.n])) },
  compactions: one("select count(*) n from session_message where type = 'compaction' and time_created >= $since"),
  lessons: one("select count(*) n from memory_entry"),
  models: Object.fromEntries(models.map((row) => [row.model ?? "unknown", row.n])),
  skillsLoaded: Object.fromEntries(skills.map((row) => [row.skill ?? "unknown", row.n])),
}
db.close()

if (args.includes("--json")) console.log(JSON.stringify(report, null, 2))
else {
  const percent = (value: number | undefined) => (value === undefined ? "not measured" : `${value}%`)
  const list = (items: Record<string, number>) => Object.entries(items).map(([name, n]) => `${name} ${n}`).join(", ") || "none"
  console.log(
    [
      `Last ${days} days, ${report.sessions} sessions, ${report.turns.total} turns (${file})`,
      `Turns that ended well       ${percent(report.turns.succeeded)}   (${list(report.turns.outcomes)}); "ended well" is not "right": see verification`,
      `Verification passed         ${percent(report.verification.passed)}   of ${report.verification.checks} checks`,
      `Tool calls                  ${report.tools.calls}, ${report.tools.perTurn ?? "-"} per turn, ${percent(report.tools.failed)} failed`,
      `Same call twice in a row    ${percent(report.tools.repeatedInARow)}`,
      `Tool worked again after failing  ${percent(report.tools.recoveredAfterFailure)}`,
      `Read per model step         ${report.tokens.readPerStep ?? "-"} tokens, ${percent(report.tokens.fromCache)} from the cache`,
      `Runs with workers           ${report.runs.total} (${list(report.runs.outcomes)})`,
      `Compactions ${report.compactions}, lessons kept ${report.lessons}`,
      `Models (steps)              ${list(report.models)}`,
      `Skills loaded               ${list(report.skillsLoaded)}`,
      `Not in the database: knowledge kept (scripts/retention.ts), skill choice (scripts/skill-choice.ts), whole tasks (scripts/acceptance-workloads.ts).`,
    ].join("\n"),
  )
}
