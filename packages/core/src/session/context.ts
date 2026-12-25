export * as SessionContext from "./context.js"

import { Config } from "../config.js"
import type { Message } from "@opencode/ai/effect"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { Permission } from "../permission.js"
import { Clock, Context, Effect, Layer, Option } from "effect"
import { Agent } from "../agent.js"
import type { SessionRequestKind } from "@opencode/plugin/effect/session"
import { CodeModeAgents } from "../codemode/agents.js"
import { CodeModeApi } from "../codemode/api.js"
import { CodeModeInstructions } from "../codemode/instructions.js"
import { CodeModeRepl } from "../codemode/repl.js"
import { CodeModeTool } from "../codemode/tool.js"
import { BlobStore } from "../blob-store.js"
import { Database } from "../database/database.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { FileMutation } from "../file-mutation.js"
import { FileWrite } from "../file-write.js"
import { Flag } from "../flag.js"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Instructions } from "../instructions/index.js"
import { KV } from "../kv.js"
import { MissionState } from "./mission-state.js"
import { SessionBlock } from "./block.js"
import { SessionClause } from "./clause.js"
import { AgentInstructions } from "../instructions/agent.js"
import { InstructionBuiltIns } from "../instructions/builtins.js"
import { Location } from "../location.js"
import { MachineInstructions } from "../machine/instructions.js"
import { Environments } from "../environments.js"
import { McpInstructions } from "../mcp/instructions.js"
import { McpTool } from "../tool/mcp.js"
import { ProjectIntelligence } from "../integration/project-intelligence.js"
import { ReferenceInstructions } from "../reference/instructions.js"
import { SkillInstructions } from "../skill/instructions.js"
import { Tool } from "../tool.js"
import { CapabilityRegistry } from "../orchestration/capability-registry.js"
import { modelTools } from "../tool/model-policy.js"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationPrompt } from "../orchestration/prompt.js"
import { OrchestrationSettings } from "../orchestration/settings.js"
import { TaskModel } from "./task-model.js"
import { WebSearch } from "../websearch.js"
import { SessionCwd } from "./cwd.js"
import { SessionCwdInstructions } from "./cwd-instructions.js"
import { AgentNotFoundError } from "./error.js"
import { SessionHistory } from "./history.js"
import { InstructionEntry } from "./instruction-entry.js"
import { SessionMessage } from "./message.js"
import { SessionModelRequest } from "./model-request.js"
import { SessionRunnerModel } from "./runner/model.js"
import { SessionSchema } from "./schema.js"
import { SessionAffinity } from "./affinity.js"
import { SessionStore } from "./store.js"
import { ThinkingSignature } from "./thinking-signature.js"
import { SessionBlob } from "./blob.js"
import type { AttachmentPaths } from "./runner/to-llm-message.js"
import { SubagentDepth } from "./subagent-depth.js"

export interface Selection {
  readonly session: SessionSchema.Info
  readonly agent: Agent.Selection & { readonly info: Agent.Info }
  readonly instructions: Instructions.List
  readonly tools: Tool.Snapshot
  readonly replModeKey?: string
}

export interface Loaded {
  readonly session: SessionSchema.Info
  readonly agent: Agent.Selection & { readonly info: Agent.Info }
  readonly model: SessionRunnerModel.Resolved
  readonly initial: ReadonlyArray<Instructions.Rendered>
  readonly messages: ReadonlyArray<SessionMessage.Info>
  readonly tools: Tool.Snapshot
  /** Where pasted attachments are stored, for the request to name; see {@link Interface.attachmentPaths}. */
  readonly attachmentPaths?: AttachmentPaths
  /** The chosen model, the first time this Session runs on another because that one is not available. */
  readonly missing?: Model.Ref
}

/**
 * Resolves model-request state in two phases: `select` fixes the Session,
 * agent, instruction sources, and tool snapshot; `load` adds the model and
 * active history for that selection. Auxiliary operations resolve only the
 * capabilities they need; request preparation stays separate from selection.
 */
