export * as EvolutionPlugin from "./plugin.js"

import { HarnessFirewall } from "../../harness/firewall.js"
import { existsSync } from "fs"
import { appendFile, mkdir, writeFile } from "fs/promises"
import path from "path"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { AbsolutePath } from "@opencode/schema/schema"
import { Orchestration } from "@opencode/schema/orchestration"
import { FSUtil } from "@opencode/util/fs-util"
import { AppProcess } from "@opencode/util/process"
import { Duration, Effect, Option, Schedule, Schema } from "effect"
import os from "os"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Flag } from "../../flag.js"
import { Location } from "../../location.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { HarnessVersions } from "../../version/record.js"
import { LaptopCards } from "../laptop/cards.js"
import { LaptopCdp } from "../laptop/cdp.js"
import { LaptopMacro } from "../laptop/macro.js"
import { LaptopPanic } from "../laptop/panic.js"
import { LaptopSystem } from "../laptop/system.js"
import { OrchestrationDepth } from "../depth.js"
import { OrchestrationEval } from "../eval.js"
import { OrchestrationLedger } from "../ledger.js"
import { OrchestrationLessons } from "../lessons.js"
import { OrchestrationRun } from "../run.js"
import { OrchestrationSettings } from "../settings.js"
import { OrchestrationVault } from "../vault.js"
import { EvolutionRadar } from "./radar.js"
import { EvolutionScout } from "./scout.js"
import { EvolutionBrief } from "./brief.js"
import { EvolutionAsset } from "./asset.js"
import { EvolutionEvolve } from "./evolve.js"
import { EvolutionRealTrial } from "./real-trial.js"
import { EvolutionTry } from "./try.js"
import { EvolutionUpgrade } from "./upgrade.js"
import { EvolutionDrift } from "./drift.js"
import { EvolutionReport } from "./report.js"
import { BudgetLedger } from "../../budget/ledger.js"
import { IdentityStamp } from "../../identity-stamp.js"

/**
 * Self-upgrade tools for the Dev agent (`H1.3`). The agent can scout for pain, scan the stack, and propose, but a promotion is
 * always the supervisor's act after the tournament and, for core changes, a human's click. Every action asks first, and none
 * runs unattended.
 */

export const ACTION = "orchestration_evolve"

export const EvolveInput = Schema.Struct({
  action: Schema.Literals(["status", "scout", "radar", "prune", "sweep", "proposals", "upgrade", "try", "evolve", "asset", "approve", "rollback", "drift", "resume", "report"]),
  goal: Schema.optionalKey(Schema.String).annotate({ description: "What the upgrade should achieve (upgrade)." }),
  risk: Schema.optionalKey(Schema.Literals(["low", "high"])).annotate({
    description: "high for changes to the runner, memory format, OS drivers, permissions or the supervisor; a human then approves. Inferred from the goal when omitted.",
  }),
  kind: Schema.optionalKey(Schema.Literals(["config", "skill", "memory"])).annotate({ description: "What kind of file changes (asset)." }),
  file: Schema.optionalKey(Schema.String).annotate({ description: "Absolute path of the config, SKILL.md or memory file to change (asset)." }),
  content: Schema.optionalKey(Schema.String).annotate({ description: "The file's whole new text (asset)." }),
  force: Schema.optionalKey(Schema.Boolean).annotate({ description: "Scan even if one ran within the week (scout, radar)." }),
})

const stateFile = (home: string) => path.join(home, "scout.json")

const State = Schema.Struct({
  lastScout: Schema.optionalKey(Schema.Number),
  lastRadar: Schema.optionalKey(Schema.Number),
  proposals: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      trigger: Schema.Literals(["pain", "radar", "manual"]),
      title: Schema.String,
      goal: Schema.String,
      risk: Schema.Literals(["low", "high"]),
      evidence: Schema.Array(Schema.String),
      fingerprint: Schema.String,
    }),
  ),
})
const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(State))

