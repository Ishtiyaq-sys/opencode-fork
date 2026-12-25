export * as ConfigLearningPlugin from "./learning.js"

import path from "node:path"
import { define } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { Cause, Effect, Option, Stream } from "effect"
import { Bus } from "../../bus.js"
import { DerivedChecks } from "../../derived-checks.js"
import { Flag } from "../../flag.js"
import { LearningService } from "../../learning/service.js"
import { OrchestrationLedger } from "../../orchestration/ledger.js"
import { Session } from "../../session.js"

/**
 * `§7.2`, `§7.5`: with `advisory_learning` on, every orchestration run that ends in this location's folder becomes a
 * background learning job, and the queue may take this project's jobs. Off leaves queued jobs where they are (they run
 * when learning comes back on) and captures nothing new.
 * Work done without a run teaches too: a project-wide check the harness saw exit 0 is kept as how this project is verified.
 */
export const Plugin = define({
  id: "opencode.config.learning",
  effect: Effect.fn(function* (ctx) {
    const learning = yield* LearningService.Service
    const flags = yield* Flag.Service
    const bus = yield* Bus.Service
    const ledger = yield* Effect.serviceOption(OrchestrationLedger.Service)
    const sessions = yield* Effect.serviceOption(Session.Service)
    const projectID = ctx.location.project.id as string
    const directory = path.resolve(ctx.location.directory)
    const enabled = () => flags.current().advisory_learning.enabled


    yield* flags.changes().pipe(
      Stream.filter((keys) => keys.has("advisory_learning")),
      Stream.runForEach(() => learning.setProjectEnabled(projectID, directory, enabled())),
      Effect.forkScoped({ startImmediately: true }),
    )
    yield* bus.subscribe(Orchestration.Event.RunEnded).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (!enabled()) return
          const run = Option.isSome(ledger) ? yield* ledger.value.run(event.data.runID) : undefined
          // A run belongs to its caller's project; another project's run is that project's to learn from. Two folders of
          // one project queue the same run once.
          const owner = run && Option.isSome(sessions) ? yield* sessions.value.get(run.caller_session_id).pipe(Effect.map((info) => info.projectID as string), Effect.orElseSucceed(() => undefined)) : undefined
          if (owner !== undefined && owner !== projectID) return
          yield* learning.enqueue({
            kind: "run_outcome",
            projectID,
            payload: { runID: event.data.runID, directory, ...(run ? { sessionID: run.caller_session_id } : {}) },
          })
        }).pipe(quiet("learning capture enqueue failed")),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    // Workers' checks are learned from their run's evidence, so only ordinary sessions are read here.
    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (!enabled() || event.tool !== "shell" || event.status !== "completed" || Orchestration.isNodeSession(event.sessionID)) return
        const command = (event.input as { command?: unknown }).command
        // A check that names one file says little about the project, and every file would become an item of its own.
        if (typeof command !== "string" || !DerivedChecks.isCheck(command) || /[/.]/.test(command)) return
        if ((event.result.output as { exitCode?: unknown } | undefined)?.exitCode !== 0) return
        const check = command.trim()
        const noted = yield* learning.note({
          projectID,
          kind: "verification_technique",
          subject: `check:${check}`,
          text: `Verify this project's work with \`${check}\` (passed here).`,
          origin: "execution",
          sessionID: event.sessionID,
          evidence: [event.id],
          observed: true,
          context: "a check run in an ordinary session",
        })
        // A check seen before only refreshes its item.
        if (noted.stored && noted.entry?.provenance.evidence.length === 1) yield* learning.enqueue({ kind: "consolidate", projectID, payload: { directory, sessionID: event.sessionID } })
      }).pipe(quiet("learning from a check failed")),
    )
    yield* learning.setProjectEnabled(projectID, directory, enabled())
    yield* Effect.addFinalizer(() => learning.setProjectEnabled(projectID, directory, false))
  }),
})

/** Logs a failure instead of ending the subscription; interruption still ends it. */
const quiet =
  (message: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.asVoid,
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) => Effect.logWarning(message, { cause }),
      ),
    )
