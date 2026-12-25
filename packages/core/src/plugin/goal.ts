export * as GoalPlugin from "./goal.js"

import { stat } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { AIError, Message } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionIdleBackground } from "@opencode/plugin/effect/session"
import { Agent } from "@opencode/schema/agent"
import { Goal } from "@opencode/schema/goal"
import { Orchestration } from "@opencode/schema/orchestration"
import { isExactRootFallback } from "@opencode/util/session-title-fallback"
import { Cause, Clock, DateTime, Duration, Effect, FiberMap, Option, Schema, Stream } from "effect"
import { ArtifactProof } from "../artifact/proof.js"
import { ArtifactRegistry } from "../artifact/registry.js"
import { Flag } from "../flag.js"
import { KV } from "../kv.js"
import { LearningService } from "../learning/service.js"
import { AgentManager } from "../orchestration/agent-manager.js"
import { OrchestrationExecutive } from "../orchestration/executive.js"
import { KeelService } from "../orchestration/keel-service.js"
import { OrchestrationSkills } from "../orchestration/skills.js"
import { GOAL_VERIFIER, VERIFIER_PERMISSIONS } from "../orchestration/verifier-permissions.js"
import { Session } from "../session.js"
import { Skill } from "../skill.js"
import { HomeMemoryPlugin } from "./home-memory.js"
import { ContextIntelligence } from "../session/context-intelligence.js"
import type { SessionMessage } from "../session/message.js"
import { RunReport } from "../session/run-report.js"
import CONTINUATION from "./goal/continuation.txt"
import JUDGE from "./goal/judge.txt"
import KICKOFF from "./goal/kickoff.txt"
import REMINDER from "./goal/reminder.txt"
import VERIFY from "./goal/verify.txt"

export const MAX_OBJECTIVE = 4_000
export const MAX_ROUNDS = 50
export const MAX_STALLS = 3
/** Steps with tools from which a request was no small edit, however it was worded. */
const REAL_WORK = 4
/** Repairs after an automatic check, before the person decides. */
export const AUTO_ROUNDS = 5
/** How long an active goal may sit idle, waiting on background work that never reports, before it pauses. */
export const WAIT_LIMIT = Duration.minutes(30)
// Identifies this server process. A goal armed by an earlier process comes back paused instead of resuming on its own.
// Created on first use: Workers forbid random values while a module loads.
let processBoot: string | undefined
const boot = () => (processBoot ??= crypto.randomUUID())

type State = Goal.State
const decodeState = Schema.decodeUnknownOption(Goal.State)
// Storage key prefix of a Session's goal. Plugin storage is the plugin's own, so children and forks start without one.
const PREFIX = "session:"

const Verdict = Schema.Struct({
  verdict: Schema.Literals(["done", "continue", "blocked", "paused", "wait"]),
  reason: Schema.String,
  next_step: Schema.optionalKey(Schema.String),
})
type Verdict = typeof Verdict.Type
type Proof = { readonly pass: false; readonly reason: string } | { readonly pass: true; readonly reason: string | undefined }
const decodeProof = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ pass: Schema.Boolean, findings: Schema.Array(Schema.String), criteria: Schema.Array(Schema.Struct({ need: Schema.String, met: Schema.Boolean, proof: Schema.String })), unproven: Schema.optionalKey(Schema.Array(Schema.String)) })))
const decodeVerdict = Schema.decodeUnknownOption(Schema.fromJsonString(Verdict))

const FOUND = "The independent verifier found:"
const USAGE = "Usage: /goal <objective> | pause | resume | clear"

