// The only way the PR watch may push. Run from the PR's checkout:
//   bun scripts/steward-push.ts --check "bun typecheck" [--check "bun test"] [--cwd packages/core]
// Refuses unless the tree is clean, the commits to push do not weaken the checks, and every named check passes on this exact head.
// Then it runs a plain `git push`, so the remote rejects anything that is not a fast-forward.
import path from "path"
import { DerivedChecks } from "../packages/core/src/derived-checks.ts"

const args = process.argv.slice(2)
const values = (flag: string) => args.flatMap((arg, i) => (arg === flag && args[i + 1] ? [args[i + 1]] : []))
const checks = values("--check")
const cwd = path.resolve(values("--cwd")[0] ?? ".")
const git = (...argv: string[]) => Bun.spawnSync(["git", ...argv], { cwd })
const refuse = (code: number, why: string): never => {
  console.error(`push refused: ${why}`)
  process.exit(code)
}

if (checks.length === 0) refuse(2, "name at least one --check command")
const notCheck = checks.find((command) => !DerivedChecks.isCheck(command))
if (notCheck) refuse(2, `"${notCheck}" is not a project check command`)
if (git("status", "--porcelain", "--untracked-files=no").stdout.toString().trim() !== "")
  refuse(2, "uncommitted changes: commit first so the checks run on the head that is pushed")
const upstream = git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}")
if (upstream.exitCode !== 0) refuse(2, "this branch has no upstream; the watch only pushes an existing PR branch")

const head = git("rev-parse", "HEAD").stdout.toString().trim()
const weakened = DerivedChecks.weakens(git("diff", "--unified=0", "--no-color", "@{upstream}..HEAD").stdout.toString())
if (weakened.length > 0) refuse(3, `the commits to push weaken the checks (${weakened.join("; ")}). Tell the owner instead.`)

for (const command of checks) {
  const run = Bun.spawnSync(command.split(/\s+/), { cwd, stdout: "pipe", stderr: "pipe" })
  if (run.exitCode !== 0)
    refuse(4, `"${command}" failed on ${head.slice(0, 10)}:\n${(run.stdout.toString() + run.stderr.toString()).trim().split("\n").slice(-30).join("\n")}`)
}
if (git("rev-parse", "HEAD").stdout.toString().trim() !== head) refuse(2, "HEAD moved while the checks ran")

const push = git("push")
console.log(push.stdout.toString() + push.stderr.toString())
if (push.exitCode !== 0) process.exit(5)
console.log(`pushed ${head} after: ${checks.join(", ")}`)
