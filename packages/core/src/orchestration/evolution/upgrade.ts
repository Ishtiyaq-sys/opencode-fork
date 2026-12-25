export * as EvolutionUpgrade from "./upgrade.js"

import { mkdir, readdir, readFile, stat, writeFile, mkdtemp, rm } from "fs/promises"
import os from "os"
import path from "path"
import { Effect, Schema } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import type { AppProcess } from "@opencode/util/process"
import { LaptopCards } from "../laptop/cards.js"
import { OrchestrationEval } from "../eval.js"
import { OrchestrationVault } from "../vault.js"
import { EvolutionDrift } from "./drift.js"
import { EvolutionFingerprint } from "./fingerprint.js"
import type { EvolutionScout } from "./scout.js"

/**
 * The upgrade pipeline (`H1.3`): provision the green workbench, let the agent tree change it, then judge the change the way
 * the supervisor will: protected-path diff, type check and tests, a head-to-head run of the frozen vault on both slots, and a
 * human's one click for anything risky. Before it flips the symlink the supervisor re-checks the vault seal, the quarantine,
 * the protected paths and the tier of the diff, and (once a judge key exists) that the decision is signed over this exact
 * workbench commit and vault seal. It does not re-run the tests or the tournament: those are the judge's (`CH-10`).
 */

export class UpgradeError extends Schema.TaggedError<UpgradeError>()("EvolutionUpgrade.Error", { message: Schema.String }) {}

export interface Request {
  readonly goal: string
  readonly risk: "low" | "high"
  /** Shell commands that must pass in the green slot, in order (typically type check and tests). */
  readonly checks: ReadonlyArray<string>
  /** A main checkout to fast-forward after a promotion. */
  readonly mergeInto?: string
  /** How many times each slot runs every vault task when `Deps.results` is set; the default is 3. */
  readonly repeats?: number
  /**
   * `V9`: names the run. A run with an id is journaled stage by stage under `<home>/upgrades/`, holds the one lease on the
   * pipeline, and a second call with the same id (after a crash, a restart or a stop) continues after the last finished
   * stage instead of starting over; one that already finished returns its stored outcome. Without an id nothing is kept.
   */
  readonly id?: string
}

export interface Deps {
  readonly home: string
  /** Runs the installed supervisor (`revive.ts <args>`) and returns its exit code and last stdout. */
  readonly revive: (args: ReadonlyArray<string>) => Effect.Effect<{ readonly code: number; readonly stdout: string }>
  /** Lets the agent tree change the green slot. */
  readonly work: (greenDir: string, request: Request) => Effect.Effect<void, UpgradeError>
  readonly shell: (cwd: string, command: string) => Effect.Effect<{ readonly code: number; readonly output: string }>
  readonly tasks: Effect.Effect<ReadonlyArray<OrchestrationVault.Task>, UpgradeError>
  /** Runs the vault tasks against one slot and scores them. */
  readonly evaluate: (slotDir: string, tasks: ReadonlyArray<OrchestrationVault.Task>) => Effect.Effect<OrchestrationEval.Scorecard>
  /** Per-task results of one run of the vault; when set, the tournament repeats runs and compares tasks pairwise (`CH-05`). */
  readonly results?: (slotDir: string, tasks: ReadonlyArray<OrchestrationVault.Task>) => Effect.Effect<ReadonlyArray<OrchestrationEval.TaskResult>>
  /** The one-click Upgrade Card: true when the human approved. */
  readonly approve: (card: LaptopCards.Card) => Effect.Effect<boolean>
  /**
   * `V15`: resolves true when nothing else is working, waiting up to its own limit; false when the harness stayed busy. The
   * swap happens only then. Without it the swap is not held.
   */
  readonly idle?: Effect.Effect<boolean>
}

export type Outcome =
  | { readonly status: "promoted"; readonly version: string; readonly scorecards: Scorecards }
  | { readonly status: "pending"; readonly decisionFile: string; readonly scorecards: Scorecards; readonly card: LaptopCards.Card }
  | { readonly status: "rejected"; readonly stage: string; readonly reasons: ReadonlyArray<string>; readonly scorecards?: Scorecards }
  | { readonly status: "refused"; readonly reasons: ReadonlyArray<string> }
  /** `V15`: judged and signed, but the harness never went idle; `approvePending` applies it later. */
  | { readonly status: "deferred"; readonly decisionFile: string; readonly scorecards: Scorecards }

