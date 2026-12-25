export * as OrchestrationPlugin from "./plugin.js"

import { ScopeOverlap } from "./scope-overlap.js"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Orchestration } from "@opencode/schema/orchestration"
import { PositiveInt } from "@opencode/schema/schema"
import { Effect, Option, Ref, Schema, Stream } from "effect"
import { Agent } from "../agent.js"
import { Bus } from "../bus.js"
import { Session } from "../session.js"
import { Config } from "../config.js"
import { ConfigEntryObserver } from "../config/plugin/entry-observer.js"
import { Flag } from "../flag.js"
import { Permission } from "../permission.js"
import { Skill } from "../skill.js"
import { AppProcess } from "@opencode/util/process"
import { FSUtil } from "@opencode/util/fs-util"
import { AbsolutePath } from "@opencode/schema/schema"
import fs from "node:fs/promises"
import os from "os"
import path from "path"
import { Project } from "../project.js"
import { Reference } from "../reference.js"
import { OrchestrationSkills } from "./skills.js"
import { EXECUTE_RULE, GIT_RULES, GOAL_VERIFIER, VERIFIER_PERMISSIONS } from "./verifier-permissions.js"
export { VERIFIER_PERMISSIONS } from "./verifier-permissions.js"
import { OrchestrationFanout } from "./fanout.js"
import { SkillTool } from "../tool/plugin/skill.js"
import { OrchestrationContract } from "./contract.js"
import { OrchestrationGuard } from "./guard.js"
import { OrchestrationPrompt } from "./prompt.js"
import { OrchestrationRouter } from "./router.js"
import { OrchestrationIsolation } from "./isolation.js"
import { RoleSandbox } from "./role-sandbox.js"
import { LaptopSandbox } from "./laptop/sandbox.js"
import { LaptopVision } from "./laptop/vision.js"
import { OrchestrationHome } from "./home.js"
import { LaptopPanic } from "./laptop/panic.js"
import { OrchestrationRun } from "./run.js"
import { OrchestrationRecovery } from "./recovery.js"
import { ExecutiveKernel } from "./kernel.js"
import { Mcp } from "../mcp/index.js"
import { McpTool } from "../tool/mcp.js"
import { OrchestrationSettings } from "./settings.js"
import { ContextIntelligence } from "../session/context-intelligence.js"
import { PromptAssembler } from "../session/prompt-assembler.js"

export const WORKER_STEPS = PositiveInt.make(200)
export const LEAD_STEPS = PositiveInt.make(120)
export const VERIFIER_STEPS = PositiveInt.make(80)

export const WORKER_PERMISSIONS: Permission.Ruleset = [
  { action: "subagent", resource: "*", effect: "allow" },
  { action: "question", resource: "*", effect: "allow" },
  { action: "skill", resource: "*", effect: "allow" },
  { action: "orchestration_run", resource: "*", effect: "deny" },
  { action: "orchestration_delegate", resource: "*", effect: "deny" },
  { action: "orchestration_verdict", resource: "*", effect: "deny" },
  { action: "orchestration_done", resource: "*", effect: "allow" },
  { action: "orchestration_escalate", resource: "*", effect: "allow" },
  { action: "orchestration_work_order", resource: "*", effect: "allow" },
  { action: "orchestration_request", resource: "*", effect: "allow" },
  { action: "orchestration_history", resource: "*", effect: "allow" },
  { action: "blackboard_write", resource: "*", effect: "allow" },
  { action: "blackboard_read", resource: "*", effect: "allow" },
  { action: "agent_message", resource: "*", effect: "allow" },
  { action: "artifact_register", resource: "*", effect: "allow" },
  { action: "context_fetch", resource: "*", effect: "allow" },
  { action: "execute", resource: "*", effect: "allow" },
  { action: "git_status", resource: "*", effect: "allow" },
  { action: "git_diff", resource: "*", effect: "allow" },
  { action: "git_log", resource: "*", effect: "allow" },
  { action: "git_branches", resource: "*", effect: "allow" },
]

export const LEAD_PERMISSIONS: Permission.Ruleset = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "capability_provision", resource: "*", effect: "ask" },
  { action: "extension_install", resource: "*", effect: "ask" },
  EXECUTE_RULE,
  ...GIT_RULES,
  { action: "edit", resource: "*", effect: "deny" },
  { action: "write", resource: "*", effect: "deny" },
  { action: "patch", resource: "*", effect: "deny" },
  { action: "orchestration_run", resource: "*", effect: "deny" },
  { action: "orchestration_verdict", resource: "*", effect: "deny" },
  { action: "read", resource: "*.env", effect: "ask" },
  { action: "read", resource: "*.env.*", effect: "ask" },
  { action: "read", resource: "*.env.example", effect: "allow" },
]


export const RunInput = Schema.Struct({
  mission: Schema.String.annotate({
    description:
      "Plain domain description of the work to perform. The router scores these words against O*NET occupation and task text.",
  }),
  target: Schema.optionalKey(Schema.String).annotate({
    description: "Optional exact registry node ID (worker or lead) when known, bypassing lexical scoring.",
  }),
  acceptance: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "Optional explicit acceptance criteria checked by the independent verifier.",
  }),
  // Required: when it was optional, callers left it out and every mission began with a read-only worker escalating for scope.
  writeScope: Schema.Array(Schema.String).annotate({
    description:
      "Repository-root-relative file globs the worker may edit (e.g. 'packages/core/src/payments/*' or 'src/payments/*'); [] only for read-only work.",
  }),
  amendments: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "Accepted contract amendments (oldest first) when re-running after an escalated outcome.",
  }),
  checks: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(5))).annotate({
    description:
      "Up to 5 shell commands the harness runs itself from the repository root after the worker finishes (for example `cd packages/core && bun test test/price.test.ts`). Any non-zero exit fails the attempt with its output; passing output goes to the verifier as fact.",
  }),
  skills: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description:
      "Skill ids to run this work with, the main one first: the specialist gets a fresh context holding only these and returns only its result. One is the rule; add others only for ways of working on the same files (testing, debugging, review). It can load more later when the work needs them. Skills that conflict, or that each make a deliverable of their own, belong to separate runs.",
  }),
  unverifiable: Schema.optionalKey(Schema.String).annotate({
    description:
      "Only when no command can check this work: one sentence on why. A code writeScope needs `checks` or this; the verifier is told the work has no automated proof.",
  }),
  repository: Schema.optionalKey(Schema.String).annotate({
    description:
      "Another repository to do this mission in: a project reference name or an absolute path inside a git repository. Omit for the current one. writeScope and checks are then relative to that repository's root. Missions in different repositories may run in parallel; split cross-repository work into one run per repository.",
  }),
})

export const DelegateInput = Schema.Struct({
  nodeID: Schema.String.annotate({
    description: "Descendant registry node ID (worker or lead) under this lead.",
  }),
  task: Schema.String.annotate({
    description: "Self-contained task goal for the delegated child node.",
  }),
  acceptance: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "Acceptance criteria that the independent verifier will check for this delegation.",
  }),
  writeScope: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description:
      "Subset of this lead's writeScope globs allowed for the child. Omit to inherit this lead's writeScope.",
  }),
  amendments: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "Accepted contract amendments when re-delegating after an escalated child result.",
  }),
  skills: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "Skill ids the child runs with, the main one first; add others only when they go with the same work. It can load more later when the work needs them.",
  }),
  checks: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(5))).annotate({
    description:
      "Up to 5 shell commands the harness runs itself in the worker's tree after it finishes (for example `bun test tests/price.test.ts`). Any non-zero exit fails the attempt with its output; passing output goes to the verifier as fact.",
  }),
})

