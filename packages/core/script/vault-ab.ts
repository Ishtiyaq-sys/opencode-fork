// Runs the vault twice, once per arm, and compares the arms (L8, S10, M1).
// Run: bun packages/core/script/vault-ab.ts <tasks-dir> <runner-template> --a "<ENV=v ...>" --b "<ENV=v ...>" [--repeat N] [--out dir]
//   tasks-dir        a vault's `tasks` folder, for example packages/core/vault-workloads/tasks
//   runner-template  the shell command that solves one task; it gets SLOT_DIR (this repo), WORKDIR and MISSION and may
//                    print COST=<usd>, the same contract as experimental.orchestration.evolution.runner
//   --a / --b        the environment each arm adds, for example
//                      L8:  --a "OPENCODE_FLAGS=all,-session_rollover" --b "OPENCODE_FLAGS=all"
//                      S10: --a "OPENCODE_FLAGS=all,-orchestration"   --b "OPENCODE_FLAGS=all"
//   --repeat         runs per task per arm (default 3); --out keeps each arm's results.json for vault-baseline.ts
// Each run uses a fresh workdir and a candidate environment (fresh data, config and harness folders), so it never touches
// the live server or its sessions. It calls the model through the runner, so it costs money.
import { mkdir, readdir } from "fs/promises"
import path from "path"
import { parseArgs } from "util"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EvolutionUpgrade } from "@opencode/core/orchestration/evolution/upgrade"
import { OrchestrationEval } from "@opencode/core/orchestration/eval"
import type { OrchestrationVault } from "@opencode/core/orchestration/vault"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { FSUtil } from "@opencode/util/fs-util"
import { AppProcess } from "@opencode/util/process"

const args = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: { a: { type: "string" }, b: { type: "string" }, repeat: { type: "string" }, out: { type: "string" } },
})
const [tasksDir, template] = args.positionals
if (!tasksDir || !template || !args.values.a || !args.values.b) {
  console.error('usage: bun packages/core/script/vault-ab.ts <tasks-dir> <runner-template> --a "ENV=v" --b "ENV=v" [--repeat N] [--out dir]')
  process.exit(2)
}
const repeat = Number(args.values.repeat ?? 3)
const envOf = (text: string) =>
  Object.fromEntries(text.split(/\s+/).filter(Boolean).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]))

const tasks: OrchestrationVault.Task[] = await Promise.all(
  (await readdir(tasksDir)).filter((name) => name.endsWith(".json")).map((name) => Bun.file(path.join(tasksDir, name)).json()),
)

const arms = await Effect.runPromise(
  Effect.gen(function* () {
    const proc = yield* AppProcess.Service
    const fsutil = yield* FSUtil.Service
    const run = (env: Record<string, string>) =>
      Effect.gen(function* () {
        const results = EvolutionUpgrade.resultsWith(proc, fsutil, EvolutionUpgrade.commandExecutor(template, env))
        const rounds = yield* Effect.forEach(Array.from({ length: repeat }), () => results(process.cwd(), tasks))
        return rounds.flat().map((result) => ({ id: result.id, passed: result.passed, costUSD: result.metrics.cost, ms: result.metrics.latencyMs }))
      })
    return { a: yield* run(envOf(args.values.a!)), b: yield* run(envOf(args.values.b!)) }
  }).pipe(Effect.provide(AppNodeBuilder.build(LayerNode.group([AppProcess.node, FSUtil.node]), []))),
)

const pct = (value: number) => `${(value * 100).toFixed(0)}%`
for (const [name, results] of Object.entries(arms)) {
  if (args.values.out) {
    await mkdir(args.values.out, { recursive: true })
    await Bun.write(path.join(args.values.out, `${name}.json`), JSON.stringify(results, null, 2))
  }
  const published = OrchestrationEval.publishable(results)
  const interval = OrchestrationEval.rate(published.passed, published.runs)
  console.log(
    `arm ${name} (${name === "a" ? args.values.a : args.values.b}): ${published.passed}/${published.runs} passed, ${pct(interval.rate)} (95% ${pct(interval.low)} to ${pct(interval.high)}), cost per success ${published.costPerSuccessUSD === undefined ? "n/a" : "$" + published.costPerSuccessUSD.toFixed(3)}, P95 ${published.p95Ms === undefined ? "n/a" : (published.p95Ms / 1000).toFixed(1) + "s"}`,
  )
}
console.log("Overlapping intervals mean the arms are not shown to differ.")