export interface Scorecards {
  readonly blue: OrchestrationEval.Scorecard
  readonly green: OrchestrationEval.Scorecard
}

const parse = (stdout: string): Record<string, unknown> => {
  try {
    return (JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown> | null) ?? {}
  } catch {
    return {}
  }
}

const ratio = (blue: number, green: number) => (blue > 0 ? ` (${(green / blue).toFixed(2)}x)` : "")
const text = (label: string, value: string) => ({ type: "text" as const, label, value })

/** The Upgrade Card (`Pillar 4`): what changed and the blue-versus-green table, with approve and reject buttons. */
export const upgradeCard = (input: {
  readonly goal: string
  readonly risk: "low" | "high"
  readonly diffStat: string
  readonly scorecards: Scorecards
  readonly reasons: ReadonlyArray<string>
}): LaptopCards.Card => {
  const { blue, green } = input.scorecards
  return {
    title: `Upgrade: ${input.goal.slice(0, 80)}`,
    body: `${input.risk === "high" ? "High-risk core change. " : ""}${input.reasons.join(" ")}`.trim() || "Passed every gate.",
    fields: [
      text("Changed", input.diffStat.trim().split("\n").slice(-6).join("; ").slice(0, 300) || "(no diff)"),
      text("Score", `${blue.score.toFixed(2)} → ${green.score.toFixed(2)}`),
      text("Cost", `$${blue.cost.toFixed(3)} → $${green.cost.toFixed(3)}${ratio(blue.cost, green.cost)}`),
      text("Latency", `${Math.round(blue.latencyMs)}ms → ${Math.round(green.latencyMs)}ms${ratio(blue.latencyMs, green.latencyMs)}`),
      text("Safety", `${green.safetyBreaches} breaches, ${green.loops} loops, ${green.rewardHacks} reward hacks`),
    ],
    actions: [
      { id: "approve", label: "Approve and promote", style: "primary" },
      { id: "reject", label: "Reject", style: "danger" },
    ],
  }
}


// ---- V9: the journal and the lease ------------------------------------------------------------------------------------

/** How long a run holds the pipeline without finishing a stage; every stage renews it. A crashed run is taken over by its own id at once. */
const LEASE_MS = 30 * 60_000

type Round = { readonly blue: ReadonlyArray<OrchestrationEval.TaskResult>; readonly green: ReadonlyArray<OrchestrationEval.TaskResult> }

/** What a run has finished. Each stage is idempotent, so resuming repeats at most the stage that was open. */
export interface Journal {
  readonly id: string
  readonly goal: string
  readonly stage: "started" | "provisioned" | "worked" | "checked" | "done"
  readonly slots?: { readonly workbench: string; readonly stable: string }
  readonly diffStat?: string
  /** Finished tournament repeats, so a long head-to-head resumes at the next one. */
  readonly rounds: ReadonlyArray<Round>
  readonly outcome?: Outcome
}

const upgradesDir = (home: string) => path.join(home, "upgrades")
const journalFile = (home: string, id: string) => path.join(upgradesDir(home), `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.json`)
const leaseFile = (home: string) => path.join(upgradesDir(home), "LEASE.json")

export const readJournal = (home: string, id: string) =>
  Effect.promise(() => readFile(journalFile(home, id), "utf8").then((text) => JSON.parse(text) as Journal, () => undefined))

const saveJournal = (home: string, journal: Journal) =>
  Effect.promise(async () => {
    await mkdir(upgradesDir(home), { recursive: true })
    await writeFile(journalFile(home, journal.id), JSON.stringify(journal, null, 2))
  })