export const FanoutInput = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      id: Schema.String.annotate({ description: "Short unique id for this task, used in dependsOn." }),
      nodeID: Schema.String.annotate({ description: "Descendant worker node id under this lead." }),
      task: Schema.String.annotate({ description: "Self-contained goal for the worker." }),
      writeScope: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
        description: "Subset of this lead's write scope; omit to inherit it.",
      }),
      acceptance: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
        description: "Acceptance criteria the independent verifier checks.",
      }),
      skills: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
        description: "Skill ids this worker runs with, the main one first; add others only when they go with the same work.",
      }),
      checks: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(5))).annotate({
        description:
          "Up to 5 shell commands the harness runs itself in the worker's tree after it finishes (for example `bun test tests/price.test.ts`). Any non-zero exit fails the attempt with its output; passing output goes to the verifier as fact.",
      }),
      dependsOn: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
        description: "Ids of tasks that must pass first; this task starts from their changes.",
      }),
    }),
  ).annotate({ description: "Independent tasks run in parallel git worktrees; dependent ones wait for their inputs." }),
  gate: Schema.optionalKey(Schema.String).annotate({
    description: "Integration gate command run on the merged result (for example `bun run typecheck`).",
  }),
})

export const DoneInput = Schema.Struct({
  summary: Schema.String.annotate({
    description: "Short factual summary of what changed and how it was verified.",
  }),
})

export const EscalateInput = Schema.Struct({
  blocker: Schema.String.annotate({
    description: "Factual blocker preventing contract completion without a hack.",
  }),
  proposedChange: Schema.String.annotate({
    description: "Smallest contract amendment that would unblock completion.",
  }),
})

export const RequestInput = Schema.Struct({
  kind: Orchestration.CapabilityRequestKind.annotate({
    description:
      "tool: whether a tool is open to you (a denied tool stays denied); skill: a skill (given to its own specialist unless you hold none); app: an app capability; context: Blackboard records; research: a helper that changes no files; specialist: a separate specialist for part of the work.",
  }),
  need: Schema.String.check(Schema.isNonEmpty()).annotate({
    description: "What you need: the helper's task, the context to find, the app operation.",
  }),
  reason: Schema.String.check(Schema.isNonEmpty()).annotate({
    description: "The evidence that you need it now (an error, a finding, a requirement outside your skill).",
  }),
  skill: Schema.optionalKey(Schema.String).annotate({ description: "A skill id, when you know which." }),
  tool: Schema.optionalKey(Schema.String).annotate({ description: "The tool name, for kind tool." }),
  capability: Schema.optionalKey(Schema.String).annotate({ description: "An app capability id or operation, for kind app." }),
  writeScope: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
    description: "Files a helper may change, inside your own write scope; defaults to yours; [] for a helper that changes no files.",
  }),
})

export const VerdictInput = Schema.Struct({
  pass: Schema.Boolean.annotate({
    description: "True only when every contract acceptance criterion is demonstrably satisfied.",
  }),
  findings: Schema.Array(Schema.String).annotate({
    description: "Specific actionable findings when pass is false; empty array when pass is true.",
  }),
})

export const WorkOrderInput = Schema.Struct({
  title: Schema.String.annotate({ description: "Short name of the physical job, e.g. 'Replace kitchen sink trap'." }),
  steps: Schema.Array(Schema.String).annotate({
    description: "Ordered steps a qualified person performs, with tolerances and acceptance checks.",
  }),
  safety: Schema.Array(Schema.String).annotate({
    description: "Energy isolation (lockout/tagout), PPE and hazard checks that come before any step.",
  }),
})

export const HistoryInput = Schema.Struct({
  symbol: Schema.String.annotate({ description: "A function, class, type or constant name, or part of a file path." }),
})

export const HistoryOutput = Schema.Struct({
  matches: Schema.Array(
    Schema.Struct({
      runID: Schema.String,
      at: Schema.Number,
      mission: Schema.String,
      rationale: Schema.String,
      files: Schema.Array(Schema.String),
      symbols: Schema.Array(Schema.String),
      lessons: Schema.Array(Schema.String),
    }),
  ),
})

const GIT_LINES = 400

export const GitInput = Schema.Struct({
  ref: Schema.optionalKey(Schema.String).annotate({ description: "A commit, branch or tag to compare against (diff)." }),
  paths: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "Limit to these paths (diff, log)." }),
  stat: Schema.optionalKey(Schema.Boolean).annotate({ description: "Summary of changed files instead of the full diff (diff)." }),
  limit: Schema.optionalKey(Schema.Number).annotate({ description: "Most commits to list (log); at most 200." }),
})

export const RecordedOutput = Schema.Struct({
  recorded: Schema.Literal(true),
})

export const RUN_DESCRIPTION = [
  "Dispatches a complex, multidisciplinary, or independently verified mission through the registry-backed orchestration spine: specialist workers, a lead that splits cross-domain work into parallel worktrees, and a fresh independent verifier for every piece.",
  "Use it when Mode 3 (Orchestrated) or Mode 4 (Quality First) work requires parallel specialists, isolated skills, or independent verification — do NOT force orchestration for simple direct questions or small 1-2 file edits you can complete and verify directly.",
  "Send the whole deliverable in one mission, not an inspection step first: the worker reads the code itself.",
  "If the request leaves a choice open that changes the result, settle it with the user before calling, and state the answer in the mission.",
  "Describe the work in plain domain words (the router scores them against O*NET occupation and task text), or pass `target` when you know the exact registry node id.",
  "Always pass `writeScope`: location-relative globs covering every file the work changes (such as `src/payments/*`); pass `[]` only for read-only work.",
  "Pass `checks` with the commands that prove the work (tests, typecheck, a script that asserts the output): the harness runs them itself, so a result cannot be misreported.",
  "The call blocks until every dispatched node has been checked by a fresh independent verifier.",
  "An `escalated` outcome means a blocker prevented meeting the contract as written: decide on the proposed change, then call again with the accepted change appended to `amendments`.",
].join("\n")