export interface Interface {
  /** Selects the Session, agent, instructions, and tools used by subsequent work. */
  readonly select: (sessionID: SessionSchema.ID) => Effect.Effect<Selection, AgentNotFoundError>
  /** Replay a primary checkpoint without tool or instruction preflight. A skipped native checkpoint returns undefined. */
  readonly replay: (
    sessionID: SessionSchema.ID,
    checkpoint: SessionMessage.ID,
  ) => Effect.Effect<ReadonlyArray<Message> | undefined, AgentNotFoundError | SessionRunnerModel.Error>
  /** Resolves the model and active history for that selection. */
  readonly load: (selection: Selection) => Effect.Effect<Loaded, SessionRunnerModel.Error>
  /**
   * Where the stored file of each pasted attachment in `messages` is, while `media_blob` is on. Every request built
   * from the same history names the same files, so the runner, compaction and generate share a cacheable prefix.
   */
  readonly attachmentPaths: (messages: ReadonlyArray<SessionMessage.Info>) => Effect.Effect<AttachmentPaths | undefined>
  readonly resolveModel: (
    session: SessionSchema.Info,
    request: { readonly kind: SessionRequestKind; readonly agent: Agent.ID },
  ) => Effect.Effect<SessionRunnerModel.Resolved, SessionRunnerModel.Error>
  /** Selects auxiliary title capabilities without instruction or tool preflight. */
  readonly selectTitle: (session: SessionSchema.Info) => Effect.Effect<
    | {
        readonly agent: Agent.Info
        readonly primary: SessionRunnerModel.Resolved | undefined
        readonly selected: SessionRunnerModel.Resolved
        /** `experimental.fallback_model`, for a session whose own model cannot answer. */
        readonly fallback: SessionRunnerModel.Resolved | undefined
      }
    | undefined
  >
  readonly request: SessionModelRequest.Interface
  /**
   * Raises (or restores) the reasoning variant used for the next steps of one Session, one level up from what it selected.
   * Used after the same check fails twice in a row (`CH-74`); it changes only what is sent, never the saved selection.
   */
  readonly bumpEffort: (sessionID: SessionSchema.ID, on: boolean) => Effect.Effect<void>
  /**
   * Sends the next steps of one Session to a stand-in model, or back (`CH-87`), and returns the model when this call moved it.
   * The stand-in is `experimental.fallback_model`. Without one, only a model whose quota is `spent` is stood in for, by the
   * first model the config lists that is reached another way. A spent model is left alone until its quota resets. `configuredOnly`
   * is for a model that is broken, not spent: only the configured fallback may stand in for it.
   */
  readonly useFallback: (
    sessionID: SessionSchema.ID,
    on: boolean,
    spent?: { readonly model: Model.Ref; readonly resetMs?: number; readonly configuredOnly?: boolean },
  ) => Effect.Effect<Model.Ref | undefined>
}

/** How long a model whose quota ran out is left alone when the provider does not say when it resets, and at most. */
const QUOTA_REST_MS = 15 * 60_000
const QUOTA_REST_MAX_MS = 60 * 60_000