export const Plugin = define({
  id: "opencode.goal",
  effect: Effect.fn(function* (ctx) {
    const read = Effect.fn("GoalPlugin.read")(function* (sessionID: string) {
      return Option.getOrUndefined(decodeState(yield* ctx.storage.get(PREFIX + sessionID)))
    })

    const rpc = yield* ctx.rpc
      .register(Goal.Definition, {
        get: (input) => read(input.sessionID).pipe(Effect.map((goal) => goal ?? null)),
      })
      .pipe(Effect.orDie)

    // Clients read the goal through `get` and follow `changed`, so every write publishes the new value.
    const write = Effect.fn("GoalPlugin.write")(function* (sessionID: string, goal: State | undefined) {
      yield* goal ? ctx.storage.set(PREFIX + sessionID, goal) : ctx.storage.remove(PREFIX + sessionID)
      yield* rpc.events
        .emit("changed", { sessionID, goal: goal ?? null })
        .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish a goal change", { sessionID, cause })))
    })

    // The loop's own writes only apply to the goal they were decided on. Storage has no compare-and-set, so this
    // re-reads first: a `/goal pause`, `clear` or new goal that landed since wins instead of being overwritten.
    const replace = Effect.fn("GoalPlugin.replace")(function* (sessionID: Session.ID, expected: State, next: State) {
      const current = yield* read(sessionID)
      if (current?.id !== expected.id || current.updatedAt !== expected.updatedAt || current.status !== expected.status)
        return false
      yield* write(sessionID, next)
      return true
    })

    const settle = Effect.fn("GoalPlugin.settle")(function* (
      sessionID: Session.ID,
      goal: State,
      status: "paused" | "complete",
      reason: string,
    ) {
      yield* replace(sessionID, goal, { ...goal, status, reason, updatedAt: yield* Clock.currentTimeMillis })
    })

    const pauseActive = (sessionID: Session.ID, reason: string) =>
      read(sessionID).pipe(
        Effect.flatMap((goal) => (goal?.status === "active" ? settle(sessionID, goal, "paused", reason) : Effect.void)),
      )

    // One compaction per round when the reviewer's request is too large; a second overflow pauses instead. An entry
    // lives only until the reviewer answers or the goal pauses.
    const compacted = new Map<Session.ID, string>()

    // Whether the model called any tool since the goal's last kickoff or continuation. Without that message in view,
    // for example after a compaction, the round counts as progress.
    const usedTools = Effect.fn("GoalPlugin.usedTools")(function* (sessionID: Session.ID, goalID: string) {
      const messages = yield* ctx.session.context({ sessionID })
      const start = messages.findLastIndex(
        (message) => (message.type === "synthetic" || message.type === "user") && message.metadata?.goalID === goalID,
      )
      return (
        start === -1 ||
        messages
          .slice(start + 1)
          .some((message) => message.type === "assistant" && message.content.some((part) => part.type === "tool"))
      )
    })

    const judge = Effect.fn("GoalPlugin.judge")(function* (
      sessionID: Session.ID,
      goal: State,
      shells: ReadonlyArray<string>,
    ) {
      const prompt = render(JUDGE, {
        objective: escape(goal.objective),
        wishes: wishes(sessionID),
        background:
          shells.length === 0
            ? "No background shells are running."
            : [
                "Background shells still running:",
                ...shells.map((command) => `- ${command}`),
                "",
                'Answer "wait" only when the goal needs the result of one of these shells. Never wait for a long-running server such as a dev server.',
              ].join("\n"),
        wait:
          shells.length === 0 ? "" : '{"verdict":"wait","reason":"<the running shell whose result the goal needs>"}\n',
      })
      const attempt = ctx.session.generate({ sessionID, prompt }).pipe(
        Effect.map((result) => {
          const verdict = parseVerdict(result.text)
          // "wait" is only offered while a shell runs; without one, nothing would wake the Session to judge again.
          return verdict?.verdict === "wait" && shells.length === 0 ? undefined : verdict
        }),
        // The reviewer runs right after the last step, before the next step's automatic compaction, so a long final
        // step can leave more history than the model takes.
        Effect.catchIf(
          (error) => error instanceof AIError && error.reason._tag === "ContextOverflow",
          () => Effect.succeed("overflow" as const),
        ),
      )
      const first = yield* attempt
      if (first !== undefined) return first
      return yield* attempt
    })

    const sessions = Option.getOrUndefined(yield* Effect.serviceOption(Session.Service))
    const flags = Option.getOrUndefined(yield* Effect.serviceOption(Flag.Service))
    const store = Option.getOrUndefined(yield* Effect.serviceOption(AgentManager.EvidenceStore))
    const registry = Option.getOrUndefined(yield* Effect.serviceOption(ArtifactRegistry.Service))
    const keel = Option.getOrUndefined(yield* Effect.serviceOption(KeelService.Service))
    const skills = Option.getOrUndefined(yield* Effect.serviceOption(Skill.Service))
    const learning = Option.getOrUndefined(yield* Effect.serviceOption(LearningService.Service))
    yield* ctx.agent.transform((editor) =>
      editor.update(Agent.ID.make(GOAL_VERIFIER), (item) => {
        item.name = Agent.Name.make("Goal verifier")
        item.description = "Checks a finished goal in a session of its own. Changes nothing."
        item.mode = "subagent"
        item.hidden = true
        item.system = "You verify finished work. You read files and run checks, you never change anything, and you answer in the format you are given."
        item.permissions.push(...VERIFIER_PERMISSIONS, { action: "orchestration_verdict", resource: "*", effect: "deny" }, { action: "subagent", resource: "*", effect: "deny" })
      }),
    )

    /** What the verifier found about work done with a skill is that skill's record: the next choice between two that fit rests on it. */
    const credit = Effect.fn("GoalPlugin.credit")(function* (sessionID: Session.ID, evidenceID: string, passed: boolean, retries: number): Effect.fn.Return<void, unknown> {
      if (!keel || !sessions) return
      const now = yield* Clock.currentTimeMillis
      const used = yield* keel.used(sessionID)
      yield* Effect.forEach(
        used.filter((item, index) => used.findIndex((other) => other.skill === item.skill) === index),
        (item) =>
          Effect.gen(function* () {
            const worked = yield* sessions.get(item.sessionID as Session.ID)
            yield* keel.recordOutcome({
              skill: item.skill,
              mode: item.sessionID !== sessionID ? "isolated" : used.filter((other) => other.sessionID === sessionID).length > 1 ? "composed" : "single",
              entry: item.sessionID === sessionID ? "direct" : "subagent",
              ...(worked.model ? { model: `${worked.model.providerID}/${worked.model.id}` } : {}),
              evidenceID,
              runID: `orn_${sessionID}`,
              sessionID: item.sessionID,
              passed,
              retries,
              latencyMs: now - DateTime.toEpochMillis(worked.time.created),
            })
          }),
        { discard: true },
      )
    })

    const failed = Effect.fn("GoalPlugin.failed")(function* (sessionID: Session.ID, goal: State): Effect.fn.Return<void, unknown> {
      if (!store || !goal.reason?.startsWith(FOUND)) return
      const evidenceID = yield* store.record(
        AgentManager.evidenceOf({ runID: Orchestration.RunID.make(`orn_${sessionID}`), nodeID: Orchestration.NodeID.make("goal"), acceptance: [], goal: goal.objective.slice(0, 500), lenses: [], checks: 0, verdict: { pass: false, findings: [goal.reason.slice(0, 500)] } }),
      )
      yield* credit(sessionID, evidenceID, false, goal.rounds)
    })

    const keepProof = Effect.fn("GoalPlugin.keepProof")(function* (sessionID: Session.ID, objective: string, criteria: ReadonlyArray<{ readonly need: string; readonly proof: string }>, rounds: number): Effect.fn.Return<void, unknown> {
      if (!store || !registry || !sessions) return
      const session = yield* sessions.get(sessionID)
      const evidence = AgentManager.evidenceOf({
        runID: Orchestration.RunID.make(`orn_${sessionID}`),
        nodeID: Orchestration.NodeID.make("goal"),
        acceptance: criteria.map((item) => item.need.slice(0, 300)),
        goal: objective.slice(0, 500),
        lenses: [],
        checks: criteria.length,
        verdict: { pass: true, findings: criteria.map((item) => `${item.need}: ${item.proof}`.slice(0, 500)) },
      })
      const evidenceID = yield* store.record(evidence)
      yield* credit(sessionID, evidenceID, true, rounds)
      const helpers = (yield* sessions.list({ parentID: sessionID })).data.map((item) => item.id)
      yield* ArtifactProof.settle(registry, { projectID: session.projectID, sessionIDs: new Set([sessionID, ...helpers]), evidenceID, workspaceRoot: session.location.directory })
    })

    // The model that did the work also reviews it, so its "done" only opens this check: the harness's own record of the
    // commands that ran, then a verifier in a session of its own that has not seen the work.
    const prove = Effect.fn("GoalPlugin.prove")(function* (sessionID: Session.ID, goal: State): Effect.fn.Return<Proof | undefined, unknown> {
      const messages = yield* ctx.session.context({ sessionID })
      const start = messages.findLastIndex((message) => (message.type === "synthetic" || message.type === "user") && message.metadata?.goalID === goal.id && message.metadata?.goalStart === true)
      const steps = RunReport.fromMessages(messages.slice(start + 1))
      const record = RunReport.evidence(steps)
      const requests = messages.flatMap((message) => (message.type === "user" && message.text.trim() ? [message.text.trim()] : []))
      const objective = goal.auto ? requests.slice(-6).join("\n---\n") : [...requests.slice(-5), goal.objective].join("\n---\n")
      const acts = desktopActs(messages)
      if (record.status === "failed") return { pass: false, reason: `The harness's record contradicts it: ${record.note}` }
      // An answer without any tool call left nothing in the folder to inspect; the reviewer's reading of it stands.
      if (!sessions || !steps.some((step) => step.tools.length > 0)) return { pass: true, reason: undefined }
      const parent = yield* sessions.get(sessionID)
      const seen = changedFiles(messages)
      const files = [...new Set([...seen, ...(yield* Effect.promise(() => madeFiles(messages, parent.location.directory))).filter((file) => !seen.some((other) => file.endsWith(`/${other}`)))])]
      // A verifier of another model does not share the worker's blind spots; the person names one in the config (`agents.goal-verifier.model`).
      const own = yield* ctx.agent.get({ agentID: Agent.ID.make(GOAL_VERIFIER) }).pipe(Effect.map((found) => found.data.model), Effect.orElseSucceed(() => undefined))
      const checker = own ?? parent.model
      // Without them it took a form a project's skill prescribes for an invention, and had correct work changed.
      const used = [...new Set((keel ? yield* keel.used(sessionID) : []).map((item) => item.skill))]
      const guides = (yield* Effect.forEach(used, (id) => (skills ? skills.resolve(id).pipe(Effect.orElseSucceed(() => undefined)) : Effect.succeed(undefined)))).flatMap((skill) => (skill ? [`${skill.id} (${skill.path})`] : []))
      const attempt = Effect.gen(function* () {
        const child = yield* sessions.create({
          id: Orchestration.nodeSessionID(),
          parentID: sessionID,
          title: "Goal verification",
          agent: Agent.ID.make(GOAL_VERIFIER),
          ...(checker ? { model: checker } : {}),
        })
        yield* sessions.prompt({ sessionID: child.id, text: render(VERIFY, { wishes: wishes(sessionID), skills: guides.length > 0 ? `\nThe work follows these skills: ${escape(guides.join(", "))}. Read each before you judge. What a skill prescribes for the result (a format, a reference, a wording) is a rule of this project and right as it is, not an invention.\n` : "", objective: escape(objective), files: escape(files.join(", ") || (acts.length > 0 ? "none" : "none seen; look for yourself")), desktop: acts.length > 0 ? `\nIt also acted on the computer's screen (${escape([...new Set(acts)].join(", "))}). Those calls only show that something was sent. Look at the screen as it is now: laptop_system windows, laptop_verify for one expected thing, laptop_desktop snapshot for what an app shows, laptop_screen for its text. Where it worked on a virtual desktop these tools show that one, and say so. Something that should be on the screen and is not there is a requirement not met.\n` : "", earlier: goal.reason && goal.rounds > 0 ? `An earlier check found this. Make sure it is really repaired, not covered up: ${escape(goal.reason)}` : "", record: escape([`${record.status} (${record.note})`, ...delegated(messages.slice(start + 1))].join("; ")) }), resume: false })
        yield* sessions.resume(child.id).pipe(Effect.onInterrupt(() => sessions.interrupt(child.id).pipe(Effect.ignore)))
        const last = (yield* sessions.messages({ sessionID: child.id, order: "desc", type: "assistant", limit: 1 }))[0]
        const text = last?.type === "assistant" ? last.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") : ""
        const answer = Option.getOrUndefined(decodeProof(text.slice(text.lastIndexOf('{"pass"'), text.lastIndexOf("}") + 1)))
        // A verdict without a look, or a pass without a list of proven requirements, is an opinion.
        const looked = (yield* sessions.messages({ sessionID: child.id, order: "asc", type: "assistant" })).some((message) => message.type === "assistant" && message.content.some((part) => part.type === "tool"))
        if (!answer || !looked || (answer.pass && answer.criteria.length === 0)) return undefined
        const unmet = answer.criteria.filter((item) => !item.met).map((item) => `${item.need}: ${item.proof}`)
        return unmet.length > 0 ? { ...answer, pass: false, findings: [...answer.findings, ...unmet] } : answer
      }).pipe(Effect.catchCauseIf((cause) => !Cause.hasInterrupts(cause), (cause) => Effect.logWarning("goal verifier failed", { sessionID, cause }).pipe(Effect.as(undefined))))
      const proof = (yield* attempt) ?? (yield* attempt)
      if (!proof) return undefined
      // What a first try missed and a repair put right is the lesson for the next work of this kind in this project.
      if (proof.pass && learning && goal.reason?.startsWith(FOUND) && flags && (yield* flags.enabled("advisory_learning")))
        yield* learning
          .note({
            projectID: parent.projectID,
            kind: "recovery_strategy",
            subject: `verifier:${truncate(goal.objective, 80)}`,
            text: `In work like "${truncate(goal.objective, 160)}" the first try was refused: ${truncate(goal.reason.slice(FOUND.length).trim(), 420)} Get this right from the start.`,
            origin: "execution",
            sessionID,
            observed: true,
            context: "found by the independent verifier, repaired, then proven",
          })
          .pipe(Effect.catchCause((cause) => Effect.logWarning("a verifier's finding was not kept as a lesson", { cause })))
      if (proof.pass) yield* keepProof(sessionID, objective, proof.criteria, goal.rounds).pipe(Effect.catchCause((cause) => Effect.logWarning("the proof of a goal was not stored", { cause })))
      const findings = (proof.pass ? proof.criteria.map((item) => `${item.need}: ${item.proof}`) : proof.findings).join("; ").slice(0, 1_500) || "no details"
      const unproven = proof.unproven?.length ? ` Not possible to see: ${proof.unproven.join("; ").slice(0, 500)}.` : ""
      return proof.pass ? { pass: true, reason: `Independently verified: ${findings}${unproven}` } : { pass: false, reason: `${FOUND} ${findings}` }
    })

    /** The goal under way, or one made of the person's own request when real work was just done: work is checked without being told. */
    const standing = Effect.fn("GoalPlugin.standing")(function* (sessionID: Session.ID, background: ReadonlyArray<SessionIdleBackground>) {
      const goal = yield* read(sessionID)
      if ((goal && !goal.auto) || background.length > 0 || !sessions || !flags || !(yield* flags.enabled("auto_verify"))) return goal
      const mode = ContextIntelligence.getSessionState(sessionID)?.decision.mode
      const messages = yield* ctx.session.context({ sessionID })
      const asked = messages.findLast((message) => message.type === "user")
      if (asked?.type !== "user" || !asked.text.trim() || (goal && goal.id === `auto:${asked.id}`)) return goal
      const session = yield* ctx.session.get({ sessionID })
      const turn = messages.slice(messages.indexOf(asked))
      const acted = desktopActs(turn).length > 0
      if (session.parentID) return undefined
      // A small edit is not checked twice; something made for the person to use (a page, a sheet, a text) is, however short the request.
      // Wording alone let work of many steps through unchecked, with its file in the wrong folder.
      const steps = turn.filter((message) => message.type === "assistant" && message.content.some((part) => part.type === "tool")).length
      const small = mode === undefined || (mode === "direct" && steps < REAL_WORK && OrchestrationSkills.described(asked.text).deliverables.length === 0)
      if (small && !acted) return undefined
      if (!acted && changedFiles(turn).length === 0 && (OrchestrationExecutive.isQuestionOnly(asked.text) || (yield* Effect.promise(() => madeFiles(turn, session.location.directory))).length === 0)) return undefined
      const made: State = { id: `auto:${asked.id}`, objective: truncate(asked.text, MAX_OBJECTIVE), status: "active", auto: true, rounds: 0, maxRounds: AUTO_ROUNDS, boot: boot(), updatedAt: yield* Clock.currentTimeMillis }
      yield* write(sessionID, made)
      return made
    })

    // Stop-hook style loop: the runner fires this only once the Session would go idle with nothing pending, and input
    // admitted here continues the same execution.
    const idle = Effect.fn("GoalPlugin.idle")(function* (
      sessionID: Session.ID,
      background: ReadonlyArray<SessionIdleBackground>,
    ) {
      const goal = yield* standing(sessionID, background)
      if (goal?.status !== "active") return
      if (goal.boot !== boot())
        return yield* settle(sessionID, goal, "paused", "The server restarted while the goal was active")
      // The Session's own running subagent, image, video or script wakes it with its notice, and the hook runs again then. A
      // grandchild reports to its own parent, so it would never wake this Session.
      if (
        background.some(
          (work) =>
            (work.kind === "subagent" || work.kind === "image" || work.kind === "video" || work.kind === "codemode") &&
            work.sessionID === sessionID,
        )
      )
        return
      if (goal.rounds >= goal.maxRounds) {
        yield* failed(sessionID, goal).pipe(Effect.catchCause((cause) => Effect.logWarning("a failed goal was not recorded", { cause })))
        return yield* settle(sessionID, goal, "paused", `Reached the limit of ${goal.maxRounds} rounds`)
      }

      // Only the Session's own shells wake it when they finish. A subagent's leftover shell wakes the subagent, so
      // waiting on it would leave this Session idle until the wait limit pauses the goal.
      const shells = background.flatMap((work) =>
        work.kind === "shell" && work.sessionID === sessionID ? [work.command] : [],
      )
      const reviewed = yield* judge(sessionID, goal, shells)
      const proof = reviewed !== undefined && reviewed !== "overflow" && reviewed.verdict === "done" ? yield* prove(sessionID, goal) : null
      const verdict: Verdict | "overflow" | undefined =
        proof?.pass === false
          ? { verdict: "continue", reason: proof.reason, next_step: "Fix exactly what was found, then run the check that proves it." }
          : proof?.reason
            ? { verdict: "done", reason: proof.reason }
            : reviewed
      if (verdict !== "overflow") compacted.delete(sessionID)
      // `/goal pause`, `clear` or a new goal may have landed while the reviewer ran.
      const latest = yield* read(sessionID)
      if (latest?.id !== goal.id || latest.status !== "active") return
      if (verdict === "overflow") {
        const key = `${latest.id}:${latest.rounds}`
        if (compacted.get(sessionID) === key) {
          compacted.delete(sessionID)
          return yield* settle(sessionID, latest, "paused", "The goal reviewer's request is too large for the model")
        }
        compacted.set(sessionID, key)
        // The runner compacts before going idle, then runs this hook again on the smaller history.
        yield* ctx.session.compact({ sessionID })
        return
      }
      if (verdict === undefined)
        return yield* settle(sessionID, latest, "paused", "The goal reviewer gave no usable verdict")
      if (verdict.verdict === "wait") return
      if (proof === undefined) return yield* settle(sessionID, latest, "paused", "The work looks finished, but no independent verifier could check it; /goal resume tries again")
      if (verdict.verdict === "done") return yield* settle(sessionID, latest, "complete", verdict.reason)
      if (verdict.verdict !== "continue") return yield* settle(sessionID, latest, "paused", verdict.reason)

      const stalled = sameReason(latest.reason, verdict.reason) || !(yield* usedTools(sessionID, latest.id))
      const stalls = stalled ? (latest.stalls ?? 0) + 1 : 0
      if (stalls >= MAX_STALLS) {
        yield* failed(sessionID, { ...latest, reason: verdict.reason }).pipe(Effect.catchCause((cause) => Effect.logWarning("a failed goal was not recorded", { cause })))
        return yield* settle(sessionID, latest, "paused", `Not making progress: ${verdict.reason}`)
      }

      const next = {
        ...latest,
        rounds: latest.rounds + 1,
        stalls,
        reason: verdict.reason,
        updatedAt: yield* Clock.currentTimeMillis,
      }
      if (!(yield* replace(sessionID, latest, next))) return
      // No description: timelines hide the continuation, and the pinned goal shows that the loop is still running.
      yield* ctx.session.synthetic({
        sessionID,
        text: continuation(next, [verdict.reason, verdict.next_step && `Next step: ${verdict.next_step}`]),
        metadata: { source: "goal", goalID: next.id },
      })
    })

    yield* ctx.session.hook("experimental.idle", (event) =>
      idle(event.sessionID, event.background).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("goal continuation failed", { sessionID: event.sessionID, cause }).pipe(
                Effect.andThen(pauseActive(event.sessionID, "The goal stopped after an error")),
                Effect.catchCause(() => Effect.void),
              ),
        ),
      ),
    )

    // Until the next continuation restates the objective, a compacted history may not show it. Add it right after the
    // first message, the compaction summary, without persisting it. The last message carries the conversation's cache
    // point, so a reminder at the tail would move every step and no request would reuse the previous one's cache.
    yield* ctx.session.hook("context", (event) =>
      read(event.sessionID).pipe(
        Effect.map((goal) => {
          if (goal?.status !== "active") return
          const objective = objectiveBlock(goal.objective)
          if (event.messages.some((message) => message.role === "user" && textOf(message).includes(objective))) return
          event.messages.splice(
            Math.min(1, event.messages.length),
            0,
            Message.user(render(REMINDER, { objective: escape(goal.objective) })),
          )
        }),
        Effect.catchCause((cause) => Effect.logWarning("failed to remind the model of the goal", { cause })),
      ),
    )

    // An active goal only sits idle while it waits on background work, whose notice wakes the Session. If nothing has
    // run in the Session or below it for WAIT_LIMIT (a hung subagent, a shell that never exits, a missed wake), pause
    // instead of staying active.
    const timers = yield* FiberMap.make<string>()
    const watch = (sessionID: Session.ID) =>
      read(sessionID).pipe(
        Effect.flatMap((goal) =>
          goal?.status !== "active"
            ? Effect.void
            : FiberMap.run(
                timers,
                sessionID,
                Effect.sleep(WAIT_LIMIT).pipe(
                  Effect.andThen(
                    settle(
                      sessionID,
                      goal,
                      "paused",
                      `Nothing ran for ${Duration.toMinutes(WAIT_LIMIT)} minutes while the goal waited on background work`,
                    ),
                  ),
                  Effect.catchCause((cause) =>
                    Effect.logWarning("failed to pause a waiting goal", { sessionID, cause }),
                  ),
                ),
              ).pipe(Effect.asVoid),
        ),
      )

    // A subagent's executions carry its own Session ID, so a step anywhere below a waiting goal restarts its timer.
    // Otherwise a healthy subagent working past WAIT_LIMIT would pause the goal it works for.
    const touch = Effect.fn("GoalPlugin.touch")(function* (sessionID: Session.ID) {
      if ((yield* FiberMap.size(timers)) === 0) return
      let current = (yield* ctx.session.get({ sessionID })).parentID
      while (current !== undefined) {
        if (yield* FiberMap.has(timers, current)) return yield* watch(current)
        current = (yield* ctx.session.get({ sessionID: current })).parentID
      }
    })

    yield* ctx.event
      .subscribe({
        types: [
          "session.execution.started",
          "session.execution.succeeded",
          "session.execution.interrupted",
          "session.execution.failed",
          "session.step.started",
          "session.step.ended",
          "session.deleted",
          "session.continued",
        ],
      })
      .pipe(
        Stream.runForEach((event) => {
          const sessionID = event.data.sessionID
          // `X8`: the goal, with its rounds, moves to the part that continues the session; the earlier part stops driving it.
          if (event.type === "session.continued")
            return Effect.gen(function* () {
              const goal = yield* read(event.data.from)
              if (!goal) return
              yield* FiberMap.remove(timers, event.data.from)
              yield* write(sessionID, { ...goal, updatedAt: yield* Clock.currentTimeMillis })
              yield* write(event.data.from, undefined)
            }).pipe(Effect.catchCause((cause) => Effect.logWarning("failed to move a goal to the next part", { sessionID, cause })))
          if (event.type === "session.deleted")
            return FiberMap.remove(timers, sessionID).pipe(Effect.andThen(ctx.storage.remove(PREFIX + sessionID)))
          if (event.type === "session.step.started" || event.type === "session.step.ended")
            return touch(sessionID).pipe(
              Effect.catchCause((cause) => Effect.logWarning("failed to note goal activity", { sessionID, cause })),
            )
          if (event.type === "session.execution.started") return FiberMap.remove(timers, sessionID)
          if (event.type === "session.execution.succeeded")
            return watch(sessionID).pipe(
              Effect.catchCause((cause) => Effect.logWarning("failed to watch a waiting goal", { sessionID, cause })),
            )
          // Shutdown keeps the goal active; the next process sees the boot change and pauses it.
          if (event.type === "session.execution.interrupted" && event.data.reason !== "user") return Effect.void
          const reason =
            event.type === "session.execution.failed"
              ? `The session failed: ${event.data.error.message}`
              : "Stopped by the user"
          return pauseActive(event.data.sessionID, reason).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("failed to pause goal", { sessionID: event.data.sessionID, cause }),
            ),
          )
        }),
        Effect.forkScoped({ startImmediately: true }),
      )

    // A goal an earlier process left active would show as running while nothing drives it, unless something wakes the
    // Session, so pause those now; the boot check in the hook covers any that wake first. Goals of Sessions deleted
    // while no instance listened are dropped. This assumes one server process per database: a second one would pause
    // the first one's live goals.
    yield* Effect.gen(function* () {
      const stored = yield* KV.scanAll(ctx.storage, PREFIX, 100)
      yield* Effect.forEach(
        stored,
        (entry) =>
          Effect.gen(function* () {
            const session = yield* ctx.session
              .get({ sessionID: Session.ID.make(entry.key.slice(PREFIX.length)) })
              .pipe(Effect.option)
            if (Option.isNone(session)) return yield* ctx.storage.remove(entry.key)
            const goal = Option.getOrUndefined(decodeState(entry.value))
            if (goal?.status !== "active" || goal.boot === boot()) return
            // A session cut off in the middle of a step is resumed by the restart recovery, and its goal goes on with it. If
            // nothing resumes it, the wait limit pauses the goal.
            const { busy, idle } = session.value.time
            if (busy && (!idle || DateTime.toEpochMillis(busy) > DateTime.toEpochMillis(idle))) {
              yield* write(session.value.id, { ...goal, boot: boot(), updatedAt: yield* Clock.currentTimeMillis })
              return yield* watch(session.value.id)
            }
            yield* settle(session.value.id, goal, "paused", "The server restarted while the goal was active")
          }),
        { discard: true },
      )
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("failed to pause goals left by an earlier process", { cause })),
      Effect.forkScoped({ startImmediately: true }),
    )

    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "goal",
        description: "keep working until an objective is met [pause|resume|clear]",
        execute: (input) =>
          Effect.gen(function* () {
            const text = unquote(input.prompt.text.trim())
            const control = text.toLowerCase()
            const goal = yield* read(input.sessionID)
            if (text === "") return yield* Effect.fail(new Error(goal ? `${describe(goal)}\n${USAGE}` : USAGE))

            if (control === "pause") {
              if (goal?.status !== "active") return yield* Effect.fail(new Error("No active goal to pause."))
              // The user's command wins over the loop, so it writes without the loop's guard.
              return yield* write(input.sessionID, {
                ...goal,
                status: "paused",
                reason: "Paused by the user",
                updatedAt: yield* Clock.currentTimeMillis,
              })
            }
            if (control === "resume") {
              if (goal?.status !== "paused") return yield* Effect.fail(new Error("No paused goal to resume."))
              const resumed: State = {
                id: goal.id,
                objective: goal.objective,
                status: "active",
                // The resume continuation is the first round of the new budget.
                rounds: 1,
                maxRounds: goal.maxRounds,
                boot: boot(),
                updatedAt: yield* Clock.currentTimeMillis,
              }
              yield* write(input.sessionID, resumed)
              return yield* ctx.session.synthetic({
                sessionID: input.sessionID,
                text: continuation(resumed, ["The user resumed the goal."]),
                metadata: { source: "goal", goalID: resumed.id },
              })
            }
            if (control === "clear") {
              if (!goal) return yield* Effect.fail(new Error("No goal is set."))
              return yield* write(input.sessionID, undefined)
            }

            if (text.length > MAX_OBJECTIVE)
              return yield* Effect.fail(
                new Error(`A goal objective is limited to ${MAX_OBJECTIVE} characters (got ${text.length}).`),
              )
            const created: State = {
              id: crypto.randomUUID(),
              objective: text,
              status: "active",
              rounds: 0,
              maxRounds: MAX_ROUNDS,
              boot: boot(),
              updatedAt: yield* Clock.currentTimeMillis,
            }
            yield* write(input.sessionID, created)
            const session = yield* ctx.session.get({ sessionID: input.sessionID })
            // Titles come from the first user message, and a notice kickoff is not one, so name the Session here.
            if (
              isExactRootFallback({
                title: session.title,
                time: { created: DateTime.toEpochMillis(session.time.created) },
              })
            )
              yield* ctx.session.update({ sessionID: input.sessionID, title: truncate(text, 60) })
            const kickoff = render(KICKOFF, { objective: escape(text) })
            const metadata = { source: "goal", goalID: created.id, goalStart: true }
            const attached = [input.prompt.files, input.prompt.agents, input.prompt.skills].some(
              (items) => items !== undefined && items.length > 0,
            )
            // Timelines show a described synthetic message as one notice row instead of the whole kickoff. Only a
            // prompt can carry attachments, so those still go through as the user's message.
            if (attached)
              return yield* ctx.session.prompt({
                ...input.prompt,
                sessionID: input.sessionID,
                text: kickoff,
                metadata,
                delivery: input.delivery,
              })
            yield* ctx.session.synthetic({
              sessionID: input.sessionID,
              text: kickoff,
              description: `Goal: ${truncate(text, 120)}`,
              metadata,
              delivery: input.delivery,
            })
          }).pipe(Effect.asVoid),
      })
    })
  }),
})

