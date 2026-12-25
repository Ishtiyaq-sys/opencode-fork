export * as EvolutionRealTrial from "./real-trial.js"

import { cp } from "fs/promises"
import path from "path"
import { Effect } from "effect"
import type { OrchestrationVault } from "../vault.js"
import { EvolutionUpgrade } from "./upgrade.js"

/**
 * `V12`: a trial on the person's own recent work, beside the frozen vault. Each task is a mission a past run was given, worked
 * again by both slots on a COPY of the project it ran in (never the project itself) and judged by the project's own checks. Tests
 * are protected, so editing them earns no pass. Outside effects are dry: the copy has no remotes, the slot's command is told
 * `OPENCODE_DRY_RUN=1`, and the credentials people keep in the environment are removed. The dry-run flag is a contract the slot's
 * command has to honor; removing the credentials and remotes is what makes a slot that ignores it fail instead of act.
 */

export interface PastRun {
  readonly mission: string
  readonly directory: string
}

/**
 * Variables that give a way to act outside the machine (code hosts, registries, clouds, chat, payments, databases, the ssh
 * agent); a trial's slot gets none of them. Model provider keys stay: the slot has to call a model to do the work.
 */
const OUTSIDE = /^(GH_|GITHUB_|GITLAB_|NPM_|AWS_|AZURE_|GOOGLE_APPLICATION|SSH_AUTH_SOCK$|SLACK_|DISCORD_|DATABASE_URL$|STRIPE_|TWILIO_|SENDGRID_)/

export const tasks = (runs: ReadonlyArray<PastRun>, checks: ReadonlyArray<string>, limit = 5): ReadonlyArray<OrchestrationVault.Task> =>
  // Each directory once, newest first as given: five runs in one project are one project's work, not five.
  runs
    .filter((run, index) => run.mission.trim() && runs.findIndex((other) => other.directory === run.directory) === index)
    .slice(0, limit)
    .map((run, index) => ({
      id: `real-${index + 1}`,
      domain: "real",
      workload: "code" as const,
      mission: run.mission,
      target: run.directory,
      checks: checks.map((command) => ({ type: "command" as const, run: command })),
      protect: ["**/*.test.ts", "**/test/**", "**/*.spec.ts"],
    }))
    .filter((task) => task.checks.length > 0)

/** A copy of `source` at its last commit, with every remote removed; the original is never opened for writing. */
export const copyProject = async (source: string, dest: string) => {
  const cloned = Bun.spawn(["git", "clone", "--quiet", "--local", "--no-hardlinks", source, dest], { env: process.env, stdout: "ignore", stderr: "pipe" })
  if ((await cloned.exited) !== 0) {
    // Not a git project: copy the files, leaving out what is only rebuilt.
    await cp(source, dest, { recursive: true, filter: (file) => !["node_modules", ".git"].includes(path.basename(file)) })
    return
  }
  const remotes = (await new Response(Bun.spawn(["git", "-C", dest, "remote"], { env: process.env, stdout: "pipe" }).stdout).text()).split("\n").filter(Boolean)
  await Promise.all(remotes.map((name) => Bun.spawn(["git", "-C", dest, "remote", "remove", name], { env: process.env, stdout: "ignore" }).exited))
}

/** The executor for real tasks: copies the task's project into the fresh workdir, then runs the slot's command there, dry. */
export const executor = (template: string, base: Readonly<Record<string, string | undefined>> = process.env) => {
  const clean = Object.fromEntries(Object.entries(base).filter(([key]) => !OUTSIDE.test(key)))
  const inner = EvolutionUpgrade.commandExecutor(template, { OPENCODE_DRY_RUN: "1", GIT_TERMINAL_PROMPT: "0" }, clean)
  return (slotDir: string) => (task: OrchestrationVault.Task, workdir: string) =>
    Effect.gen(function* () {
      if (task.target) yield* Effect.promise(() => copyProject(task.target!, workdir))
      return yield* inner(slotDir)(task, workdir)
    })
}
