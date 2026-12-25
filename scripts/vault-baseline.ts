// Read-only. Turns run results into a baseline: pass rate with a 95% interval per workload.
// Run: bun scripts/vault-baseline.ts <tasks-dir> <results.json>
//   tasks-dir     a vault's `tasks` folder, for example packages/core/vault-workloads/tasks
//   results.json  [{ "id": "<task id>", "passed": true, "costUSD": 0.12, "ms": 41000 }, ...], one entry per run; repeat a task
//                 for repeats. costUSD and ms are optional, but a score is not published without them (M1).
//   config        optional third argument: the harness config the runs used; its hash is printed beside the score
// Compare two baselines by their intervals: a change inside the other's interval is not evidence of a change.
import { readdirSync } from "fs"
import path from "path"
import { OrchestrationEval } from "../packages/core/src/orchestration/eval"

const [tasksDir, resultsFile, configFile] = process.argv.slice(2)
if (!tasksDir || !resultsFile) {
  console.error("usage: bun scripts/vault-baseline.ts <tasks-dir> <results.json>")
  process.exit(2)
}
const tasks = await Promise.all(
  readdirSync(tasksDir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => Bun.file(path.join(tasksDir, name)).json()),
)
const results = await Bun.file(resultsFile).json()
const report = OrchestrationEval.byWorkload(results, tasks)
const pct = (value: number) => `${(value * 100).toFixed(0)}%`
console.log("workload      runs  passed  rate   95% interval")
for (const [workload, row] of Object.entries(report).toSorted(([a], [b]) => a.localeCompare(b)))
  console.log(
    `${workload.padEnd(12)} ${String(row.total).padStart(5)} ${String(row.passed).padStart(7)} ${pct(row.rate).padStart(5)}   ${pct(row.low)} to ${pct(row.high)}`,
  )

const published = OrchestrationEval.publishable(results)
const cost = published.costPerSuccessUSD === undefined ? "n/a" : "$" + published.costPerSuccessUSD.toFixed(3)
const p95 = published.p95Ms === undefined ? "n/a" : (published.p95Ms / 1000).toFixed(1) + "s"
console.log(`\nruns ${published.runs}, passed ${published.passed}, cost per success ${cost}, P95 time ${p95}`)
if (configFile) {
  const hash = new Bun.CryptoHasher("sha256").update(await Bun.file(configFile).bytes()).digest("hex")
  console.log(`config ${configFile} sha256 ${hash}`)
}