type Called = { readonly tool: string; readonly input: unknown }
/** Every tool call that ran to its end, those inside Code Mode scripts too. */
const calls = (messages: ReadonlyArray<SessionMessage.Info>): ReadonlyArray<Called> =>
  messages.flatMap((message) =>
    message.type !== "assistant"
      ? []
      : message.content.flatMap((part) => {
          if (part.type !== "tool" || part.state.status !== "completed") return []
          const inner = (part.state.metadata as { readonly toolCalls?: unknown } | undefined)?.toolCalls
          return [
            { tool: part.name, input: part.state.input },
            ...(Array.isArray(inner) ? inner : []).flatMap((call: { tool?: unknown; status?: unknown; input?: unknown }) => (typeof call?.tool === "string" && call.status === "completed" ? [{ tool: call.tool, input: call.input }] : [])),
          ]
        }),
  )

/** The workers of each orchestration run, as the harness recorded them. */
export const delegated = (messages: ReadonlyArray<SessionMessage.Info>) =>
  messages.flatMap((message) =>
    message.type !== "assistant"
      ? []
      : message.content.flatMap((part) => {
          if (part.type !== "tool" || part.name !== "orchestration_run" || part.state.status !== "completed") return []
          const workers = (part.state.metadata as { readonly workers?: unknown } | undefined)?.workers
          return typeof workers === "string" ? [`orchestration run: ${workers}`] : []
        }),
  )