/** Location-scoped model-context loader for durable Session Steps. */
export class Service extends Context.Service<Service, Interface>()("@opencode/SessionContext") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const builtins = yield* InstructionBuiltIns.Service
    const clauseService = yield* Effect.serviceOption(SessionClause.Service)
    const blockService = yield* Effect.serviceOption(SessionBlock.Service)
    const kvService = yield* Effect.serviceOption(KV.Service)
    const model = yield* Model.Service
    const db = (yield* Database.Service).db
    const discovery = yield* InstructionDiscovery.Service
    const entries = yield* InstructionEntry.Service
    const flags = yield* Flag.Service
    const config = yield* Config.Service
    const blobs = yield* BlobStore.Service
    const environment = yield* Environment.Service
    const location = yield* Location.Service
    const sessionCwd = yield* SessionCwd.make
    const cwdInstructions = yield* SessionCwdInstructions.Service
    const machineInstructions = yield* MachineInstructions.Service
    const mcpInstructions = yield* McpInstructions.Service
    const mcpTools = yield* McpTool.Service
    const models = yield* SessionRunnerModel.Service
    const request = yield* SessionModelRequest.Service
    const projectIntelligence = yield* ProjectIntelligence.Service
    const referenceInstructions = yield* ReferenceInstructions.Service
    const skillInstructions = yield* SkillInstructions.Service
    const store = yield* SessionStore.Service
    const registry = yield* Tool.Service
    const services = yield* CodeModeTool.services
    const capabilities = yield* Effect.serviceOption(CapabilityRegistry.Service)
    const api = yield* CodeModeApi.Service
    const agentRunner = yield* CodeModeAgents.Service
    const websearch = yield* WebSearch.Service
    const signatures = yield* ThinkingSignature.Service

    const resolveModel = (
      session: SessionSchema.Info,
      request: { readonly kind: SessionRequestKind; readonly agent: Agent.ID },
    ) => models.resolve(session, model.available, request).pipe(Effect.map(signatures.apply))

    const selectTitle = Effect.fn("SessionContext.selectTitle")(function* (session: SessionSchema.Info) {
      const agent = yield* agents.get(Agent.ID.make("title"))
      if (!agent) return
      // Never use persistent reasoning just to generate a session title.
      const titleSession =
        session.model?.variant === "persistent"
          ? { ...session, model: Model.Ref.make({ id: session.model.id, providerID: session.model.providerID }) }
          : session
      const primary = yield* resolveModel(titleSession, { kind: "title", agent: agent.id }).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      const candidate = yield* Effect.gen(function* () {
        if (agent.model) {
          const info = yield* model.get(agent.model.providerID, agent.model.id)
          return info && { info, variant: agent.model.variant ?? minimalVariant(info) }
        }
        if (!primary) return
        const small = yield* model.small(primary.ref.providerID)
        if (small) return { info: small, variant: minimalVariant(small) }
        // Without a lower variant, the primary model at its selected variant is already the fallback.
        const info = yield* model.get(primary.ref.providerID, primary.ref.id)
        const variant = info && lowerVariant(info, primary.ref.variant)
        return variant && { info, variant }
      })
      const preferred =
        candidate &&
        (yield* resolveModel(
          {
            ...session,
            model: Model.Ref.make({
              providerID: candidate.info.providerID,
              id: candidate.info.id,
              ...(candidate.variant ? { variant: candidate.variant } : {}),
            }),
          },
          { kind: "title", agent: agent.id },
        ).pipe(Effect.orElseSucceed(() => undefined)))
      const selected = preferred ?? primary
      if (!selected) return
      const wanted = yield* fallbackRef()
      const fallback = wanted && (yield* resolveModel({ ...session, model: wanted }, { kind: "title", agent: agent.id }).pipe(
        Effect.orElseSucceed(() => undefined),
      ))
      return { agent, primary, selected, fallback }
    })

    const selectSession = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
      const session = yield* store.get(sessionID)
      if (!session) return yield* Effect.die(new Error(`Session not found: ${sessionID}`))
      // Every request for this session (primary, compaction, generate, title) and its provider headers route by the lineage's root.
      yield* SessionAffinity.resolve(store.get, session)
      if (session.location.directory !== location.directory || session.location.workspaceID !== location.workspaceID)
        return yield* Effect.interrupt
      return session
    })

    const selectAgent = Effect.fnUntraced(function* (session: SessionSchema.Info) {
      const agent = yield* agents.select(session.agent)
      if (!agent.info) return yield* new AgentNotFoundError({ sessionID: session.id, agent: session.agent ?? agent.id })
      return { ...agent, info: agent.info }
    })

    const select = Effect.fn("SessionContext.select")(function* (sessionID: SessionSchema.ID) {
      const session = yield* selectSession(sessionID)
      yield* mcpTools.flush
      const agent = yield* selectAgent(session)
      // Session permissions narrow discovery the same way they narrow the tool snapshot.
      // Off capabilities are denies placed last, so no agent or session allow can bring them back; subagents get the same.
      const capabilityDenies = Option.isSome(capabilities) ? yield* capabilities.value.denies() : []
      // Off tools and MCP servers are hidden by exact tool id, so a shared permission never over- or under-blocks.
      const switches = Option.isSome(capabilities) ? yield* capabilities.value.switches() : {}
      const standby = Option.isSome(capabilities)
        ? (yield* capabilities.value.ladders(registry.list().pipe(Effect.map((tools) => tools.map((t) => ({ name: t.id, permission: t.options?.permission, namespace: t.options?.namespace, owner: CapabilityRegistry.ownerOf(t) })))))).standby
        : new Set<string>()
      const unavailable = { ...switches, ...Object.fromEntries([...standby].map((id) => [id, "off" as const])) }
      const anyToolOff = Object.entries(unavailable).some(([id, m]) => m === "off" && /^(tool|mcp|plugin|computer):/.test(id))
      const offTools = anyToolOff
        ? CapabilityRegistry.hiddenTools(unavailable, (yield* registry.list()).map((t) => ({ id: t.id, namespace: t.options?.namespace, owner: CapabilityRegistry.ownerOf(t) })))
        : new Set<string>()
      const policy = Permission.Policy.fromRules(agent.info.permissions, session.permissions ?? [], [
        ...capabilityDenies,
        ...[...standby].flatMap((id) => (id.startsWith("skill:") ? [{ action: "skill", resource: id.slice(6), effect: "deny" as const }] : [])),
      ])
      const [selected, hasWebSearch, fullCodeMode, replFlag, opencodeApi, agentsFlag, agentsImplementation, missionState] =
        yield* Effect.all(
          [
            models.select(session, model.available).pipe(
              // A failed selection leaves tool policy on a default model record, so say so instead of choosing silently (B-52).
              Effect.catch((error) =>
                Effect.logWarning("Model selection failed; using default tool policy", { sessionID, error }).pipe(Effect.as(undefined)),
              ),
            ),
            websearch.available(),
            flags.enabled("full_codemode"),
            flags.enabled("codemode_repl"),
            flags.enabled("opencode_api"),
            flags.enabled("codemode_agents"),
            agentRunner.current,
            flags.enabled("mission_state"),
          ],
          { concurrency: "unbounded" },
        )
      // The flag alone isn't enough: the plugin that runs agent() and llm() registers only if it was on at startup.
      const codeModeAgents = agentsFlag && agentsImplementation !== undefined
      const fallbackRef = session.model ?? agent.info.model
      const policyModel = selected?.info ?? (fallbackRef && Model.Info.default(fallbackRef.providerID, fallbackRef.id))
      const full = fullCodeMode && Tool.codeModeAvailable(policy)
      const mode = {
        full,
        agents: codeModeAgents,
        ...(full && replFlag ? { repl: true, ...(session.parentID !== undefined ? { subagent: true } : {}) } : {}),
      }
      const available = modelTools({ model: policyModel, websearch: hasWebSearch, fullCodeMode: mode.full })
      const delegate =
        !Permission.Policy.isActionDenied(policy, "subagent") &&
        (yield* SubagentDepth.reached(session, store, config)) === undefined
      if (!delegate) available.hidden.add("subagent")
      const tools = yield* registry.snapshot(policy, {
        mode,
        services,
        // `opencode://` reaches this server's own API, which a confined workspace environment must not.
        api: Context.make(
          CodeModeApi.Service,
          environment.id === Environment.localID ? (opencodeApi ? api : CodeModeApi.disabled) : CodeModeApi.unavailable,
        ).pipe(Context.add(Location.Service, location)),
        agents: agentRunner,
        // An agent that can't run `execute` keeps every tool direct, so give it the flag-off policy.
        tools: withNodeTools(withCapabilityHidden(available, offTools), agent.id),
      })
      const cwd = yield* sessionCwd.current(session.id)
      const loaded = yield* Effect.all(
        {
          builtins: builtins.load({ cwd: cwd && SessionCwd.describe(cwd, environment.id) }),
          cwd: cwdInstructions.load(cwd, session.id),
          workspace: projectIntelligence.instructions(),
          discovery: discovery.load(),
          skills: skillInstructions.load(policy),
          references: referenceInstructions.load(),
          mcp: mcpInstructions.load(tools),
          machines: machineInstructions.load(),
          entries: entries.load(sessionID),
          mission: Effect.succeed(
            missionState
              ? MissionState.source(
                  sessionID,
                  Option.getOrUndefined(clauseService),
                  Option.getOrUndefined(blockService),
                  location.directory,
                  Option.getOrUndefined(kvService),
                )
              : Instructions.empty,
          ),
        },
        { concurrency: "unbounded" },
      )
      return {
        session,
        agent,
        // Ordered from most to least shared across sessions so the baseline stays a reusable
        // prompt-cache prefix: user-level catalog and guidance, then project instructions, then
        // the date and environment, which vary by day and directory.
        instructions: Instructions.combine([
          CodeModeInstructions.make(tools.codeModeCatalog),
          CodeModeAgents.instructions(codeModeAgents && tools.codeModeCatalog !== undefined, delegate),
          loaded.mcp,
          loaded.references,
          loaded.skills,
          loaded.machines,
          loaded.discovery,
          loaded.builtins,
          loaded.cwd,
          loaded.workspace,
          loaded.entries,
          loaded.mission,
          // Last: it changes whenever the user switches agents, so the sources above stay cached.
          AgentInstructions.make(agent.info),
        ]),
        tools,
        ...(mode.repl === true ? { replModeKey: CodeModeRepl.modeKey(mode.agents) } : {}),
      }
    })

    const bumped = new Set<string>()
    /** The stand-in each Session is on, and the spent model it stands in for, if that is why. */
    const onFallback = new Map<string, { readonly ref: Model.Ref; readonly spent?: string }>()
    /** Models whose quota ran out, until when. Kept in memory: after a restart one refused request finds out again. */
    const resting = new Map<string, number>()
    const chosen = new Map<string, string>()
    const told = new Map<string, string>()
    const nameOf = (ref: Model.Ref) => `${ref.providerID}/${ref.id}`
    const isResting = (name: string, now: number) => (resting.get(name) ?? 0) > now
    const useFallback: Interface["useFallback"] = (sessionID, on, spent) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const current = onFallback.get(sessionID)
        if (on && !Config.automaticModel(yield* config.entries())) return undefined
        if (!on) {
          if (!current?.spent || !isResting(current.spent, now)) onFallback.delete(sessionID)
          return undefined
        }
        const wanted = yield* fallbackRef()
        if (spent?.configuredOnly && !wanted) return undefined
        if (spent) resting.set(nameOf(spent.model), now + Math.min(spent.resetMs ?? QUOTA_REST_MS, QUOTA_REST_MAX_MS))
        // A fallback that is limited itself is passed over like any other resting model, or the chat waits with others unused.
        const configured = wanted && !isResting(nameOf(wanted), now) ? wanted : undefined
        if (spent?.configuredOnly && !configured) return undefined
        const ref = configured ?? (spent ? yield* listedStandIn(now) : undefined)
        if (!ref || (current && nameOf(current.ref) === nameOf(ref))) return undefined
        const first = current?.spent ?? (spent ? nameOf(spent.model) : undefined)
        onFallback.set(sessionID, { ref, ...(first ? { spent: first } : {}) })
        return ref
      })
    // One account usually pays for every model behind the same prefix of a gateway (`omniroute/cx/...`), so a stand-in must have
    // another: the first the person listed in their config that is available, takes tools, and is not behind a spent one.
    const listedStandIn = Effect.fnUntraced(function* (now: number) {
      const route = (name: string) => name.split("/").slice(0, -1).join("/")
      const spent = new Set([...resting.keys()].filter((name) => isResting(name, now)).map(route))
      const listed = (yield* config.entries()).flatMap((entry) =>
        entry.type !== "document"
          ? []
          : Object.entries(entry.info.providers ?? {}).flatMap(([providerID, provider]) =>
              Object.keys(provider.models ?? {}).map((id) => Model.Ref.make({ providerID: Provider.ID.make(providerID), id: Model.ID.make(id) })),
            ),
      )
      const available = yield* model.available()
      return listed.find(
        (ref) =>
          !spent.has(route(nameOf(ref))) && available.some((info) => info.providerID === ref.providerID && info.id === ref.id && info.capabilities.tools),
      )
    })
    // The configured fallback, read each time so a config change applies to the next retry (`CH-87`).
    const fallbackRef = Effect.fnUntraced(function* () {
      const entries = yield* config.entries()
      if (!Config.automaticModel(entries)) return undefined
      const text = entries.findLast(
        (entry) => entry.type === "document" && entry.info.experimental?.fallback_model !== undefined,
      )
      const value =
        Config.modelProfile(entries)?.fallback_model ??
        (text?.type === "document" ? text.info.experimental?.fallback_model : undefined)
      return value === undefined ? undefined : Option.getOrUndefined(Option.liftThrowable(Model.Ref.parse)(value))
    })
    const bumpEffort: Interface["bumpEffort"] = (sessionID, on) =>
      Effect.gen(function* () {
        if (on && Config.automaticModel(yield* config.entries())) return void bumped.add(sessionID)
        bumped.delete(sessionID)
      })

    /** The model the person chose for this kind of work. One picked inside the conversation, or set for the agent, is kept. */
    const assigned = Effect.fnUntraced(function* (selection: Selection) {
      const entries = yield* config.entries()
      const rules = TaskModel.rules(entries)
      if (Object.keys(rules).length === 0) return undefined
      const { session, agent } = selection
      if (session.parentID && agent.info.model && session.model && nameOf(agent.info.model) === nameOf(session.model)) return undefined
      if (Orchestration.isNodeSession(session.id) && Object.keys(OrchestrationSettings.read(entries).tiers).length > 0) return undefined
      const read = (type: "user" | "model-switched", limit: number) =>
        store.messages({ sessionID: session.id, type, order: "desc", limit }).pipe(Effect.orElseSucceed(() => []))
      if (!session.parentID && (yield* read("model-switched", 1)).length > 0) return undefined
      const request = TaskModel.requestOf((yield* read("user", 20)).flatMap((message) => (message.type === "user" ? [message.text] : [])))
      return request === undefined ? undefined : rules[TaskModel.taskOf(request, agent.id)]
    })

    // One variant above the selected one; the selected one is unchanged when it is already the top or the model has none.
    const raised = Effect.fnUntraced(function* (session: SessionSchema.Info) {
      const picked = yield* models.select(session, model.available).pipe(Effect.orElseSucceed(() => undefined))
      if (!picked) return session
      const next = higherVariant(picked.info.variants, picked.variant)
      if (!next) return session
      return { ...session, model: Model.Ref.make({ providerID: picked.info.providerID, id: picked.info.id, variant: next }) }
    })

    const attachmentPaths = Effect.fn("SessionContext.attachmentPaths")(function* (
      messages: ReadonlyArray<SessionMessage.Info>,
    ) {
      if (!blobs.supported || !(yield* flags.enabled("media_blob"))) return undefined
      return SessionBlob.attachmentPaths(blobs, messages)
    })

    const pick = Effect.fnUntraced(function* (selection: Selection) {
      // A fallback stands in for the model that failed, never for one the person picks afterwards.
      const picked = JSON.stringify(selection.session.model ?? null)
      const repicked = chosen.has(selection.session.id) && chosen.get(selection.session.id) !== picked
      if (repicked) onFallback.delete(selection.session.id)
      chosen.set(selection.session.id, picked)
      const fallback = onFallback.get(selection.session.id)?.ref
      const request = { kind: "primary", agent: selection.agent.id } as const
      const normal = () =>
        Effect.gen(function* () {
          const rule = yield* assigned(selection)
          if (rule) {
            const found = yield* resolveModel({ ...selection.session, model: rule }, request).pipe(Effect.option)
            if (Option.isSome(found)) return found.value
            yield* Effect.logWarning("the model set for this task is not available", { model: nameOf(rule) })
          }
          return yield* resolveModel(
            bumped.has(selection.session.id) ? yield* raised(selection.session) : selection.session,
            request,
          )
        })
      // A fallback that cannot be resolved (no credentials, not in the catalog) must not turn a retry into a failure.
      let missing: Model.Ref | undefined
      const resolved = yield* (fallback
        ? resolveModel({ ...selection.session, model: fallback }, request).pipe(Effect.catch(() => normal()))
        : normal()
      ).pipe(
        Effect.catchTag("SessionRunnerModel.ModelUnavailableError", (error) =>
          Effect.gen(function* () {
            const parent = selection.session.parentID ? yield* store.get(selection.session.parentID) : undefined
            for (const ref of [yield* fallbackRef(), parent?.model]) {
              if (!ref) continue
              const found = yield* resolveModel({ ...selection.session, model: ref }, request).pipe(Effect.option)
              if (Option.isNone(found)) continue
              missing = Model.Ref.make({ providerID: error.providerID, id: error.modelID })
              return found.value
            }
            return yield* error
          }),
        ),
      )
      const news = missing && told.get(selection.session.id) !== nameOf(missing) ? missing : undefined
      if (news) told.set(selection.session.id, nameOf(news))
      // A model the person just picked is tried, whatever it said before.
      if (repicked) resting.delete(nameOf(resolved.ref))
      // Another conversation, such as this one's parent, already found this model's quota spent: do not ask it again.
      const standIn =
        !fallback && isResting(nameOf(resolved.ref), yield* Clock.currentTimeMillis)
          ? yield* useFallback(selection.session.id, true, { model: resolved.ref, resetMs: resting.get(nameOf(resolved.ref))! - (yield* Clock.currentTimeMillis) })
          : undefined
      const model = standIn ? yield* resolveModel({ ...selection.session, model: standIn }, request).pipe(Effect.orElseSucceed(() => resolved)) : resolved
      return { model, news }
    })

    const primary = Effect.fnUntraced(function* (
      session: SessionSchema.Info,
      model: SessionRunnerModel.Resolved,
      instructions?: Instructions.List,
    ) {
      const history = yield* SessionHistory.entriesForRunner(db, session.id, instructions, model)
      const messages = history.entries.map((entry) => entry.message)
      return { model, initial: history.initial, messages, attachmentPaths: yield* attachmentPaths(messages) }
    })

    const replay = Effect.fn("SessionContext.replay")(function* (
      sessionID: SessionSchema.ID,
      checkpoint: SessionMessage.ID,
    ) {
      const session = yield* selectSession(sessionID)
      const agent = yield* selectAgent(session)
      const standIn = onFallback.get(sessionID)?.ref
      const model = yield* resolveModel(standIn ? { ...session, model: standIn } : session, { kind: "primary", agent: agent.id })
      const loaded = yield* primary(session, model)
      if (loaded.messages[0]?.id !== checkpoint) return
      return SessionModelRequest.replay(loaded).messages
    })

    const load = Effect.fn("SessionContext.load")(function* (selection: Selection) {
      const { model, news } = yield* pick(selection)
      return {
        session: selection.session,
        agent: selection.agent,
        tools: selection.tools,
        ...(yield* primary(selection.session, model, selection.instructions)),
        ...(news ? { missing: news } : {}),
      }
    })

    return Service.of({ select, load, replay, attachmentPaths, resolveModel, selectTitle, request, bumpEffort, useFallback })
  }),
)

