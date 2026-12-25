export * as SubagentTool from "./subagent.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Option, Predicate, Schema } from "effect"
import { Agent } from "../../agent.js"
import { CodeModeAgents } from "../../codemode/agents.js"
import { Config } from "../../config.js"
import { Job } from "../../job.js"
import { Blackboard } from "../../orchestration/blackboard.js"
import { OrchestrationGuard } from "../../orchestration/guard.js"
import { KeelService } from "../../orchestration/keel-service.js"
import { OrchestrationSkills } from "../../orchestration/skills.js"
import { Model } from "../../model.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { AgentMail } from "../../session/agent-mail.js"
import { RunReport } from "../../session/run-report.js"
import { SessionCompactionSubagents } from "../../session/compaction-subagents.js"
import { ContextIntelligence } from "../../session/context-intelligence.js"
import { PromptAssembler } from "../../session/prompt-assembler.js"
import { SessionSchema } from "../../session/schema.js"
import { SubagentCompletion } from "../../session/subagent-completion.js"
import { SubagentDepth } from "../../session/subagent-depth.js"
import { SubagentJob } from "../../session/subagent-job.js"

export const name = "subagent"

/** Longest result kept in a Blackboard entry; the whole text stays in the child session, which the entry names. */
const RESULT_LIMIT = 20_000

export const backgroundResult = (sessionID: SessionSchema.ID) => ({
  sessionID,
  status: "running" as const,
  output: [
    `The subagent is working in the background (sessionID: ${sessionID}). You will receive a <background-result kind="subagent"> message when it goes idle.`,
    "DO NOT sleep, poll, proactively check on its progress, or duplicate this subagent's work.",
    "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
    "To send it follow-ups or change its instructions while it runs, call subagent again with this sessionID.",
  ].join("\n"),
})

export const Input = Schema.Struct({
  agent: Schema.String.annotate({
    description:
      "The type of specialized agent to use for this task. If the user asks for a subagent by a name that is not one of the available subagents, they most likely mean a model: pick a suitable agent and pass the name through the model parameter instead.",
  }),
  description: Schema.String.annotate({ description: "A short 3-5 word label for the task, displayed to the user" }),
  prompt: Schema.String.annotate({ description: "The task for the subagent to perform" }),
  model: Schema.optionalKey(Schema.String).annotate({
    description:
      'NEVER set this unless the user explicitly asks for a particular model or variant. It must be a chat model; image and decision models can\'t run subagents. The value is written as "providerID/modelID", or "providerID/modelID#variant" to include a variant. Do not guess the ID: look the model up with the models tool, filtering to your own provider first.',
  }),
  skill: Schema.optionalKey(Schema.String).annotate({
    description:
      'The ID of the skill this subagent\'s part of the work needs, from the available skills. Add others after a comma only when they go with the same files, such as "frontend-design, test-driven-development"; separate deliverables are separate subagents. It can load more itself when its work needs them. Omit it when none fits. Only for a new subagent.',
  }),
  sessionID: Schema.optionalKey(SessionSchema.ID).annotate({
    description: "Send a follow-up to an existing subagent, running or finished. Omit to start a new one.",
  }),
})

export const Output = Schema.Struct({
  sessionID: SessionSchema.ID,
  status: Schema.Literal("running"),
  output: Schema.String,
})
export const description = [
  "Spawns an agent in a child session to work on the specified task.",
  'Subagents always run in the background: the call returns immediately with a sessionID, and you receive a `<background-result kind="subagent">` message when the child goes idle.',
  "Keep working on non-overlapping tasks, or briefly tell the user what you launched and end your response. Do not sleep, poll, or proactively check on the child's progress.",
  "New child sessions start with fresh context, so include all relevant context and instructions when you don't pass a sessionID.",
  "Pass the returned sessionID to continue that specific child conversation, also after it finished, failed or was stopped: it still knows what it did. A follow-up to a running child joins its current run.",
].join("\n")