const ACTS: Readonly<Record<string, ReadonlyArray<string> | undefined>> = {
  laptop_input: undefined,
  laptop_batch: undefined,
  laptop_dbus: undefined,
  laptop_macro: ["run"],
  laptop_desktop: ["act", "text"],
  laptop_system: ["clipboard_write", "wifi", "launch", "resize", "snap"],
}
/** What was done on the desktop. laptop_open is not here: it looks for its window itself. */
export const desktopActs = (messages: ReadonlyArray<SessionMessage.Info>) =>
  calls(messages).flatMap(({ tool, input }) => {
    if (!(tool in ACTS)) return []
    const action = String((input as { readonly action?: unknown } | undefined)?.action ?? "")
    return ACTS[tool] === undefined || ACTS[tool]!.includes(action) ? [`${tool}${action ? ` ${action}` : ""}`] : []
  })

const CHANGES = new Set(["write", "edit", "patch", "artifact_generate"])
/** Files the edit tools named, also from inside Code Mode scripts. */
export function changedFiles(messages: ReadonlyArray<SessionMessage.Info>) {
  const named = (tool: string, input: unknown) => {
    if (!CHANGES.has(tool) || typeof input !== "object" || input === null) return []
    const fields = input as Readonly<Record<string, unknown>>
    const file = fields.path ?? fields.filePath ?? fields.output
    return [typeof file === "string" ? file : tool]
  }
  // A file written by a script or a shell command shows only in what the step's snapshot found changed.
  const found = messages.flatMap((message) => (message.type === "assistant" ? (message.snapshot?.files ?? []) : []))
  const all = [...new Set([...calls(messages).flatMap(({ tool, input }) => named(tool, input)), ...found])]
  return all.filter((file) => !all.some((other) => other !== file && file.startsWith("/") && file.endsWith(`/${other}`)))
}