/** Variant IDs that minimize reasoning output, in preference order. */
/** One variant above the selected one; with none selected, the top one. Undefined when already at the top or there are none. */
export const higherVariant = (variants: ReadonlyArray<{ readonly id: Model.VariantID }>, selected: Model.VariantID | undefined) => {
  const rank = variants.findIndex((item) => item.id === selected)
  const next = variants[rank === -1 ? variants.length - 1 : rank + 1]
  return next && next.id !== selected ? next.id : undefined
}

const MINIMAL_REASONING_VARIANTS = ["none", "minimal", "low"].map((id) => Model.VariantID.make(id))

const minimalVariant = (info: Model.Info) =>
  MINIMAL_REASONING_VARIANTS.find((id) => info.variants.some((item) => item.id === id))

/**
 * `none` and `minimal` always reduce reasoning. `low` can enable reasoning on a model whose default
 * does not reason, so it is only used when it ranks below the session's effective variant (falling
 * back to `info.experimental?.defaultVariant` when unset or `"default"`).
 */
const lowerVariant = (info: Model.Info, selected: Model.VariantID | undefined) => {
  const effective = selected === undefined || selected === "default" ? info.experimental?.defaultVariant : selected
  const rank = (id: Model.VariantID | undefined) => info.variants.findIndex((item) => item.id === id)
  return MINIMAL_REASONING_VARIANTS.find((id) => rank(id) !== -1 && (id !== "low" || rank(id) < rank(effective)))
}