export const Plugin = {
  id: "opencode.tool.subagent",
  effect: Effect.fn("SubagentTool.Plugin")(function* (ctx: Context) {
    const sessions = yield* Session.Service
    const jobs = yield* Job.Service
    const agents = yield* Agent.Service
    const config = yield* Config.Service
    const permission = yield* Permission.Service
    const models = yield* Model.Service
    const subagents = yield* SubagentJob.Service
    const keel = yield* KeelService.Service
    const redactor = OrchestrationGuard.redactor(process.env)
    const blackboard = yield* Effect.serviceOption(Blackboard.Service)

    // The parent's summary of the task can drop what the user actually said, so a new child also gets the user's own words (`CH-84`).
    const verbatimRequest = (parentID: SessionSchema.ID) =>
      Effect.gen(function* () {
        const first = (yield* sessions.messages({ sessionID: parentID, order: "asc", type: "user", limit: 1 }).pipe(Effect.orElseSucceed(() => [])))[0]
        // A prompt admitted but not yet delivered still holds the words.
        const text =
          first?.type === "user"
            ? first.text
            : (yield* sessions.inbox(parentID).pipe(Effect.orElseSucceed(() => []))).flatMap((item) =>
                item.type === "user" && "text" in item.payload ? [item.payload.text] : [],
              )[0]
        return text !== undefined && text.trim() !== "" ? ["", "The user's original request, verbatim (for context: do only the part above, others may have the rest):", text] : []
      })

    const resolveModel = (input: string) => resolveModelRef(models, input)

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const parent = yield* sessions
                .get(context.sessionID)
                .pipe(
                  Effect.mapError(
                    (error) => new ToolFailure({ message: `Parent session not found: ${context.sessionID}`, error }),
                  ),
                )
              const limit = yield* SubagentDepth.reached(parent, sessions, config).pipe(
                Effect.mapError(
                  (error) => new ToolFailure({ message: `Parent session not found: ${error.sessionID}`, error }),
                ),
              )
              if (limit !== undefined)
                return yield* new ToolFailure({
                  message: `Subagent depth limit reached (${limit}). Increase "experimental.subagent_depth" to allow nested subagents.`,
                })
              const breadth = Config.latest(yield* config.entries(), "experimental")?.subagent_breadth ?? 16
              const active = (yield* jobs.runningBackground).filter(
                (job) => job.kind === "subagent" && job.parentSessionID === parent.id,
              ).length
              if (active >= breadth)
                return yield* new ToolFailure({
                  message: `This session already has ${active} background subagents running (limit ${breadth}). Wait for some to finish, or raise "experimental.subagent_breadth".`,
                })
              const agent = yield* agents.resolve(input.agent)
              if (agent === undefined) return yield* new ToolFailure({ message: `Unknown agent: ${input.agent}` })
              if (agent.mode === "primary")
                return yield* new ToolFailure({ message: `Agent ${input.agent} cannot run as a subagent` })
              yield* permission
                .assert({
                  action: name,
                  resources: [agent.id],
                  save: [agent.id],
                  ...Permission.invocation(context),
                })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: `Subagent denied: ${agent.id}`, error })))

              const existing =
                input.sessionID === undefined
                  ? undefined
                  : yield* sessions
                      .get(input.sessionID)
                      .pipe(
                        Effect.mapError(
                          (error) =>
                            new ToolFailure({ message: `Subagent session not found: ${input.sessionID}`, error }),
                        ),
                      )
              if (existing !== undefined && existing.parentID !== context.sessionID)
                return yield* new ToolFailure({
                  message: `Session ${existing.id} is not a child of the current session`,
                })
              // A Code Mode agent() child is closed when its call returns and can't be prompted again; refuse it
              // before switching its agent or model so a closed child is left as it was.
              if (
                existing !== undefined &&
                (CodeModeAgents.isClosedWorker(existing.id, existing.metadata) ||
                  CodeModeAgents.isStopping(existing.id))
              )
                return yield* new ToolFailure({
                  message: `Session ${existing.id} is a closed Code Mode agent() child and can't be continued. Start a new subagent instead (omit sessionID).`,
                })
              const override = input.model === undefined ? undefined : yield* resolveModel(input.model)
              // Continuing with a different agent switches the child, mirroring create semantics
              // where an explicit model wins over the agent's configured model, which wins over the inherited one.
              if (existing !== undefined) {
                const switched = existing.agent !== agent.id
                const model = override ?? (switched ? agent.model : undefined)
                yield* Effect.all([
                  switched ? sessions.switchAgent({ sessionID: existing.id, agent: agent.id }) : Effect.void,
                  model === undefined ? Effect.void : sessions.switchModel({ sessionID: existing.id, model }),
                ]).pipe(
                  Effect.mapError(
                    (error) => new ToolFailure({ message: `Failed to switch subagent session: ${existing.id}`, error }),
                  ),
                )
              }

              // A subagent is an independent conversation; don't implicitly inherit persistent reasoning.
              const inherited =
                parent.model?.variant === "persistent"
                  ? Model.Ref.make({ id: parent.model.id, providerID: parent.model.providerID })
                  : parent.model
              const model = override ?? agent.model ?? inherited
              // `2.0A`: a new child is one specialist context. Keel gives it at most one skill, only one the caller's and the
              // child agent's rules allow, as rules appended to the inherited ones: delegation narrows, it never grants.
              const childID = SessionSchema.ID.create()
              const asked = (input.skill ?? "").split(",").map((id) => id.trim()).filter((id) => id !== "")
              if (!existing && asked.length === 0) yield* OrchestrationSkills.consult(input.prompt, context.sessionID)
              const callerAgent = existing ? undefined : yield* agents.resolve(parent.agent)
              const allocation = existing
                ? undefined
                : yield* keel.allocate({
                    owner: childID,
                    entry: "subagent",
                    task: input.prompt,
                    ...(asked.length > 0 ? { skills: asked, compose: asked } : {}),
                    capacity: 1,
                    // A part counts as finished when this session did it itself or its subagent ended well.
                    finished: (yield* Effect.forEach(yield* keel.used(context.sessionID), (item) =>
                      item.sessionID === context.sessionID
                        ? Effect.succeed([item.skill])
                        : jobs.get(item.sessionID).pipe(Effect.map((job) => (job?.status === "completed" ? [item.skill] : []))),
                    )).flat(),
                    parents: [[...(callerAgent?.permissions ?? []), ...(parent.permissions ?? [])], [...agent.permissions, ...(parent.permissions ?? [])]],
                  })
              const specialist = allocation?.specialists[0]
              if (!existing && asked.length > 0 && (!specialist || allocation!.unavailable.length > 0))
                return yield* new ToolFailure({ message: `Skill ${(allocation?.unavailable.length ? allocation.unavailable : asked).join(", ")} is not available to a subagent here. Use the ID of an available skill, or leave \`skill\` out.` })
              if (allocation && asked.length > 0 && allocation.deferred.length > 0)
                return yield* new ToolFailure({ message: `One subagent cannot hold ${allocation.deferred.map((item) => item.id).join(", ")} beside ${specialist!.skill.id}: they conflict, or each makes a deliverable of its own. Give each its own subagent.` })
              const child =
                existing ??
                (yield* sessions
                  .create({
                    id: childID,
                    parentID: context.sessionID,
                    title: input.description,
                    agent: agent.id,
                    model,
                    ...(specialist ? { permissions: [...(parent.permissions ?? []), ...specialist.permissions] } : {}),
                  })
                  .pipe(
                    Effect.mapError(
                      (error) =>
                        new ToolFailure({
                          message:
                            error._tag === "Session.FolderNotFoundError"
                              ? error.message
                              : `Parent session not found: ${context.sessionID}`,
                          error,
                        }),
                    ),
                  ))

              // A child that is not draining yet must be admitted without waking: the job's resume
              // owns the start, so the period cannot run before its boundary is registered.
              const running =
                existing !== undefined &&
                ((yield* sessions.active).has(existing.id) || (yield* jobs.get(existing.id))?.status === "running")
              yield* context.progress({ sessionID: child.id, status: "running" })

              yield* sessions
                .prompt({
                  sessionID: child.id,
                  text:
                    existing === undefined
                      ? ["You are a subagent spawned by another session.", ...(allocation ? [KeelService.note(allocation)].filter((line) => line !== undefined) : []), input.prompt, ...(yield* verbatimRequest(context.sessionID))].join("\n")
                      : // Its history ends in the middle of a step, which reads as if that step still had to be done from the start.
                        !running && (existing.outcome === "interrupted" || existing.outcome === "failed")
                        ? `You stopped before you finished. Check what your earlier steps already produced and go on from there; do not repeat finished work.\n${input.prompt}`
                        : input.prompt,
                  ...(running ? {} : { resume: false }),
                })
                .pipe(
                  Effect.mapError(
                    (error) => new ToolFailure({ message: `Failed to prompt subagent: ${child.id}`, error }),
                  ),
                )

              const recovery = {
                kind: "subagent" as const,
                parentSessionID: context.sessionID,
                childSessionID: child.id,
                agent: agent.name,
                description: input.description,
              }
              yield* subagents.start(recovery)
              return backgroundResult(child.id)
            }).pipe(
              Effect.map((output) => ({
                output,
                content: output.output,
                metadata: { sessionID: output.sessionID, status: output.status },
              })),
            ),
        }),
      )
      .pipe(Effect.orDie)

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.sync(() => {
        if (event.tool !== name || !Predicate.isObject(event.input)) return
        if (event.input.model !== "" && event.input.sessionID !== "" && event.input.skill !== "") return
        const input = { ...event.input }
        if (input.model === "") delete input.model
        if (input.sessionID === "") delete input.sessionID
        if (input.skill === "") delete input.skill
        event.input = input
      }),
    )

    // A helper's result goes on the Blackboard its whole team reads, as an orchestration node's does (`2.0B`), before its parent is
    // told: siblings and later helpers can use it, and it outlives the conversation. Nobody verified it, so it is filed as a claim.
    yield* ctx.session.hook("experimental.idle", (event) =>
      Effect.gen(function* () {
        if (Option.isNone(blackboard) || Orchestration.isNodeSession(event.sessionID)) return
        const child = yield* sessions.get(event.sessionID)
        if (!child.parentID) return
        const messages = (yield* sessions.messages({ sessionID: child.id, order: "desc", limit: AgentMail.HISTORY })).toReversed()
        const result = SubagentCompletion.text(messages.findLast((message) => message.type === "assistant"))
        if (result === SubagentCompletion.NO_TEXT || AgentMail.waiting(messages)) return
        const evidence = RunReport.evidence(RunReport.fromMessages(messages))
        let root = child.parentID
        for (let depth = 0; depth < 8; depth++) {
          const above: SessionSchema.ID | undefined = (yield* sessions.get(root)).parentID
          if (!above) break
          root = above
        }
        const [used] = yield* keel.used(child.id)
        const title = child.title?.trim() || child.id
        yield* blackboard.value.write({
          runID: ContextIntelligence.defaultArtifactRunID(root),
          projectID: child.projectID,
          // Its name on the board, not the agent's: two `general` helpers are two authors, and a follow-up revises its own entry.
          authorNodeID: Orchestration.NodeID.make(title),
          authorSessionID: child.id,
          kind: "finding",
          scope: "subagents",
          key: child.id,
          summary: redactor.redact(`${title}${evidence.relevant ? ` [checks ${evidence.status}]` : ""}: ${SubagentCompletion.clean(result)}`).slice(0, 300),
          value: { title, agent: child.agent ?? "subagent", result: redactor.redact(result).slice(0, RESULT_LIMIT), ...(used ? { skill: used.skill } : {}), ...(evidence.relevant ? { verification: { status: evidence.status, note: redactor.redact(evidence.note) } } : {}) },
          provenance: { source: "specialist", actor: child.agent ?? "subagent", sessionID: child.id },
        })
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("subagent result not filed on the Blackboard", { sessionID: event.sessionID, cause }))),
    )

    const hook = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        const tool = event.tools[name]
        if (!tool) return
        const selected = yield* agents.resolve(event.agent)
        if (!selected) return
        const available = (yield* agents.list())
          .filter(
            (agent) =>
              agent.mode !== "primary" &&
              !agent.hidden &&
              Permission.evaluate(name, agent.id, selected.permissions).effect !== "deny",
          )
          .toSorted((a, b) => a.id.localeCompare(b.id))
        if (available.length === 0) return
        tool.description = [
          tool.description,
          "",
          "Available subagents:",
          ...available.map(
            (agent) =>
              `- ${agent.id}: ${agent.description ?? "This subagent should only be called when explicitly requested."}`,
          ),
        ].join("\n")
      })
    // Read once per user message: a status that changes between two steps would throw away the turn's prompt cache.
    const rosters = new Map<string, { readonly turn: number; readonly text: string | undefined }>()
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        yield* hook(event)
        if (!event.tools[name]) return
        const turn = event.messages.filter((message) => message.role === "user").length
        const known = rosters.get(event.sessionID)
        if (known?.turn === turn) {
          if (known.text) PromptAssembler.turn(event, known.text)
          return
        }
        const roster = SessionCompactionSubagents.roster(
          yield* SessionCompactionSubagents.collect(
            {
              list: (input) => sessions.list({ ...input, limit: SessionCompactionSubagents.EVERY }).pipe(Effect.map((page) => page.data), Effect.orElseSucceed(() => [])),
              get: (id) => sessions.get(id).pipe(Effect.orElseSucceed(() => undefined)),
            },
            jobs,
            event.sessionID,
            { idle: SessionCompactionSubagents.EVERY, total: SessionCompactionSubagents.EVERY },
          ),
        )
        if (rosters.size > 500) rosters.clear()
        rosters.set(event.sessionID, { turn, text: roster })
        if (roster) PromptAssembler.turn(event, roster)
      }),
    )
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
}

/** A model a caller named as "providerID/modelID" or "providerID/modelID#variant", checked to be an available chat model. */
export const resolveModelRef = Effect.fn("SubagentTool.resolveModel")(function* (
  models: Model.Interface,
  input: string,
) {
  return yield* Model.resolveRef(models, input).pipe(
    Effect.mapError((error) => new ToolFailure({ message: error.reason })),
  )
})