const MAX_NAMED = 200
/** Files that shell commands or the answer name and that were written since the first of these messages: outside the project no snapshot sees them. */
export async function madeFiles(messages: ReadonlyArray<SessionMessage.Info>, directory: string) {
  const first = messages[0]
  if (!first) return []
  const commands = calls(messages).flatMap(({ tool, input }) => {
    const fields = (input ?? {}) as Readonly<Record<string, unknown>>
    return tool === "shell" && typeof fields.command === "string" ? [{ command: fields.command, workdir: typeof fields.workdir === "string" ? fields.workdir : "." }] : []
  })
  if (commands.length === 0) return []
  const absolute = (file: string, base: string) => path.resolve(base, file.replace(/^~(?=\/|$)/, homedir()))
  const folders = new Set([directory])
  for (const { command, workdir } of commands) {
    const base = absolute(workdir, directory)
    folders.add(base)
    for (const [, quoted, bare] of command.matchAll(/\bcd\s+(?:["']([^"']+)["']|([^\s;&|]+))/g)) folders.add(absolute(quoted ?? bare!, base))
  }
  const texts = [...commands.map((item) => item.command), ...messages.flatMap((message) => (message.type === "assistant" ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : []))]
  const names = new Set(
    texts.flatMap((text) => text.split(/[\s"'`()<>[\]{}|;&=*,]+/)).flatMap((word) => {
      const name = word.replace(/^file:\/\//, "").replace(/[.:!?]+$/, "")
      return name.length < 400 && !name.includes("://") && /\.[A-Za-z0-9]{1,8}$/.test(name) ? [name] : []
    }),
  )
  const candidates = [...new Set([...names].flatMap((name) => [...folders].map((folder) => absolute(name, folder))))].slice(-MAX_NAMED)
  const since = DateTime.toEpochMillis(first.time.created)
  const found = await Promise.all(candidates.map((file) => stat(file).then((info) => info.isFile() && info.mtimeMs >= since, () => false)))
  return candidates.filter((_, index) => found[index])
}

function continuation(goal: State, feedback: ReadonlyArray<string | undefined>) {
  return render(CONTINUATION, {
    objective: escape(goal.objective),
    feedback: feedback.filter(Boolean).join("\n"),
  })
}

// Every goal prompt wraps the objective the same way, so this marks the objective as visible to the model.
function objectiveBlock(objective: string) {
  return `<untrusted_objective>\n${escape(objective)}\n</untrusted_objective>`
}

function textOf(message: Message) {
  return message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
}

function sameReason(previous: string | undefined, next: string) {
  const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ")
  return previous !== undefined && normalize(previous) === normalize(next)
}

function describe(goal: State) {
  const status = goal.status === "active" ? "Goal active" : goal.status === "paused" ? "Goal paused" : "Goal achieved"
  return [`${status}: ${goal.objective}`, goal.reason].filter(Boolean).join("\n")
}

// Reviewers sometimes wrap the JSON in a code fence or add a sentence around it.
function parseVerdict(text: string): Verdict | undefined {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end < start) return undefined
  return Option.getOrUndefined(decodeVerdict(text.slice(start, end + 1)))
}

// `/goal "Ship the release"` and `/goal Ship the release` set the same objective.
function unquote(text: string) {
  const quoted = /^(["'“‘])([\s\S]*)(["'”’])$/.exec(text)
  if (!quoted) return text
  const pairs: Record<string, string> = { '"': '"', "'": "'", "“": "”", "‘": "’" }
  return pairs[quoted[1] ?? ""] === quoted[3] ? (quoted[2] ?? "").trim() : text
}

// One pass, so an objective that contains a placeholder is not expanded again.
/** Without them a file in the form the person asked for in every project was judged wrong and changed back. */
const wishes = (sessionID: string) => {
  const notes = HomeMemoryPlugin.standing(sessionID)
  return notes ? `\nThe harness kept these notes from earlier conversations, before this work began. A wish of the person in them holds for this work as if the request said it: following it is right, breaking it is a finding. The request wins where the two differ.\n<notes>\n${escape(notes)}\n</notes>\n` : ""
}

function render(template: string, values: Record<string, string>) {
  return template.replace(/\$\{(\w+)\}/g, (match, key: string) => values[key] ?? match)
}

function truncate(text: string, length: number) {
  const line = text.replace(/\s+/g, " ")
  return line.length > length ? `${line.slice(0, length - 1)}…` : line
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}
