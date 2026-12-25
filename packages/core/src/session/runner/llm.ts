export * as SessionRunnerLLM from "./llm.js"

import { Message } from "@opencode/ai/effect"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { Cause, Effect, Exit, FiberMap, Layer, Option } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import { Database } from "../../database/database.js"
import { Bus } from "../../bus.js"
import { CodeModeAgents } from "../../codemode/agents.js"
import { ServerHandoff } from "../../codemode/handoff-signal.js"
import { Environment } from "../../environment/index.js"
import { Flag } from "../../flag.js"
import { LocationLifecycle } from "../../location-lifecycle.js"
import { Environments } from "../../environments.js"
import { SessionCwd } from "../cwd.js"
import { InstructionState } from "../instruction-state.js"
import { SessionCompaction } from "../compaction.js"
import { CodeModeRepl } from "../../codemode/repl.js"
import { SessionContext } from "../context.js"
import { SessionEvent } from "../event.js"
import { SessionInbox } from "../inbox.js"
import { SessionBackground } from "../background.js"
import { Job } from "../../job.js"
import { SessionHistory } from "../history.js"
import { AgentMail } from "../agent-mail.js"
import { SessionModelRequest } from "../model-request.js"
import { SessionModelTransport } from "../model-transport.js"
import { SessionMessage } from "../message.js"
import { SessionSchema } from "../schema.js"
import { SessionStore } from "../store.js"
import { SessionBlockTable, SessionMessageTable, SessionTable } from "../sql.js"
import { JobTable } from "../../job/sql.js"
import { SessionTitle } from "../title.js"
import { MediaLimit } from "../media-limit.js"
import { ThinkingSignature } from "../thinking-signature.js"
import { toSessionError } from "../to-session-error.js"
import { DrainResult, reach, Service, type Interface, type Position } from "./index.js"
import { Snapshot } from "../../snapshot.js"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { aiClient } from "../../effect/app-node-platform.js"
import { StepFailedError } from "../error.js"
import type { Model } from "../../model.js"
import { ModelRetry } from "../../model-retry.js"
import { SessionRunnerRetry } from "./retry.js"
import { SessionBlock } from "../block.js"
import { DerivedChecks } from "../../derived-checks.js"
import { SessionClause } from "../clause.js"
import { RunReport } from "../run-report.js"
import { SessionStep } from "./step.js"
import { PersistentPty } from "../../persistent-pty/index.js"
import { ToolOutput } from "../../tool-output.js"
import { App } from "../../app.js"
import { Plugin } from "../../plugin.js"
import { PluginHooks } from "../../plugin/hooks.js"
import { MAX_PARTS_BEFORE_ASKING } from "../../chain/next.js"

/** Steps per user input for an agent that sets no `steps` of its own; with `loop_guard` it extends while files keep changing. */
const DEFAULT_MAX_STEPS = 1000

/** A provider that asks for a longer wait than this is left alone while another model can do the work. */
const LONG_WAIT_MS = 60_000

const standingIn = (from: Model.Ref, to: Model.Ref, why: string, until = "") => {
  const names = { from: `${from.providerID}/${from.id}`, to: `${to.providerID}/${to.id}` }
  return { ...names, text: `${names.from} ${why}, so this conversation continues on ${names.to}${until}.` }
}

const MAX_MEDIA_RECOVERIES = 4

const MAX_STEPS_PROMPT =
  "This is your last step: tools won't run. Reply with what you did, what's left, and what to do next."

const CONTINUE_AFTER_OUTPUT_LIMIT =
  "Your last response hit the output token limit (stop reason: length). Do not apologize, recap, or repeat yourself. Break the remaining work into smaller pieces."

const CONTINUE_AFTER_EMPTY_RESPONSE =
  "Your previous response had no visible output. Continue and produce a visible response."

const hasVisibleAssistantOutput = (message: SessionMessage.Assistant) =>
  message.content.some((part) => part.type === "tool" || (part.type === "text" && part.text.trim() !== ""))