export const Plugin = {
  id: "opencode.orchestration",
  effect: Effect.fn("OrchestrationPlugin.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const permission = yield* Permission.Service
    const bus = yield* Bus.Service
    const orchestration = yield* OrchestrationRun.Service
    const runState = yield* OrchestrationRun.State
    const liveRuns: ScopeOverlap.Live[] = []
    const sessions = yield* Session.Service
    const skillCatalog = yield* Skill.Service
    const proc = yield* AppProcess.Service
    const references = yield* Reference.Service
    const fsutil = yield* FSUtil.Service
    const kernel = yield* Effect.serviceOption(ExecutiveKernel.Service)
    const mcp = yield* Effect.serviceOption(Mcp.Service)
    // `3.2`: MCP (and so app gateway) tools that may change something outside: every one not marked read-only or idempotent.
    const effectful = Option.match(mcp, {
      onNone: () => Effect.succeed(new Set<string>()),
      onSome: (service) =>
        service
          .tools()
          .pipe(
            Effect.map(
              (tools) =>
                new Set(
                  tools
                    .filter((tool) => tool.annotations?.readOnlyHint !== true && tool.annotations?.idempotentHint !== true)
                    .map((tool) => McpTool.name(tool.server, tool.name)),
                ),
            ),
          ),
    })
    // The Kernel operation key each external call in flight was recorded under, by tool call id.
    const externalKeys = new Map<string, Orchestration.IdempotencyKey>()
    /** `3.2` §5.5: a node's external side effect gets a stable Kernel operation id before it runs; a refusal says why it may not. */
    const beginExternal = (sessionID: Session.ID, tool: string, input: unknown, callID: string) =>
      Effect.gen(function* () {
        if (Option.isNone(kernel) || !(yield* flags.enabled("recovery_intelligence")) || !(yield* effectful).has(tool)) return undefined
        const active = (yield* Ref.get(runState.active)).get(sessionID)
        if (!active) return undefined
        const begun = yield* OrchestrationRecovery.beginExternal(
          kernel.value,
          OrchestrationRecovery.externalCall({ runID: active.ctx.runID, nodeID: active.nodeID, tool, args: input }),
        ).pipe(Effect.orElseSucceed(() => undefined))
        if (!begun) return undefined
        if ("refused" in begun) return begun.refused
        externalKeys.set(callID, begun.key)
        return undefined
      })
    // A person who rejects an external call's prompt stops it before it is sent. A plain reject ends the call as a defect
    // that skips `execute.after`, so the record is settled here (failed, never sent) instead of staying unknown forever.
    // A reply can arrive before its request on the bus (a listener that answers while the request is being published), so
    // either order settles: a request id maps to its call, a rejected reply waits for its request.
    const prompts = new Map<string, string>()
    const rejected = new Set<string>()
    const settleRejected = (call: string) =>
      Effect.gen(function* () {
        const key = externalKeys.get(call)
        if (key === undefined || Option.isNone(kernel)) return
        externalKeys.delete(call)
        yield* OrchestrationRecovery.settleExternal(kernel.value, key, { status: "error", message: "The person rejected the call; it was not sent", maybeRan: false })
      })
    yield* bus.subscribe([Permission.Event.Asked, Permission.Event.Replied]).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          if (event.type === Permission.Event.Asked.type) {
            const call = event.data.source?.id
            const answered = rejected.delete(event.data.id)
            if (call === undefined || !externalKeys.has(call)) return
            if (answered) return yield* settleRejected(call)
            // shortcut: a request dropped without a reply leaves its entry; the bound keeps that small, as the loop guard's does.
            if (prompts.size > 200) prompts.clear()
            prompts.set(event.data.id, call)
            return
          }
          const call = prompts.get(event.data.requestID)
          prompts.delete(event.data.requestID)
          if (event.data.reply !== "reject") return
          // shortcut: a rejected request that is not an external call (its request already seen) stays until the bound clears it.
          if (rejected.size > 200) rejected.clear()
          if (call === undefined) return void rejected.add(event.data.requestID)
          yield* settleRejected(call)
        }),
      ),
      Effect.forkScoped,
    )

    // Another repository for a run: a local reference by name, or an absolute path approved as an outside directory.
    const repositoryRoot = Effect.fnUntraced(function* (
      repository: string,
      context: Parameters<typeof Permission.invocation>[0],
    ) {
      const reference = (yield* references.list()).find((item) => item.name === repository)
      if (reference?.source.type === "git")
        return yield* new ToolFailure({
          message: `Reference "${repository}" is a read-only cached clone; configure it as a local path reference to change it`,
        })
      const target = reference?.path ?? repository
      if (!path.isAbsolute(target))
        return yield* new ToolFailure({ message: `repository "${repository}" is neither a project reference nor an absolute path` })
      const resolved = AbsolutePath.make(path.resolve(target))
      const isDir = yield* Effect.promise(() => fs.stat(resolved).then((info) => info.isDirectory(), () => false))
      if (!isDir) return yield* new ToolFailure({ message: `repository "${repository}" does not exist or is not a directory` })
      // Support both Git repositories and plain local directories so non-Git projects never deadlock.
      const root = (yield* Project.root(fsutil, resolved, [".git"])) ?? resolved
      const caller = yield* sessions
        .get(context.sessionID)
        .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
      if (root === (yield* Project.root(fsutil, caller.location.directory, [".git"]))) return root
      const resource = `${root.replaceAll("\\", "/")}/*`
      yield* permission
        .assert({ action: "external_directory", resources: [resource], save: [resource], ...Permission.invocation(context) })
        .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
      return root
    })

    const loaded = yield* ConfigEntryObserver.observe(
      config,
      ctx.event,
      Effect.all([ctx.tool.reload(), ctx.agent.reload()]).pipe(Effect.asVoid),
    )
    const enabled = () => flags.resolve(loaded.entries).orchestration.enabled

    yield* ctx.agent.transform((editor) => {
      if (!enabled()) return

      editor.update(OrchestrationPrompt.agentID.worker, (item) => {
        item.name = Agent.Name.make("Orchestration Worker")
        item.description = "Executes one bounded orchestration contract inside its write scope."
        item.mode = "subagent"
        item.hidden = true
        item.system = OrchestrationPrompt.base.worker
        item.steps = WORKER_STEPS
        item.permissions.push(...WORKER_PERMISSIONS)
      })

      editor.update(OrchestrationPrompt.agentID.lead, (item) => {
        item.name = Agent.Name.make("Orchestration Lead")
        item.description = "Decomposes cross-domain orchestration contracts into verified child delegations."
        item.mode = "subagent"
        item.hidden = true
        item.system = OrchestrationPrompt.base.lead
        item.steps = LEAD_STEPS
        item.permissions.push(...LEAD_PERMISSIONS)
      })

      editor.update(OrchestrationPrompt.summarizerID, (item) => {
        item.name = Agent.Name.make("Orchestration Summarizer")
        item.description = "Condenses over-long text for the next node; it has no tools."
        item.mode = "subagent"
        item.hidden = true
        item.system = OrchestrationPrompt.summarizerSystem
        item.steps = PositiveInt.make(1)
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })

      editor.update(OrchestrationPrompt.routerID, (item) => {
        item.name = Agent.Name.make("Orchestration Router")
        item.description = "Chooses one specialist from a shortlist for a mission; it has no tools."
        item.mode = "subagent"
        item.hidden = true
        item.system = OrchestrationRouter.pickSystem
        item.steps = PositiveInt.make(1)
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
      })

      editor.update(OrchestrationPrompt.agentID.verifier, (item) => {
        item.name = Agent.Name.make("Orchestration Verifier")
        item.description = "Verifies an orchestration contract in a fresh read-only and test-only session."
        item.mode = "subagent"
        item.hidden = true
        item.system = OrchestrationPrompt.base.verifier
        item.steps = VERIFIER_STEPS
        item.permissions.push(...VERIFIER_PERMISSIONS)
      })
    })

    yield* ctx.tool
      .transform((editor) => {
        if (!enabled()) return

        editor.add({
          name: "run",
          description: RUN_DESCRIPTION,
          input: RunInput,
          output: Orchestration.RunResult,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (TEMPLATE_AGENTS.has(context.agent)) {
                return yield* new ToolFailure({
                  message: "Nested orchestration_run is not allowed; use orchestration_delegate",
                })
              }
              // Under the kill switch every node would be refused at its first tool, so the run is refused before it spends a call.
              if (LaptopPanic.engaged()) return yield* new ToolFailure({ message: LaptopPanic.REFUSAL })
              yield* permission
                .assert({
                  action: "orchestration_run",
                  resources: ["*"],
                  save: ["*"],
                  ...Permission.invocation(context),
                })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))

              const runSkillProblem = skillSelectionProblem(yield* skillCatalog.list(), input.skills ?? [])
              if (runSkillProblem !== undefined) return yield* new ToolFailure({ message: runSkillProblem })
              const directory = input.repository === undefined ? undefined : yield* repositoryRoot(input.repository, context)
              // The plugin is per location, so an omitted directory means this location's own repository.
              const where = directory ?? ""
              const entry = { directory: where, mission: input.mission, scope: input.writeScope }
              const clash = ScopeOverlap.notice(ScopeOverlap.conflicts(liveRuns, where, input.writeScope))
              liveRuns.push(entry)
              const output = yield* orchestration
                .run(
                  {
                    ...input,
                    ...(directory ? { directory } : {}),
                    ...(input.unverifiable?.trim()
                      ? { acceptance: [...(input.acceptance ?? []), `No automated check exists for this work (${input.unverifiable.trim()}); inspect it by hand and say exactly what you examined`] }
                      : {}),
                  },
                  { sessionID: context.sessionID, agent: context.agent },
                )
                .pipe(
                  Effect.ensuring(Effect.sync(() => void liveRuns.splice(liveRuns.indexOf(entry), 1))),
                  Effect.mapError((error) => new ToolFailure({ message: formatRunError(error), error })),
                )

              return {
                output,
                content: formatRunResult(output) + clash,
                metadata: { route: output.route, outcome: output.outcome, hops: output.hops, ...(output.workers ? { workers: output.workers } : {}) },
              }
            }),
        })

        editor.add({
          name: "delegate",
          description:
            "Delegates a self-contained sub-contract to a descendant worker or lead node and blocks until independent verification completes.",
          input: DelegateInput,
          output: Orchestration.NodeResult,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (context.agent !== OrchestrationPrompt.agentID.lead) {
                return yield* new ToolFailure({
                  message: `Only ${OrchestrationPrompt.agentID.lead} may call orchestration_delegate`,
                })
              }
              const refused = refusedLeadCheck(input.checks ?? [])
              if (refused !== undefined) return yield* new ToolFailure({ message: leadCheckMessage(refused) })
              const skillProblem = skillSelectionProblem(yield* skillCatalog.list(), input.skills ?? [])
              if (skillProblem !== undefined) return yield* new ToolFailure({ message: skillProblem })
              const output = yield* orchestration
                .delegate(input, { sessionID: context.sessionID, agent: context.agent })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: formatRunError(error), error })))

              return {
                output,
                content: formatNodeResult(output),
                metadata: {
                  nodeID: output.nodeID,
                  sessionID: output.sessionID,
                  outcome: output.outcome,
                  hops: output.hops,
                },
              }
            }),
        })

        editor.add({
          name: "fanout",
          description:
            "Runs several worker tasks in parallel, each in its own git worktree forked from the current commit, then merges every passed change only if the combined result applies cleanly and the gate passes. Requires a clean working tree.",
          input: FanoutInput,
          output: Orchestration.FanoutResult,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (context.agent !== OrchestrationPrompt.agentID.lead) {
                return yield* new ToolFailure({
                  message: `Only ${OrchestrationPrompt.agentID.lead} may call orchestration_fanout`,
                })
              }
              const refused = refusedLeadCheck(input.tasks.flatMap((task) => task.checks ?? []))
              if (refused !== undefined) return yield* new ToolFailure({ message: leadCheckMessage(refused) })
              const catalog = yield* skillCatalog.list()
              const skillProblem = input.tasks.map((task) => skillSelectionProblem(catalog, task.skills ?? [])).find((item) => item !== undefined)
              if (skillProblem !== undefined) return yield* new ToolFailure({ message: skillProblem })
              const output = yield* orchestration
                .fanout(input, { sessionID: context.sessionID, agent: context.agent })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: formatRunError(error), error })))
              const lines = output.results.map((item) => `- ${item.taskID}: ${formatNodeResult(item.result)}`)
              return {
                output,
                content: [
                  output.merged ? `Merged onto ${output.base}` : `Not merged: ${output.reason ?? "unknown"}`,
                  ...lines,
                ].join("\n"),
                metadata: { merged: output.merged, base: output.base },
              }
            }),
        })

        editor.add({
          name: "done",
          description: "Records completion of the current orchestration contract with a factual summary.",
          input: DoneInput,
          output: RecordedOutput,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (
                context.agent !== OrchestrationPrompt.agentID.worker &&
                context.agent !== OrchestrationPrompt.agentID.lead
              ) {
                return yield* new ToolFailure({
                  message: `Agent ${context.agent} may not call orchestration_done`,
                })
              }
              yield* orchestration
                .record(context.sessionID, context.agent, { kind: "done", summary: input.summary })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))

              const output = { recorded: true as const }
              return { output, content: "Completion recorded.", metadata: output }
            }),
        })

        editor.add({
          name: "escalate",
          description:
            "Exits the current contract when a blocker prevents meeting it without a hack, proposing the smallest contract change.",
          input: EscalateInput,
          output: RecordedOutput,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (
                context.agent !== OrchestrationPrompt.agentID.worker &&
                context.agent !== OrchestrationPrompt.agentID.lead
              ) {
                return yield* new ToolFailure({
                  message: `Agent ${context.agent} may not call orchestration_escalate`,
                })
              }
              // Orchestration being "unavailable" to a node is never a blocker: the node was started by it.
              if (OrchestrationContract.claimsOrchestrationMissing(`${input.blocker} ${input.proposedChange}`))
                return yield* new ToolFailure({
                  message:
                    "Escalation refused: you are already the specialist that orchestration_run started, inside its isolated worktree. orchestration_run is not a tool you call. Implement the files, logic and tests in the contract directly with your own tools, then call orchestration_done. Escalate only for a real blocker in the work itself.",
                })
              yield* orchestration
                .record(context.sessionID, context.agent, {
                  kind: "escalate",
                  escalation: { blocker: input.blocker, proposedChange: input.proposedChange },
                })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))

              const output = { recorded: true as const }
              return { output, content: "Escalation recorded.", metadata: output }
            }),
        })

        editor.add({
          name: "request",
          description:
            "Asks mid-task for something your contract did not give you: a tool, a skill, an app capability, context, research or a separate specialist for part of the work. The harness checks your authority, and a separate isolated specialist does work that needs another skill, so it never loads beside yours. A helper runs to its verdict before this returns.",
          input: RequestInput,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (context.agent !== OrchestrationPrompt.agentID.worker) return yield* new ToolFailure({ message: "Only an orchestration worker may call orchestration_request" })
              const skillProblem = skillSelectionProblem(yield* skillCatalog.list(), input.skill ? [input.skill] : [])
              if (skillProblem !== undefined) return yield* new ToolFailure({ message: skillProblem })
              const decided = yield* orchestration
                .request(context.sessionID, input)
                .pipe(Effect.mapError((error) => new ToolFailure({ message: formatRunError(error), error })))
              return {
                content: `${decided.decision}: ${decided.summary}`,
                metadata: { decision: decided.decision, ...(decided.result ? { sessionID: decided.result.sessionID, outcome: decided.result.outcome } : {}) },
              }
            }),
        })

        editor.add({
          name: "work_order",
          description:
            "Issues a durable work order for physical work a qualified person performs. Never controls equipment. Calling it again with the same title returns the first order instead of issuing a duplicate.",
          input: WorkOrderInput,
          output: Orchestration.WorkOrder,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (context.agent !== OrchestrationPrompt.agentID.worker) {
                return yield* new ToolFailure({ message: "Only an orchestration worker may issue work orders" })
              }
              const issued = yield* orchestration
                .workOrder(context.sessionID, input)
                .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
              return {
                output: issued.order,
                content: `${issued.reused ? "Existing" : "Issued"} work order ${issued.order.key}: ${issued.order.title}`,
                metadata: { key: issued.order.key, reused: issued.reused },
              }
            }),
        })

        // `tools.git.*` in Code Mode: read-only. Committing and branching belong to the harness (it commits shadow state and
        // merges worktrees itself); a worker that committed inside its worktree would corrupt the patch the harness takes.
        const gitTool = (name: string, description: string, input: typeof GitInput, args: (input: typeof GitInput.Type) => ReadonlyArray<string>) =>
          editor.add({
            name,
            description,
            input,
            options: { namespace: "git", codemode: true },
            execute: (given: typeof GitInput.Type, context) =>
              Effect.gen(function* () {
                const directory = (yield* sessions.get(context.sessionID).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))).location.directory
                const result = yield* OrchestrationFanout.git(proc, directory, args(given)).pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))
                if (result.exitCode !== 0) return yield* new ToolFailure({ message: (result.stderr || result.stdout).trim() || `git exited ${result.exitCode}` })
                const lines = result.stdout.split("\n")
                const text = lines.slice(0, GIT_LINES).join("\n") + (lines.length > GIT_LINES ? `\n[${lines.length - GIT_LINES} more lines; narrow with paths or a smaller limit]` : "")
                return { content: text || "(no output)", metadata: { lines: lines.length } }
              }),
          })
        gitTool("status", "Working tree status: changed, staged and untracked files (short format, with branch).", GitInput, () => ["status", "--short", "--branch"])
        gitTool("diff", "Diff of the working tree against `ref` (default HEAD); `stat` for a summary, `paths` to narrow it.", GitInput, (input) => [
          "diff",
          ...(input.stat ? ["--stat"] : []),
          input.ref ?? "HEAD",
          ...(input.paths && input.paths.length > 0 ? ["--", ...input.paths] : []),
        ])
        gitTool("log", "Recent commits, one line each (`limit`, default 20), optionally only those touching `paths`.", GitInput, (input) => [
          "log",
          "--oneline",
          `-${Math.min(input.limit ?? 20, 200)}`,
          ...(input.paths && input.paths.length > 0 ? ["--", ...input.paths] : []),
        ])
        gitTool("branches", "Local branches with their latest commit, the current one marked.", GitInput, () => ["branch", "-vv", "--no-color"])

        editor.add({
          name: "history",
          description:
            "Looks up why a symbol or file exists: the past orchestration runs that touched it, with their mission, rationale and lessons. Faster than reading git logs.",
          input: HistoryInput,
          output: HistoryOutput,
          // Read-only and batchable, so it lives in Code Mode as `tools.orchestration.history(...)`.
          options: { namespace: "orchestration", codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              const matches = yield* orchestration.history(context.sessionID, input.symbol)
              return {
                output: { matches },
                content:
                  matches.length === 0
                    ? `No recorded run touched ${input.symbol}.`
                    : matches
                        .map((item) => `${new Date(item.at).toISOString().slice(0, 10)} ${item.runID}: ${item.mission}\n  why: ${item.rationale}\n  files: ${item.files.join(", ")}${item.lessons.length > 0 ? `\n  lessons: ${item.lessons.join("; ")}` : ""}`)
                        .join("\n"),
                metadata: { count: matches.length },
              }
            }),
        })

        editor.add({
          name: "verdict",
          description: "Records the independent verifier's pass/fail verdict and specific findings.",
          input: VerdictInput,
          output: RecordedOutput,
          options: { namespace: "orchestration", codemode: false },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (context.agent !== OrchestrationPrompt.agentID.verifier) {
                return yield* new ToolFailure({
                  message: `Only ${OrchestrationPrompt.agentID.verifier} may call orchestration_verdict`,
                })
              }
              yield* orchestration
                .record(context.sessionID, context.agent, {
                  kind: "verdict",
                  verdict: { pass: input.pass, findings: [...input.findings] },
                })
                .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))

              const output = { recorded: true as const }
              return { output, content: "Verdict recorded.", metadata: output }
            }),
        })
      })
      .pipe(Effect.orDie)

    const filterTools = (event: SessionHooks["context"]) =>
      Effect.gen(function* () {
        // `§4`: mid-task requests exist only with the lifecycle on, and only for workers.
        if (event.agent !== OrchestrationPrompt.agentID.worker || !(yield* flags.enabled("execution_lifecycle"))) delete event.tools.orchestration_request
        if (event.agent !== OrchestrationPrompt.agentID.worker) delete event.tools.orchestration_work_order
        if (!TEMPLATE_AGENTS.has(event.agent)) {
          delete event.tools.orchestration_fanout
          delete event.tools.orchestration_delegate
          delete event.tools.orchestration_done
          delete event.tools.orchestration_escalate
          delete event.tools.orchestration_verdict
          return
        }
        delete event.tools.orchestration_run
        // Nodes never change the harness; only the Dev agent that started the run can.
        delete event.tools.orchestration_evolve
        if (event.agent !== OrchestrationPrompt.agentID.lead) delete event.tools.orchestration_fanout
        if (event.agent === OrchestrationPrompt.agentID.worker) {
          delete event.tools.orchestration_delegate
          delete event.tools.orchestration_verdict
          return
        }
        if (event.agent === OrchestrationPrompt.agentID.lead) {
          delete event.tools.orchestration_verdict
          return
        }
        delete event.tools.orchestration_delegate
        delete event.tools.orchestration_done
        delete event.tools.orchestration_escalate
        // A verifier's permissions deny everything but reading; it judges the diff, not the history.
        delete event.tools.orchestration_history
      })

    // `auto` is `balanced` while the `direct_edits` flag is on: the main agent keeps its edit tools for small changes.
    const dispatchMode = Effect.gen(function* () {
      const mode = OrchestrationSettings.read(loaded.entries).dispatch
      return mode === "auto" && (yield* flags.enabled("direct_edits")) ? ("balanced" as const) : mode
    })

    // Dispatch: the main agent turns a request that changes files into a mission for specialists instead of doing it
    // itself. Static text at the end of the system prompt, so the cached prefix is unchanged between requests.
    // `H2`: the shell of a node session runs under bubblewrap with the profile of its role, where the machine allows it.
    const bwrap = LaptopVision.which("bwrap")
    const bwrapWorks = yield* Effect.cached(Effect.promise(() => (bwrap ? RoleSandbox.usable(bwrap) : Promise.resolve(false))))
    const roleOf = (agent: string | undefined): RoleSandbox.Role | undefined =>
      agent === OrchestrationPrompt.agentID.verifier || agent === GOAL_VERIFIER ? "verifier" : agent === OrchestrationPrompt.agentID.worker ? "worker" : agent === OrchestrationPrompt.agentID.lead ? "lead" : undefined
    yield* ctx.shell.hook("create.before", (event) =>
      Effect.gen(function* () {
        if (!event.sessionID || !Orchestration.isNodeSession(Session.ID.make(event.sessionID))) return
        if (!(yield* flags.enabled("shell_sandbox"))) return
        const session = yield* sessions.get(Session.ID.make(event.sessionID)).pipe(Effect.orElseSucceed(() => undefined))
        const rules = session?.permissions ?? []
        // The edit globs its rules still allow; a read-only helper (edit denied last) has none and gets the read-only profile.
        const scope = rules.flatMap((rule) => (rule.action === "edit" && rule.effect === "allow" && Permission.evaluate("edit", rule.resource, rules).effect === "allow" ? [rule.resource] : []))
        const agentRole = roleOf(session?.agent)
        const role = agentRole === "worker" && scope.length === 0 ? "verifier" : agentRole
        if (!session || !role) return
        // `I10`: a worker with an unscoped or repository-wide write scope runs in a container where one is installed.
        const runtime = Bun.which("podman") ?? Bun.which("docker")
        if (role === "worker" && (yield* flags.enabled("risk_isolation")) && runtime && OrchestrationIsolation.tier({ scope, isolateWorkers: false, container: true }) === "container") {
          event.shell = OrchestrationIsolation.containerWrapper({
            dir: path.join(OrchestrationHome.dir(), "sandbox", event.sessionID.replace(/[^\w.-]+/g, "_"), "container"),
            shell: event.shell,
            runtime,
            workspace: session.location.directory,
            image: OrchestrationSettings.read(loaded.entries).containerImage,
          })
          return
        }
        if (!bwrap || !(yield* bwrapWorks)) {
          yield* Effect.logWarning("shell_sandbox is on but bubblewrap cannot start here, so this shell runs unconfined", { sessionID: event.sessionID })
          return
        }
        const confined = RoleSandbox.policy({ role, workspace: session.location.directory, scope })
        event.shell = LaptopSandbox.shellWrapper({
          dir: path.join(OrchestrationHome.dir(), "sandbox", event.sessionID.replace(/[^\w.-]+/g, "_"), "bin"),
          shell: event.shell,
          bwrap,
          args: LaptopSandbox.bwrapArgs(confined, { home: os.homedir() }),
        })
      }),
    )

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!enabled() || TEMPLATE_AGENTS.has(event.agent) || NO_TOOL_AGENTS.has(event.agent)) return
        const agent = (yield* ctx.agent.get({ agentID: event.agent }).pipe(Effect.option)).pipe(Option.getOrUndefined)?.data
        if (agent?.mode !== "primary") return
        // Autopilot research (R1): a primary agent that can reach the web looks facts up instead of guessing. Web tools come
        // built in (websearch, webfetch) or from MCP servers (unlimited-search_search, tavily_search, playwright_navigate...).
        const web = Object.keys(event.tools).filter((name) => WEB_TOOL.test(name) && !LOCAL_TOOL.test(name))
        if (web.length > 0) {
          PromptAssembler.system(event, "research", RESEARCH)
          // The person asked for deep research by name: this request gets the deep path, not one lookup.
          const last = event.messages[PromptAssembler.askedIndex(event.messages)]
          const text = typeof last?.content === "string" ? last.content : Array.isArray(last?.content) ? last.content.flatMap((part) => (part?.type === "text" ? [part.text] : [])).join("\n") : ""
          if (DEEP_ASK.test(text)) PromptAssembler.turn(event, deepResearch(web))
        }
        // The Executive judged this request to be research: say so even when the person did not use the word "deep".
        const decision = ContextIntelligence.getSessionState(event.sessionID)?.decision
        if (web.length > 0 && decision && decision.mode !== "direct" && researches(decision)) {
          const asked = event.messages[PromptAssembler.askedIndex(event.messages)]
          if (!DEEP_ASK.test(JSON.stringify(asked?.content ?? ""))) PromptAssembler.turn(event, deepResearch(web))
        }
        if (!("orchestration_run" in event.tools)) return
        const mode = yield* dispatchMode
        // The chosen mode is acted on, not only shown: until this turn has a run, the model is told to start one.
        if (mode !== "manual" && event.agent !== PLAN_AGENT && decision && needsRun(decision) && !startedRun(event.messages)) PromptAssembler.turn(event, runNow(decision.mode))
        if (mode === "manual" || event.agent === PLAN_AGENT) return
        if (mode === "balanced") {
          PromptAssembler.system(event, "dispatch", DISPATCH_BALANCED)
          return
        }
        PromptAssembler.system(event, "dispatch", DISPATCH)
      }),
    )
    yield* ctx.session.hook("context", filterTools)
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (event.agent !== OrchestrationPrompt.agentID.worker) return
        const theirs = yield* orchestration.beside(event.sessionID)
        if (theirs.length === 0) return
        PromptAssembler.turn(
          event,
          `Other agents work in this folder at the same time, on ${theirs.map((glob) => `\`${glob}\``).join(", ")}. New or changed files there are theirs, not stray files of yours, and never count against your write scope: do not edit, restore, move or delete them. If your work needs one of them, read it as it is now.`,
        )
      }),
    )
    yield* ctx.session.hook("compaction", filterTools)
    yield* ctx.session.hook("generate", filterTools)

    // Licensure sign-off (`EXT-C4-10..13`) is a human decision: a broad allow becomes a question, a deny stays a deny,
    // and unattended runs (no one to answer) are refused by the Permission service.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action === OrchestrationRun.SIGNOFF_ACTION && event.effect === "allow") event.effect = "ask"
      }),
    )

    // Secret boundary (`H5.3.3`): node prompts and tool results never carry secret values out of the process.
    const redactor = OrchestrationGuard.redactor(process.env)
    const redacting = (sessionID: string) =>
      Orchestration.isNodeSession(Session.ID.make(sessionID)) && OrchestrationSettings.read(loaded.entries).redact
    const redactRequest = (event: SessionHooks["generate"] | SessionHooks["title"]) =>
      Effect.sync(() => {
        if (!redacting(event.sessionID)) return
        event.system = event.system.map((part) => ({ ...part, text: redactor.redact(part.text) }))
        event.messages = event.messages.map((message) =>
          typeof message.content === "string" || !Array.isArray(message.content)
            ? message
            : {
                ...message,
                content: message.content.map((part) =>
                  part.type === "text" ? { ...part, text: redactor.redact(part.text) } : part,
                ),
              },
        )
      })
    yield* ctx.session.hook("context", redactRequest)
    yield* ctx.session.hook("compaction", redactRequest)
    yield* ctx.session.hook("generate", redactRequest)
    yield* ctx.session.hook("title", redactRequest)

    // Kill switch (`H5.5.1`): the sentinel interrupts every active node Session, and no node tool runs while it stands.
    yield* LaptopPanic.watch(() =>
      Ref.get(runState.active).pipe(
        Effect.flatMap((active) =>
          Effect.forEach([...active.keys()], (id) => sessions.interrupt(id).pipe(Effect.ignore), { discard: true }),
        ),
      ),
    ).pipe(Effect.forkScoped)

    // Enforce role ceilings on orchestration node sessions (main agent keeps full permissions and shell freedom).
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.gen(function* () {
        if (event.effect === "deny") return
        if (!Orchestration.isNodeSession(event.sessionID as never)) return
        const nodeSession = yield* sessions.get(event.sessionID).pipe(Effect.orElseSucceed(() => undefined))
        const roleAgent = event.agent ?? nodeSession?.agent
        if (roleAgent && NO_TOOL_AGENTS.has(roleAgent)) {
          event.effect = "deny"
          event.message = "Orchestration summarizer and router have no tools"
          return
        }
        if (roleAgent === OrchestrationPrompt.agentID.verifier) {
          if (event.resources.some((resource) => Permission.evaluate(event.action, resource, VERIFIER_PERMISSIONS).effect === "deny")) {
            event.effect = "deny"
            event.message = "Orchestration verifiers cannot edit files or read secrets"
            return
          }
        }
        if (roleAgent === OrchestrationPrompt.agentID.lead) {
          if (event.resources.some((resource) => Permission.evaluate(event.action, resource, LEAD_PERMISSIONS).effect === "deny")) {
            event.effect = "deny"
            event.message = "Orchestration leads cannot directly edit files or submit verdicts"
            return
          }
          if (event.effect === "allow" && event.resources.some((resource) => Permission.evaluate(event.action, resource, LEAD_PERMISSIONS).effect === "ask")) {
            event.effect = "ask"
          }
        }
        if (roleAgent === OrchestrationPrompt.agentID.worker) {
          const workerCeiling: Permission.Ruleset = [
            { action: "*", resource: "*", effect: "allow" },
            ...WORKER_PERMISSIONS,
            ...(nodeSession?.permissions ?? []),
          ]
          if (event.resources.some((resource) => Permission.evaluate(event.action, resource, workerCeiling).effect === "deny")) {
            event.effect = "deny"
            event.message =
              event.action === "edit"
                ? "Outside this worker's writeScope; call orchestration_escalate if the contract needs wider scope"
                : "Not permitted for an orchestration worker"
            return
          }
        }
        if (!FILE_ACTIONS.has(event.action)) return
        const directory = nodeSession?.location.directory
        if (!directory) return
        const roots = OrchestrationSettings.read(loaded.entries).disposable
        const hit = event.resources.find((resource) => OrchestrationGuard.isEphemeralPath(resource, directory, roots))
        if (hit) {
          event.effect = "deny"
          event.message = `${hit} is in a disposable directory; it is not part of the project and is closed to orchestration nodes`
        }
      }),
    )

    // Injection firewall (`H5.3.2`): a node that read content carrying injection markers loses its high-impact tools.
    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.gen(function* () {
        if (!Orchestration.isNodeSession(event.sessionID)) return
        // Reporting is not acting: a stopped node can still say it is blocked or done, so the run ends instead of retrying.
        if (LaptopPanic.engaged() && !REPORTS.has(event.tool)) return yield* new ToolFailure({ message: LaptopPanic.REFUSAL })
        const reason = yield* orchestration.guard(event.sessionID, event.tool)
        if (reason) return yield* new ToolFailure({ message: reason })
        if (event.tool === "shell") {
          const refused = RoleSandbox.verifierRefusal({
            role: roleOf(event.agent),
            requested: yield* flags.enabled("shell_sandbox"),
            usable: !!bwrap && (yield* bwrapWorks),
          })
          if (refused) return yield* new ToolFailure({ message: refused })
        }
        // Disposable directories are closed to every node, for reading as much as for writing.
        const directory = (yield* sessions.get(event.sessionID).pipe(Effect.orElseSucceed(() => undefined)))?.location.directory
        const hit = directory ? OrchestrationGuard.ephemeralTarget(event.tool, event.input, directory, OrchestrationSettings.read(loaded.entries).disposable) : undefined
        if (hit)
          return yield* new ToolFailure({
            message: `${hit} is in a disposable directory; it is not part of the project and is closed to orchestration nodes`,
          })
        const repeated = yield* beginExternal(event.sessionID, event.tool, event.input, event.id)
        if (repeated) return yield* new ToolFailure({ message: repeated })
        yield* orchestration.noteCall(event.sessionID, "before")
      }),
    )
    // Taint tracking (`H5.3.1`) reads the raw result; redaction then rewrites what the model and history see.
    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (!Orchestration.isNodeSession(event.sessionID)) return
        yield* orchestration.noteCall(event.sessionID, "after")
        const external = externalKeys.get(event.id)
        if (external && Option.isSome(kernel)) {
          externalKeys.delete(event.id)
          yield* OrchestrationRecovery.settleExternal(
            kernel.value,
            external,
            event.status === "completed"
              ? { status: "completed", result: resultText(event.result) }
              : {
                  status: "error",
                  message: event.error.message,
                  // Sent, then lost in transport: the server may have acted. A server error result or a refusal never ran.
                  maybeRan: event.error.error instanceof Mcp.ToolCallError && event.error.error.blocked === undefined,
                },
          )
        }
        if (event.status !== "completed") return
        if (event.tool.startsWith("orchestration_")) return
        if (event.tool === SkillTool.name) {
          const loaded = decodeSkillInput(event.input)
          if (Option.isSome(loaded)) yield* orchestration.noteSkill(event.sessionID, loaded.value.id)
        }
        const text = resultText(event.result)
        const found = OrchestrationGuard.markers(text)
        if (found.length > 0 || OrchestrationGuard.isUntrusted(event.tool)) {
          yield* orchestration.taint(event.sessionID, event.tool, found)
        }
        if (!redacting(event.sessionID)) return
        const content = event.result.content
        if (typeof content === "string") {
          event.result = { ...event.result, content: redactor.redact(content) }
          return
        }
        if (content !== undefined) {
          event.result = {
            ...event.result,
            content: content.map((part) =>
              part.type === "text" ? { ...part, text: redactor.redact(part.text) } : part,
            ),
          }
          return
        }
        const redacted = redactor.redact(text)
        if (redacted !== text) event.result = { ...event.result, content: redacted }
      }),
    )
  }),
}

/** Permission actions that name a file or directory. */
const FILE_ACTIONS: ReadonlySet<string> = new Set(["read", "edit", "write", "patch", "glob", "grep", "list"])

/** Agents that answer one question and use no tools. */
const NO_TOOL_AGENTS: ReadonlySet<Agent.ID> = new Set([OrchestrationPrompt.summarizerID, OrchestrationPrompt.routerID])

const TEMPLATE_AGENTS: ReadonlySet<Agent.ID> = new Set([
  OrchestrationPrompt.agentID.worker,
  OrchestrationPrompt.agentID.lead,
  OrchestrationPrompt.agentID.verifier,
])

function resultText(result: {
  readonly output?: unknown
  readonly content?: string | ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): string {
  if (typeof result.content === "string") return result.content
  if (result.content !== undefined) {
    return result.content
      .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
      .join("\n")
  }
  return result.output === undefined ? "" : JSON.stringify(result.output)
}

function formatRunError(error: OrchestrationRun.RunError): string {
  if ("message" in error && typeof error.message === "string" && error.message.length > 0) {
    return error.message
  }
  if (error._tag === "OrchestrationRegistry.FlagDisabledError") {
    return "Orchestration flag is disabled"
  }
  return error._tag
}

function formatNodeResult(result: Orchestration.NodeResult): string {
  const header = `[${result.outcome}] ${result.nodeID} (v${result.contractVersion}, attempts=${result.attempts}, hops=${result.hops})`
  if (result.outcome === "escalated" && result.escalation) {
    return `${header}\nBlocker: ${result.escalation.blocker}\nProposed change: ${result.escalation.proposedChange}`
  }
  if (result.verdict && !result.verdict.pass && result.verdict.findings.length > 0) {
    const findings = result.verdict.findings.map((item) => `- ${item}`).join("\n")
    return `${header}\n${result.summary}\nFindings:\n${findings}`
  }
  return `${header}\n${result.summary}`
}

function formatRunResult(result: Orchestration.RunResult): string {
  const used = result.usage
    ? ` | Tokens: in ${result.usage.input} (cached ${result.usage.cacheRead}), out ${result.usage.output}, reasoning ${result.usage.reasoning}, ${result.usage.steps} steps`
    : ""
  const header = `Route: ${result.route} | Outcome: ${result.outcome} | Hops: ${result.hops}${used}`
  const nodes = result.results.map(formatNodeResult).join("\n\n")
  const workers = result.workers ? `\nRecorded by the harness, not claimed by an agent: ${result.workers}.` : ""
  return nodes.length > 0 ? `${header}${workers}\n\n${nodes}` : `${header}${workers}`
}

const decodeSkillInput = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }))

const LEAD_CHECK_SHELL: Permission.Ruleset = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "shell", resource: "cd *", effect: "allow" },
  { action: "shell", resource: "bun test*", effect: "allow" },
  { action: "shell", resource: "bun run test*", effect: "allow" },
  { action: "shell", resource: "bun typecheck*", effect: "allow" },
  { action: "shell", resource: "bun run typecheck*", effect: "allow" },
  { action: "shell", resource: "bun check*", effect: "allow" },
  { action: "shell", resource: "bun run check*", effect: "allow" },
  { action: "shell", resource: "git diff*", effect: "allow" },
  { action: "shell", resource: "git status*", effect: "allow" },
  { action: "shell", resource: "git log*", effect: "allow" },
  { action: "shell", resource: "git show*", effect: "allow" },
  { action: "shell", resource: "ls*", effect: "allow" },
  { action: "shell", resource: "pwd", effect: "allow" },
  { action: "shell", resource: "wc *", effect: "allow" },
]

/**
 * Checks a lead submits are validated against a safe non-chaining check ruleset so a single command cannot smuggle mutations.
 */
const refusedLeadCheck = (checks: ReadonlyArray<string>) =>
  checks.find(
    (command) =>
      /[;&|<>$`\\\n(){}]/.test(command) ||
      Permission.evaluate("shell", command.trim(), LEAD_CHECK_SHELL).effect !== "allow",
  )

