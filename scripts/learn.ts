// Learn mode's memory and drills, all local. Run: bun scripts/learn.ts <command>
//   add "<front>" "<back>" [tag]   add a quiz card (the post-change quiz adds its questions here)
//   due                            list cards due now, oldest first
//   grade <id> <0-5>               record a review; 0 blackout, 3 correct with effort, 5 perfect
//   stats                          cards, due now, average ease
//   map [author-email] [--since "6 months ago"]   which areas you write by hand and which you only delegated
//   drill <dir> "<test command>" [seed]           plant a bug in a scratch copy that the tests catch, print where to look
// Data lives in $LEARN_DB or ~/.opencode-harness/learn.db.
import { Database } from "bun:sqlite"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { Learn } from "../packages/core/src/learn.ts"

const file = process.env.LEARN_DB ?? path.join(os.homedir(), ".opencode-harness/learn.db")
const [command, ...args] = process.argv.slice(2)

const open = () => {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file)
  db.run("create table if not exists card (id integer primary key, front text not null, back text not null, tag text, ease real not null, interval integer not null, reps integer not null, due integer not null)")
  db.run("create table if not exists review (id integer primary key, card integer not null, grade integer not null, at integer not null)")
  return db
}

if (command === "add") {
  const [front, back, tag] = args
  if (!front || !back) throw new Error('usage: add "<front>" "<back>" [tag]')
  const id = open().query("insert into card (front, back, tag, ease, interval, reps, due) values (?, ?, ?, ?, 0, 0, ?) returning id").get(front, back, tag ?? null, Learn.fresh.ease, Date.now()) as { id: number }
  console.log(`card ${id.id} added`)
} else if (command === "due") {
  const rows = open().query("select id, front, tag from card where due <= ? order by due").all(Date.now()) as Array<{ id: number; front: string; tag: string | null }>
  console.log(rows.length === 0 ? "nothing due" : rows.map((row) => `${row.id}  ${row.front}${row.tag ? `  [${row.tag}]` : ""}`).join("\n"))
} else if (command === "grade") {
  const db = open()
  const card = db.query("select * from card where id = ?").get(Number(args[0])) as { ease: number; interval: number; reps: number; back: string } | null
  if (!card) throw new Error(`no card ${args[0]}`)
  const next = Learn.review(card, Number(args[1]))
  db.query("update card set ease = ?, interval = ?, reps = ?, due = ? where id = ?").run(next.ease, next.interval, next.reps, Learn.dueAt(Date.now(), next), Number(args[0]))
  db.query("insert into review (card, grade, at) values (?, ?, ?)").run(Number(args[0]), Number(args[1]), Date.now())
  console.log(`answer: ${card.back}\nnext review in ${next.interval} day(s)`)
} else if (command === "stats") {
  const row = open().query("select count(*) as total, sum(due <= ?) as due, avg(ease) as ease from card").get(Date.now()) as { total: number; due: number | null; ease: number | null }
  console.log(`${row.total} card(s), ${row.due ?? 0} due, average ease ${(row.ease ?? Learn.fresh.ease).toFixed(2)}`)
} else if (command === "map") {
  const since = args.includes("--since") ? args[args.indexOf("--since") + 1] : "6 months ago"
  const author = args.find((arg) => arg.includes("@")) ?? Bun.spawnSync(["git", "config", "user.email"]).stdout.toString().trim()
  const log = Bun.spawnSync(["git", "log", `--since=${since}`, "--numstat", "--format=%x01%ae|%B%x02"]).stdout.toString()
  const areas = Learn.skillMap(Learn.parseLog(log), author)
  console.log(`${author}, since ${since}\narea                           by hand  delegated`)
  for (const area of areas) console.log(`${area.area.padEnd(30)} ${String(area.byHand).padStart(7)}  ${String(area.delegated).padStart(9)}${area.byHand === 0 ? "   only ever delegated" : ""}`)
} else if (command === "drill") {
  const [dir, test, seed = "1"] = args
  if (!dir || !test) throw new Error('usage: drill <dir> "<test command>" [seed]')
  const scratch = mkdtempSync(path.join(os.tmpdir(), "drill-"))
  cpSync(dir, scratch, { recursive: true, filter: (source) => !/(^|\/)(node_modules|\.git)(\/|$)/.test(source) })
  const sources = (function walk(directory: string): string[] {
    return readdirSync(directory).flatMap((entry) => {
      const full = path.join(directory, entry)
      if (statSync(full).isDirectory()) return walk(full)
      return /\.(ts|tsx|js|mjs|py)$/.test(entry) && !/\.(test|spec)\.|(^|\/)test_/.test(full) ? [full] : []
    })
  })(scratch)
  const candidates = sources.flatMap((source) => Learn.sites(readFileSync(source, "utf8")).map((site) => ({ source, site })))
  const run = () => Bun.spawnSync(["sh", "-c", test], { cwd: scratch, stdout: "pipe", stderr: "pipe" })
  if (run().exitCode !== 0) throw new Error("the tests already fail in the copy; a drill needs a passing start")
  // Start from the seed and take the first site whose swap the tests actually catch, so the bug is findable.
  for (let step = 0; step < Math.min(candidates.length, 25); step++) {
    const pick = candidates[(Number(seed) * 7 + step) % candidates.length]
    const original = readFileSync(pick.source, "utf8")
    writeFileSync(pick.source, Learn.plant(original, pick.site))
    const result = run()
    if (result.exitCode !== 0) {
      // The answer is kept outside the copy, so reading the scratch folder does not give it away.
      const answer = `${scratch}.answer.json`
      writeFileSync(answer, JSON.stringify({ file: path.relative(scratch, pick.source), line: pick.site.line, was: pick.site.before.trim(), now: pick.site.after.trim() }, null, 1))
      console.log(`A bug is planted in ${scratch}\nRun: cd ${scratch} && ${test}\nFind and fix it. When you are done or stuck, read ${answer}\n\nFailing output (last lines):\n${(result.stdout.toString() + result.stderr.toString()).trim().split("\n").slice(-12).join("\n")}`)
      process.exit(0)
    }
    writeFileSync(pick.source, original)
  }
  throw new Error("no swap in this code is caught by these tests, so there is nothing fair to plant")
} else {
  console.error("usage: bun scripts/learn.ts <add|due|grade|stats|map|drill> ...")
  process.exit(2)
}
