export * as EvolutionDevelopment from "./development.js"

import fs from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { and, asc, eq } from "drizzle-orm"
import { Cause, Clock, Context, Effect, Layer, Schema, Semaphore, Stream } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Evolution } from "@opencode/schema/evolution"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { HarnessFirewall } from "../harness/firewall.js"
import { Location } from "../location.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { AbsolutePath } from "../schema.js"
import { Session } from "../session.js"
import type { SessionSchema } from "../session/schema.js"
import { SubagentCompletion } from "../session/subagent-completion.js"
import { EvolutionCandidate } from "./candidate.js"
import { EvolutionContract } from "./contract.js"
import { EvolutionMissions } from "./mission.js"
import { EvolutionStepTable } from "./sql.js"

/**
 * `§8.5`: the self-development engine. The pinned stable harness develops the candidate. Model work (tests, strategy,
 * implementation, diagnosis, acceptance testing, review, repair) is done by stable sessions confined to the candidate:
 * the development session may write only the candidate's work folders (its file tools and its shell, under bubblewrap),
 * review and acceptance sessions may write nothing but a scratch folder, and the confinement is recorded so a restart
 * re-applies it. Every judgement that gates progress is the trusted engine's own: it runs the candidate's build, test
 * and lint commands itself, confined to the candidate (it fails closed when it cannot confine them), with an environment
 * it derives itself, and records the exact command, folder, exit code, duration, output tail and candidate commit.
 *
 * The run stays on the contract: after every model step the engine diffs the candidate against its base through the
 * pinned Git directory (renames split, so nothing hides), sends back changes outside the contract's components and
 * refuses deleted tests; it checks again right before committing. It stops when the upgrade is verified and waits for
 * approval, when cancelled (the session is interrupted), or when genuinely blocked. Each run carries its operation's id:
 * a run that a cancel or a steer replaced can never commit or move the mission. Authority is re-checked before every
 * model step and before the commit, so a run never outlives its authorization.
 */

export const STEPS: ReadonlyArray<Evolution.StepName> = [
  "inspect",
  "discover_patterns",
  "identify_contracts",
  "baseline",
  "failing_tests",
  "select_specialists",
  "strategy",
  "modify_source",
  "build",
  "focused_tests",
  "diagnose",
  "change_strategy",
  "integration_checks",
  "launch_candidate",
  "live_acceptance",
  "independent_review",
  "repair_findings",
  "reverify",
  "release_evidence",
  "await_approval",
]

/** The first step a contract change invalidates: everything from the failing tests on depends on the requirements. */
const FIRST_CONTRACT_STEP = STEPS.indexOf("failing_tests")
/** Implementation rounds without a full pass before the run is called blocked (each round already changes something). */
export const MAX_REPAIR_ROUNDS = 12
/** Acceptance and review rounds (each followed by a repair) before the run is called blocked. */
export const MAX_REVIEW_ROUNDS = 3
/** The longest one model step may take. */
export const MODEL_STEP_MS = 45 * 60 * 1000

export class RefusedError extends Schema.TaggedError<RefusedError>()("EvolutionDevelopment.RefusedError", { reason: Schema.String }) {}
/** The run was replaced (a cancel, a steer, a restart) and must stop without touching the mission. */
export class StaleError extends Schema.TaggedError<StaleError>()("EvolutionDevelopment.StaleError", {}) {}

export interface Check {
  readonly cwd: string
  readonly command: string
  readonly kind: "install" | "typecheck" | "test" | "lint" | "launch"
}

export type Role = "develop" | "review"

/** Model work done by the stable harness in the candidate. Returns what the session wrote. */
export interface Developer {
  readonly develop: (input: {
    readonly mission: Evolution.Mission
    readonly step: Evolution.StepName
    readonly instruction: string
    /** `review`: a fresh, read-only session independent of the one that wrote the code. */
    readonly role: Role
    /** The candidate's environment for every command the session runs. */
    readonly env: Readonly<Record<string, string>>
    /** Must be called with the session's id before it is prompted: the engine confines it. */
    readonly onSession: (sessionID: string) => Effect.Effect<void>
  }) => Effect.Effect<{ readonly summary: string; readonly sessionID?: string }, RefusedError>
}

/** Runs one command in the candidate, as the trusted engine, writing only inside the given folders. */
export interface Runner {
  readonly run: (input: {
    readonly cwd: string
    readonly command: string
    readonly env: Readonly<Record<string, string>>
    readonly timeoutMs: number
    readonly writable: ReadonlyArray<string>
    /** false: no network at all (a run over private data). */
    readonly network?: boolean
    /** Folders it may read even inside a hidden place, read-only. */
    readonly readable?: ReadonlyArray<string>
  }) => Effect.Effect<Evolution.CommandEvidence>
}

