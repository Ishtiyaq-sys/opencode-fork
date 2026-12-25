export * as ContextIntelligencePlugin from "./context-intelligence.js"

import { KV } from "../kv.js"
import fs from "node:fs"
import path from "node:path"
import type { Message, SystemPart } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { AppProcess } from "@opencode/util/process"
import { Effect, Option, Ref } from "effect"
import { ArtifactRegistry } from "../artifact/registry.js"
import { BlobStore } from "../blob-store.js"
import { Bus } from "../bus.js"
import { Config } from "../config.js"
import { ConfigEntryObserver } from "../config/plugin/entry-observer.js"
import { Flag } from "../flag.js"
import { Location } from "../location.js"
import { KeelProcedures } from "../learning/procedures.js"
import { LearningService } from "../learning/service.js"
import { MemoryStore } from "../memory/store.js"
import { Model } from "../model.js"
import { KeelService } from "../orchestration/keel-service.js"
import { ProjectIntelligence } from "../integration/project-intelligence.js"
import { Blackboard } from "../orchestration/blackboard.js"
import { OrchestrationExecutive } from "../orchestration/executive.js"
import { OrchestrationIndex } from "../orchestration/index.js"
import { OrchestrationLedger } from "../orchestration/ledger.js"
import { OrchestrationLessons } from "../orchestration/lessons.js"
import { OrchestrationRouter } from "../orchestration/router.js"
import { OrchestrationRun } from "../orchestration/run.js"
import { Session } from "../session.js"
import { OrchestrationWorkspace } from "../orchestration/workspace.js"
import { SkillIsolation } from "../orchestration/skill-isolation.js"
import { SessionCompaction } from "../session/compaction.js"
import { ContextIntelligence } from "../session/context-intelligence.js"
import { ContextWorkspace } from "../session/context-workspace.js"
import { PromptAssembler } from "../session/prompt-assembler.js"
import { Token } from "../util/token.js"

interface CachedKnowledge {
  readonly key: string
  readonly formatted?: string
  readonly retrieved: ReadonlyArray<Orchestration.RetrievedKnowledgeItem>
  readonly excluded: ReadonlyArray<Orchestration.ExcludedKnowledgeItem>
  readonly conflicts: ReadonlyArray<Orchestration.MemoryConflict>
}

const DEFAULT_CONTEXT_WINDOW = 128_000
const DEFAULT_OUTPUT_RESERVE = 8_192
const RELEVANT_TO_BEST = 0.5

function extractLastUserText(
  messages: ReadonlyArray<{ readonly role: string; readonly content: unknown; readonly metadata?: Readonly<Record<string, unknown>> }>,
): string {
  const last = messages[PromptAssembler.askedIndex(messages)]
  if (!last) return ""
  if (typeof last.content === "string") return last.content
  if (!Array.isArray(last.content)) return ""
  return last.content
    .flatMap((part) => {
      if (typeof part === "object" && part !== null && "type" in part && part.type === "text" && "text" in part && typeof part.text === "string") {
        return [part.text]
      }
      return []
    })
    .join("\n")
}

function renderMissionBlock(decision: Orchestration.ExecutiveDecision, revision: number): string {
  const activeAssumptions = decision.assumptions.filter((a) => a.status !== "falsified")
  const checks = decision.contract?.checks ?? decision.contractPreview?.checks ?? []
  const amendments = decision.contract?.amendments ?? []
  const acceptance = decision.contract?.acceptance ?? []
  const lines = [
    `<active_mission mode="${decision.mode}" revision="${revision}">`,
    `Objective: ${decision.objective}`,
  ]
  if (acceptance.length > 0) {
    lines.push("Requirements:")
    acceptance.forEach((req, idx) => lines.push(`  ${idx + 1}. ${req}`))
  }
  if (amendments.length > 0) {
    lines.push("Changed since (the newest wins):")
    amendments.forEach((item) => lines.push(`  - ${item}`))
  }
  if (activeAssumptions.length > 0) {
    lines.push("Assumptions (each gives way to the request, its files and what you find):")
    activeAssumptions.forEach((a) => lines.push(`  - [${a.status}] ${a.statement}`))
  }
  if (checks.length > 0) {
    lines.push(`Verification, once at the end (tests, typechecks and builds only if you changed code): ${checks.join(" | ")}`)
  }
  lines.push("</active_mission>")
  return lines.join("\n")
}