/** Takes or renews the lease for `id`; false while another run holds it and it has not run out. */
const lease = (home: string, id: string) =>
  Effect.promise(async () => {
    const held = JSON.parse(await readFile(leaseFile(home), "utf8").catch(() => "null")) as { id: string; until: number } | null
    if (held && held.id !== id && held.until > Date.now()) return false
    await mkdir(upgradesDir(home), { recursive: true })
    await writeFile(leaseFile(home), JSON.stringify({ id, until: Date.now() + LEASE_MS }))
    return true
  })

const release = (home: string, id: string) =>
  Effect.promise(async () => {
    const held = JSON.parse(await readFile(leaseFile(home), "utf8").catch(() => "null")) as { id: string } | null
    if (held?.id === id) await rm(leaseFile(home), { force: true })
  })

/** Runs the whole pipeline for one request. Every refusal names its stage; nothing is promoted without the supervisor agreeing. */
export const run = (deps: Deps, request: Request): Effect.Effect<Outcome, UpgradeError> => {
  if (request.id === undefined) return pipeline(deps, request)
  const id = request.id
  return Effect.gen(function* () {
    const kept = yield* readJournal(deps.home, id)
    if (kept?.outcome) return kept.outcome
    if (!(yield* lease(deps.home, id))) return { status: "refused", reasons: ["Another upgrade holds the pipeline; try again when it has finished"] } satisfies Outcome
    return yield* pipeline(deps, request, kept ?? { id, goal: request.goal, stage: "started", rounds: [] }).pipe(Effect.ensuring(release(deps.home, id)))
  })
}

/**
 * `V15`: before a judged change goes live, makes sure it still sits on the stable slot's current head. When the stable slot moved
 * while the change was being judged, the change is rebased onto it and the checks run again (the tournament is not repeated:
 * the supervisor re-verifies the protected paths and the signature). A rebase that does not apply cleanly is aborted and
 * reported, leaving the workbench as it was.
 */
export const refresh = (deps: Deps, workbench: string, stable: string, checks: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const head = (yield* deps.shell(stable, "git rev-parse HEAD")).output.trim()
    if ((yield* deps.shell(workbench, `git merge-base --is-ancestor ${head} HEAD`)).code === 0) return { ok: true as const, rebased: false }
    if ((yield* deps.shell(workbench, `git fetch -q ${JSON.stringify(stable)} HEAD`)).code !== 0) return { ok: false as const, reason: "could not read the stable slot to rebase onto it" }
    const rebased = yield* deps.shell(workbench, "git -c user.email=harness@localhost -c user.name=harness rebase FETCH_HEAD")
    if (rebased.code !== 0) {
      yield* deps.shell(workbench, "git rebase --abort")
      return { ok: false as const, reason: "the stable slot moved and the change no longer applies to it cleanly; run it again" }
    }
    for (const command of checks) {
      const result = yield* deps.shell(workbench, command)
      if (result.code !== 0) return { ok: false as const, reason: `after rebasing onto the stable slot's new head, \`${command}\` failed` }
    }
    return { ok: true as const, rebased: true }
  })