export interface Interface {
  /** Starts (or resumes a blocked) development. Only the person, through the trusted interface, may start it by hand. */
  readonly start: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  /** Live steering by the person through the trusted interface: revises the contract and invalidates affected evidence. */
  readonly steer: (input: Evolution.SteerRequest & { readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  readonly steps: (id: string) => Effect.Effect<ReadonlyArray<Evolution.Step>>
  /** Pauses a running development (its session interrupted, progress kept); `start` resumes it. */
  readonly pause: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  /**
   * An independent read-only examination of the candidate by a fresh stable session (`§8.10`): acceptance of each
   * contract criterion, an adversarial attempt to break them, or a code review. Needs the mission's live authority.
   */
  readonly examine: (id: string, kind: "acceptance" | "adversarial" | "review") => Effect.Effect<{ readonly summary: string; readonly passed: boolean; readonly findings: ReadonlyArray<string> }, EvolutionMissions.NotFoundError | RefusedError>
  /** Runs work that must not overlap a development start or steer (a sync, a restore, a repair). */
  readonly exclusive: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>
  /** Marks steps from `from` on as invalidated (their evidence no longer describes the candidate). */
  readonly invalidate: (id: string, from: Evolution.StepName) => Effect.Effect<void>
  /** Starts development as soon as an authorized mission's candidate is ready (the authorization already covers it). */
  readonly run: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/EvolutionDevelopment") {}

/** The end of a command's output, under the names of the tests that failed before it: a failure must stay identifiable. */
export const tail = (text: string) => {
  if (text.length <= 6000) return text
  const failed = text.slice(0, -6000).split("\n").map((line) => Bun.stripANSI(line).trim()).filter((line) => line.startsWith("(fail)"))
  return [...failed.slice(0, 20), `…${text.slice(-6000)}`].join("\n")
}

const spawnEvidence = (argv: ReadonlyArray<string>, input: { readonly cwd: string; readonly command: string; readonly env: Readonly<Record<string, string>>; readonly timeoutMs: number }) =>
  Effect.gen(function* () {
    const started = Date.now()
    const child = Bun.spawn([...argv], { cwd: input.cwd, env: input.env, stdout: "pipe", stderr: "pipe", detached: true })
    const kill = () => Effect.sync(() => void (child.pid ? process.kill(-child.pid, "SIGKILL") : undefined)).pipe(Effect.ignore)
    const result = yield* Effect.promise(async () => {
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      return { output: `${out}${err}`, code }
    }).pipe(Effect.timeoutOption(input.timeoutMs), Effect.onInterrupt(kill))
    if (result._tag === "None") {
      yield* kill()
      return { command: input.command, cwd: input.cwd, exit: 124, durationMs: Date.now() - started, output: `timed out after ${input.timeoutMs} ms` }
    }
    return { command: input.command, cwd: input.cwd, exit: result.value.code, durationMs: Date.now() - started, output: tail(result.value.output) }
  })

/**
 * The engine's runner: `/bin/sh -c` under bubblewrap, the host read-only except the given folders (protected roots stay
 * read-only inside them), in its own process group, killed on interrupt or timeout. It fails closed, recording exit 126,
 * when bubblewrap cannot confine it.
 */
export const confinedRunner: Runner = {
  run: (input) =>
    Effect.gen(function* () {
      const confined = yield* HarnessFirewall.confineToFolders(input.writable, ["/bin/sh", "-c", input.command], { network: input.network ?? true, readable: input.readable ?? [] })
      if ("refused" in confined) return { command: input.command, cwd: input.cwd, exit: 126, durationMs: 0, output: confined.refused }
      return yield* spawnEvidence(confined.argv, input)
    }),
}

/** An unconfined runner, for tests and hosts the operator vouches for only: candidate code runs with the user's rights. */
export const shellRunner: Runner = { run: (input) => spawnEvidence(["/bin/sh", "-c", input.command], input) }

const readJson = async (file: string) => fs.readFile(file, "utf8").then((text) => JSON.parse(text) as Record<string, unknown>, () => undefined)

const packageOf = (place: string) => place.split("/").slice(0, 2).join("/")

/** The candidate's real checks: install from the lockfile, and the typecheck and tests of each affected package. */
export const checksOf = async (source: string, contract: Evolution.Contract): Promise<ReadonlyArray<Check>> => {
  const install: Check[] = existsSync(path.join(source, "bun.lock")) || existsSync(path.join(source, "bun.lockb")) ? [{ cwd: source, command: "bun install --frozen-lockfile", kind: "install" }] : []
  const packages = [...new Set(contract.affectedComponents.map(packageOf).filter((place) => place.startsWith("packages/")))]
  const per = await Promise.all(
    (packages.length > 0 ? packages : ["."]).map(async (place) => {
      const cwd = path.join(source, place)
      const manifest = await readJson(path.join(cwd, "package.json"))
      const scripts = (manifest?.scripts ?? {}) as Readonly<Record<string, string>>
      return [
        ...(scripts.typecheck ? [{ cwd, command: "bun run typecheck", kind: "typecheck" as const }] : []),
        ...(scripts.test ? [{ cwd, command: "bun run test", kind: "test" as const }] : existsSync(path.join(cwd, "test")) ? [{ cwd, command: "bun test", kind: "test" as const }] : []),
      ]
    }),
  )
  const root = await readJson(path.join(source, "package.json"))
  const lint: Check[] = ((root?.scripts ?? {}) as Readonly<Record<string, string>>).lint ? [{ cwd: source, command: "bun run lint", kind: "lint" }] : []
  // Started from its own folder, whose bunfig.toml holds the JSX preload: from the root a clean checkout cannot load the terminal app.
  const cli = path.join(source, "packages", "cli")
  const launch: Check[] = existsSync(path.join(cli, "src", "index.ts")) ? [{ cwd: cli, command: "bun run src/index.ts --version", kind: "launch" }] : []
  return [...install, ...per.flat(), ...lint, ...launch]
}

const isTest = (file: string) => /(^|\/)(test|tests|__tests__)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)

/**
 * Changed paths the contract does not cover. A test file is in scope only inside a package the contract touches. With no
 * components named, every change is out of scope until a steer names them (nothing is changed unscoped).
 */
export const outOfScope = (changed: ReadonlyArray<string>, contract: Evolution.Contract) => {
  const packages = new Set(contract.affectedComponents.map(packageOf))
  return changed.filter(
    (file) =>
      !contract.affectedComponents.some((place) => file === place || file.startsWith(`${place.replace(/\/$/, "")}/`)) &&
      !(isTest(file) && packages.has(packageOf(file))),
  )
}

/** Failure signature: commands, exit codes and the last output lines, with numbers, durations and paths blurred. */
export const signature = (evidence: ReadonlyArray<Evolution.CommandEvidence>) =>
  createHash("sha256")
    .update(
      evidence
        .filter((item) => item.exit !== 0)
        .map((item) => `${item.command}:${item.exit}:${item.output.split("\n").filter(Boolean).slice(-4).join("|").replace(/\/[\w./-]+/g, "<path>").replace(/\d+(\.\d+)?/g, "#")}`)
        .join("\n"),
    )
    .digest("hex")
    .slice(0, 16)

/** Parses an acceptance report: one PASS: line per criterion and no FAIL: line is required. */
export const acceptance = (summary: string, criteria: number) => {
  const fails = summary.split("\n").filter((line) => /^\s*FAIL:/.test(line))
  const passes = summary.split("\n").filter((line) => /^\s*PASS:/.test(line)).length
  const needed = Math.max(1, criteria)
  return { ok: fails.length === 0 && passes >= needed, fails: fails.length > 0 ? fails : passes < needed ? [`FAIL: only ${passes} of ${needed} acceptance criteria were shown to pass`] : [] }
}

/** Parses a review: FINDING: lines, or an explicit NO FINDINGS. Anything else is no verdict. */
export const verdict = (summary: string) => {
  const findings = summary.split("\n").filter((line) => /^\s*FINDING:/.test(line))
  return { findings, decided: findings.length > 0 || /\bNO FINDINGS\b/.test(summary) }
}

const brief = (contract: Evolution.Contract) =>
  [
    `Objective: ${contract.objective}`,
    `Requirements:\n${contract.requirements.map((line) => `- ${line}`).join("\n")}`,
    `Acceptance criteria:\n${contract.acceptanceCriteria.map((line) => `- ${line}`).join("\n")}`,
    `Preserve:\n${contract.preserve.map((line) => `- ${line}`).join("\n")}`,
    contract.affectedComponents.length > 0 ? `Stay inside: ${contract.affectedComponents.join(", ")} (and their packages' tests).` : "No components are named yet: change nothing until the person names them.",
    contract.constraints.length > 0 ? `Constraints: ${contract.constraints.join("; ")}` : "",
    "Do not make unrelated improvements. Do not weaken, skip or delete existing tests.",
  ]
    .filter(Boolean)
    .join("\n\n")

/** The folders a development session may write: the candidate's work folders, never its root (engine files live there). */
export const workFolders = (candidate: Evolution.CandidatePaths) => [
  candidate.source,
  candidate.build,
  candidate.bin,
  candidate.runtime,
  candidate.config,
  candidate.flags,
  candidate.cache,
  candidate.tmp,
  candidate.home,
  candidate.logs,
  candidate.ipc,
  candidate.browser,
  candidate.fixtures,
  path.dirname(candidate.database),
]
/**
 * Review and acceptance sessions may run the built candidate (its home, cache, database, logs, runtime folders) but
 * never write its source, build output or fixtures; the scope check catches any attempt regardless.
 */
export const reviewFolders = (candidate: Evolution.CandidatePaths) => [
  candidate.runtime,
  candidate.config,
  candidate.flags,
  candidate.cache,
  candidate.tmp,
  candidate.home,
  candidate.logs,
  candidate.ipc,
  candidate.browser,
  path.dirname(candidate.database),
]
/** What a review session may read but not write: the harness data folder that holds the candidate is hidden from confined shells. */
const reviewReadable = (candidate: Evolution.CandidatePaths) => [candidate.source, candidate.build, candidate.bin, candidate.fixtures]
/** Confines a mission's session to its candidate, by role. */
export const confineSession = (sessionID: string, role: Role, candidate: Evolution.CandidatePaths) =>
  role === "develop" ? HarnessFirewall.restrictSession(sessionID, workFolders(candidate)) : HarnessFirewall.restrictSession(sessionID, reviewFolders(candidate), reviewReadable(candidate))
/** What a reviewer cannot see for itself: the work is uncommitted until release, and its own sandbox is read-only. */
const reviewNote = (base: string) =>
  `The candidate is the current folder. Its changes may not be committed yet, so compare the working tree, not the branch: \`git diff ${base}\`, and \`git status --short\` for new files. The source is read-only for you: a command that fails only because it cannot write there is a limit of your sandbox, not a fault of the candidate. Report it on a line starting LIMIT:, never FAIL: or FINDING:. The full build, typecheck and test suites are run and judged separately.`
/** The bubblewrap refusal the confined runner records: the engine cannot check anything, so the run blocks at once. */
const unconfinable = (evidence: ReadonlyArray<Evolution.CommandEvidence>) => evidence.find((item) => item.exit === 126 && item.output.includes("bubblewrap"))

const gitEnv = { PATH: process.env.PATH ?? "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0" }

export const makeLayer = (input: { readonly developer?: (deps: { readonly sessions: Session.Interface }) => Developer; readonly runner?: Runner; readonly timeoutMs?: number } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const scheduler = yield* RuntimeScheduler.Service
      const missions = yield* EvolutionMissions.Service
      const sessions = yield* Session.Service
      const runner = input.runner ?? confinedRunner
      const timeoutMs = input.timeoutMs ?? 30 * 60 * 1000
      const developer = input.developer ? input.developer({ sessions }) : sessionDeveloper(sessions)
      const lock = yield* Semaphore.make(1)

      // Sessions confined before a restart are confined again before anything can prompt them.
      for (const entry of yield* missions.confined())
        for (const session of entry.sessions) confineSession(session.id, session.role, entry.candidate)

      const stepRows = (id: string) => db.select().from(EvolutionStepTable).where(eq(EvolutionStepTable.mission_id, id)).orderBy(asc(EvolutionStepTable.index)).all().pipe(Effect.orDie)
      const toStep = (row: typeof EvolutionStepTable.$inferSelect): Evolution.Step => ({
        missionID: row.mission_id,
        name: row.name,
        index: row.index,
        status: row.status,
        attempts: row.attempts,
        ...(row.summary ? { summary: row.summary } : {}),
        evidence: row.evidence,
        contractRevision: row.contract_revision,
        timeUpdated: row.time_updated,
      })
      const setStep = (missionID: string, name: Evolution.StepName, status: Evolution.StepStatus, extra: { readonly summary?: string; readonly evidence?: ReadonlyArray<Evolution.CommandEvidence>; readonly contractRevision: number; readonly attempt?: boolean }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          const current = yield* db.select().from(EvolutionStepTable).where(and(eq(EvolutionStepTable.mission_id, missionID), eq(EvolutionStepTable.name, name))).get().pipe(Effect.orDie)
          const values = {
            mission_id: missionID,
            name,
            index: STEPS.indexOf(name),
            status,
            attempts: (current?.attempts ?? 0) + (extra.attempt ? 1 : 0),
            summary: extra.summary ?? current?.summary ?? null,
            evidence: extra.evidence ?? current?.evidence ?? [],
            contract_revision: extra.contractRevision,
            time_updated: now,
          }
          yield* db
            .insert(EvolutionStepTable)
            .values(values)
            .onConflictDoUpdate({ target: [EvolutionStepTable.mission_id, EvolutionStepTable.name], set: values })
            .run()
            .pipe(Effect.orDie)
          yield* bus.publish(Evolution.Event.StepChanged, { missionID, name, status }).pipe(Effect.ignore)
        })
      /** Steps a run left running (it was stopped or broke) read as failed, so nothing looks in progress. */
      const settleSteps = (missionID: string) =>
        Effect.gen(function* () {
          for (const row of yield* stepRows(missionID))
            if (row.status === "running") yield* setStep(missionID, row.name, "failed", { summary: "stopped before it finished", contractRevision: row.contract_revision })
        })

      /** The whole workflow for one run. `token` is the run's operation id: only the current run may act. */
      const workflow = (missionID: string, token: string) =>
        Effect.gen(function* () {
          /** The mission, if this run is still the current one and its authority is live; otherwise the run stops. */
          const guard = Effect.gen(function* () {
            const current = yield* missions.get(missionID).pipe(Effect.catchTag("EvolutionMissions.NotFoundError", () => Effect.fail(new StaleError())))
            if (current.status !== "developing" || current.operationID !== token) return yield* new StaleError()
            if (!(yield* missions.authorization(missionID))) return yield* new RefusedError({ reason: "the mission's authority ended (expired, revoked or restarted)" })
            return current
          })
          // The run can start before `begin` records its operation id: wait for it, then act only as that run.
          const deadline = Date.now() + 10_000
          for (;;) {
            const current = yield* missions.get(missionID).pipe(Effect.catchTag("EvolutionMissions.NotFoundError", () => Effect.fail(new StaleError())))
            if (current.status !== "developing") return yield* new StaleError()
            if (current.operationID === token) break
            if (current.operationID !== undefined || Date.now() > deadline) return yield* new StaleError()
            yield* Effect.sleep("20 millis")
          }
          const mission = yield* guard
          const candidate = mission.candidate
          if (!candidate) return yield* new RefusedError({ reason: "the mission has no candidate" })
          const revision = mission.contractRevision ?? 0
          const contract = mission.contract
          // The base the candidate's own changes are measured from: the pinned stable commit, moved by Reset & Pull Latest.
          const base = mission.base ?? mission.pins?.commit ?? "HEAD"
          const branch = mission.branch
          const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
          // The engine derives the environment itself (never from a file the candidate can write), with a home of its own.
          const engineHome = path.join(candidate.root, "engine", "home")
          yield* Effect.promise(() => fs.mkdir(engineHome, { recursive: true, mode: 0o700 }))
          const sessionEnv = Object.fromEntries(Object.entries(EvolutionCandidate.environment(candidate, { missionID })).flatMap((entry) => (typeof entry[1] === "string" ? [[entry[0], entry[1]]] : []))) as Record<string, string>
          const checkEnv = { ...sessionEnv, HOME: engineHome }
          const checkFolders = [...workFolders(candidate).filter((place) => place !== candidate.home), engineHome]
          const checks = yield* Effect.promise(() => checksOf(candidate.source, contract))
          const run = (selected: ReadonlyArray<Check>, name?: Evolution.StepName) =>
            Effect.gen(function* () {
              const evidence = yield* Effect.forEach(
                selected,
                (check, index) =>
                  Effect.gen(function* () {
                    // Checks can take many minutes: the step says which one runs, so it does not look stuck.
                    if (name) yield* setStep(missionID, name, "running", { summary: `check ${index + 1} of ${selected.length}: ${check.command} (${path.relative(candidate.source, check.cwd) || "."})`, contractRevision: revision })
                    return yield* runner.run({ cwd: check.cwd, command: check.command, env: checkEnv, timeoutMs, writable: checkFolders })
                  }),
                { concurrency: 1 },
              )
              const refused = unconfinable(evidence)
              if (refused) return yield* new RefusedError({ reason: `blocked: the engine cannot run the candidate's checks confined: ${refused.output}` })
              return evidence
            })
          const done = new Map((yield* stepRows(missionID)).map((row) => [row.name, row]))
          const ran = new Set<Evolution.StepName>()
          const passed = (name: Evolution.StepName) => {
            const row = done.get(name)
            // Inspection and the baseline do not depend on the requirements (steering never changes the components).
            return row !== undefined && (row.status === "passed" || row.status === "skipped") && (row.contract_revision === revision || STEPS.indexOf(name) < FIRST_CONTRACT_STEP)
          }
          type Outcome = { readonly status: Evolution.StepStatus; readonly summary: string; readonly evidence?: ReadonlyArray<Evolution.CommandEvidence> }
          const step = <O extends Outcome, E>(name: Evolution.StepName, body: Effect.Effect<O, E>) =>
            Effect.gen(function* () {
              yield* setStep(missionID, name, "running", { contractRevision: revision, attempt: true })
              const result = yield* body
              yield* setStep(missionID, name, result.status, { summary: result.summary, ...(result.evidence ? { evidence: result.evidence } : {}), contractRevision: revision })
              ran.add(name)
              return result
            })
          const outcome = (evidence: ReadonlyArray<Evolution.CommandEvidence>, label: string): Outcome => ({
            status: evidence.every((item) => item.exit === 0) ? "passed" : "failed",
            summary: `${evidence.filter((item) => item.exit === 0).length}/${evidence.length} ${label} pass`,
            evidence,
          })

          const git = (...args: string[]) =>
            Effect.promise(async () => {
              const child = Bun.spawn(["git", "--git-dir", gitDir, "--work-tree", candidate.source, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotepath=off", ...args], {
                cwd: candidate.source,
                stdout: "pipe",
                stderr: "pipe",
                env: gitEnv,
              })
              const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
              return { ok: code === 0, out: out.trim() }
            })
          /** What changed against the base, read through the pinned Git directory with renames split. */
          const changes = Effect.gen(function* () {
            const diff = yield* git("diff", "--name-status", "--no-renames", base)
            const untracked = yield* git("ls-files", "--others", "--exclude-standard")
            const entries = diff.out.split("\n").filter(Boolean).map((line) => ({ status: line[0] ?? "M", file: line.slice(line.indexOf("\t") + 1) }))
            return {
              files: [...new Set([...entries.map((entry) => entry.file), ...untracked.out.split("\n").filter(Boolean)])],
              deletedTests: entries.filter((entry) => entry.status === "D" && isTest(entry.file)).map((entry) => entry.file),
              modifiedTests: entries.filter((entry) => entry.status === "M" && isTest(entry.file)).map((entry) => entry.file),
            }
          })
          /** Scope problems now: files outside the contract (and non-test files, while only tests may change), deleted tests. */
          const problems = (testsOnly: boolean, before: ReadonlySet<string>) =>
            Effect.gen(function* () {
              const now = yield* changes
              const stray = [...outOfScope(now.files, contract), ...(testsOnly ? now.files.filter((file) => !isTest(file) && !before.has(file)) : [])]
              return { stray: [...new Set(stray)], deleted: now.deletedTests, modified: now.modifiedTests, files: now.files }
            })

          const develop = (name: Evolution.StepName, instruction: string, role: Role) =>
            Effect.gen(function* () {
              const current = yield* guard
              const result = yield* developer.develop({
                mission: current,
                step: name,
                instruction: [instruction, ...(role === "review" ? [reviewNote(base)] : []), brief(contract)].join("\n\n"),
                role,
                env: sessionEnv,
                onSession: (sessionID) =>
                  Effect.gen(function* () {
                    confineSession(sessionID, role, candidate)
                    yield* missions.confine(missionID, { id: sessionID, role })
                  }),
              })
              if (role === "develop" && result.sessionID && result.sessionID !== current.developmentSessionID)
                yield* missions.move(missionID, ["developing"], "developing", { developmentSessionID: result.sessionID, whenOperation: token })
              return result
            })
          /** A development step, then the scope check: out-of-scope changes go back to the session to revert, twice at most. */
          const scoped = (name: Evolution.StepName, instruction: string, testsOnly = false) =>
            Effect.gen(function* () {
              const before = new Set((yield* changes).files)
              let next = instruction
              for (let attempt = 0; ; attempt++) {
                const result = yield* develop(name, next, "develop")
                const found = yield* problems(testsOnly, before)
                if (found.stray.length === 0 && found.deleted.length === 0) return { status: "passed" as const, summary: result.summary.slice(0, 2000) || `${name.replaceAll("_", " ")} done` }
                const reason = [found.stray.length > 0 ? `changes outside the contract: ${found.stray.join(", ")}` : "", found.deleted.length > 0 ? `deleted tests: ${found.deleted.join(", ")}` : ""].filter(Boolean).join("; ")
                yield* setStep(missionID, name, "failed", { summary: reason, contractRevision: revision })
                if (attempt >= 2) return yield* new RefusedError({ reason: `blocked: the session keeps making changes it may not make (${reason})` })
                yield* setStep(missionID, name, "running", { contractRevision: revision, attempt: true })
                next = `Revert these changes, which this step may not make: ${reason}. Restore deleted tests. Then finish the step inside the scope.`
              }
            })
          const said = (name: Evolution.StepName, instruction: string) =>
            develop(name, instruction, "develop").pipe(Effect.map((result) => ({ status: "passed" as const, summary: result.summary.slice(0, 4000) || `${name.replaceAll("_", " ")} done` })))

          if (!passed("inspect"))
            yield* step("inspect", Effect.gen(function* () {
              const listed = yield* git("ls-files", ...(contract.affectedComponents.length > 0 ? ["--", ...contract.affectedComponents] : []))
              const files = listed.out.split("\n").filter(Boolean)
              return { status: "passed" as const, summary: `${files.length} tracked files in ${contract.affectedComponents.join(", ") || "the repository"}` }
            }))
          if (contract.affectedComponents.length === 0) return yield* new RefusedError({ reason: "blocked: the contract names no components to change; steer the mission (e) with a requirement that names one, for example packages/tui" })
          if (!passed("discover_patterns"))
            yield* step("discover_patterns", Effect.sync(() => ({
              status: "passed" as const,
              summary: `${existsSync(path.join(candidate.source, "AGENTS.md")) ? "AGENTS.md conventions present; " : ""}checks: ${checks.map((check) => `${check.command} (${path.relative(candidate.source, check.cwd) || "."})`).join(", ") || "none found"}`,
            })))
          if (!passed("identify_contracts"))
            yield* step("identify_contracts", Effect.gen(function* () {
              const names = contract.affectedComponents.map((place) => path.basename(place).replace(/\.[cm]?[jt]sx?$/, "")).filter((name) => name.length > 2)
              const importers = names.length > 0 ? (yield* git("grep", "-l", "-E", names.map((name) => `from ["'].*${name}`).join("|"))).out.split("\n").filter(Boolean) : []
              return { status: "passed" as const, summary: `${importers.length} files import the affected components` }
            }))
          if (!passed("baseline"))
            yield* step("baseline", run(checks.filter((check) => check.kind !== "launch"), "baseline").pipe(
              Effect.map((evidence) => ({ status: "passed" as const, summary: `${evidence.filter((item) => item.exit === 0).length} of ${evidence.length} checks pass on the pinned stable base`, evidence })),
            ))
          if (!passed("failing_tests"))
            yield* step("failing_tests", scoped("failing_tests", "Write focused tests that express the acceptance criteria and fail on the current code where the behaviour is missing. Change tests only.", true))
          if (!passed("select_specialists"))
            yield* step("select_specialists", Effect.succeed({ status: "passed" as const, summary: `development by the stable harness's ${contract.kind.replaceAll("_", " ")} work; acceptance and review by independent read-only sessions` }))
          if (!passed("strategy"))
            yield* step("strategy", said("strategy", "Inspect the implementation and write a short implementation strategy (files, approach, risks). Do not change files yet."))

          // Implement, check, accept and review until everything passes, the failure stops changing, or rounds run out.
          const checkKinds = (kinds: ReadonlyArray<Check["kind"]>, name?: Evolution.StepName) => run(checks.filter((check) => kinds.includes(check.kind)), name)
          let instruction: string | undefined = passed("modify_source") ? undefined : "Implement the change in the candidate source according to the strategy."
          const seen = new Set<string>()
          let strategyChanged = false
          let reviews = 0
          let final: Outcome | undefined
          for (let round = 0; ; round++) {
            if (round > MAX_REPAIR_ROUNDS) return yield* new RefusedError({ reason: `blocked: checks still fail after ${MAX_REPAIR_ROUNDS} repair rounds` })
            if (instruction) yield* step("modify_source", scoped("modify_source", instruction))
            const build = yield* step("build", checkKinds(["install", "typecheck"], "build").pipe(Effect.map((evidence) => outcome(evidence, "build checks"))))
            const tests = build.status === "passed" ? yield* step("focused_tests", checkKinds(["test"], "focused_tests").pipe(Effect.map((evidence) => outcome(evidence, "test checks")))) : undefined
            const integration =
              tests?.status === "passed" ? yield* step("integration_checks", checkKinds(["install", "typecheck", "test", "lint"], "integration_checks").pipe(Effect.map((evidence) => outcome(evidence, "integration checks")))) : undefined
            const failing = [...(build.evidence ?? []), ...(tests?.evidence ?? []), ...(integration?.evidence ?? [])].filter((item) => item.exit !== 0)
            if (failing.length === 0) {
              const launch = checks.filter((check) => check.kind === "launch")
              yield* step(
                "launch_candidate",
                launch.length === 0
                  ? Effect.succeed({ status: "skipped" as const, summary: "the candidate has no launchable entry here" } as Outcome)
                  : run(launch).pipe(Effect.map((evidence) => ({ ...outcome(evidence, "launch checks"), summary: evidence.every((item) => item.exit === 0) ? "the candidate started in its own process and environment" : "the candidate did not start" }))),
              )
              const accepted = yield* step(
                "live_acceptance",
                develop("live_acceptance", `Act as the acceptance tester of the built candidate: exercise each acceptance criterion against it (commands, the launched candidate). The engine just ran these on the candidate and they all passed: ${checks.filter((check) => check.kind !== "launch").map((check) => `${check.command} (${path.relative(candidate.source, check.cwd) || "."})`).join(", ")}. Change no files. Report one line per criterion starting PASS: or FAIL:.`, "review").pipe(
                  Effect.map((result) => {
                    const parsed = acceptance(result.summary, contract.acceptanceCriteria.length)
                    return { status: parsed.ok ? ("passed" as const) : ("failed" as const), summary: result.summary.slice(0, 4000) || "the acceptance session wrote no report", fails: parsed.fails }
                  }),
                ),
              )
              const changed = yield* changes
              const reviewed = yield* step(
                "independent_review",
                develop(
                  "independent_review",
                  `Independently review the candidate's changes against the base commit ${base} for correctness, security, scope and test weakening.${changed.modifiedTests.length > 0 ? ` These existing tests were modified; check none was weakened: ${changed.modifiedTests.join(", ")}.` : ""} Change no files. List each problem on a line starting FINDING:, or write NO FINDINGS.`,
                  "review",
                ).pipe(
                  Effect.flatMap((result) => {
                    const parsed = verdict(result.summary)
                    if (!parsed.decided) return Effect.fail(new RefusedError({ reason: "blocked: the independent review gave no verdict (no FINDING: lines and no NO FINDINGS)" }))
                    return Effect.succeed({ status: parsed.findings.length === 0 ? ("passed" as const) : ("failed" as const), summary: result.summary.slice(0, 4000), findings: parsed.findings })
                  }),
                ),
              )
              const issues = [...accepted.fails, ...reviewed.findings]
              if (issues.length > 0) {
                reviews++
                if (reviews > MAX_REVIEW_ROUNDS) return yield* new RefusedError({ reason: `blocked: acceptance or review still fails after ${MAX_REVIEW_ROUNDS} repair rounds: ${issues.slice(0, 3).join(" ")}` })
                yield* step("repair_findings", scoped("repair_findings", `Repair these acceptance failures and review findings:\n${issues.join("\n")}`))
                instruction = undefined
                continue
              }
              const reverified = yield* step("reverify", checkKinds(["install", "typecheck", "test", "lint", "launch"], "reverify").pipe(Effect.map((evidence) => outcome(evidence, "checks after review"))))
              if (reverified.status === "passed") {
                final = reverified
                break
              }
              failing.push(...(reverified.evidence ?? []).filter((item) => item.exit !== 0))
            }
            const key = signature(failing)
            const output = failing.map((item) => `$ ${item.command} (exit ${item.exit})\n${item.output.slice(-2500)}`).join("\n\n")
            if (seen.has(key) && strategyChanged) return yield* new RefusedError({ reason: "blocked: the same failure remains after a change of strategy" })
            if (seen.has(key)) {
              strategyChanged = true
              yield* step("change_strategy", said("change_strategy", `The previous approach failed twice with the same failure:\n${output}\nChoose a different approach and describe it. Do not change files yet.`))
              instruction = "Implement the changed strategy."
              continue
            }
            seen.add(key)
            yield* step("diagnose", said("diagnose", `These checks fail in the candidate:\n${output}\nDiagnose the cause. Describe it; do not change files yet.`))
            instruction = "Fix the diagnosed cause so the failing checks pass, without weakening them."
          }
          for (const name of ["diagnose", "change_strategy", "repair_findings"] as const)
            if (!ran.has(name) && !passed(name)) yield* setStep(missionID, name, "skipped", { summary: name === "repair_findings" ? "acceptance and review found nothing to repair" : "no failure needed it", contractRevision: revision })

          // Release evidence: the scope is checked once more, then the candidate branch is committed through the broker.
          yield* guard
          const last = yield* problems(false, new Set())
          if (last.stray.length > 0 || last.deleted.length > 0)
            return yield* new RefusedError({ reason: `blocked before commit: ${[...last.stray, ...last.deleted.map((file) => `deleted ${file}`)].join(", ")}` })
          const evidence = yield* step(
            "release_evidence",
            Effect.gen(function* () {
              const broker = (args: ReadonlyArray<string>) => Effect.promise(() => EvolutionCandidate.broker({ source: candidate.source, gitDir, branch, home: candidate.home, args }))
              const added = yield* broker(["add", "-A"])
              if (!added.ok) return yield* new RefusedError({ reason: `blocked: could not stage the candidate's changes: ${(("reason" in added ? added.reason : undefined) ?? added.out ?? "").slice(0, 400)}` })
              const committed = yield* broker(["commit", "-q", "--allow-empty", "-m", `evolve: ${contract.objective.slice(0, 72)}`])
              if (!committed.ok) return yield* new RefusedError({ reason: `blocked: could not commit the candidate: ${(("reason" in committed ? committed.reason : undefined) ?? committed.out ?? "").slice(0, 400)}` })
              const head = yield* broker(["rev-parse", "HEAD"])
              if (!head.ok || !/^[0-9a-f]{40}$/.test(head.out)) return yield* new RefusedError({ reason: "blocked: could not read the candidate commit" })
              const commit = head.out
              const stamped = (final?.evidence ?? []).map((item) => ({ ...item, commit }))
              const bundle = { mission: missionID, branch, base, commit, contractRevision: revision, pins: mission.pins, changed: last.files, evidence: stamped, at: Date.now() }
              yield* Effect.promise(async () => {
                await fs.mkdir(path.join(candidate.root, "evidence"), { recursive: true })
                await fs.writeFile(path.join(candidate.root, "evidence", `${commit}.json`), JSON.stringify(bundle, null, 2))
              })
              return { status: "passed" as const, summary: `candidate commit ${commit.slice(0, 12)} with ${stamped.length} verified checks`, evidence: stamped }
            }),
          )
          yield* guard
          yield* setStep(missionID, "await_approval", "running", { summary: `ready for promotion review: ${evidence.summary}`, contractRevision: revision })
          yield* missions.move(missionID, ["developing"], "awaiting_approval", { reason: null, whenOperation: token })
        })

      /** Settles steps only while this run is still the mission's latest (a replaced run never touches the new run's steps). */
      const settleOwn = (missionID: string, token: string) =>
        Effect.gen(function* () {
          const current = yield* missions.get(missionID).pipe(Effect.option)
          if (current._tag === "Some" && current.value.operationID === token) yield* settleSteps(missionID)
        })
      const runWorkflow = (missionID: string, token: string) =>
        workflow(missionID, token).pipe(
          Effect.catchTag("EvolutionDevelopment.RefusedError", (error) =>
            settleOwn(missionID, token).pipe(Effect.andThen(missions.move(missionID, ["developing"], "blocked", { reason: error.reason, whenOperation: token }))),
          ),
          Effect.catchTag("EvolutionDevelopment.StaleError", () => settleOwn(missionID, token)),
          // A defect (a broken file, a database error) blocks the mission with the reason instead of leaving it developing.
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : settleOwn(missionID, token).pipe(Effect.andThen(missions.move(missionID, ["developing"], "blocked", { reason: `development stopped: ${Cause.pretty(cause).slice(0, 1500)}`, whenOperation: token }))),
          ),
          // Stopped from outside (its session was interrupted, the server is closing): paused, so it can be resumed. A
          // pause, steer or cancel by the person sets its own status after this.
          Effect.onInterrupt(() =>
            settleOwn(missionID, token).pipe(
              Effect.andThen(
                missions.move(missionID, ["developing"], "paused", {
                  reason: "development was interrupted; resume to continue from the last finished step",
                  whenOperation: token,
                }),
              ),
            ),
          ),
          Effect.asVoid,
        )