const leadCheckMessage = (command: string) =>
  `Check \`${command}\` refused: a lead's checks must be a single test, typecheck or read-only git command (such as \`bun test tests/price.test.ts\`), with no shell operators`

/** The skills named for one worker must exist and go together. */
const skillSelectionProblem = (catalog: ReadonlyArray<Skill.Info>, ids: ReadonlyArray<string>) => {
  const unknown = ids.find((id) => !catalog.some((item) => item.id === id))
  if (unknown !== undefined) return `Skill \`${unknown}\` does not exist; name only skills listed beside the worker, or none`
  const named = ids.flatMap((id) => catalog.find((item) => item.id === id) ?? [])
  const clash = named.flatMap((first, index) => named.slice(index + 1).map((second) => ({ first, second, why: OrchestrationSkills.conflict(first, second) }))).find((pair) => pair.why !== undefined)
  return clash ? `Skills \`${clash.first.id}\` and \`${clash.second.id}\` cannot share a specialist: ${clash.why}. Give each its own` : undefined
}

const PLAN_AGENT = Agent.ID.make("plan")

/** Node tools that only report to the harness; they change nothing, so the kill switch lets them through. */
const REPORTS: ReadonlySet<string> = new Set(["orchestration_done", "orchestration_escalate"])

/** A tool that reaches the web: a search, a fetch or a browser, built in or from an MCP server. */
export const WEB_TOOL = /search|fetch|browse|crawl|scrape|navigate/i
/** Searches of this machine (past sessions, memory, files, code) are not the web. */
const LOCAL_TOOL = /session|memory|file|code|grep|glob|sqlite|skill/i
/** A request that names deep research ("deep search", "deepsearch", "research this in depth"). */
// Tolerates the usual typos ("deepserch", "deep serch", "deep reserch").
export const DEEP_ASK = /\bdeep[\s-]?(?:s[ea]{0,2}r?ch|res[ea]{0,2}r?ch|dive)|\bresearch\b[^.\n]{0,30}\b(?:in depth|thoroughly)/i