/** A task with a project to copy (`V12`) runs dry on that copy; every other task runs as the frozen vault does. */
const executorFor = (runner: string) => {
  const plain = EvolutionUpgrade.commandExecutor(runner)
  const real = EvolutionRealTrial.executor(runner)
  return (slotDir: string) => (task: OrchestrationVault.Task, workdir: string) => (task.target ? real(slotDir)(task, workdir) : plain(slotDir)(task, workdir))
}

export const Plugin = {
  id: "opencode.orchestration.evolution",
  effect: Effect.fn("EvolutionPlugin.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const permission = yield* Permission.Service
    const orchestration = yield* OrchestrationRun.Service
    const ledger = yield* OrchestrationLedger.Service
    const versions = yield* Effect.serviceOption(HarnessVersions.Service)
    const sessions = yield* Session.Service
    const models = yield* Model.Service
    const proc = yield* AppProcess.Service
    const fsutil = yield* FSUtil.Service

    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload().pipe(Effect.asVoid))
    const enabled = () => flags.resolve(loaded.entries).orchestration.enabled
    const settings = () => OrchestrationSettings.read(loaded.entries)
    const home = () => LaptopMacro.home()

    const readState = Effect.promise(() => Bun.file(stateFile(home())).text().catch(() => "")).pipe(
      Effect.map((text): typeof State.Type => Option.getOrElse(decodeState(text), () => ({ proposals: [] }))),
    )
    const writeState = (state: typeof State.Type) =>
      Effect.promise(async () => {
        await Bun.write(stateFile(home()), JSON.stringify(state, null, 2))
      })

    /** A promotion is a human decision: no unattended run, and every action is a fresh question. */
    const askHuman = (context: Parameters<typeof Permission.invocation>[0], summary: string) =>
      Effect.gen(function* () {
        if ((yield* Permission.Unattended) !== undefined) return yield* new ToolFailure({ message: "Self-upgrade is refused without a human present" })
        yield* permission
          .assert({ action: ACTION, resources: [`${summary} [${crypto.randomUUID()}]`], ...Permission.invocation(context) })
          .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
      })

    /** `V19`: a version's code checked out once under `<home>/drift/<id>`, from the repository the known-good record names. */
    const versionSlot = (id: string) =>
      Effect.promise(async () => {
        const dir = path.join(home(), "drift", id)
        if (await Bun.file(path.join(dir, ".git", "HEAD")).exists()) return dir
        const manifest = await Bun.file(path.join(home(), "versions", id, "manifest.json")).json().catch(() => undefined)
        const good = await Bun.file(path.join(home(), "versions", "KNOWN_GOOD")).json().catch(() => undefined)
        const repo = typeof good?.repo === "string" ? good.repo : path.join(home(), "current")
        if (typeof manifest?.commit !== "string") return undefined
        const git = (...args: string[]) => Bun.spawn(["git", ...args], { env: process.env, stdout: "ignore", stderr: "ignore" }).exited
        if ((await git("clone", "--shared", "--no-checkout", repo, dir)) !== 0) return undefined
        return (await git("-C", dir, "checkout", "--detach", manifest.commit)) === 0 ? dir : undefined
      })

    const drift = (context?: { readonly sessionID: string }) =>
      Effect.gen(function* () {
        const deps = yield* depsFor(context)
        const folders = yield* Effect.promise(() =>
          Array.fromAsync(new Bun.Glob("hv_*").scan({ cwd: path.join(home(), "versions"), onlyFiles: false })).catch(() => [] as string[]),
        )
        const good = yield* Effect.promise(() => Bun.file(path.join(home(), "versions", "KNOWN_GOOD")).json().catch(() => undefined))
        const compare = [...new Set([folders.toSorted()[0], typeof good?.id === "string" ? good.id : undefined].filter((id) => id !== undefined))]
        return yield* EvolutionDrift.check({
          home: home(),
          now: Date.now(),
          tasks: yield* OrchestrationVault.load(path.join(home(), "eval-vault")).pipe(Effect.provideService(FSUtil.Service, fsutil), Effect.orElseSucceed(() => [])),
          slot: (version) => (version === "running" ? Effect.succeed(path.join(home(), "current")) : versionSlot(version)),
          score: (slot, tasks) => deps.evaluate(slot, tasks).pipe(Effect.map((card) => card.score)),
          compare,
        })
      })

    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action === ACTION && event.effect === "allow") event.effect = "ask"
      }),
    )

    // The tournament and the pipeline's services, built once per call from the live settings.
    const depsFor = (context?: { readonly sessionID: string }) =>
      Effect.gen(function* () {
        const evolution = settings().evolution
        // The daemon has no calling session: its green-slot lead runs on the default agent and model.
        const caller = context ? yield* sessions.get(context.sessionID as never) : undefined
        const deps: EvolutionUpgrade.Deps = {
          home: home(),
          revive: EvolutionUpgrade.reviveCli(home()),
          shell: EvolutionUpgrade.shellIn(),
          // `V15`: the swap waits until no session but the caller's is working, polling for up to two minutes.
          idle: Effect.gen(function* () {
            for (let waited = 0; waited <= 120; waited += 5) {
              const busy = [...(yield* sessions.active)].filter((id) => id !== context?.sessionID)
              if (busy.length === 0) return true
              yield* Effect.sleep("5 seconds")
            }
            return false
          }),
          tasks: OrchestrationVault.load(path.join(home(), "eval-vault")).pipe(
            Effect.provideService(FSUtil.Service, fsutil),
            Effect.mapError((error) => new EvolutionUpgrade.UpgradeError({ message: `The eval vault is not usable: ${error.message}` })),
            // `V12`: with the flag on, the person's own recent work joins the frozen tasks.
            Effect.flatMap((frozen) =>
              Effect.gen(function* () {
                // `V19`: holdout tasks never reach a tournament; only the weekly drift check sees them.
                const seen = EvolutionDrift.visible(frozen)
                if (!(yield* flags.enabled("real_trial"))) return seen
                return [...seen, ...EvolutionRealTrial.tasks(yield* ledger.recentPassed(20), evolution.checks)]
              }),
            ),
          ),
          evaluate: (slot, tasks) =>
            evolution.runner
              ? EvolutionUpgrade.evaluateWith(proc, fsutil, executorFor(evolution.runner))(slot, tasks)
              : Effect.die(new Error("experimental.orchestration.evolution.runner is not set")),
          // Three runs of every task per slot cost three times as much, so the paired comparison is opt-in (`judge_v2`).
          ...((yield* flags.enabled("judge_v2"))
            ? {
                results: (slot: string, tasks: ReadonlyArray<OrchestrationVault.Task>) =>
                  evolution.runner
                    ? EvolutionUpgrade.resultsWith(proc, fsutil, executorFor(evolution.runner))(slot, tasks)
                    : Effect.die(new Error("experimental.orchestration.evolution.runner is not set")),
              }
            : {}),
          work: (greenDir, request) =>
            Effect.gen(function* () {
              // The agent tree works inside the green slot: a session whose Location is that checkout.
              const lead = yield* sessions.create({
                location: Location.Ref.make({ directory: AbsolutePath.make(greenDir) }),
                ...(caller?.agent ? { agent: caller.agent } : {}),
                ...(caller?.model ? { model: caller.model } : {}),
                title: `Upgrade: ${request.goal.slice(0, 60)}`,
              })
              yield* orchestration
                .run(
                  { mission: EvolutionBrief.make(request), acceptance: request.checks.map((check) => `\`${check}\` passes`), writeScope: ["**"] },
                  { sessionID: lead.id, ...(caller?.agent ? { agent: caller.agent } : {}) },
                )
                .pipe(Effect.mapError((error) => new EvolutionUpgrade.UpgradeError({ message: `The agent tree failed: ${String((error as { message?: string }).message ?? error)}` })))
            }).pipe(Effect.mapError((error) => (error instanceof EvolutionUpgrade.UpgradeError ? error : new EvolutionUpgrade.UpgradeError({ message: String((error as { message?: string }).message ?? error) })))),
          // The Upgrade Card opens as a small window; no answer within ten minutes leaves the decision pending.
          approve: (card) =>
            LaptopCards.serve(card, {
              timeout: Duration.minutes(10),
              open: (url) => {
                const browser = LaptopCdp.executable()
                return (browser ? LaptopSystem.launch(browser, [`--app=${url}`, "--window-size=460,460"]) : LaptopSystem.launch("xdg-open", [url])).pipe(Effect.ignore)
              },
            }).pipe(
              Effect.map((answer) => answer.action === "approve"),
              Effect.orElseSucceed(() => false),
            ),
        }
        return deps
      })

    // A rescan replaces the pain or radar proposals; what it replaces is appended here first so the history is kept (B-46).
    const archiveProposals = (replaced: ReadonlyArray<unknown>) =>
      replaced.length === 0
        ? Effect.void
        : Effect.promise(async () => {
            await mkdir(home(), { recursive: true })
            await appendFile(path.join(home(), "proposals.archive.jsonl"), replaced.map((item) => `${JSON.stringify({ at: Date.now(), ...(item as object) })}\n`).join(""))
          })

    const scout = (force: boolean, directory: string) =>
      Effect.gen(function* () {
        const state = yield* readState
        const now = Date.now()
        if (!force && !EvolutionScout.due(state.lastScout, now)) return { ran: false as const, proposals: state.proposals }
        // Memory is pruned on the same weekly rhythm, after the scan has read what the lessons say.
        const lessons = yield* ledger.recentLessons(500)
        const found = EvolutionScout.cluster(lessons.map((lesson) => ({ text: lesson.text, at: lesson.time_created })), { now })
        const kept = [...found, ...state.proposals.filter((item) => item.trigger !== "pain")]
        yield* archiveProposals(state.proposals.filter((item) => item.trigger === "pain"))
        yield* writeState({ ...state, lastScout: now, proposals: kept })
        yield* prune(directory)
        return { ran: true as const, proposals: kept }
      })

    const radar = (force: boolean, directory: string) =>
      Effect.gen(function* () {
        const state = yield* readState
        const now = Date.now()
        if (!force && !EvolutionScout.due(state.lastRadar, now)) return { ran: false as const, proposals: state.proposals }
        const manifests = yield* Effect.forEach(["package.json", "packages/core/package.json"], (file) =>
          Effect.promise(() => Bun.file(path.join(directory, file)).text().catch(() => "")),
        )
        const deps = manifests.flatMap((text) => EvolutionRadar.dependencies(text))
        const fromPackages = yield* EvolutionRadar.packageProposals(deps, settings().evolution.watch, (name) => EvolutionRadar.registryLatest(name))
        const catalog = (yield* models.available()).flatMap((model) => {
          const price = model.cost[0]
          return price && price.input > 0 ? [{ providerID: String(model.providerID), id: String(model.modelID), input: price.input, output: price.output, context: model.limit.context }] : []
        })
        const tiers = Object.entries(settings().tiers).flatMap(([tier, ref]) => {
          const model = catalog.find((item) => item.providerID === String(ref?.providerID) && item.id === String(ref?.id))
          return model ? [{ tier, model }] : []
        })
        // Catalog and pricing ingestor (`H1.1.2`): what moved since the last scan, remembered beside the harness.
        const snapshotFile = path.join(home(), "catalog-snapshot.json")
        const previous = EvolutionRadar.parseSnapshot(yield* Effect.promise(() => Bun.file(snapshotFile).text().catch(() => "")))
        const changes = Object.keys(previous).length === 0 ? [] : EvolutionRadar.diffSnapshots(previous, EvolutionRadar.snapshotOf(catalog))
        yield* Effect.promise(async () => {
          await mkdir(home(), { recursive: true })
          await writeFile(snapshotFile, JSON.stringify(EvolutionRadar.snapshotOf(catalog), null, 2))
        })
        const found = [...fromPackages, ...EvolutionRadar.modelProposals(tiers, catalog), ...EvolutionRadar.changeProposals(tiers, changes)]
        const kept = [...state.proposals.filter((item) => item.trigger !== "radar"), ...found]
        yield* archiveProposals(state.proposals.filter((item) => item.trigger === "radar"))
        yield* writeState({ ...state, lastRadar: now, proposals: kept })
        return { ran: true as const, proposals: kept }
      })

    /** The directory a lesson path (maybe a glob like `src/pay/*`) points into. */
    const pathExists = (directory: string) => (target: string) => {
      const base = target.split(/[*?[{]/)[0]?.replace(/\/+$/, "") ?? ""
      return existsSync(path.join(directory, base || "."))
    }

    /** Drops stale, duplicate, expired and surplus lessons after archiving their text, so memory stays bounded (`H6.3`). */
    const prune = (directory: string) =>
      Effect.gen(function* () {
        const rows = yield* ledger.recentLessons(2000)
        const removals = OrchestrationLessons.plan(
          rows.map((row) => ({ id: row.id, nodeID: row.node_id, paths: row.paths, text: row.text, at: row.time_created })),
          { now: Date.now(), exists: pathExists(directory) },
        )
        if (removals.length === 0) return { removed: 0, reasons: {} as Record<string, number> }
        const byID = new Map(rows.map((row) => [row.id, row]))
        const archive = path.join(home(), "lessons-archive")
        yield* Effect.promise(async () => {
          await mkdir(archive, { recursive: true })
          await writeFile(
            path.join(archive, `${Date.now()}.json`),
            JSON.stringify(removals.map((removal) => ({ ...removal, text: byID.get(removal.id)?.text, paths: byID.get(removal.id)?.paths })), null, 2),
          )
        })
        const groups = Map.groupBy(removals, (removal) => byID.get(removal.id)?.run_id ?? "")
        yield* Effect.forEach(
          [...groups].filter((entry) => entry[0] !== ""),
          ([runID, items]) => ledger.pruneLessons(runID as Orchestration.RunID, items.map((item) => item.id)),
          { discard: true },
        )
        const reasons = Object.fromEntries([...Map.groupBy(removals, (removal) => removal.reason)].map(([reason, items]) => [reason, items.length]))
        return { removed: removals.length, reasons }
      })

    const summarize = (proposals: ReadonlyArray<EvolutionScout.Proposal>) =>
      proposals.map((item) => `- [${item.risk}] ${item.title}\n  ${item.goal}${item.evidence.length ? `\n  evidence: ${item.evidence.slice(0, 2).join(" | ")}` : ""}`).join("\n") || "no proposals"

    /**
     * The autonomous evolution daemon: when the supervisor says a scan is due (daily, or after a failed run), scan the
     * stack and try the first low-risk proposal through the normal pipeline (green slot, protected-path guard, checks,
     * vault tournament, the supervisor's own re-check). High-risk proposals are never tried here; they stay in the list for
     * a human's `upgrade` and card.
     */
    const autoEvolve = Effect.gen(function* () {
      const evolution = settings().evolution
      if (!enabled() || !evolution.auto || !evolution.runner || LaptopPanic.engaged()) return
      // `V19`: once a week, before anything new is tried, check the running version against the factory and known-good.
      if (yield* EvolutionDrift.due(home(), Date.now())) {
        const report = yield* drift()
        yield* Effect.logInfo("evolution drift check", { scores: report.scores, paused: report.paused })
      }
      // Item 0.6: the daemon runs with a normal task's purpose, so it checks drift but never upgrades the harness on its
      // own; harness code changes only through a manually started /evolve (item 3.4).
      if (HarnessFirewall.purpose() === "task") return
      const result = yield* EvolutionUpgrade.runDue({
        revive: EvolutionUpgrade.reviveCli(home()),
        scan: radar(true, evolution.mergeInto ?? process.cwd()).pipe(Effect.map((found) => found.proposals)),
        upgrade: (proposal) =>
          Effect.gen(function* () {
            return yield* EvolutionUpgrade.run(yield* depsFor(), {
              // `V9`: a tick that died resumes the same day; a new day is a new run.
              id: `daemon-${proposal.id}-${new Date().toISOString().slice(0, 10)}`,
              goal: proposal.goal,
              risk: "low",
              checks: evolution.checks,
              ...(evolution.mergeInto ? { mergeInto: evolution.mergeInto } : {}),
            })
          }),
      })
      yield* Effect.logInfo("evolution daemon", { result: result.status, reason: result.reason })
    })
    // Low priority: the first look is a minute after start, then twice an hour; one failure never stops the loop.
    yield* autoEvolve.pipe(
      Effect.catchCause((cause) => Effect.logWarning("evolution daemon failed", cause)),
      Effect.repeat(Schedule.spaced(Duration.minutes(30))),
      Effect.delay(Duration.minutes(1)),
      Effect.forkScoped,
    )

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled()) return
        editor.add({
          name: "evolve",
          description:
            "Self-upgrade of this harness through the blue/green supervisor: scout recurring failures, scan the stack for updates, and run an upgrade (green slot, protected-path guard, checks, frozen-vault tournament, a one-click card for core changes). Promotion is the supervisor's; rollback is one command.",
          input: EvolveInput,
          options: { namespace: "orchestration", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (Orchestration.isNodeSession(context.sessionID as never))
                return yield* new ToolFailure({ message: "Orchestration nodes cannot change the harness; ask the lead" })
              if (LaptopPanic.engaged()) return yield* new ToolFailure({ message: LaptopPanic.REFUSAL })
              const directory = (yield* sessions.get(context.sessionID as never)).location?.directory ?? process.cwd()

              if (input.action === "status" || input.action === "proposals") {
                const state = yield* readState
                const status = input.action === "status" ? yield* EvolutionUpgrade.reviveCli(home())(["status"]) : undefined
                return { content: status ? `${status.stdout.trim()}\n\n${summarize(state.proposals)}` : summarize(state.proposals) }
              }
              if (input.action === "scout" || input.action === "radar") {
                yield* askHuman(context, `${input.action} for upgrade proposals`)
                const found = input.action === "scout" ? yield* scout(input.force ?? false, String(directory)) : yield* radar(input.force ?? false, String(directory))
                return { content: `${found.ran ? "scanned now" : "last scan is under a week old; pass force to rescan"}\n${summarize(found.proposals)}` }
              }
              if (input.action === "sweep") {
                yield* askHuman(context, "measure the best delegation depth per domain on the frozen vault")
                const runner = settings().evolution.runner
                if (!runner) return yield* new ToolFailure({ message: "Set experimental.orchestration.evolution.runner so the sweep can run the vault." })
                const tasks = yield* OrchestrationVault.load(path.join(home(), "eval-vault")).pipe(
                  Effect.provideService(FSUtil.Service, fsutil),
                  Effect.mapError((error) => new ToolFailure({ message: `The eval vault is not usable: ${error.message}` })),
                )
                const slot = path.join(home(), "current")
                const domains = [...Map.groupBy(tasks, (task) => OrchestrationDepth.domainOf(task.domain))]
                const policy = yield* OrchestrationDepth.read(home())
                const learned = yield* Effect.forEach(domains, ([domain, group]) =>
                  OrchestrationEval.sweep([1, 2, 3, 4], (depth) =>
                    EvolutionUpgrade.resultsWith(proc, fsutil, EvolutionUpgrade.commandExecutor(runner, { DEPTH: String(depth) }))(slot, group),
                  ).pipe(
                    Effect.provideService(FSUtil.Service, fsutil),
                    Effect.orDie,
                    Effect.map((rows) => ({ domain, rows, entry: OrchestrationDepth.fromSweep(domain, rows) })),
                  ),
                )
                yield* OrchestrationDepth.write(home(), Object.assign({}, policy, ...learned.map((item) => item.entry)))
                return { content: learned.map((item) => `${item.domain}: ${item.rows.map((row) => `N=${row.depth} score ${row.score.toFixed(2)} cost ${row.cost.toFixed(2)} merge failures ${row.mergeFailures}`).join("; ")} → depth ${item.entry[item.domain]?.depth ?? "unchanged"}`).join("\n") }
              }
              if (input.action === "prune") {
                yield* askHuman(context, "prune stale and duplicate lessons")
                const pruned = yield* prune(String(directory))
                return { content: pruned.removed === 0 ? "nothing to prune" : `pruned ${pruned.removed} lessons (${JSON.stringify(pruned.reasons)}); archived under ${path.join(home(), "lessons-archive")}` }
              }
              if (input.action === "drift") {
                yield* askHuman(context, "drift: score the running, factory and known-good versions on the holdout")
                const report = yield* drift(context)
                return { content: JSON.stringify(report) }
              }
              if (input.action === "resume") {
                yield* askHuman(context, "resume applies after a drift pause")
                return { content: (yield* EvolutionDrift.resume(home(), Date.now())) ? "applies resumed; the pause file is kept beside it" : "applies were not paused" }
              }
              if (input.action === "report") {
                const since = Date.now() - EvolutionReport.MONTH
                const budget = yield* Effect.serviceOption(BudgetLedger.Service)
                const identity = yield* Effect.serviceOption(IdentityStamp.Service)
                const cost =
                  budget._tag === "Some" && identity._tag === "Some" ? (yield* budget.value.totals("person", yield* identity.value.person(), since)).cost : 0
                const report = EvolutionReport.build({
                  since,
                  outcomes: yield* ledger.outcomesSince(since),
                  cost,
                  versions: versions._tag === "Some" ? yield* versions.value.history(1000) : [],
                })
                return { content: EvolutionReport.render(report, since) }
              }
              if (input.action === "evolve") {
                yield* askHuman(context, "evolve: try the low-risk fixes the failures point to, and archive each")
                const evolution = settings().evolution
                if (!evolution.runner) return yield* new ToolFailure({ message: "Set experimental.orchestration.evolution.runner so the tournament can run the vault on both slots." })
                const deps = yield* depsFor(context)
                const done = yield* EvolutionEvolve.run({
                  home: home(),
                  scan: scout(true, String(directory)).pipe(Effect.map((found) => found.proposals)),
                  attempt: (proposal) =>
                    EvolutionTry.run(deps, { goal: proposal.goal, risk: "low", checks: evolution.checks, ...(evolution.mergeInto ? { mergeInto: evolution.mergeInto } : {}) }).pipe(Effect.map((tried) => tried.outcome)),
                })
                return { content: JSON.stringify(done) }
              }
              if (input.action === "asset") {
                if (!input.kind || !input.file || input.content === undefined) return yield* new ToolFailure({ message: "asset needs kind, file and content" })
                const change: EvolutionAsset.Change = { kind: input.kind, file: input.file, content: input.content }
                // The two folders a candidate environment can stand in for: the config folder and the harness home.
                const roots = [
                  { live: process.env.OPENCODE_CONFIG_DIR ?? path.join(os.homedir(), ".config", "opencode"), env: "OPENCODE_CONFIG_DIR" },
                  { live: home(), env: "OPENCODE_HARNESS_HOME" },
                ]
                const root = roots.find((item) => change.file.startsWith(item.live + path.sep))
                const why = EvolutionAsset.refusal(change) ?? (root ? undefined : "the file must be inside the config folder or the harness home")
                if (why || !root) return { content: JSON.stringify({ status: "refused", reasons: [why] }) }
                if (Option.isNone(versions)) return yield* new ToolFailure({ message: "Version records are not available here, so a kept change could not be recorded." })
                const evolution = settings().evolution
                if (!evolution.runner) return yield* new ToolFailure({ message: "Set experimental.orchestration.evolution.runner so the tournament can run the vault on both slots." })
                yield* askHuman(context, `change ${change.kind} file ${change.file}`)
                const deps = yield* depsFor(context)
                const stable = path.join(home(), "slots", String(JSON.parse((yield* deps.revive(["status"])).stdout.trim().split("\n").at(-1) ?? "{}").stable ?? "blue"))
                const variant = (changed: boolean) =>
                  Effect.gen(function* () {
                    const tasks = yield* deps.tasks
                    return yield* EvolutionUpgrade.resultsWith(proc, fsutil, (slot) =>
                      EvolutionUpgrade.commandExecutor(evolution.runner!, {}, process.env, (isolated) =>
                        EvolutionAsset.seed({ live: root.live, scratch: isolated[root.env]!, file: change.file, ...(changed ? { change } : {}) }),
                      )(slot),
                    )(stable, tasks)
                  })
                const done = yield* EvolutionAsset.run({
                  change,
                  risk: input.risk ?? "low",
                  home: home(),
                  results: (which) => variant(which === "changed").pipe(Effect.orDie),
                  // The version table has no memory kind; a memory file is recorded as config, and `what` names it.
                  record: (entry) => versions.value.record({ ...entry, kind: entry.kind === "memory" ? "config" : entry.kind, madeBy: "evolve" }),
                })
                return { content: JSON.stringify(done) }
              }
              if (input.action === "rollback") {
                yield* askHuman(context, "roll the harness back to the stable slot")
                yield* EvolutionUpgrade.reviveCli(home())(["rollback"])
                return { content: "rolled back to the stable slot" }
              }
              if (input.action === "approve") {
                yield* askHuman(context, "approve the pending upgrade")
                const done = yield* EvolutionUpgrade.approvePending(yield* depsFor(context), path.join(home(), "decision.json")).pipe(
                  Effect.mapError((error) => new ToolFailure({ message: error.message, error })),
                )
                return { content: JSON.stringify(done) }
              }
              if (!input.goal) return yield* new ToolFailure({ message: "upgrade needs a goal" })
              const risk = input.risk ?? EvolutionScout.riskOf(input.goal)
              yield* askHuman(context, `upgrade (${risk} risk): ${input.goal.slice(0, 120)}`)
              const evolution = settings().evolution
              if (!evolution.runner) return yield* new ToolFailure({ message: "Set experimental.orchestration.evolution.runner so the tournament can run the vault on both slots." })
              const request = {
                goal: input.goal,
                risk,
                checks: evolution.checks,
                ...(evolution.mergeInto ? { mergeInto: evolution.mergeInto } : {}),
              }
              // `V11`: `try` judges failing checks against the stable slot and leaves a receipt.
              if (input.action === "try") {
                const tried = yield* EvolutionTry.run(yield* depsFor(context), request).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
                return { content: JSON.stringify({ ...tried.outcome, receipt: tried.file, checks: tried.receipt.checks }) }
              }
              const outcome = yield* EvolutionUpgrade.run(yield* depsFor(context), request).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
              return { content: JSON.stringify(outcome) }
            }).pipe(
              Effect.mapError((error) => (error instanceof ToolFailure ? error : new ToolFailure({ message: error.message, error }))),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