export const Plugin = {
  id: "opencode.context-intelligence",
  effect: Effect.fn("ContextIntelligencePlugin.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const location = yield* Location.Service
    const bus = yield* Effect.serviceOption(Bus.Service)
    const memoryStore = yield* Effect.serviceOption(MemoryStore.Service)
    const ledger = yield* Effect.serviceOption(OrchestrationLedger.Service)
    const blackboard = yield* Effect.serviceOption(Blackboard.Service)
    const registry = yield* Effect.serviceOption(ArtifactRegistry.Service)
    const appProc = yield* Effect.serviceOption(AppProcess.Service)
    const blobs = yield* Effect.serviceOption(BlobStore.Service)
    const modelCatalog = yield* Effect.serviceOption(Model.Service)
    const keel = yield* Effect.serviceOption(KeelService.Service)
    const kv = yield* Effect.serviceOption(KV.Service)
    const projectIntel = yield* Effect.serviceOption(ProjectIntelligence.Service)
    const runState = yield* Effect.serviceOption(OrchestrationRun.State)
    const sessions = yield* Effect.serviceOption(Session.Service)
    const contextWorkspace = yield* Effect.serviceOption(ContextWorkspace.Service)
    const learning = yield* Effect.serviceOption(LearningService.Service)
    const procedures = yield* Effect.serviceOption(KeelProcedures.Service)

    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, Effect.void)
    const enabled = () => flags.resolve(loaded.entries).executive_kernel.enabled
    // `§7.1`: with advisory learning on, retrieved knowledge is ordered and labelled by precedence, and the learned entries a
    // prompt carried are remembered so the run's outcome counts as their reuse evidence.
    const advisory = () => Option.isSome(learning) && flags.resolve(loaded.entries).advisory_learning.enabled
    const contextFiles = () => Option.isSome(contextWorkspace) && flags.resolve(loaded.entries).context_files.enabled
    // `§6.4`: sessions whose context this process has assembled; the first assembly of one with history is a restore.
    const assembled = new Set<string>()
    /** The session's or agent's state rebuilt from the records, for a model or process that does not have it. */
    const reconstruction = (sessionID: string, reason: string) =>
      Option.isNone(contextWorkspace)
        ? Effect.succeed(undefined)
        : contextWorkspace.value.scopeOf(sessionID).pipe(
            Effect.flatMap((scope) => contextWorkspace.value.reconstruct(scope, { projectID, sessionID })),
            Effect.map((value) => (value.objective || value.tasks.length > 0 ? ContextWorkspace.renderReconstruction(value, reason) : undefined)),
            Effect.orElseSucceed(() => undefined),
          )
    const projectID = location.project.id as string
    const directory = location.directory

    const knowledgeCache = new Map<string, CachedKnowledge>()
    const manifests = new Map<string, { prompts: number; runID: string; text: string | undefined }>()
    /** The last request of each session: how fast it grows, what it started with, and which tool results are handles now. */
    const requests = new Map<string, { size: number; growth: number; count: number; prefix: string; masked: Set<string> }>()
    const setCache = (sessionID: string, value: CachedKnowledge) => {
      if (knowledgeCache.has(sessionID)) knowledgeCache.delete(sessionID)
      while (knowledgeCache.size >= 200) {
        const oldest = knowledgeCache.keys().next().value
        if (oldest === undefined) break
        knowledgeCache.delete(oldest)
      }
      knowledgeCache.set(sessionID, value)
    }

    const publishEvent = <D extends { readonly type: string }>(
      def: D,
      payload: unknown,
    ) => {
      if (Option.isNone(bus)) return Effect.void
      return bus.value.publish(def as never, payload as never).pipe(Effect.ignore)
    }

    /** The mission of a session this process has not seen yet, from its stored conversation. */
    const recalled = (sessionID: Session.ID, now: number) =>
      Effect.gen(function* () {
        if (Option.isNone(sessions)) return undefined
        const typed = (yield* sessions.value.messages({ sessionID, type: "user", order: "desc", limit: 50 })).flatMap((message) => (message.type === "user" ? [message.text] : []))
        const mission = OrchestrationExecutive.recall(typed, (prompt) => OrchestrationExecutive.plan({ prompt, sessionID, now }).decision)
        if (!mission) return undefined
        const preferred = Option.isSome(kv) ? yield* ContextIntelligence.restoreMode(kv.value, sessionID) : ContextIntelligence.getModePreference(sessionID)
        const decision = preferred === "auto" || preferred === mission.mode ? mission : OrchestrationExecutive.switchMode(mission, preferred, `Session mode set to ${preferred} (Auto chose ${mission.mode})`, { now })
        return ContextIntelligence.recordDecision({ sessionID, projectID, decision, ...(decision.mode === "direct" ? { mission } : {}), now }).state
      }).pipe(Effect.orElseSucceed(() => undefined))

    yield* ctx.session.hook("prompt", (event) =>
      Effect.gen(function* () {
        if (!enabled() || Orchestration.isNodeSession(event.sessionID)) return
        const text = event.prompt.text.trim()
        if (!text) return
        const now = Date.now()
        // `2.0A`: verified skill outcomes from every mode rank the Executive's skill picks.
        const skillHistory = Option.isSome(keel) ? yield* keel.value.history() : undefined
        // `2.1`: the last project scan, never waited for, hints the domain of a prompt that names none.
        const workspace = Option.isSome(projectIntel) ? yield* projectIntel.value.peek() : undefined
        const planned = OrchestrationExecutive.plan({
          prompt: text,
          sessionID: event.sessionID,
          now,
          ...(skillHistory ? { skillHistory } : {}),
          ...(workspace?.workloads.length ? { workspaceWorkloads: workspace.workloads.map((w) => w.id) } : {}),
        })
        // `2.5C`: a mode the person chose for this session overrides Auto; the reason says so in /why.
        const preferred = Option.isSome(kv) ? yield* ContextIntelligence.restoreMode(kv.value, event.sessionID) : ContextIntelligence.getModePreference(event.sessionID)
        const executivePlan =
          preferred === "auto" || preferred === planned.decision.mode
            ? planned
            : { ...planned, decision: OrchestrationExecutive.switchMode(planned.decision, preferred, `Session mode set to ${preferred} (Auto chose ${planned.decision.mode})`, { now }) }
        // `5.2`: an approval or a changed requirement belongs to the mission under way. Reading each as a request of its own
        // lost the mission's objective, requirements and mode, and a compaction then kept only the last short reply.
        const follows = OrchestrationExecutive.followUp(text)
        const prior = ContextIntelligence.getSessionState(event.sessionID) ?? (follows ? yield* recalled(event.sessionID, now) : undefined)
        const mission = ContextIntelligence.missionOf(prior)
        const relation = mission ? follows : undefined
        if (mission && relation === "continue" && prior?.decision === mission) return
        const decision =
          mission && relation === "continue"
            ? mission
            : mission && relation === "amend"
              ? OrchestrationExecutive.amend(mission, text, executivePlan.decision)
              : executivePlan.decision
        const { state, previousMode } = ContextIntelligence.recordDecision({
          sessionID: event.sessionID,
          projectID,
          decision,
          ...(mission && decision.mode === "direct" ? { mission } : {}),
          now,
        })
        // `§6.4`: the first prompt as the Executive read it starts the durable mission contract; later prompts move only its mode and assumptions.
        if (contextFiles() && Option.isSome(contextWorkspace))
          yield* contextWorkspace.value
            .observe({
              sessionID: event.sessionID,
              projectID,
              objective: decision.objective,
              mode: decision.mode,
              requirements: [...(decision.contract?.acceptance ?? []), ...(decision.contract?.checks ?? [])],
              assumptions: decision.assumptions.filter((item) => item.status !== "falsified").map((item) => item.statement),
            })
            .pipe(Effect.ignore)
        // Invalidate prefix-stabilized knowledge cache on new user turn so fresh query retrieves relevant items.
        knowledgeCache.delete(event.sessionID)
        yield* publishEvent(Orchestration.LiveEvent.ExecutiveDecided, {
          sessionID: event.sessionID,
          ...(state.runID ? { runID: state.runID } : {}),
          decisionID: decision.id,
          mode: decision.mode,
          ...(previousMode ? { previousMode } : {}),
          revision: state.revision,
          objective: decision.objective,
          reason: decision.reasoningSummary,
          at: now,
        })
      }),
    )

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!enabled()) return
        const now = Date.now()
        const lastUserText = extractLastUserText(event.messages)
        let state = ContextIntelligence.getSessionState(event.sessionID)
        const priorModel = state?.diagnostics?.modelID
        const compacted = state?.pendingCompactionRestore === true
        const firstHere = !assembled.has(event.sessionID)
        if (firstHere) {
          while (assembled.size >= 500) assembled.delete(assembled.values().next().value!)
          assembled.add(event.sessionID)
        }
        if (!state && !Orchestration.isNodeSession(event.sessionID) && OrchestrationExecutive.followUp(lastUserText)) state = yield* recalled(event.sessionID, now)
        if (!state && lastUserText.trim().length > 0 && !Orchestration.isNodeSession(event.sessionID)) {
          const executivePlan = OrchestrationExecutive.plan({
            prompt: lastUserText,
            sessionID: event.sessionID,
            now,
          })
          const recorded = ContextIntelligence.recordDecision({
            sessionID: event.sessionID,
            projectID,
            decision: executivePlan.decision,
            now,
          })
          state = recorded.state
        }

        const mode: Orchestration.ExecutiveMode = state?.decision.mode ?? "direct"
        const modelInfo = Option.isSome(modelCatalog)
          ? yield* modelCatalog.value
              .get(event.model.providerID, event.model.id)
              .pipe(Effect.orElseSucceed(() => undefined))
          : undefined
        // A limit of 0 means the provider did not say.
        const window = modelInfo ? SessionCompaction.inputWindow(modelInfo.limit) : 0
        const modelContextWindow = window > 0 ? window : DEFAULT_CONTEXT_WINDOW
        const outputReserve = Math.min(
          Math.round(modelContextWindow * 0.25),
          modelInfo?.limit.output || DEFAULT_OUTPUT_RESERVE,
        )

        const baseSystemTokens = event.system.reduce((sum, part) => sum + Token.estimate(part.text), 0)
        const skillTokens = event.system
          .filter((part) => PromptAssembler.layerForSlot(PromptAssembler.slotOf(part)) === "L2_skills")
          .reduce((sum, part) => sum + Token.estimate(part.text), 0)
        const workingTokens = event.messages.reduce(
          (sum, msg) => sum + Token.estimate(typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content)),
          0,
        )
        const toolSchemaTokens = Token.estimate(JSON.stringify(event.tools))

        const budget = PromptAssembler.allocateBudget({
          mode,
          modelContextWindow,
          outputReserve,
          mandatoryTokens: Math.max(0, baseSystemTokens - skillTokens),
          skillTokens,
          workingTokens,
          toolSchemaTokens,
        })

        // Knowledge and work share what is left below the size where compaction starts; past it, compaction could not shrink knowledge.
        const free =
          (modelInfo && window > 0 ? Math.min(budget.maxAllowedInputTokens, SessionCompaction.calculateCeiling(modelInfo.limit, undefined) - toolSchemaTokens) : budget.maxAllowedInputTokens) -
          baseSystemTokens - workingTokens
        const knowledgeRoom = Math.max(0, Math.floor(free / 2))

        // Gather & rank knowledge (stabilized per session + decision revision to preserve KV-cache prefixes)
        const queryText = state?.decision.objective || lastUserText
        // Not the budget: it shrinks with every step, and retrieving again each time changed the text the prefix rests on.
        const cacheKey = `${state?.decision.id ?? "none"}:${state?.revision ?? 0}`
        let cached = knowledgeCache.get(event.sessionID)
        if (!cached || cached.key !== cacheKey) {
          const mentionedPaths = OrchestrationRouter.mentionedFiles(queryText)
          const allRetrieved: Array<Orchestration.RetrievedKnowledgeItem> = []
          const allExcluded: Array<Orchestration.ExcludedKnowledgeItem> = []
          const allConflicts: Array<Orchestration.MemoryConflict> = []

          if (Option.isSome(memoryStore) && knowledgeRoom >= 120) {
            const memRes = yield* memoryStore.value
              .search({
                query: queryText,
                projectID,
                sessionID: event.sessionID,
                paths: mentionedPaths,
                limit: Number.MAX_SAFE_INTEGER,
                maxTokens: knowledgeRoom,
                now,
              })
              .pipe(Effect.orElseSucceed(() => ({ items: [], excluded: [], conflicts: [], totalScanned: 0 })))
            allRetrieved.push(...memRes.items)
            allExcluded.push(...memRes.excluded)
            allConflicts.push(...memRes.conflicts)
          }

          if (Option.isSome(ledger) && knowledgeRoom >= 240) {
            const rawLessons = yield* ledger.value.recentLessons(Number.MAX_SAFE_INTEGER, event.sessionID).pipe(Effect.orElseSucceed(() => []))
            const normalizedLessons: ReadonlyArray<OrchestrationLessons.Lesson> = rawLessons.map((row) => ({
              id: row.id,
              nodeID: row.node_id,
              paths: row.paths,
              text: row.text,
              at: row.time_updated,
            }))
            const ranked = OrchestrationLessons.rank(normalizedLessons, {
              query: queryText,
              paths: mentionedPaths,
              exists: (rel) => {
                const base = rel.split(/[*?[{]/)[0]?.replace(/\/+$/, "") ?? ""
                return fs.existsSync(path.join(directory, base || "."))
              },
              limit: Number.MAX_SAFE_INTEGER,
              now,
            })
            ranked.selected.forEach((item) => {
              const cost = Math.max(1, Token.estimate(item.lesson.text))
              allRetrieved.push({
                id: item.lesson.id,
                handle: item.handle,
                category: "failure",
                source: "lessons",
                scope: `node:${item.lesson.nodeID}`,
                title: `Lesson (${item.lesson.nodeID})`,
                summary: item.lesson.text,
                score: item.score,
                tokenCost: cost,
                relevancePerToken: Number(((item.score / Math.max(8, cost)) * 100).toFixed(4)),
                verified: true,
                provenance: `orchestration_lesson (${item.lesson.nodeID})`,
                observedAt: item.lesson.at,
                reason: item.reason,
              })
            })
            ranked.excluded.slice(0, 8).forEach((item) => {
              allExcluded.push({
                handle: item.handle,
                category: "failure",
                title: item.id,
                reason: item.reason,
                tokenCost: 0,
              })
            })
          }

          if (Option.isSome(appProc) && knowledgeRoom >= 300) {
            const memDir = yield* OrchestrationWorkspace.memoryDir(appProc.value, directory).pipe(
              Effect.orElseSucceed(() => undefined),
            )
            const hits = yield* OrchestrationIndex.search(memDir, queryText, {
              paths: mentionedPaths,
              limit: Number.MAX_SAFE_INTEGER,
              now,
            })
            hits.forEach((hit) => {
              const summary = `${hit.entry.mission} — ${hit.entry.rationale}`
              const cost = Math.max(1, Token.estimate(summary))
              allRetrieved.push({
                id: hit.entry.runID,
                handle: hit.handle,
                category: "episodic",
                source: "orchestration-index",
                scope: `run:${hit.entry.runID}`,
                title: `Run ${hit.entry.runID}`,
                summary,
                score: hit.score,
                tokenCost: cost,
                relevancePerToken: Number(((hit.score / Math.max(8, cost)) * 100).toFixed(4)),
                verified: true,
                provenance: `INDEX.json (${hit.entry.files.slice(0, 2).join(", ") || "repo"})`,
                observedAt: hit.entry.at,
                reason: hit.reason,
              })
            })
          }

          if (Option.isSome(blackboard) && knowledgeRoom >= 300) {
            const entries = (yield* blackboard.value.listProject({ projectID, all: true }).pipe(Effect.orElseSucceed(() => undefined)))?.items ?? []
            const asked = new Set(OrchestrationRouter.tokens(queryText))
            entries.forEach((entry) => {
              // Written for named agents only: those read it with their own tools.
              if (entry.authorizedReaders && !entry.authorizedReaders.includes("*")) return
              // A fact belongs here when it shares the subject; asking for every word of a sentence found nothing.
              const words = [...new Set(OrchestrationRouter.tokens(`${entry.key} ${entry.summary}`))]
              const shared = words.filter((word) => asked.has(word)).length
              if (shared < 2) return
              // Two common words out of twenty are chance, so a fact ranks by how much of it the request is about.
              const score = (entry.verified ? 0.95 : entry.confidence) * Math.min(1, Math.max(shared / words.length, shared / 6))
              const cost = Math.max(1, Token.estimate(entry.summary))
              allRetrieved.push({
                id: entry.id,
                handle: entry.handle,
                category: "shared",
                source: "blackboard",
                scope: entry.scope,
                title: `${entry.kind}: ${entry.key}`,
                summary: entry.summary,
                score,
                tokenCost: cost,
                relevancePerToken: Number(((score / Math.max(8, cost)) * 100).toFixed(4)),
                verified: entry.verified,
                provenance: `blackboard (${entry.authorNodeID}, rev ${entry.revision})`,
                observedAt: entry.observedAt,
                reason: entry.verified ? "verified blackboard fact" : `blackboard ${entry.kind}`,
              })
            })
          }

          // `§7.4`: verified Keel procedures that fit the objective (negative knowledge included), not where they failed before.
          if (advisory() && Option.isSome(procedures) && knowledgeRoom >= 120) {
            const node = Option.isSome(ledger) ? yield* ledger.value.node(event.sessionID).pipe(Effect.orElseSucceed(() => undefined)) : undefined
            // A node's workload is its skill (or template); a caller's is its active run's route.
            const run = !node && state?.runID && Option.isSome(ledger) ? yield* ledger.value.run(state.runID as Orchestration.RunID).pipe(Effect.orElseSucceed(() => undefined)) : undefined
            const workload = node ? (node.skill ?? node.template) : run?.route
            const fitting = yield* procedures.value
              .match({ projectID, query: queryText, candidates: true, ...(workload ? { workload } : {}) })
              .pipe(Effect.orElseSucceed(() => []))
            // Every fitting verified procedure, and the best candidate (low rank, labelled) so real runs can evaluate it.
            const offered = [...fitting.filter((procedure) => procedure.status === "verified"), ...fitting.filter((procedure) => procedure.status === "candidate").slice(0, 1)]
            offered.forEach((procedure, index) =>
              allRetrieved.push(KeelProcedures.toRetrieved(procedure, Number(((procedure.status === "verified" ? 0.9 : 0.4) - index * 0.05).toFixed(3)))),
            )
          }

          // Relevance decides how much is carried, not a count: what is far weaker than the best match is left to context_fetch.
          const best = allRetrieved.reduce((top, item) => Math.max(top, item.score), 0)
          let left = knowledgeRoom
          const orderedRetrieved = allRetrieved
            .filter((item) => item.score >= best * RELEVANT_TO_BEST)
            .toSorted((a, b) => b.score - a.score || b.relevancePerToken - a.relevancePerToken)
            .filter((item) => {
              // Best first, all that fits; the rest stays one context_fetch away.
              const size = Token.estimate(`${item.title} ${item.summary} ${item.handle} ${item.provenance}`) + 40
              if (size <= left) {
                left -= size
                return true
              }
              allExcluded.unshift({ handle: item.handle, category: item.category, title: item.title, reason: "no room left in the window (available via context_fetch)", tokenCost: size })
              return false
            })
          const formatted = ContextIntelligence.formatRetrievedKnowledge(orderedRetrieved, allExcluded, allConflicts, { precedence: advisory() })
          if (advisory() && Option.isSome(learning)) {
            const used = orderedRetrieved.filter(LearningService.isLearned).map((item) => item.handle)
            yield* learning.value.recordUse(event.sessionID, used).pipe(Effect.ignore)
          }
          cached = {
            key: cacheKey,
            formatted,
            retrieved: orderedRetrieved,
            excluded: allExcluded,
            conflicts: allConflicts,
          }
          setCache(event.sessionID, cached)
        }

        if (cached.formatted) {
          // Both change with the prompt, so they go beside it: in the system prompt they made every new prompt re-read the history.
          PromptAssembler.turn(event, cached.formatted, "memory")
        }

        if (state && (state.decision.mode !== "direct" || state.revisions.length > 0)) {
          PromptAssembler.turn(event, renderMissionBlock(state.decision.mode === "direct" ? state.decision : (state.mission ?? state.decision), state.revision), "mission")
        }

        // Restore & revalidate Mission Capsule after compaction or crash-restart
        let capsule = state?.capsule
        let hydratedFromDisk = false
        const integrityErrors: Array<string> = []
        if (!capsule && Option.isSome(memoryStore)) {
          capsule = yield* ContextIntelligence.loadPersistedCapsule(memoryStore.value, event.sessionID).pipe(
            Effect.orElseSucceed(() => undefined),
          )
          hydratedFromDisk = capsule !== undefined
        }
        if (capsule && (state?.pendingCompactionRestore || hydratedFromDisk)) {
          const invalidArtifactRefs: Array<string> = []
          if (Option.isSome(registry) && capsule.artifactRefs.length > 0) {
            const listed = yield* registry.value
              .listProject({ projectID, limit: 100 })
              .pipe(Effect.orElseSucceed(() => undefined))
            listed?.items
              .filter((item) => !item.valid && item.uri)
              .forEach((item) => invalidArtifactRefs.push(item.uri!))
          }
          const validated = ContextIntelligence.revalidateCapsule(
            capsule,
            {
              ...(state ? { currentContractRevision: state.revision } : {}),
              invalidArtifactRefs,
            },
            now,
          )
          if (!validated.valid) integrityErrors.push(...validated.issues)
          PromptAssembler.system(
            event,
            "digest",
            ContextIntelligence.renderCapsuleDigest(validated.restoredCapsule, { issues: validated.issues }),
          )
          if (!state) {
            const fallbackPlan = OrchestrationExecutive.plan({
              prompt: validated.restoredCapsule.objective || queryText || "Restored session",
              sessionID: event.sessionID,
              now,
            })
            state = ContextIntelligence.recordDecision({
              sessionID: event.sessionID,
              projectID,
              decision: fallbackPlan.decision,
              now,
            }).state
          }
          ContextIntelligence.recordCapsule(event.sessionID, validated.restoredCapsule, false)
          ContextIntelligence.markCompactionRestored(event.sessionID)
          capsule = validated.restoredCapsule
        }

        // `§6.4`: after a compaction, a restart (first assembly here of a session with history) or a model switch, the model
        // gets its mission, requirements, task state, skills, remaining work and evidence rebuilt from the records.
        if (contextFiles()) {
          const modelID = `${event.model.providerID}/${event.model.id}`
          const reason = compacted
            ? "the conversation was compacted"
            : priorModel !== undefined && priorModel !== modelID
              ? `the model changed from ${priorModel} to ${modelID}`
              : firstHere && event.messages.some((message) => message.role === "assistant")
                ? "this session or agent was restored after a restart"
                : undefined
          const rebuilt = reason ? yield* reconstruction(event.sessionID, reason) : undefined
          if (rebuilt) PromptAssembler.system(event, "digest", rebuilt)
        }

        // `5.2`: older tool results become handles only when one more step as large as the largest so far would reach the size
        // where the conversation is compacted, and only if this agent can open a handle again.
        const size = PromptAssembler.estimateEventTokens(event)
        const last = requests.get(event.sessionID)
        const growth = Math.max(last?.growth ?? 0, last ? size - last.size : 0)
        const masked = last?.masked ?? new Set<string>()
        const recoverable = "context_fetch" in event.tools && Option.isSome(blobs) && blobs.value.supported
        const ceiling = modelInfo && window > 0 ? SessionCompaction.calculateCeiling(modelInfo.limit, undefined) - toolSchemaTokens : Number.POSITIVE_INFINITY
        const originals: Array<string> = []
        const draft = { system: [...event.system], messages: [...event.messages] }
        const draftMasked = new Set(masked)
        const reduce = (target: { system: Array<SystemPart>; messages: Array<Message> }, hide: boolean) =>
          PromptAssembler.reduceContext(target, {
            ...(hide && Number.isFinite(ceiling) ? { targetTokens: ceiling - growth } : {}),
            maxInputTokens: budget.maxAllowedInputTokens,
            // An agent that cannot open a handle gets the results themselves.
            masked: hide ? draftMasked : recoverable ? new Set(masked) : new Set(),
            storeMasked: (content) => originals.push(content),
            now,
          })
        const attempt = reduce(draft, recoverable)
        // The originals are on disk before anything points at them; when that fails the request goes out whole.
        const stored =
          originals.length === 0 || Option.isNone(blobs)
            ? originals.length === 0
            : yield* Effect.forEach(originals, (content) => blobs.value.stage(BlobStore.Bytes.of(new TextEncoder().encode(content))), { discard: true }).pipe(
                Effect.as(true),
                Effect.orElseSucceed(() => false),
              )
        const reduced = stored ? attempt : reduce(event, false)
        if (stored) {
          event.system.splice(0, event.system.length, ...draft.system)
          event.messages.splice(0, event.messages.length, ...draft.messages)
        }
        // What the provider cached last time can be used again only if this request starts with it.
        const lasting = event.messages.filter((message) => PromptAssembler.slotOf(message) === undefined)
        const prefix = (count: number) => PromptAssembler.fingerprint(event.system, lasting.slice(0, count))
        const prefixCacheStable = last === undefined || (last.count <= lasting.length && prefix(last.count) === last.prefix)
        while (requests.size >= 200 && !requests.has(event.sessionID)) requests.delete(requests.keys().next().value!)
        requests.delete(event.sessionID)
        requests.set(event.sessionID, { size, growth, count: lasting.length, prefix: prefix(lasting.length), masked: stored ? draftMasked : masked })

        // `2.0C`: the agent sees its run's artifact manifest (metadata only) and loads slices on demand; another run's or
        // another session's artifacts never appear, and contents are never inlined here.
        // The artifact tools may sit behind Code Mode's `execute`; `context_fetch` comes from the same plugin and flag and is always direct.
        if (Option.isSome(registry) && ("artifact_load" in event.tools || "context_fetch" in event.tools)) {
          const active = Option.isSome(runState) ? (yield* Ref.get(runState.value.active)).get(event.sessionID) : undefined
          let root = event.sessionID
          for (let depth = 0; !active && Option.isSome(sessions) && depth < 8; depth++) {
            const info = yield* sessions.value.get(root).pipe(Effect.orElseSucceed(() => undefined))
            if (!info?.parentID) break
            root = info.parentID
          }
          const runID = active?.ctx.runID ?? state?.runID ?? ContextIntelligence.defaultArtifactRunID(root)
          const caller: ArtifactRegistry.CallerContext = {
            projectID,
            runID,
            callerSessionID: event.sessionID,
            ...(active ? { callerNodeID: active.nodeID, callerRole: active.template as string } : { callerRole: event.agent }),
          }
          // One manifest per prompt: what this agent registers during the turn it has just seen in its own tool results.
          const prompts = event.messages.filter((message) => message.role === "user" && PromptAssembler.slotOf(message) === undefined).length
          const held = manifests.get(event.sessionID)
          const manifest =
            !compacted && held?.prompts === prompts && held.runID === runID
              ? held.text
              : yield* registry.value.list({ runID, limit: 200 }, caller).pipe(
                  Effect.map((records) => (records.length > 0 ? ContextIntelligence.renderArtifactManifest(records.map(ArtifactRegistry.toManifest)) : undefined)),
                  Effect.orElseSucceed(() => undefined),
                )
          while (manifests.size >= 200 && !manifests.has(event.sessionID)) manifests.delete(manifests.keys().next().value!)
          manifests.set(event.sessionID, { prompts, runID, text: manifest })
          if (manifest) PromptAssembler.turn(event, manifest)
        }

        const totalTokens = PromptAssembler.estimateEventTokens(event)
        const layers = PromptAssembler.measureLayers(event, budget, cached.excluded.length + reduced.maskedHandles.length)
        const diagnostics: Orchestration.ContextDiagnostics = {
          sessionID: event.sessionID,
          ...(state?.runID ? { runID: state.runID } : {}),
          mode,
          modelID: `${event.model.providerID}/${event.model.id}`,
          modelContextWindow,
          outputReserve,
          softTargetTokens: budget.softTargetTokens,
          effectiveBudgetTokens: budget.effectiveBudgetTokens,
          totalTokens,
          estimatedTokens: totalTokens,
          exceededSoftTarget: totalTokens > budget.softTargetTokens,
          withinModelLimit: totalTokens <= budget.maxAllowedInputTokens,
          prefixCacheStable,
          layers: [...layers],
          retrieved: [...cached.retrieved],
          excluded: [...cached.excluded.slice(0, 20)],
          conflicts: [...cached.conflicts],
          deduplicatedCount: reduced.deduplicatedCount,
          maskedObservationsCount: reduced.maskedObservationsCount,
          reductions: [...reduced.reductions],
          ...(capsule ? { capsule } : {}),
          integrityOk: integrityErrors.length === 0 && totalTokens <= budget.maxAllowedInputTokens,
          integrityErrors,
          updatedAt: now,
        }

        const modelAlloc: Orchestration.ModelAllocationView = {
          role: event.agent,
          modelID: event.model.id,
          providerID: event.model.providerID,
        }
        if (!state) {
          const fallbackPlan = OrchestrationExecutive.plan({
            prompt: queryText || "Active session",
            sessionID: event.sessionID,
            now,
          })
          ContextIntelligence.recordDecision({
            sessionID: event.sessionID,
            projectID,
            decision: fallbackPlan.decision,
            model: modelAlloc,
            now,
          })
        }
        ContextIntelligence.recordDiagnostics(event.sessionID, diagnostics, modelAlloc)

        yield* publishEvent(Orchestration.LiveEvent.ContextAssembled, {
          sessionID: event.sessionID,
          ...(state?.runID ? { runID: state.runID } : {}),
          mode,
          totalTokens,
          budgetTokens: budget.effectiveBudgetTokens,
          retrievedCount: cached.retrieved.length,
          maskedCount: reduced.maskedObservationsCount,
          deduplicatedCount: reduced.deduplicatedCount,
          conflictsCount: cached.conflicts.length,
          exceededSoftTarget: diagnostics.exceededSoftTarget,
          at: now,
        })
        if (cached.conflicts.length > 0) {
          yield* publishEvent(Orchestration.LiveEvent.ContextConflict, {
            sessionID: event.sessionID,
            ...(state?.runID ? { runID: state.runID } : {}),
            conflictCount: cached.conflicts.length,
            detail: cached.conflicts.map((c) => c.topic).join(", "),
            at: now,
          })
        }
      }),
    )

    yield* ctx.session.hook("compaction", (event) =>
      Effect.gen(function* () {
        if (!enabled()) return
        const now = Date.now()
        const state = ContextIntelligence.getSessionState(event.sessionID)
        if (!state) return

        const activeSkillItems = SkillIsolation.state.get(event.sessionID) ?? []
        const activeSkills: ReadonlyArray<Orchestration.ActiveSkillRef> =
          activeSkillItems.length > 0
            ? activeSkillItems.map((s) => ({
                id: s.id,
                name: s.name,
                topology: ContextIntelligence.topologyOf(state.decision, event.sessionID),
              }))
            : [] // The Executive's suggestions were never loaded, so they are not active.

        const bbRefs = Option.isSome(blackboard)
          ? (
              yield* blackboard.value
                .listProject({ projectID, limit: 20 })
                .pipe(Effect.orElseSucceed(() => undefined))
            )?.items.map((item) => item.handle) ?? []
          : []
        const artRefs = Option.isSome(registry)
          ? (
              yield* registry.value
                .listProject({ projectID, validOnly: true, limit: 20 })
                .pipe(Effect.orElseSucceed(() => undefined))
            )?.items.flatMap((item) => (item.uri ? [item.uri] : [])) ?? []
          : []
        const lessonRefs = (state.diagnostics?.retrieved ?? [])
          .filter((item) => item.category === "failure")
          .map((item) => item.handle)
        const historicalRefs = (state.diagnostics?.retrieved ?? [])
          .filter((item) => item.category === "episodic")
          .map((item) => item.handle)

        const capsule = ContextIntelligence.buildCapsule({
          sessionID: event.sessionID,
          ...(state.runID ? { runID: state.runID } : {}),
          decision: state.mission ?? state.decision,
          contractRevision: state.revision,
          activeSkills,
          blackboardRefs: bbRefs,
          artifactRefs: artRefs,
          evidenceRefs: state.evidence.map((e) => e.id),
          lessonRefs,
          historicalRefs,
          now,
        })
        ContextIntelligence.recordCapsule(event.sessionID, capsule, true)
        if (Option.isSome(memoryStore)) {
          yield* ContextIntelligence.persistCapsule(memoryStore.value, capsule).pipe(Effect.ignore)
        }

        const tokensBefore = PromptAssembler.estimateEventTokens(event)
        PromptAssembler.system(event, "digest", ContextIntelligence.renderCapsuleDigest(capsule))
        if (contextFiles()) {
          const rebuilt = yield* reconstruction(event.sessionID, "the conversation is being compacted; this is what must survive it")
          if (rebuilt) PromptAssembler.system(event, "digest", rebuilt)
        }
        const tokensAfter = PromptAssembler.estimateEventTokens(event)

        yield* publishEvent(Orchestration.LiveEvent.ContextCompacted, {
          sessionID: event.sessionID,
          ...(state.runID ? { runID: state.runID } : {}),
          capsuleID: capsule.capsuleID,
          tokensBefore,
          tokensAfter,
          restoredRequirements: capsule.requirements.length,
          at: now,
        })
      }),
    )
  }),
}