/** The one-request instruction for a deep research ask, naming the web tools this agent actually has. */
export const deepResearch = (tools: ReadonlyArray<string>) =>
  [
    "The user asked for deep research. Do not answer from memory or from one search:",
    "1. Split the question into its sub-questions and say them in one line.",
    `2. For each, search with your web tools (${tools.slice(0, 8).join(", ")}) using several phrasings, and open the most relevant pages rather than trusting snippets.`,
    "3. Run independent sub-questions in parallel: give each to a general subagent with what a good answer needs.",
    "4. Cross-check: a claim needs two independent sources, or say it rests on one.",
    "5. Answer with each fact's URL, what you could not confirm, and what you searched.",
  ].join("\n")

/** What a primary agent is told when it can search or fetch the web: research when facts are missing, deeper when needed. */
export const RESEARCH = [
  "# Research",
  "When an answer or a change depends on something you are not sure of (an unfamiliar library or API version, a recent event, a price, a fact the project files do not show), look it up instead of guessing:",
  "1. Quick: one websearch, or a webfetch of the official source.",
  "2. Standard: when that source is thin or sources disagree, read two or three more and reconcile them.",
  "3. Deep: for a broad or many-part question, hand the research to a general subagent with the question and what a good answer needs, and keep working while it runs.",
  "Cite each fact you looked up with its URL, and say what you could not confirm. Do not research what the project files or the conversation already answer.",
].join("\n")