type DrainInput = Parameters<Interface["drain"]>[0]

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const app = yield* App.Service
    const flags = yield* Flag.Service
    const clauses = yield* Effect.serviceOption(SessionClause.Service)
    // Reminders sent per session since its run last went idle: two, so a model that cannot finish one does not loop on it.
    const reminders = new Map<string, number>()
    const lifecycle = yield* LocationLifecycle.Service
    const store = yield* SessionStore.Service
    const context = yield* SessionContext.Service
    const modelTransport = yield* SessionModelTransport.Service
    const db = (yield* Database.Service).db
    const inbox = yield* SessionInbox.Service
    const compaction = yield* SessionCompaction.Service
    const plugins = yield* Plugin.Service
    const hooks = yield* PluginHooks.Service
    const jobs = yield* Job.Service
    const title = yield* SessionTitle.Service
    const steps = yield* SessionStep.make
    const cwd = yield* SessionCwd.make
    const pty = yield* PersistentPty.Service
    const handoff = yield* ServerHandoff.Service
    const repl = yield* CodeModeRepl.Service
    const mediaLimits = yield* MediaLimit.Service
    const signatures = yield* ThinkingSignature.Service
    // Title generation starts once input is visible and must not delay model execution.
    const titles = yield* FiberMap.make<SessionSchema.ID, void, never>()

    // Completes an assistant whose step never published a terminal, so its row cannot stay open.
    const settleAssistant = (sessionID: SessionSchema.ID, assistantMessageID: SessionMessage.ID) =>
      bus.publish(SessionEvent.Step.Failed, {
        sessionID,
        assistantMessageID,
        error: { type: "aborted", message: "Step interrupted" },
      })

    // Each drain is one turn and starts its own trace, whatever fiber woke it.
    const drain = Effect.fn("SessionRunner.drain", { root: true })(function* (input: DrainInput) {
      const sessionID = input.sessionID
      const promotable = input.promotable ?? "input"
      let at: Position = input.at ?? { _tag: "Fresh", forced: false }
      // The step allowance. `at` carries it for a handoff: a mid-turn reset to step 1 always runs
      // that step, which records the next position, before the next handoff can happen.
      let step = at._tag === "Continue" ? at.step : 1
      let entering = true
      // A control can take over a boundary after its step hook ran; the rerun isn't the first step again.
      let hooked = false
      if (at._tag === "Fresh" && !at.forced) {
        const pending = yield* SessionInbox.boundary(db, sessionID, reach(at, entering, promotable))
        if (pending._tag === "Empty" || pending._tag === "Parked") return DrainResult.Complete()
      }
      yield* plugins.awaitActivation
      yield* settleStaleCompactions(sessionID)
      yield* settleStaleToolCalls(sessionID)

      const advanceToStep = Effect.fn("SessionRunner.advanceToStep")(() =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            while (true) {
              if (lifecycle.isClosed()) {
                yield* restore(modelTransport.close(sessionID))
                return DrainResult.Reloaded({ at })
              }
              // Location entry and idle boundaries allow queued controls, not necessarily queued prompts.
              const pending = yield* inbox.serialized(
                sessionID,
                Effect.gen(function* () {
                  const next = yield* SessionInbox.boundary(db, sessionID, reach(at, entering, promotable))
                  if (next._tag !== "Control") return next
                  const item = next.item
                  if (item.type === "compaction")
                    yield* bus.publishAll([
                      [SessionEvent.InboxDelivered, { sessionID, inboxID: item.id }],
                      [SessionEvent.Compaction.Started, { sessionID, reason: "manual", inputID: item.id }],
                    ])
                  if (item.type === "move")
                    yield* restore(
                      Effect.gen(function* () {
                        yield* modelTransport.close(sessionID)
                        yield* bus.publishAll([
                          [SessionEvent.InboxDelivered, { sessionID, inboxID: item.id }],
                          [SessionEvent.Moved, { sessionID, ...item.payload }],
                        ])
                      }),
                    )
                  return next
                }),
              )
              // Anything but a steer outside a turn starts a fresh one, with a fresh step allowance.
              const steered =
                pending._tag === "Control"
                  ? pending.item.delivery === "steer"
                  : pending._tag === "Promote" && pending.items[0].delivery === "steer"
              if (at._tag !== "Continue" && !steered) {
                entering = true
                step = 1
              }
              // The destination drain picks up unforced: the move itself was this boundary's work.
              if (pending._tag === "Control" && pending.item.type === "move")
                return DrainResult.Moved({ at: at._tag === "Fresh" ? { _tag: "Fresh", forced: false } : at })
              if (pending._tag === "Control") {
                const inputID = pending.item.id
                const compacted = yield* restore(
                  Effect.gen(function* () {
                    yield* plugins.awaitActivation
                    const selected = yield* context.select(sessionID)
                    const model = yield* context.resolveModel(selected.session, {
                      kind: "compaction",
                      agent: selected.agent.id,
                    })
                    // Preview updates without admitting them after the already-delivered compaction marker.
                    const history = yield* SessionHistory.preview(db, sessionID, selected.instructions, model)
                    const result = yield* compaction.compact({
                      reason: "manual",
                      inputID,
                      context: {
                        session: selected.session,
                        agent: selected.agent,
                        tools: selected.tools,
                        model,
                        initial: history.initial,
                        messages: history.messages,
                      },
                    })
                    if (result.status === "completed") mediaLimits.clearSession(sessionID)
                    return result
                  }).pipe(
                    Effect.catch((error) =>
                      bus.publish(SessionEvent.Compaction.Failed, {
                        sessionID,
                        reason: "manual",
                        inputID,
                        error: toSessionError(error),
                      }),
                    ),
                  ),
                ).pipe(Effect.exit)
                if (Exit.isFailure(compacted)) {
                  yield* bus.publish(SessionEvent.Compaction.Failed, {
                    sessionID,
                    reason: "manual",
                    error: Cause.hasInterruptsOnly(compacted.cause)
                      ? { type: "aborted", message: "Compaction cancelled" }
                      : { type: "compaction.failed", message: Cause.pretty(compacted.cause) },
                    inputID,
                  })
                  return yield* Effect.failCause(compacted.cause)
                }
                if (at._tag === "Fresh") at = { _tag: "Fresh", forced: false }
                continue
              }
              if ((at._tag === "BetweenTurns" || (at._tag === "Fresh" && !at.forced)) && pending._tag !== "Promote") {
                // Control-only drains such as a manual compaction never ran the model, so they skip the hook.
                if (pending._tag === "Parked" || at._tag !== "BetweenTurns") return DrainResult.Complete()
                // The Session would go idle; a plugin may admit input to keep this execution working.
                yield* restore(
                  SessionBackground.outstanding(jobs, store, sessionID).pipe(
                    Effect.flatMap((background) =>
                      hooks.trigger("session", "experimental.idle", { sessionID, background }),
                    ),
                  ),
                )
                if (!(yield* SessionInbox.has(db, sessionID, "input"))) return DrainResult.Complete()
                continue
              }
              const ready = yield* restore(
                Effect.gen(function* () {
                  const selected = yield* prepareContext(sessionID)
                  // Before the prompt this step delivers, so taking back an interrupted prompt still finds it unanswered.
                  yield* recordStep(
                    sessionID,
                    !hooked && (at._tag === "Fresh" || (at._tag === "BetweenTurns" && !steered)),
                  )
                  hooked = true
                  // Delivery re-plans after preparation; only a fresh turn's entry may take a queued prompt.
                  const promoted = yield* inbox.promote(
                    sessionID,
                    entering && at._tag !== "Continue" ? promotable : "steer",
                  )
                  // A control admitted during context preparation owns this boundary.
                  if (promoted === undefined) return undefined
                  // Resolves the primary model first, so an unavailable model fails before any title request.
                  const loaded = yield* loadContext(selected)
                  if (promoted > 0 && !selected.session.parentID && SessionTitle.isUntitled(selected.session))
                    yield* FiberMap.run(titles, sessionID, title.generate(sessionID), {
                      onlyIfMissing: true,
                    })
                  if (promoted > 0) step = 1
                  return { _tag: "Ready" as const, context: loaded }
                }),
              )
              if (ready) return ready
            }
          }),
        ),
      )

      while (true) {
        const next = yield* advanceToStep()
        if (next._tag !== "Ready") return next
        hooked = false
        const continuing = yield* runStep(next.context, step, input.interruption, input.stopReason)
        step++
        at = continuing ? { _tag: "Continue", step } : { _tag: "BetweenTurns" }
        entering = false
      }
    })

    // Hook output is context, not input: written straight to history, so it never wakes the session or counts as a prompt.
    const recordStep = Effect.fn("SessionRunner.recordStep")(function* (sessionID: SessionSchema.ID, first: boolean) {
      const event = yield* hooks.trigger("session", "experimental.step", { sessionID, first, messages: [] })
      yield* Effect.forEach(event.messages, (item) =>
        bus.publish(SessionEvent.Synthetic, {
          sessionID,
          text: item.text,
          description: item.description,
          metadata: item.metadata,
        }),
      )
      return event.messages.length > 0
    })

    const prepareContext = Effect.fn("SessionRunner.prepareContext")(function* (sessionID: SessionSchema.ID) {
      // Plugins can reload mid-turn; each step and retry must read the settled agents, models and skills.
      yield* plugins.awaitActivation
      const selected = yield* context.select(sessionID)
      // A blocked initial instruction baseline must leave admitted input pending.
      yield* InstructionState.prepare(db, bus, selected.instructions, sessionID)
      return selected
    })

    const loadContext = Effect.fn("SessionRunner.loadContext")(function* (selected: SessionContext.Selection) {
      const loaded = yield* context.load(selected)
      if (selected.replModeKey !== undefined && CodeModeRepl.needsEmptyNotice(loaded.messages)) {
        if (yield* repl.isEmpty(db, selected.session.id, selected.replModeKey)) {
          yield* bus.publish(SessionEvent.Synthetic, {
            sessionID: selected.session.id,
            text: CodeModeRepl.EMPTY_NOTICE,
            description: "Code Mode REPL reset",
            metadata: { notice: CodeModeRepl.NOTICE_KIND },
          })
          return yield* context.load(selected)
        }
      }
      return loaded
    })

    /** Owns logical Step policy; each attempt owns its streaming, tools, and durable settlement. */
    const runStep = Effect.fn("SessionRunner.runStep")(function* (
      first: SessionContext.Loaded,
      step: number,
      interruption: DrainInput["interruption"],
      stopReason: DrainInput["stopReason"],
    ) {
      const sessionID = first.session.id
      let assistantMessageID = SessionMessage.ID.create()
      const retry = yield* SessionRunnerRetry.make(bus, sessionID)
      let initial: SessionContext.Loaded | undefined = first
      let recoverOverflow = true
      let mediaRecoveries = MAX_MEDIA_RECOVERIES
      let recoverSignature = true
      let recoverContinuation = true
      let retryAttempt: number | undefined
      let switched = false
      let notice: { readonly from: string; readonly to: string; readonly text: string } | undefined
      let compactedSinceStep = false
      while (true) {
        // Reuse boundary preparation once; retries refresh context without delivering more input.
        const checked =
          initial ??
          (yield* prepareContext(sessionID).pipe(
            Effect.flatMap(retryAttempt === undefined ? loadContext : context.load),
          ))
        initial = undefined
        if (checked.missing) notice = standingIn(checked.missing, checked.model.ref, "is not available")
        const checkedEstimate = SessionCompaction.estimatePrompt(checked)
        const rollover = yield* rolloverDue(checked, checkedEstimate, step)
        if (rollover) {
          // Visible and durable: the rollover plugin acts on this notice, and on restart finds one it had not finished.
          yield* bus.publish(SessionEvent.Synthetic, {
            sessionID,
            text: `This session has reached its rollover limit (${rollover}). The work continues in a fresh session with a handoff.`,
            description: "Continuing in a fresh session",
            metadata: { source: "rollover", reason: rollover },
          })
          return false
        }
        const compacted = yield* compaction.compact({ reason: "auto", context: checked, estimate: checkedEstimate })
        if (compacted.status === "failed") return yield* new StepFailedError({ error: compacted.error })
        if (compacted.status === "completed") {
          mediaLimits.clearSession(sessionID)
          assistantMessageID = SessionMessage.ID.create()
          compactedSinceStep = true
          continue
        }
        // Only once the check has passed, so what the hook records can't start another compaction.
        const loaded =
          compactedSinceStep && (yield* recordStep(sessionID, false))
            ? yield* prepareContext(sessionID).pipe(Effect.flatMap(context.load))
            : checked
        compactedSinceStep = false
        const estimate = loaded === checked ? checkedEstimate : SessionCompaction.estimatePrompt(loaded)
        yield* compaction.precompute(Effect.succeed(loaded), estimate)
        const stepLimitReached =
          step >=
          (loaded.agent.info.steps ??
            steps.ceiling(sessionID, DEFAULT_MAX_STEPS, step))
        // The stop reason is recorded where a person reading the session can see it, not only in the model's summary.
        if (stepLimitReached)
          yield* bus.publish(SessionEvent.Synthetic, {
            sessionID,
            text: `Step ceiling reached after ${step} steps for this input. Tools were turned off so the agent could summarize.`,
            description: "Stopped at the step ceiling",
            metadata: { source: "ceiling", reason: "max-steps", step },
          })
        const endsTurnTool =
          (yield* flags.enabled("codemode_agents")) &&
          CodeModeAgents.sessionMarker(loaded.session.id, loaded.session.metadata)?.structured === true
            ? CodeModeAgents.OUTPUT_TOOL
            : undefined
        const transcript = SessionModelRequest.baseTranscript({
          agent: loaded.agent.info,
          model: loaded.model,
          tools: loaded.tools,
          initial: loaded.initial,
          messages: loaded.messages,
          attachmentPaths: loaded.attachmentPaths,
        })
        const prepared = yield* context.request
          .primary({
            session: loaded.session,
            agent: loaded.agent.id,
            model: loaded.model,
            tools: loaded.tools,
            system: transcript.system,
            messages: stepLimitReached
              ? [
                  ...transcript.messages,
                  Message.assistant(
                    endsTurnTool === undefined
                      ? MAX_STEPS_PROMPT
                      : `This is your last step: only ${endsTurnTool} will run. Call ${endsTurnTool} now with your result.`,
                  ),
                ]
              : transcript.messages,
            webSocket: "session",
            inputTokens: estimate,
          })
          .pipe(
            // The hook event holds every message from before images are bounded, screenshots included, and is a separate
            // copy once a plugin hook has rewritten it. The step and its tool callbacks live as long as the slowest tool,
            // so they keep only what they use.
            Effect.map((prepared) => ({
              request: prepared.request,
              options: prepared.options,
              context: prepared.context,
              retry: prepared.retry,
              executeTool: prepared.executeTool,
            })),
          )
        const flagState = yield* flags.all
        const activeCwd = yield* cwd.current(sessionID)
        const outcome = yield* steps
          .attempt({
            loopGuard: true,
            harness: {
              version: app.version,
              flags: Object.entries(flagState).flatMap(([key, state]) => (state.enabled ? [key] : [])),
            },
            isLocationClosed: lifecycle.isClosed,
            interruption,
            stopReason,
            // Flag off sees exactly the daemon ticket, as on dev.
            handoffPrepared: () => pty.handoffPrepared() || (flags.current().full_codemode.enabled && handoff.active()),
            sessionID,
            assistantMessageID,
            agent: loaded.agent.id,
            model: loaded.model,
            prepared: {
              ...prepared,
              // A tool call can arrive during a reload; its permission check reads the session's agent.
              executeTool: (call) => plugins.awaitActivation.pipe(Effect.andThen(prepared.executeTool(call))),
            },
            ...(endsTurnTool === undefined ? {} : { endsTurnTool }),
            ...(stepLimitReached ? { lastStep: true } : {}),
            retryAttempt,
            retry: (cause, error, proposed) =>
              Effect.gen(function* () {
                // A quota that resets in days is not waited for: the fallback takes over now, or the step fails and says so.
                const resetMs = "retryAfterMs" in cause.reason ? cause.reason.retryAfterMs : undefined
                const spent = cause.reason._tag === "QuotaExceeded" || ModelRetry.outlastsRetries(cause) || (resetMs ?? 0) > LONG_WAIT_MS
                const broken = cause.reason._tag === "InvalidOutput" ? "sent a reply that could not be read" : cause.reason._tag === "Authentication" ? "refused its credentials" : undefined
                const standIn =
                  spent || broken
                    ? yield* context.useFallback(sessionID, true, { model: loaded.model.ref, ...(resetMs ? { resetMs } : {}), ...(broken ? { configuredOnly: true } : {}) })
                    : undefined
                switched = standIn !== undefined
                if (standIn) notice = standingIn(loaded.model.ref, standIn, broken ?? "has used up its quota", broken ? "" : " until the quota resets")
                return yield* retry.decide({
                  cause,
                  error,
                  agent: loaded.agent.id,
                  model: loaded.model.ref,
                  hook: prepared.retry,
                  retry: switched || (proposed && !ModelRetry.outlastsRetries(cause)),
                })
              }),
            recoverContinuation,
            recoverOverflow: Effect.suspend(() =>
              recoverOverflow
                ? compaction
                    .compact({ reason: "overflow", context: loaded, estimate })
                    .pipe(Effect.map((result) => result.status === "completed"))
                : Effect.succeed(false),
            ),
            recoverMedia: (failure, request) =>
              Effect.sync(() => {
                if (mediaRecoveries <= 0) return false
                const media = SessionModelRequest.measureMedia(request.messages)
                if (failure.reason._tag === "MediaLimit") {
                  const detail = [failure.message, failure.reason.body]
                    .filter((v): v is string => Boolean(v))
                    .join("\n")
                  return mediaLimits.recordCountFailure(sessionID, loaded.model, detail, media.counts)
                }
                return mediaLimits.recordPayloadFailure(sessionID, loaded.model, media.bytes)
              }),
            recoverSignature: Effect.sync(() => {
              if (!recoverSignature) return false
              signatures.reject(loaded.model)
              return true
            }),
          })
          .pipe(Effect.provideService(Environment.CurrentWorkingDirectory, activeCwd))
        retryAttempt = undefined
        const completed = yield* SessionStep.Outcome.$match(outcome, {
          Completed: Effect.fnUntraced(function* (outcome) {
            // The Session is about to go idle, which leaves the background summary time to finish.
            if (!outcome.needsContinuation)
              yield* compaction.precompute(
                store.context(sessionID).pipe(Effect.map((messages) => ({ ...loaded, messages }))),
              )
            // `mission_state`: stopping with a clause still open earns a reminder, not a finished delivery (`CH-49`).
            // Not while its helpers still work: their results settle the clauses, and the reminder made the model chase them.
            const sent = reminders.get(sessionID) ?? 0
            const helping =
              [...AgentMail.paused.values()].some((item) => item.parent === sessionID && item.asked !== sessionID) ||
              (yield* jobs.runningBackground).some((job) => job.kind === "subagent" && job.parentSessionID === sessionID)
            if (!helping && !outcome.needsContinuation && sent < 2 && Option.isSome(clauses) && flagState.mission_state.enabled) {
              const reminder = SessionClause.reminder(yield* clauses.value.list(sessionID))
              if (reminder) {
                reminders.set(sessionID, sent + 1)
                yield* bus.publish(SessionEvent.Synthetic, {
                  sessionID,
                  text: reminder,
                  description: "Open request clauses",
                  metadata: { source: "clauses" },
                })
                assistantMessageID = SessionMessage.ID.create()
                return true
              }
            }
            // The reply says the work passes, but nothing in this turn ran a check that did (`CH-79`): say so once.
            // A worker or verifier of a run is judged by the harness's record, and its verdict is no claim.
            if (!outcome.needsContinuation && !Orchestration.isNodeSession(sessionID) && (reminders.get(sessionID) ?? 0) < 2 && flagState.mission_state.enabled) {
              const unbacked = RunReport.unbackedClaims(RunReport.fromMessages(yield* store.context(sessionID)))
              if (unbacked.length > 0) {
                reminders.set(sessionID, (reminders.get(sessionID) ?? 0) + 1)
                yield* bus.publish(SessionEvent.Synthetic, {
                  sessionID,
                  text: `You wrote ${unbacked.map((sentence) => JSON.stringify(sentence)).join(", ")}, but no check that passed ran in this turn. Run the project's check, or say plainly that it was not run.`,
                  description: "Unbacked claim",
                  metadata: { source: "run-report" },
                })
                assistantMessageID = SessionMessage.ID.create()
                return true
              }
            }
            // Files were changed and nothing the project calls a check ran (`CH-47`): ask once, and only where checks exist.
            if (!outcome.needsContinuation && (reminders.get(sessionID) ?? 0) < 2 && flagState.mission_state.enabled) {
              const steps = RunReport.fromMessages(yield* store.context(sessionID))
              if (RunReport.editedWithoutCheck(steps)) {
                const derived = yield* Effect.promise(() => DerivedChecks.derive(loaded.session.location.directory))
                if (derived.length > 0) {
                  reminders.set(sessionID, (reminders.get(sessionID) ?? 0) + 1)
                  yield* bus.publish(SessionEvent.Synthetic, {
                    sessionID,
                    text: `You changed files this turn and no check ran. ${DerivedChecks.render(derived)}. Run the one that covers your change, or tell the user it was not run.`,
                    description: "Changes without a check",
                    metadata: { source: "delta-gate" },
                  })
                  assistantMessageID = SessionMessage.ID.create()
                  return true
                }
              }
            }
            // The turn's changes weaken the checks themselves: fewer assertions, a skipped test, CI edited (`CH-63`). Said once, never blocking.
            if (!outcome.needsContinuation && (reminders.get(sessionID) ?? 0) < 2 && flagState.mission_state.enabled) {
              const steps = RunReport.fromMessages(yield* store.context(sessionID))
              if (steps.some((step) => step.tools.some((tool) => ["write", "edit", "patch"].includes(tool.name) && tool.status === "completed"))) {
                const weakened = DerivedChecks.weakens(
                  yield* Effect.promise(() => DerivedChecks.workingDiff(loaded.session.location.directory)),
                )
                if (weakened.length > 0) {
                  reminders.set(sessionID, (reminders.get(sessionID) ?? 0) + 1)
                  yield* bus.publish(SessionEvent.Synthetic, {
                    sessionID,
                    text: `This change ${weakened.join(" and ")}. Restore the check, or tell the user plainly why it was weakened.`,
                    description: "Weakened checks",
                    metadata: { source: "weakened-checks" },
                  })
                  assistantMessageID = SessionMessage.ID.create()
                  return true
                }
              }
            }
            yield* context.useFallback(sessionID, false)
            // Said where a person reading the conversation sees it, after the step so it never stands between a prompt and its reply.
            if (notice)
              yield* bus.publish(SessionEvent.Synthetic, {
                sessionID,
                text: notice.text,
                description: `Continuing on ${notice.to}`,
                metadata: { source: "model-fallback", from: notice.from, to: notice.to },
              })
            notice = undefined
            if (!outcome.needsContinuation) reminders.delete(sessionID)
            // The same check failing twice earns the next steps one reasoning level higher; any other outcome restores it (`CH-74`).
            if (flagState.mission_state.enabled)
              yield* context.bumpEffort(
                sessionID,
                outcome.needsContinuation && RunReport.failingRepeat(RunReport.fromMessages(yield* store.context(sessionID))),
              )
            return outcome.needsContinuation
          }),
          Retry: Effect.fnUntraced(function* (outcome) {
            retryAttempt = outcome.decision.attempt
            // A provider that keeps failing is given up on after three tries when a fallback model is configured (`CH-87`).
            // A used-up quota asks for a wait of minutes or hours: the fallback takes over at once instead.
            const moved =
              switched ||
              ((outcome.decision.attempt >= 3 || outcome.decision.delay > LONG_WAIT_MS) && (yield* context.useFallback(sessionID, true)) !== undefined)
            yield* retry
              .wait({
                decision: moved ? { ...outcome.decision, delay: Math.min(outcome.decision.delay, 1000) } : outcome.decision,
                error: outcome.error,
                assistantMessageID,
              })
              .pipe(
                Effect.onInterrupt(() =>
                  outcome.freshAssistant || interruption?.() === "shutdown"
                    ? Effect.void
                    : settleAssistant(sessionID, assistantMessageID),
                ),
              )
            if (outcome.freshAssistant) assistantMessageID = SessionMessage.ID.create()
          }),
          OutputLimit: Effect.fn("SessionRunner.continueOutputLimit")(function* (outcome) {
            // The current response is included. User input or any other finish breaks the streak.
            const recent = yield* db
              .select({
                type: SessionMessageTable.type,
                finish: sql<string | null>`json_extract(${SessionMessageTable.data}, '$.finish')`,
              })
              .from(SessionMessageTable)
              .where(
                and(
                  eq(SessionMessageTable.session_id, sessionID),
                  inArray(SessionMessageTable.type, ["user", "assistant"]),
                ),
              )
              .orderBy(desc(SessionMessageTable.seq))
              .limit(3)
              .all()
              .pipe(Effect.orDie)
            const exhausted =
              recent.length === 3 && recent.every((row) => row.type === "assistant" && row.finish === "length")
            if (exhausted)
              return yield* new StepFailedError({
                error: {
                  type: "output-limit",
                  message: "Response still truncated after two output token limit continuations",
                },
              })
            if (outcome.needsContinuation) return true
            yield* bus.publish(SessionEvent.Synthetic, { sessionID, text: CONTINUE_AFTER_OUTPUT_LIMIT })
            assistantMessageID = SessionMessage.ID.create()
          }),
          EmptyResponse: Effect.fn("SessionRunner.continueEmptyResponse")(function* () {
            // The current response is included. User input or any step with visible output breaks the streak.
            const recent = (yield* store.context(sessionID))
              .filter((message) => message.type === "user" || message.type === "assistant")
              .slice(-3)
            const exhausted =
              recent.length === 3 &&
              recent.every(
                (message) =>
                  message.type === "assistant" &&
                  (message.finish === "stop" || message.finish === "tool-calls") &&
                  !hasVisibleAssistantOutput(message),
              )
            if (exhausted)
              return yield* new StepFailedError({
                error: {
                  type: "empty-response",
                  message: "Response remained empty after two continuations",
                },
              })
            yield* bus.publish(SessionEvent.Synthetic, { sessionID, text: CONTINUE_AFTER_EMPTY_RESPONSE })
            assistantMessageID = SessionMessage.ID.create()
          }),
          Compacted: Effect.fnUntraced(function* () {
            recoverOverflow = false
            mediaLimits.clearSession(sessionID)
            assistantMessageID = SessionMessage.ID.create()
            compactedSinceStep = true
          }),
          TrimMedia: Effect.fnUntraced(function* () {
            mediaRecoveries--
          }),
          RequireSignature: Effect.fnUntraced(function* () {
            recoverSignature = false
          }),
          RecoverFull: Effect.fnUntraced(function* () {
            recoverContinuation = false
          }),
        })
        if (completed !== undefined) return completed
      }
    })

    /**
     * Whether this step boundary hands over to a fresh part (`L1`): `session_rollover` on, a top-level session that has
     * not already been continued, a rollover limit reached, and nothing in flight that the next part could not take over:
     * no question or approval waiting for the person and no background job still running (`X13`). Otherwise the session
     * compacts as before. A chain that has reached `MAX_PARTS_BEFORE_ASKING` parts also compacts instead (`X9`).
     */
    const rolloverDue = Effect.fn("SessionRunner.rolloverDue")(function* (
      loaded: SessionContext.Loaded,
      estimate: SessionCompaction.Estimate,
      step: number,
    ) {
      if (loaded.session.parentID || !(yield* flags.all).session_rollover.enabled) return undefined
      const sessionID = loaded.session.id
      const compactions = yield* db
        .select({ count: sql<number>`count(*)` })
        .from(SessionMessageTable)
        .where(and(eq(SessionMessageTable.session_id, sessionID), eq(SessionMessageTable.type, "compaction")))
        .get()
        .pipe(Effect.orDie)
      const reason = yield* compaction.rollover(loaded, { estimate, steps: step, compactions: compactions?.count ?? 0 })
      if (!reason) return undefined
      const [row, continued, block, job] = yield* Effect.all(
        [
          db.select({ part: SessionTable.chain_part }).from(SessionTable).where(eq(SessionTable.id, sessionID)).get(),
          db.select({ id: SessionTable.id }).from(SessionTable).where(eq(SessionTable.continued_from, sessionID)).get(),
          db
            .select({ id: SessionBlockTable.id })
            .from(SessionBlockTable)
            .where(and(eq(SessionBlockTable.session_id, sessionID), isNull(SessionBlockTable.outcome)))
            .get(),
          db
            .select({ id: JobTable.id })
            .from(JobTable)
            .where(and(eq(JobTable.session_id, sessionID), eq(JobTable.status, "running")))
            .get(),
        ],
        { concurrency: 1 },
      ).pipe(Effect.orDie)
      if (continued || block || job || (row?.part ?? 1) >= MAX_PARTS_BEFORE_ASKING) return undefined
      return reason
    })

    const settleStaleCompactions = Effect.fn("SessionRunner.settleStaleCompactions")(function* (
      sessionID: SessionSchema.ID,
    ) {
      // A process death skips compaction finalizers. Include orphans behind a
      // completed checkpoint, and settle newest first to match event projection.
      const rows = yield* db
        .select()
        .from(SessionMessageTable)
        .where(
          and(
            eq(SessionMessageTable.session_id, sessionID),
            eq(SessionMessageTable.type, "compaction"),
            sql`json_extract(${SessionMessageTable.data}, '$.status') = 'running'`,
          ),
        )
        .orderBy(desc(SessionMessageTable.seq))
        .all()
        .pipe(Effect.orDie)
      for (const row of rows) {
        const message = yield* SessionHistory.decodeMessageRow(row)
        if (message.type !== "compaction") continue
        yield* bus.publish(SessionEvent.Compaction.Failed, {
          sessionID,
          reason: message.reason,
          inputID: message.id,
          error: { type: "compaction.interrupted", message: "Compaction was interrupted" },
        })
      }
    })

    const settleStaleToolCalls = Effect.fn("SessionRunner.settleStaleToolCalls")(function* (
      sessionID: SessionSchema.ID,
    ) {
      for (const message of yield* SessionHistory.incompleteAssistants(db, sessionID)) {
        if (message.type !== "assistant") continue
        for (const tool of message.content) {
          if (tool.type !== "tool" || (tool.state.status !== "streaming" && tool.state.status !== "running")) continue
          const metadata = tool.state.status === "running" ? tool.state.metadata : undefined
          const childID =
            tool.name === "subagent" && typeof metadata?.sessionID === "string" ? metadata.sessionID : undefined
          yield* bus.publish(SessionEvent.Tool.Failed, {
            sessionID,
            assistantMessageID: message.id,
            id: tool.id,
            error: {
              type: "aborted",
              message: `Tool execution interrupted: ${tool.name}${childID ? ` (sessionID: ${childID})` : ""}`,
            },
            ...(metadata && Object.keys(metadata).length > 0 ? { metadata } : {}),
            executed: tool.executed === true,
          })
        }
        yield* settleAssistant(sessionID, message.id)
      }
    })

    return Service.of({
      drain: (input) => drain(input).pipe(Effect.annotateSpans("session.id", input.sessionID)),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Bus.node,
    SessionBlock.node,
    SessionClause.node,
    App.node,
    Environment.node,
    Flag.node,
    LocationLifecycle.node,
    Environments.node,
    aiClient,
    SessionContext.node,
    SessionModelTransport.node,
    SessionStore.node,
    SessionInbox.node,
    SessionCompaction.node,
    Plugin.node,
    PluginHooks.node,
    Job.node,
    SessionTitle.node,
    MediaLimit.node,
    ThinkingSignature.node,
    Snapshot.node,
    PersistentPty.node,
    ServerHandoff.node,
    CodeModeRepl.node,
    ToolOutput.node,
    Database.node,
  ],
})