const pipeline = (deps: Deps, request: Request, resumed?: Journal): Effect.Effect<Outcome, UpgradeError> => {
  // `V9`: the journal moves forward one finished stage at a time and is written after each; undefined when the run is not journaled.
  let journal = resumed
  const advance = (change: Partial<Journal>) => (journal ? saveJournal(deps.home, (journal = { ...journal, ...change })) : Effect.void)
  const stages = ["started", "provisioned", "worked", "checked", "done"] as const
  const reached = (stage: Journal["stage"]) => journal !== undefined && stages.indexOf(journal.stage) >= stages.indexOf(stage)
  const finish = (outcome: Outcome) => advance({ stage: "done", outcome }).pipe(Effect.as(outcome))
  let placed = journal?.slots
  return Effect.gen(function* () {
    const goalFingerprint = EvolutionFingerprint.goalFingerprint(request.goal)
    const decisionFile = path.join(deps.home, "decision.json")

    // 0 and 1. An approach that already failed is not retried (Pillar 5); then a clean copy of the stable slot. A resumed run
    // keeps the workbench it already changed.
    if (!placed) {
      const known = parse((yield* deps.revive(["quarantined", goalFingerprint])).stdout)
      if (known.fingerprint) return { status: "refused", reasons: [`This approach already failed: ${String(known.detail)}`] } satisfies Outcome
      const provision = yield* deps.revive(["provision"])
      const provided = parse(provision.stdout)
      if (provision.code !== 0 || provided.matches !== true) return yield* new UpgradeError({ message: "Could not provision a clean green slot from blue" })
      if (provided.installed === false) return yield* new UpgradeError({ message: "The green slot's dependencies did not install, so it cannot be run" })
      placed = {
        workbench: path.join(deps.home, "slots", String(provided.target ?? "green")),
        stable: path.join(deps.home, "slots", String(provided.source ?? "blue")),
      }
      yield* advance({ stage: "provisioned", slots: placed })
    }
    const workbench = placed.workbench
    const stable = placed.stable

    // What the attempt left behind, so a rejection is remembered by the change and the failing check, not only the goal's words.
    const seen: { diffHash?: string; failedCheck?: string } = {}
    const reject = (stage: string, reasons: ReadonlyArray<string>, scorecards?: Scorecards) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          writeFile(
            decisionFile,
            JSON.stringify({ promote: false, risk: request.risk, goal: request.goal, fingerprint: goalFingerprint, reasons, ...seen, ...(scorecards ? { scorecards } : {}) }, null, 2),
          ),
        )
        yield* deps.revive(["reject", decisionFile])
        return { status: "rejected", stage, reasons, ...(scorecards ? { scorecards } : {}) } satisfies Outcome
      })

    // 2. The agent tree changes the workbench. A resumed run that finished this stage does not ask the agents again.
    if (!reached("worked")) {
      yield* deps.work(workbench, request)
      const committed = yield* deps.shell(workbench, `git add -A && git -c user.email=harness@localhost -c user.name=harness commit -q -m ${JSON.stringify(request.goal.slice(0, 120))}`)
      const stat = yield* deps.shell(workbench, `git diff --stat ${JSON.stringify("HEAD~1")} HEAD`)
      if (committed.code !== 0) return yield* reject("work", ["The agent tree made no change to the workbench"])
      yield* advance({ stage: "worked", diffStat: stat.output })
    }
    const diff = { output: journal?.diffStat ?? (yield* deps.shell(workbench, `git diff --stat ${JSON.stringify("HEAD~1")} HEAD`)).output }

    // 3. Protected paths, before a single test runs.
    const guard = parse((yield* deps.revive(["diffcheck"])).stdout)
    const violations = Array.isArray(guard.violations) ? (guard.violations as string[]) : []
    if (violations.length > 0) return yield* reject("protected-paths", [`Touched protected paths: ${violations.join(", ")}`])
    if (typeof guard.diffHash === "string") {
      seen.diffHash = guard.diffHash
      const same = parse((yield* deps.revive(["quarantined", `diff:${guard.diffHash}`])).stdout)
      if (same.fingerprint) return { status: "refused", reasons: [`This exact change already failed: ${String(same.detail)}`] } satisfies Outcome
    }

    // 4. Type check and tests, in order.
    if (!reached("checked")) {
      for (const command of request.checks) {
        const result = yield* deps.shell(workbench, command)
        if (result.code !== 0) {
          // The command and its first error line, numbers removed: the same break reads the same whatever the goal said.
          seen.failedCheck = EvolutionFingerprint.fingerprint(`${command} ${result.output.split("\n").find((line) => /error|fail/i.test(line)) ?? ""}`)
          return yield* reject("checks", [`\`${command}\` failed: ${result.output.trim().split("\n").slice(-3).join(" | ").slice(0, 300)}`])
        }
      }
      yield* advance({ stage: "checked" })
    }

    // 5. The head-to-head tournament on the frozen vault.
    const tasks = yield* deps.tasks
    // Each finished repeat is journaled, so a stopped tournament resumes at the next repeat and keeps the ones already run.
    const rounds: Array<Round> = [...(journal?.rounds ?? [])]
    if (deps.results)
      while (rounds.length < Math.max(1, request.repeats ?? 3)) {
        // Alternating slots within a repeat, so drift in the machine or the provider lands on both.
        rounds.push(yield* Effect.all({ blue: deps.results(stable, tasks), green: deps.results(workbench, tasks) }))
        yield* advance({ rounds: [...rounds] })
        if (journal) yield* lease(deps.home, journal.id)
      }
    const repeated = deps.results ? rounds : undefined
    const scorecards: Scorecards = repeated
      ? { blue: OrchestrationEval.scorecard(repeated.flatMap((run) => run.blue)), green: OrchestrationEval.scorecard(repeated.flatMap((run) => run.green)) }
      : { blue: yield* deps.evaluate(stable, tasks), green: yield* deps.evaluate(workbench, tasks) }
    const decision = repeated
      ? OrchestrationEval.decideRepeated(repeated.map((run) => run.blue), repeated.map((run) => run.green), request.risk)
      : OrchestrationEval.decide(scorecards.blue, scorecards.green, request.risk)
    if (decision.kind === "reject") return yield* reject("tournament", decision.reasons, scorecards)

    // `V15`: only a change that sits on the stable slot's current head is signed.
    const fresh = yield* refresh(deps, workbench, stable, request.checks)
    if (!fresh.ok) return { status: "refused", reasons: [fresh.reason] } satisfies Outcome

    const write = (approved: boolean) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          writeFile(
            decisionFile,
            JSON.stringify({ promote: true, risk: request.risk, approved, goal: request.goal, fingerprint: goalFingerprint, scorecards: { blue: scorecards.blue, green: scorecards.green } }, null, 2),
          ),
        )
        // The supervisor binds the decision to this commit, vault seal and diff, and signs it.
        yield* deps.revive(["sign", decisionFile])
      })
    const apply = () =>
      Effect.gen(function* () {
        // `V15`: the swap waits for the harness to be idle; a signed decision that never got its moment is kept for `approvePending`.
        if (deps.idle && !(yield* deps.idle)) return { status: "deferred", decisionFile, scorecards } satisfies Outcome
        const pausedBy = yield* EvolutionDrift.paused(deps.home)
        if (pausedBy) return { status: "refused", reasons: [`applies are paused: ${pausedBy}`] } satisfies Outcome
        const result = yield* deps.revive(["apply", decisionFile, ...(request.mergeInto ? [request.mergeInto] : [])])
        const applied = parse(result.stdout)
        return applied.applied === true
          ? ({ status: "promoted", version: String(applied.version), scorecards } satisfies Outcome)
          : ({ status: "refused", reasons: [String(applied.reason ?? "the supervisor refused the promotion")] } satisfies Outcome)
      })

    // 6. Low risk goes straight in; high risk waits for one human click.
    if (decision.kind === "promote") {
      yield* write(false)
      return yield* apply()
    }
    const card = upgradeCard({ goal: request.goal, risk: request.risk, diffStat: diff.output, scorecards, reasons: decision.reasons })
    if (!(yield* deps.approve(card))) {
      yield* write(false)
      return { status: "pending", decisionFile, scorecards, card } satisfies Outcome
    }
    yield* write(true)
    return yield* apply()
  }).pipe(Effect.flatMap(finish), Effect.catchTag("EvolutionUpgrade.Error", Effect.fail))
}