const researches = (decision: Orchestration.ExecutiveDecision) => Array.isArray(decision.metadata?.workloads) && decision.metadata.workloads.includes("research")

/** Modes 3 and 4 are runs. Work that changes nothing in the project (research, an answer) has no file for a worker to own. */
const needsRun = (decision: Orchestration.ExecutiveDecision) =>
  decision.mode === "orchestrated" || (decision.mode === "quality_first" && !researches(decision))

/** Whether the model already called orchestration_run since the person's last message. */
const startedRun = (messages: SessionHooks["context"]["messages"]) =>
  messages
    .slice(PromptAssembler.askedIndex(messages) + 1)
    .some((item) => Array.isArray(item.content) && item.content.some((part) => part.type === "tool-call" && "name" in part && part.name === "orchestration_run"))

/** The turn's instruction for a request the Executive sent to a run. */
export const runNow = (mode: Orchestration.ExecutiveMode) =>
  [
    mode === "quality_first"
      ? "This request was judged Quality First: the person wants it to be certain, so the work is done by a specialist and checked by a separate verifier."
      : "This request was judged Orchestrated: it needs more than one specialist.",
    "Read what you need (one or two calls), then call the `orchestration_run` tool directly, not from `execute`, before you write or edit any project file. Give it the mission in full, a `writeScope` with every file or folder it may change, and `checks` that prove the result.",
    "Do not do the work yourself first. Only when nothing in the project has to change, answer without a run and say so. Afterwards report the run's outcome and what the verifier found, including anything that failed.",
  ].join("\n")

