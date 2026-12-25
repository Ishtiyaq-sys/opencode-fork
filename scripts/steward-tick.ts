// One tick of a pull-request watch, run by an `every` shell automation from the PR's checkout:
//   bun scripts/steward-tick.ts <pr> [state-file]      silent unless something changed, then wakes the steward
//   bun scripts/steward-tick.ts interval <pr>          prints the poll interval in seconds, from CI time and API quota
// The steward is its own session on the hidden `steward` agent (no merge, no raw push, no CI edits; see StewardPermissions),
// created on the first wake and reused after. Your own session is never switched to it.
import { rename } from "fs/promises"
import path from "path"
import { StewardBudget } from "../packages/core/src/steward-budget.ts"
import { Steward } from "../packages/core/src/steward.ts"

const [first, second] = process.argv.slice(2)
const gh = (...argv: string[]) => Bun.spawnSync(["gh", ...argv])

if (first === "interval") {
  const runs = JSON.parse(gh("run", "list", "--limit", "10", "--json", "startedAt,updatedAt,conclusion").stdout.toString() || "[]") as Array<{ startedAt: string; updatedAt: string; conclusion: string }>
  const spans = runs.filter((run) => run.conclusion).map((run) => Date.parse(run.updatedAt) - Date.parse(run.startedAt)).filter((ms) => ms > 0).sort((a, b) => a - b)
  const limit = JSON.parse(gh("api", "rate_limit").stdout.toString() || "{}") as { resources?: { core?: { remaining: number; limit: number } } }
  const seconds = StewardBudget.pollInterval({ ciMs: spans[Math.floor(spans.length / 2)], ...limit.resources?.core }) / 1000
  console.log(Math.max(60, Math.round(seconds)))
  process.exit(0)
}

const pr = first
const pushScript = path.join(import.meta.dir, "steward-push.ts")
if (!pr || !/^\d+$/.test(pr)) {
  console.error("usage: steward-tick.ts <pr-number> [state-file] | steward-tick.ts interval <pr-number>")
  process.exit(2)
}
const stateFile = second ?? path.join(process.env.TMPDIR ?? "/tmp", `steward-${pr}.json`)

interface State {
  seen: Steward.Seen
  budget: StewardBudget.State
  done?: boolean
  told?: string
  steward?: string
  branch?: string
}
const state: State = (await Bun.file(stateFile).json().catch(() => undefined)) ?? { seen: { comments: [] }, budget: StewardBudget.empty }
if (state.done) process.exit(0)

const view = gh("pr", "view", pr, "--json", "state,mergeable,reviewDecision,headRefOid,headRefName,statusCheckRollup,comments,author")
if (view.exitCode !== 0) {
  console.error(`gh pr view failed: ${view.stderr.toString().trim()}`)
  process.exit(1)
}
const pull = JSON.parse(view.stdout.toString()) as Steward.PullRequest & { headRefName?: string }
// Another branch checked out means a push from here would not be this PR's: stop and let the owner look.
const here = Bun.spawnSync(["git", "branch", "--show-current"]).stdout.toString().trim()
if (pull.headRefName && here && pull.headRefName !== here) {
  console.error(`branch switched: the PR is ${pull.headRefName} but ${here} is checked out; the watch is paused`)
  process.exit(1)
}
const verdict = Steward.classify(pull, state.seen)
if (verdict.kind === "unchanged") process.exit(0)

const save = async (next: State) => {
  await Bun.write(`${stateFile}.tmp`, JSON.stringify(next))
  await rename(`${stateFile}.tmp`, stateFile)
}
const seen: Steward.Seen = { hash: verdict.hash, comments: [...state.seen.comments, ...verdict.comments.map((comment) => comment.id)] }

/** Wakes the steward; the first wake creates its session and remembers the id. */
async function wake(text: string, current: State) {
  const argv = ["opencode", "run", "--agent", "steward", ...(current.steward ? ["-s", current.steward] : ["--format", "json"]), text]
  if (current.steward) {
    Bun.spawn(argv, { stdio: ["ignore", "ignore", "ignore"] }).unref()
    return current
  }
  const log = `${stateFile}.log`
  Bun.spawn(argv, { stdio: ["ignore", Bun.file(log), "ignore"] }).unref()
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const id = /"sessionID":"(ses_[A-Za-z0-9]+)"/.exec(await Bun.file(log).text().catch(() => ""))?.[1]
    if (id) return { ...current, steward: id }
    await Bun.sleep(250)
  }
  return current
}

if (!verdict.wake) {
  await save({ ...state, seen, branch: here })
  process.exit(0)
}
// A merged or closed PR ends the watch whatever the caps say.
if (verdict.kind === "merged" || verdict.kind === "closed") {
  await save({ ...(await wake(Steward.packet(Number(pr), verdict, pull, pushScript), state)), seen, done: true })
  process.exit(0)
}
const decision = StewardBudget.wake(state.budget, Date.now(), verdict.signature)
if (!decision.ok) {
  // The person is told once per reason; the budget keeps saying "notify" while the failure repeats.
  const tell = decision.notify && state.told !== decision.reason
  const next = tell ? await wake(StewardBudget.exhausted(decision.reason), state) : state
  // Not recorded as seen unless the attempts ran out: the same change is tried again once the window opens.
  await save({ ...next, seen: decision.notify ? seen : state.seen, told: tell ? decision.reason : state.told })
  process.exit(0)
}
await save({ ...(await wake(Steward.packet(Number(pr), verdict, pull, pushScript), state)), seen, budget: decision.state, branch: here })