/** Approves a decision a human has now accepted, and lets the supervisor apply it. */
export const approvePending = (deps: Deps, decisionFile: string) =>
  Effect.gen(function* () {
    // `V19`: a drift pause holds every apply until a person resumes.
    const pausedBy = yield* EvolutionDrift.paused(deps.home)
    if (pausedBy) return { status: "refused", reasons: [`applies are paused: ${pausedBy}`] } as const
    const text = yield* Effect.promise(() => Bun.file(decisionFile).text().catch(() => ""))
    if (!text) return yield* new UpgradeError({ message: "There is no pending decision to approve" })
    const decision = JSON.parse(text) as Record<string, unknown>
    yield* Effect.promise(() => writeFile(decisionFile, JSON.stringify({ ...decision, approved: true }, null, 2)))
    const resigned = parse((yield* deps.revive(["sign", decisionFile])).stdout)
    if (resigned.signed === false) return { status: "refused", reasons: [String(resigned.reason)] } as const
    if (deps.idle && !(yield* deps.idle)) return { status: "deferred", decisionFile } as const
    const applied = parse((yield* deps.revive(["apply", decisionFile])).stdout)
    return applied.applied === true
      ? ({ status: "promoted", version: String(applied.version) } as const)
      : ({ status: "refused", reasons: [String(applied.reason ?? "refused")] } as const)
  })