/** What the main agent is told when dispatch is `balanced`: adapt across Modes 1–4 without forcing unnecessary orchestration. */
export const DISPATCH_BALANCED = [
  "# Orchestration",
  "Match execution strategy to task complexity across all 4 modes:",
  "- Mode 1 (Direct): Handle questions, explanations, reviews, and small focused edits (1-2 files) directly with edit, write, patch, and shell tools, then run the covering test or typecheck.",
  "- Mode 2 (Specialized): Use relevant skills and domain expertise cleanly without unnecessary multi-agent overhead.",
  "- Mode 3 (Orchestrated) & Mode 4 (Quality First): For multi-file, cross-domain, conflicting-skill, or high-stakes work needing independent verification, call orchestration_run with the goal, repository-root-relative writeScope, and checks.",
].join("\n")

/** What the main agent is told when dispatch is `auto`: prefer orchestration for multi-file/substantial file changes while answering read-only and trivial queries directly. */
export const DISPATCH = [
  "# Orchestration",
  "For substantial or multi-file changes, coordinate work through specialists with orchestration_run:",
  "1. Read only what you need to understand the request in this project.",
  "2. Rewrite it as a mission: the goal, what must exist when it is done, the files or folders involved, and how to check it. Keep the user's meaning; add context, never new requirements. The harness also passes the user's own words along unchanged.",
  "3. If a choice is left open that would change the result, ask the user that one question first. Otherwise choose the common convention and say which.",
  "4. Call orchestration_run once with the mission, a repository-root-relative writeScope covering every file it changes, and checks (run from the repository root) that prove it (tests, a typecheck, a command that inspects the output). Never include .git/ or opencode-agent/INDEX.json in writeScope or checks; the harness records passed runs automatically.",
  "5. Report what it returned, including anything that failed.",
  "Work in another repository (a project reference or an absolute path) goes through the same call with `repository` set; split work that spans repositories into one call per repository, and issue those calls together so they run in parallel.",
  "Answer questions, explain, review, and other read-only requests directly without orchestration.",
].join("\n")