const withCapabilityHidden = (policy: Tool.Policy, off: ReadonlySet<string>): Tool.Policy =>
  off.size === 0 ? policy : { ...policy, hidden: new Set([...(policy.hidden ?? []), ...off]) }

/** The prompts of orchestration nodes call these by name, so a node has them as direct tools; every other agent finds them through Code Mode. */
const withNodeTools = (policy: Tool.Policy, agent: Agent.ID): Tool.Policy =>
  Object.values(OrchestrationPrompt.agentID).includes(agent) ? { ...policy, direct: new Set([...(policy.direct ?? []), ...OrchestrationPrompt.nodeTools]) } : policy

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Agent.node,
    Config.node,
    BlobStore.node,
    CodeModeAgents.node,
    CodeModeApi.node,
    Model.node,
    Database.node,
    Environment.node,
    FileAccess.node,
    FileMutation.node,
    FileWrite.node,
    Flag.node,
    InstructionBuiltIns.node,
    SessionBlock.node,
    SessionClause.node,
    KV.node,
    InstructionDiscovery.node,
    InstructionEntry.node,
    Location.node,
    MachineInstructions.node,
    Environments.node,
    McpInstructions.node,
    McpTool.node,
    ProjectIntelligence.node,
    ReferenceInstructions.node,
    SessionCwdInstructions.node,
    SessionRunnerModel.node,
    SessionModelRequest.node,
    SessionStore.node,
    SkillInstructions.node,
    ThinkingSignature.node,
    Tool.node,
    WebSearch.node,
    CapabilityRegistry.node,
  ],
})