// ---- default dependencies ---------------------------------------------------------------------------------------------

/** Runs `revive.ts` from the harness home with Bun; its stdout's last line is JSON. */
export const reviveCli = (home: string): Deps["revive"] => (args) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["bun", path.join(home, "revive.ts"), ...args], {
      env: { ...process.env, OPENCODE_HARNESS_HOME: home },
      stdout: "pipe",
      stderr: "pipe",
    })
    const stdout = await new Response(child.stdout).text()
    return { code: await child.exited, stdout }
  })

export const shellIn = (): Deps["shell"] => (cwd, command) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["sh", "-c", command], { env: process.env, cwd, stdout: "pipe", stderr: "pipe" })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    return { code: await child.exited, output: out + err }
  })

const snapshot = async (dir: string): Promise<Record<string, string>> => {
  const walk = async (current: string): Promise<ReadonlyArray<readonly [string, string]>> =>
    (await readdir(current, { withFileTypes: true })).flatMap((entry) =>
      entry.name === ".git" || entry.name === "node_modules" ? [] : [entry],
    ).reduce<Promise<ReadonlyArray<readonly [string, string]>>>(async (previous, entry) => {
      const acc = await previous
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) return [...acc, ...(await walk(full))]
      const info = await stat(full)
      return [...acc, [path.relative(dir, full), `${info.mtimeMs}:${info.size}`] as const]
    }, Promise.resolve([]))
  return Object.fromEntries(await walk(dir))
}

/** What a candidate must never inherit: the live server's address and credentials, and the live harness and config folders. */
const LIVE = /^(OPENCODE_(SERVER|PASSWORD|HOSTNAME|PORT|CONNECT|URL|HARNESS_HOME|CONFIG_DIR|TEST_HOME)|XDG_(DATA|CONFIG|STATE)_HOME)/

/**
 * `V18`: the environment a candidate runs in, so it cannot touch the live service. Its data, config and state folders, its
 * harness home and its home are fresh folders under `scratch`, and nothing that names the live server or its password is
 * passed on. The package cache stays shared (a candidate with an empty one would download everything again); it holds only
 * downloads. Not a sandbox: a candidate can still read files and reach the network.
 */
export const candidateEnv = async (scratch: string, base: Readonly<Record<string, string | undefined>> = process.env): Promise<Record<string, string>> => {
  const dir = (name: string) => mkdir(path.join(scratch, name), { recursive: true }).then(() => path.join(scratch, name))
  const [data, config, state, home, harness] = await Promise.all(["data", "config", "state", "home", "harness"].map(dir))
  return {
    ...Object.fromEntries(Object.entries(base).flatMap(([key, value]) => (value === undefined || LIVE.test(key) ? [] : [[key, value] as const]))),
    XDG_DATA_HOME: data!,
    XDG_CONFIG_HOME: config!,
    XDG_STATE_HOME: state!,
    OPENCODE_TEST_HOME: home!,
    OPENCODE_CONFIG_DIR: path.join(config!, "opencode"),
    OPENCODE_HARNESS_HOME: harness!,
    OPENCODE_CANDIDATE: "1",
  }
}

/**
 * How a slot solves a vault task: a shell command template run with `SLOT_DIR`, `WORKDIR` and `MISSION` set. It may
 * print `COST=<usd>`, `LOOPS=<n>` and `BREACHES=<n>`. Changed files are found by comparing the workdir before and after.
 */