      const begin = (id: string) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(id)
          if (mission.status !== "candidate_ready" && mission.status !== "blocked" && mission.status !== "paused")
            return yield* new RefusedError({ reason: `the mission is ${mission.status}; development starts once the candidate is ready` })
          if (!(yield* missions.authorization(id))) return yield* new RefusedError({ reason: "the mission's authority has ended (expired or restarted); authorize this mission again" })
          // The previous run's operation id is cleared, so a run that ignored its stop can never pass the guard again.
          const moved = yield* missions.move(id, ["candidate_ready", "blocked", "paused"], "developing", { reason: null, clearOperation: true })
          if (!moved) return yield* new RefusedError({ reason: "the mission changed; try again" })
          // The run acts only while the mission records its operation's id.
          yield* scheduler
            .submit({ class: "evolution", label: `evolve ${mission.branch}: development`, projectID: mission.projectID }, (handle) => runWorkflow(id, handle.id))
            .pipe(
              Effect.flatMap((operationID) => missions.move(id, ["developing"], "developing", { operationID })),
              Effect.catchTag("RuntimeScheduler.QueueFullError", () => missions.move(id, ["developing"], "blocked", { reason: "the evolution queue is full" })),
            )
          return yield* missions.get(id)
        })

      const invalidateFrom = (id: string, from: Evolution.StepName) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          for (const row of yield* stepRows(id))
            if (row.index >= STEPS.indexOf(from)) {
              yield* db.update(EvolutionStepTable).set({ status: "invalidated", time_updated: now }).where(and(eq(EvolutionStepTable.mission_id, id), eq(EvolutionStepTable.name, row.name))).run().pipe(Effect.orDie)
              yield* bus.publish(Evolution.Event.StepChanged, { missionID: id, name: row.name, status: "invalidated" }).pipe(Effect.ignore)
            }
        })

      /** Stops a running operation and waits until it has ended, so its run can no longer act; refuses if it will not stop. */
      const stop = (operationID: string) =>
        Effect.gen(function* () {
          yield* scheduler.cancel(operationID)
          const deadline = Date.now() + 60_000
          while (Date.now() < deadline) {
            const running = yield* scheduler.operations({ status: "running" })
            const queued = yield* scheduler.operations({ status: "queued" })
            if (![...running, ...queued].some((item) => item.id === operationID)) return
            yield* Effect.sleep("100 millis")
          }
          return yield* new RefusedError({ reason: "the running development did not stop within a minute; nothing was changed, try again" })
        })

      const service: Interface = {
        start: (input) =>
          input.origin === "trusted_ui"
            ? lock.withPermit(begin(input.id))
            : Effect.fail(new RefusedError({ reason: "development is started by the person in the trusted interface, not by a model or tool" })),
        steer: (request) =>
          lock.withPermit(
            Effect.gen(function* () {
              if (request.origin !== "trusted_ui") return yield* new RefusedError({ reason: "only the person can steer an evolution mission, through the trusted interface" })
              const mission = yield* missions.get(request.id)
              if (!["candidate_ready", "developing", "paused", "blocked", "awaiting_approval"].includes(mission.status)) return yield* new RefusedError({ reason: `the mission is ${mission.status}` })
              // A mission whose request named no component waits for the person to name them: the new requirements are read for them.
              const unscoped = mission.contract.affectedComponents.length === 0
              const repo = missions.placement.repo
              const named =
                unscoped && repo && request.requirements
                  ? EvolutionContract.contractOf({ request: request.requirements.join("\n"), layout: yield* Effect.promise(() => EvolutionMissions.layoutOf(repo)) })
                  : undefined
              const contract: Evolution.Contract = {
                ...mission.contract,
                ...(named ? { affectedComponents: named.affectedComponents, scope: named.scope, verification: named.verification } : {}),
                ...(request.requirements ? { requirements: request.requirements } : {}),
                ...(request.constraints ? { constraints: request.constraints } : {}),
                ...(request.acceptanceCriteria ? { acceptanceCriteria: request.acceptanceCriteria } : {}),
              }
              if (JSON.stringify(contract) === JSON.stringify(mission.contract)) return yield* new RefusedError({ reason: "nothing in the contract changed" })
              // A running workflow is stopped (its session interrupted) and waited for before the contract changes.
              if (mission.status === "developing" && mission.operationID) {
                yield* stop(mission.operationID)
                yield* missions.move(request.id, ["developing", "paused"], "blocked", { reason: "requirements changed: restarting on the new contract", whenOperation: mission.operationID })
              }
              if (mission.status === "awaiting_approval") yield* missions.move(request.id, ["awaiting_approval"], "blocked", { reason: "requirements changed: the upgrade must be re-verified" })
              yield* missions.revise(request.id, contract)
              // The new revision makes every step from the failing tests on stale; mark them so the evidence is not reused.
              yield* invalidateFrom(request.id, unscoped ? "inspect" : "failing_tests")
              const current = yield* missions.get(request.id)
              if (current.status === "paused") return current
              if (current.status !== "blocked" && current.status !== "candidate_ready") return current
              // The steer stands even if development cannot restart now (no authority): the mission says why.
              return yield* begin(request.id).pipe(
                Effect.catchTag("EvolutionDevelopment.RefusedError", (error) =>
                  missions.move(request.id, ["blocked", "candidate_ready"], "blocked", { reason: `requirements changed; development did not restart: ${error.reason}` }).pipe(Effect.andThen(missions.get(request.id))),
                ),
              )
            }),
          ),
        steps: (id) => stepRows(id).pipe(Effect.map((rows) => rows.map(toStep))),
        pause: (input) =>
          lock.withPermit(
            Effect.gen(function* () {
              if (input.origin !== "trusted_ui") return yield* new RefusedError({ reason: "only the person can pause development, through the trusted interface" })
              const mission = yield* missions.get(input.id)
              if (mission.status !== "developing") return yield* new RefusedError({ reason: `the mission is ${mission.status}, not developing` })
              if (mission.operationID) yield* stop(mission.operationID)
              yield* missions.move(input.id, ["developing", "paused"], "paused", { reason: "paused by the person; resume to continue from the last finished step", ...(mission.operationID ? { whenOperation: mission.operationID } : {}) })
              return yield* missions.get(input.id)
            }),
          ),
        invalidate: (id, from) => invalidateFrom(id, from),
        exclusive: (effect) => lock.withPermit(effect),
        examine: (id, kind) =>
          Effect.gen(function* () {
            const mission = yield* missions.get(id)
            const candidate = mission.candidate
            if (!candidate) return yield* new RefusedError({ reason: "the mission has no candidate" })
            if (!(yield* missions.authorization(id))) return yield* new RefusedError({ reason: "the mission's authority ended; authorize it again to verify" })
            const env = Object.fromEntries(Object.entries(EvolutionCandidate.environment(candidate, { missionID: id })).flatMap((entry) => (typeof entry[1] === "string" ? [[entry[0], entry[1]]] : []))) as Record<string, string>
            const base = mission.base ?? mission.pins?.commit ?? "HEAD"
            const instruction = {
              acceptance: "Act as the acceptance tester of the built candidate: exercise each acceptance criterion against it (commands, the launched candidate). Change no files. Report one line per criterion starting PASS: or FAIL:.",
              adversarial: "Act as an adversarial tester: for each acceptance criterion and requirement, try edge cases, bad input, interruptions and misuse against the built candidate to break it. Change no files. Report one line per criterion starting PASS: (it held) or FAIL: (how it broke).",
              review: `Independently review the candidate's changes against the base commit ${base} for correctness, security, scope and test weakening. Change no files. List each problem on a line starting FINDING:, or write NO FINDINGS.`,
            }[kind]
            const result = yield* developer.develop({
              mission,
              step: kind === "review" ? "independent_review" : "live_acceptance",
              instruction: `${instruction}\n\n${reviewNote(base)}\n\n${brief(mission.contract)}`,
              role: "review",
              env,
              onSession: (sessionID) =>
                Effect.gen(function* () {
                  confineSession(sessionID, "review", candidate)
                  yield* missions.confine(id, { id: sessionID, role: "review" })
                }),
            })
            if (kind === "review") {
              const parsed = verdict(result.summary)
              return { summary: result.summary.slice(0, 4000), passed: parsed.decided && parsed.findings.length === 0, findings: parsed.decided ? parsed.findings : ["FINDING: the review gave no verdict"] }
            }
            const parsed = acceptance(result.summary, mission.contract.acceptanceCriteria.length)
            return { summary: result.summary.slice(0, 4000), passed: parsed.ok, findings: parsed.fails }
          }),
        run: bus.subscribe(Evolution.Event.MissionChanged).pipe(
          Stream.filter((event) => event.data.status === "candidate_ready"),
          Stream.runForEach((event) => lock.withPermit(begin(event.data.missionID)).pipe(Effect.ignore)),
        ),
      }
      return Service.of(service)
    }),
  )