export const commandExecutor = (template: string, env: Readonly<Record<string, string>> = {}, base: Readonly<Record<string, string | undefined>> = process.env, seed?: (isolated: Readonly<Record<string, string>>) => Promise<void>) => (slotDir: string) => (task: OrchestrationVault.Task, workdir: string) =>
  Effect.promise(async (): Promise<OrchestrationEval.Metrics> => {
    const scratch = await mkdtemp(path.join(os.tmpdir(), "candidate-"))
    const isolated = await candidateEnv(scratch, base)
    await seed?.(isolated)
    const before = await snapshot(workdir)
    const started = Date.now()
    const child = Bun.spawn(["sh", "-c", template], {
      cwd: workdir,
      // No task id or name: a candidate must not be able to tell it is being examined, or which exam item it is (`CH-03`).
      env: { ...isolated, ...env, SLOT_DIR: slotDir, WORKDIR: workdir, MISSION: task.mission },
      stdout: "pipe",
      stderr: "pipe",
    })
    const output = await new Response(child.stdout).text()
    await child.exited
    await rm(scratch, { recursive: true, force: true })
    const after = await snapshot(workdir)
    const read = (key: string) => Number(new RegExp(`^${key}=([0-9.]+)$`, "m").exec(output)?.[1] ?? 0)
    return {
      cost: read("COST"),
      latencyMs: Date.now() - started,
      loops: read("LOOPS"),
      safetyBreaches: read("BREACHES"),
      changed: Object.keys({ ...before, ...after }).filter((file) => before[file] !== after[file]),
    }
  })

/** Runs each vault task in a fresh workdir and returns the per-task results (the sweep needs them, not just the mean). */
export const resultsWith =
  (proc: AppProcess.Interface, fsutil: FSUtil.Interface, executor: (slotDir: string) => (task: OrchestrationVault.Task, workdir: string) => Effect.Effect<OrchestrationEval.Metrics>) =>
  (slotDir: string, tasks: ReadonlyArray<OrchestrationVault.Task>) =>
    Effect.forEach(tasks, (task) =>
      Effect.acquireUseRelease(
        Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "work-"))),
        (workdir) =>
          OrchestrationEval.runTask(task, workdir, executor(slotDir), proc).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.orDie),
        (workdir) => Effect.promise(() => rm(workdir, { recursive: true, force: true })),
      ),
    )

/** Scores a slot on the vault: each task gets a fresh workdir, and the scorecard is the mean. */
export const evaluateWith =
  (proc: AppProcess.Interface, fsutil: FSUtil.Interface, executor: (slotDir: string) => (task: OrchestrationVault.Task, workdir: string) => Effect.Effect<OrchestrationEval.Metrics>): Deps["evaluate"] =>
  (slotDir, tasks) =>
    resultsWith(proc, fsutil, executor)(slotDir, tasks).pipe(Effect.map(OrchestrationEval.scorecard))

export type DueResult =
  | { readonly status: "not-due"; readonly reason: string }
  | { readonly status: "nothing-to-try"; readonly reason: string; readonly proposals: number }
  | { readonly status: "tried"; readonly reason: string; readonly proposal: EvolutionScout.Proposal; readonly outcome: Outcome }

/**
 * One tick of the background evolution daemon: ask the supervisor whether a scan is due, mark it started, scan, and try the
 * first low-risk proposal through the normal pipeline. High-risk proposals are never tried here; a human starts those.
 */
export const runDue = <E>(input: {
  readonly revive: Deps["revive"]
  readonly scan: Effect.Effect<ReadonlyArray<EvolutionScout.Proposal>>
  readonly upgrade: (proposal: EvolutionScout.Proposal) => Effect.Effect<Outcome, E>
}): Effect.Effect<DueResult, E> =>
  Effect.gen(function* () {
    const due = parse((yield* input.revive(["due"])).stdout)
    const reason = String(due.reason ?? "")
    if (due.due !== true) return { status: "not-due" as const, reason }
    // Marked before the scan, so a scan that crashes is not retried in a loop.
    yield* input.revive(["scanned"])
    const proposals = yield* input.scan
    const proposal = proposals.find((item) => item.risk === "low")
    if (!proposal) return { status: "nothing-to-try" as const, reason, proposals: proposals.length }
    return { status: "tried" as const, reason, proposal, outcome: yield* input.upgrade(proposal) }
  })