/**
 * The default developer. The development role uses one stable session per mission, located in the candidate worktree;
 * each review gets a fresh session. The engine confines a session before it is prompted. Each step is a prompt to the
 * stable harness, which uses its own agents, skills and orchestration; the step resumes the session until it is idle
 * (an interrupt reaches the session too) and reads the assistant reply this step produced.
 */
export const sessionDeveloper = (sessions: Session.Interface): Developer => ({
  develop: (input) =>
    Effect.gen(function* () {
      const candidate = input.mission.candidate
      if (!candidate) return yield* new RefusedError({ reason: "the mission has no candidate" })
      const existing = input.role === "develop" ? (input.mission.developmentSessionID as SessionSchema.ID | undefined) : undefined
      const reused = existing ? yield* sessions.get(existing).pipe(Effect.option) : undefined
      const sessionID =
        reused && reused._tag === "Some"
          ? reused.value.id
          : yield* sessions
              .create({
                location: Location.Ref.make({ directory: AbsolutePath.make(candidate.source) }),
                title: `Evolution ${input.mission.branch}: ${input.role === "review" ? input.step.replaceAll("_", " ") : "development"}`.slice(0, 120),
                metadata: { evolution_mission: input.mission.id, evolution_role: input.role },
              })
              .pipe(Effect.map((session) => session.id), Effect.orDie)
      yield* input.onSession(sessionID)
      yield* sessions.environment({ sessionID, variables: input.env }).pipe(Effect.ignore)
      const latest = sessions.messages({ sessionID, order: "desc", type: "assistant", limit: 1 }).pipe(
        Effect.map((items) => items[0]),
        Effect.orElseSucceed(() => undefined),
      )
      const before = yield* latest
      yield* sessions
        .prompt({ sessionID, text: `[/evolve ${input.mission.branch} · ${input.step}]\n${input.instruction}`, resume: false })
        .pipe(Effect.mapError((error) => new RefusedError({ reason: `could not prompt the development session: ${String(error)}` })))
      const finished = yield* sessions.resume(sessionID).pipe(
        Effect.onInterrupt(() => sessions.interrupt(sessionID)),
        Effect.timeoutOption(MODEL_STEP_MS),
        Effect.mapError((error) => new RefusedError({ reason: `the development session failed: ${String(error)}` })),
      )
      if (finished._tag === "None") {
        yield* sessions.interrupt(sessionID)
        return yield* new RefusedError({ reason: `blocked: the ${input.step.replaceAll("_", " ")} step did not finish within ${MODEL_STEP_MS / 60_000} minutes` })
      }
      const after = yield* latest
      const text = after && after.id !== before?.id ? SubagentCompletion.text(after) : SubagentCompletion.NO_TEXT
      return { summary: text === SubagentCompletion.NO_TEXT ? "" : text, sessionID }
    }),
})

export const layer = makeLayer()

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node, RuntimeScheduler.node, EvolutionMissions.node, Session.node] })
