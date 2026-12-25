import path from "path"
import type { AI, LLMRequest } from "@opencode/ai/effect"
import type { AgentDomain } from "@opencode/plugin/effect/agent"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { ArtifactRegistry } from "@opencode/core/artifact/registry"
import { BlobStore } from "@opencode/core/blob-store"
import { Bus } from "@opencode/core/bus"
import { SessionBlock } from "@opencode/core/session/block"
import { Config } from "@opencode/core/config"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Environment } from "@opencode/core/environment/index"
import { FileAccess } from "@opencode/core/file-access"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileSystem } from "@opencode/core/filesystem"
import { FileWrite } from "@opencode/core/file-write"
import { Flag } from "@opencode/core/flag"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { MemoryStore } from "@opencode/core/memory/store"
import { OrchestrationData } from "@opencode/core/orchestration/data"
import { BudgetLedger } from "@opencode/core/budget/ledger"
import { IdentityStamp } from "@opencode/core/identity-stamp"
import { Blackboard } from "@opencode/core/orchestration/blackboard"
import { ExecutiveKernel } from "@opencode/core/orchestration/kernel"
import { OrchestrationLedger } from "@opencode/core/orchestration/ledger"
import { KeelPlugin } from "@opencode/core/orchestration/keel-plugin"
import { SkillIsolationPlugin } from "@opencode/core/orchestration/skill-isolation-plugin"
import { OrchestrationPlugin } from "@opencode/core/orchestration/plugin"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { EvolutionPlugin } from "@opencode/core/orchestration/evolution/plugin"
import { OrchestrationRegistry } from "@opencode/core/orchestration/registry"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Reference } from "@opencode/core/reference"
import { PluginSupervisor } from "@opencode/core/plugin/supervisor"
import { Provider } from "@opencode/core/provider"
import { Ripgrep } from "@opencode/core/ripgrep"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRestart } from "@opencode/core/session/execution/restart"
import { SessionInstructions } from "@opencode/core/session/instructions"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Shell } from "@opencode/core/shell"
import { ShellSelect } from "@opencode/core/shell/select"
import { Skill } from "@opencode/core/skill"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { SkillTool } from "@opencode/core/tool/plugin/skill"
import { PageCheckPlugin } from "@opencode/core/plugin/page-check"
import { SkillDiscovery } from "@opencode/core/skill/discovery"
import { Tool } from "@opencode/core/tool"
import { BlackboardTools } from "@opencode/core/tool/plugin/blackboard"
import { EditTool } from "@opencode/core/tool/plugin/edit"
import { GlobTool } from "@opencode/core/tool/plugin/glob"
import { GrepTool } from "@opencode/core/tool/plugin/grep"
import { ReadTool } from "@opencode/core/tool/plugin/read"
import { ShellTool } from "@opencode/core/tool/plugin/shell"
import { McpTool } from "@opencode/core/tool/mcp"
import { Mcp } from "@opencode/core/mcp/index"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { ContextIntelligencePlugin } from "@opencode/core/plugin/context-intelligence"
import { ContextWorkspace } from "@opencode/core/session/context-workspace"
import { ContextTools } from "@opencode/core/tool/plugin/context"
import { FSUtil } from "@opencode/util/fs-util"
import { AppProcess } from "@opencode/util/process"
import { Global } from "@opencode/util/global"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Context, Effect, Layer, type Schema } from "effect"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { executeTool, registerToolPlugin, toolIdentity } from "./tool"
import { languageModel } from "../../../ai/test/lib/model"
import { RipgrepBinary } from "@opencode/core/ripgrep/binary"

export const ROUTING_FIXTURE_DIR = path.resolve(import.meta.dir, "../fixture/orchestration/routing")

export type OrchestrationConfig = NonNullable<ConstructorParameters<typeof ConfigExperimental.Info>[0]>["orchestration"]

export type LaptopConfig = NonNullable<ConstructorParameters<typeof ConfigExperimental.Info>[0]>["laptop"]

export const orchestrationDocument = (
  enabled: boolean,
  settings?: OrchestrationConfig,
  laptop: LaptopConfig | false = false,
  flags: Readonly<Record<string, boolean>> = {},
  defaultSkills?: ReadonlyArray<string>,
) =>
  new Document({
    type: "document",
    info: new Info({
      experimental: new ConfigExperimental.Info({
        auto_model: true,
        ...flags,
        ...(defaultSkills ? { default_skills: defaultSkills } : {}),
        orchestration: enabled ? (settings ?? true) : false,
        ...(laptop ? { laptop } : {}),
      }),
    }),
  })

const EXIT_TOOLS: ReadonlySet<string> = new Set([
  "orchestration_done",
  "orchestration_escalate",
  "orchestration_verdict",
  "done",
  "escalate",
  "verdict",
])

export type ScriptResponse = TestLLM.Response
export type ScriptMap = Readonly<Record<string, ReadonlyArray<ScriptResponse>>>

/**
 * `route` picks the queue for a request (default: the agent id). Parallel nodes of one template need it, because their
 * requests interleave; a route can key on a marker in the request's messages instead.
 */
export const scriptedLLM = (
  script: ScriptMap,
  options?: {
    readonly route?: (request: LLMRequest) => string
    /** Answer verifier requests past the scripted ones with a pass (2.0B: a lead's extra lenses), for tests not about them. */
    readonly passExtraVerifiers?: boolean
  },
) =>
  Effect.gen(function* () {
    const llmContext = yield* Layer.buildWithScope(TestLLM.layer(), yield* Effect.scope)
    const llm = Context.get(llmContext, TestLLM.Test)
    const queues = new Map<string, ScriptResponse[]>(Object.entries(script).map((pair) => [pair[0], [...pair[1]]]))

    const responder = (request: LLMRequest): ScriptResponse => {
      const agentID = options?.route?.(request) ?? request.model.id
      const queue = queues.get(agentID)
      const lastMessage = request.messages.at(-1)

      if (lastMessage?.role === "tool") {
        const exited = lastMessage.content.some(
          (part) =>
            (part.name.startsWith("orchestration_") || part.namespace === "orchestration") &&
            EXIT_TOOLS.has(part.name) &&
            part.result.type !== "error",
        )
        if (exited) {
          const peek = queue?.[0]
          const isWrapUpText =
            peek !== undefined && Array.isArray(peek) && !peek.some((event) => event.type === "tool-call")
          if (isWrapUpText && queue) {
            const next = queue.shift()
            if (next) return next
          }
          return TestLLM.text("acknowledged", `ack-${request.messages.length}`)
        }
        const nextAfterTool = queue?.shift()
        if (nextAfterTool) return nextAfterTool
        return TestLLM.text("acknowledged", `ack-${request.messages.length}`)
      }

      const next = queue?.shift()
      if (next) return next
      if (options?.passExtraVerifiers && queue && agentID === "orchestration-verifier")
        return TestLLM.toolCall(`v-auto-${request.messages.length}`, "orchestration_verdict", { pass: true, findings: [] })
      throw new Error(`Unscripted LLM request for agent: ${agentID}`)
    }

    yield* llm.serve(responder)
    return { llmContext, llm }
  })

const modelLayer = Layer.succeed(
  SessionRunnerModel.Service,
  SessionRunnerModel.Service.of({
    select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
    resolve: (session, _available, request) => {
      if (request.agent === toolIdentity.agent) {
        return Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id }))
      }
      return Effect.succeed(
        SessionRunnerModel.resolved(
          languageModel({
            id: request.agent,
            provider: "test",
            api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }),
          }),
          {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            cost: [],
            limit: { context: 200_000, output: 32_000 },
          },
        ),
      )
    },
  }),
)

interface CapturedOrchestration {
  data?: OrchestrationData.Interface
  run?: OrchestrationRun.Interface
}

const buildPluginSupervisor = (captured: CapturedOrchestration, laptop: boolean, storage: Map<string, Schema.Json>, contextFiles = false) =>
  makeLocationNode({
    name: "test/orchestration-plugins",
    layer: Layer.effectDiscard(
      Effect.gen(function* () {
        const agents = yield* Agent.Service
        const hooks = yield* PluginHooks.Service
        const location = yield* Location.Service
        const sessions = yield* Session.Service
        captured.data = yield* OrchestrationData.Service
        captured.run = yield* OrchestrationRun.Service
        // MCP tools of attached servers register as they do in the app, so a node can call them (`3.2` external calls).
        yield* McpTool.Service

        const locationInfo = new Location.Info({
          directory: location.directory,
          workspaceID: location.workspaceID,
          project: location.project,
        })

        const agentDomain: AgentDomain = {
          get: (input) =>
            agents
              .get(Agent.ID.make(input.agentID))
              .pipe(
                Effect.flatMap((found) =>
                  found === undefined
                    ? Effect.fail(new Error(`Agent not found: ${input.agentID}`))
                    : Effect.succeed({ location: locationInfo, data: found }),
                ),
              ),
          list: () => agents.list().pipe(Effect.map((data) => ({ location: locationInfo, data }))),
          reload: agents.reload,
          transform: (callback) =>
            agents.transform((editor) => {
              callback({
                list: editor.list,
                get: (id) => editor.get(Agent.ID.make(id)),
                default: (id) => editor.default(id === undefined ? undefined : Agent.ID.make(id)),
                update: (id, fn) => editor.update(Agent.ID.make(id), fn),
                remove: (id) => editor.remove(Agent.ID.make(id)),
              })
            }),
        }

        const pluginOverrides: Parameters<typeof registerToolPlugin>[1] = {
          storage: {
            get: (key) => Effect.sync(() => storage.get(key)),
            set: (key, value) => Effect.sync(() => void storage.set(key, value)),
            remove: (key) => Effect.sync(() => void storage.delete(key)),
            scan: (options) =>
              Effect.sync(() => ({
                entries: [...storage].filter(([key]) => key.startsWith(options.prefix)).toSorted(([a], [b]) => a.localeCompare(b)).map(([key, value]) => ({ key, value })),
              })),
          },
          location: locationInfo,
          agent: agentDomain,
          session: {
            hook: (name, callback, options) => hooks.register("session", name, callback, options),
            // Admitted only: what a plugin tells the session is read back from its inbox, and no model runs.
            synthetic: (input) => sessions.synthetic({ ...input, resume: false } as never),
          },
          shell: { hook: (name, callback) => hooks.register("shell", name, callback) },
          permission: {
            hook: (name, callback) => hooks.register("permission", name, callback),
            list: () => Effect.die("permission.list is not used by orchestration"),
            get: () => Effect.die("permission.get is not used by orchestration"),
            reply: () => Effect.die("permission.reply is not used by orchestration"),
            assert: () => Effect.die("permission.assert is not used by orchestration"),
          },
        }

        yield* registerToolPlugin(OrchestrationPlugin.Plugin, pluginOverrides, (name, callback) =>
          hooks.register("tool", name, callback),
        )
        yield* registerToolPlugin(BlackboardTools.Plugin, pluginOverrides, (name, callback) =>
          hooks.register("tool", name, callback),
        )
        yield* registerToolPlugin(KeelPlugin.Plugin, pluginOverrides, (name, callback) => hooks.register("tool", name, callback))
        yield* registerToolPlugin(SkillIsolationPlugin.Plugin, pluginOverrides, (name, callback) => hooks.register("tool", name, callback))
        yield* registerToolPlugin(EvolutionPlugin.Plugin, pluginOverrides, (name, callback) =>
          hooks.register("tool", name, callback),
        )
        yield* registerToolPlugin(PageCheckPlugin.Plugin, pluginOverrides, (name, callback) =>
          hooks.register("tool", name, callback),
        )
        // `§6.4`: the context plugin and its tools, only for tests that turn context files on.
        if (contextFiles) {
          yield* registerToolPlugin(ContextIntelligencePlugin.Plugin, pluginOverrides, (name, callback) => hooks.register("tool", name, callback))
          yield* registerToolPlugin(ContextTools.Plugin, pluginOverrides, (name, callback) => hooks.register("tool", name, callback))
        }
        if (laptop) {
          yield* registerToolPlugin(LaptopPlugin.Plugin, pluginOverrides, (name, callback) =>
            hooks.register("tool", name, callback),
          )
        }
        yield* registerToolPlugin(ReadTool.Plugin, { location: locationInfo })
        yield* registerToolPlugin(GrepTool.Plugin, { location: locationInfo })
        yield* registerToolPlugin(GlobTool.Plugin, { location: locationInfo })
        yield* registerToolPlugin(ShellTool.Plugin, { location: locationInfo })
        yield* registerToolPlugin(EditTool.Plugin, { location: locationInfo })
        yield* registerToolPlugin(SkillTool.Plugin, { location: locationInfo })
      }),
    ),
    deps: [
      Agent.node,
      ArtifactRegistry.node,
      ContextWorkspace.node,
      MemoryStore.node,
      BlobStore.node,
      Bus.node,
      Config.node,
      Environment.node,
      FileAccess.node,
      FileMutation.node,
      FileSystem.node,
      FileWrite.node,
      Flag.node,
      FSUtil.node,
      IdentityStamp.node,
      InstructionDiscovery.node,
      Job.node,
      Location.node,
      Mcp.node,
      McpTool.node,
      Model.node,
      AppProcess.node,
      OrchestrationData.node,
      Blackboard.node,
      ExecutiveKernel.node,
      OrchestrationLedger.node,
      OrchestrationRegistry.node,
      OrchestrationRun.node,
      OrchestrationRun.stateNode,
      Permission.node,
      PluginHooks.node,
      Reference.node,
      Ripgrep.node,
      RipgrepBinary.node,
      Session.node,
      SessionInstructions.node,
      Shell.node,
      ShellSelect.node,
      Skill.node,
      SkillDiscovery.node,
      SkillPool.node,
      Tool.node,
    ],
  })

const coreNodes = LayerNode.group([
  Database.node,
  BlobStore.node,
  BudgetLedger.node,
  Blackboard.node,
  ArtifactRegistry.node,
  ExecutiveKernel.node,
  OrchestrationLedger.node,
  IdentityStamp.node,
  SessionBlock.node,
  OrchestrationRun.stateNode,
  Bus.node,
  Job.node,
  Session.node,
  SessionExecution.node,
  SessionRestart.node,
  LocationServiceMap.node,
  SessionStore.node,
  KV.node,
  SkillPool.node,
])

export const orchestrationLayer = (
  directory: string | undefined,
  options?: {
    readonly enabled?: boolean
    readonly llm?: Context.Context<AI.Service>
    readonly settings?: OrchestrationConfig
    /** Tier and failover models left out of the catalog, as when their provider is not connected. */
    readonly unlistedModels?: ReadonlyArray<string>
    /** How licensure sign-off requests are answered: approve (default), reject, or left pending. */
    readonly signoff?: "approve" | "reject" | "none"
    /** Also enable and register the opt-in laptop plugin; an object also sets its options. */
    readonly laptop?: boolean | LaptopConfig
    /** Other flags to turn on, by key (the test app's channel leaves every flag off by default). */
    readonly flags?: Readonly<Record<string, boolean>>
    /** `experimental.default_skills`. */
    readonly defaultSkills?: ReadonlyArray<string>
  },
) =>
  Effect.gen(function* () {
    // A plugin's durable key-value store, held in memory for the test's life.
    const storage = new Map<string, Schema.Json>()
    const scope = yield* Effect.scope
    const workdir = yield* tmpdirScoped()
    const location = Location.Ref.make({ directory: AbsolutePath.make(workdir.path) })
    const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
    const llmContext = options?.llm ?? (yield* Layer.buildWithScope(TestLLM.layer(), scope))
    const flagEnabled = options?.enabled ?? true

    const dataNodeWithDir = makeLocationNode({
      service: OrchestrationData.Service,
      layer: OrchestrationData.layer.pipe(Layer.provide(Layer.succeed(OrchestrationData.Directory, directory))),
      deps: [OrchestrationData.cacheNode, Flag.node, Config.node],
    })

    const document = orchestrationDocument(
      flagEnabled,
      options?.settings,
      options?.laptop === true ? true : (options?.laptop ?? false),
      options?.flags,
      options?.defaultSkills,
    )
    const flagLayer = Flag.testLayer([document])
    const captured: CapturedOrchestration = {}

    const context = yield* Layer.buildWithScope(
      AppNodeBuilder.build(coreNodes, [
        Database.node.replace(Database.configured({ path: ":memory:" })),
        Global.node.replace(Layer.succeedContext(global)),
        offlineModels,
        Flag.node.replace(flagLayer),
        Config.node.replace(Config.testLayer([document])),
        OrchestrationData.node.replace(dataNodeWithDir),
        PluginSupervisor.node.replace(buildPluginSupervisor(captured, Boolean(options?.laptop), storage, options?.flags?.context_files === true)),
        LayerNodePlatform.aiClient.replace(Layer.succeedContext(llmContext)),
        SessionRunnerModel.node.replace(modelLayer),
      ]),
      scope,
    )

    const locations = Context.get(context, LocationServiceMap.Service)
    const sessions = Context.get(context, Session.Service)
    const store = Context.get(context, SessionStore.Service)

    yield* Plugin.Service.use((plugins) => plugins.awaitActivation).pipe(Effect.provide(locations.get(location)))
    yield* Agent.Service.use((agents) =>
      agents.transform((editor) => {
        editor.update(toolIdentity.agent, (agent) => {
          agent.mode = "primary"
          agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
        })
      }),
    ).pipe(Effect.provide(locations.get(location)))

    const configured = typeof options?.settings === "object" ? [options.settings.tiers, options.settings.failover] : []
    yield* Provider.Service.use((providers) =>
      providers.transform((editor) => {
        for (const ref of configured.flatMap((tiers) => Object.values(tiers ?? {})))
          if (ref && !options?.unlistedModels?.includes(String(ref.model))) editor.models.update(Provider.ID.make(ref.providerID), Model.ID.make(ref.model), () => {})
      }),
    ).pipe(Effect.provide(locations.get(location)))

    const locationContext = locations.get(location)
    const tools = yield* Tool.Service.pipe(Effect.provide(locationContext))
    const agents = yield* Agent.Service.pipe(Effect.provide(locationContext))
    const hooks = yield* PluginHooks.Service.pipe(Effect.provide(locationContext))
    const ledger = Context.get(context, OrchestrationLedger.Service)
    const permissions = yield* Permission.Service.pipe(Effect.provide(locationContext))
    const signoff = options?.signoff ?? "approve"
    if (signoff !== "none") {
      const unsubscribe = yield* Context.get(context, Bus.Service).listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        if (request.action !== OrchestrationRun.SIGNOFF_ACTION) return Effect.void
        return permissions
          .reply({ requestID: request.id, reply: signoff === "approve" ? "once" : "reject" })
          .pipe(Effect.ignore)
      })
      yield* Effect.addFinalizer(() => unsubscribe)
    }
    const orchestrationData = captured.data!
    const orchestrationRun = captured.run!

    const caller = yield* sessions.create({
      location,
      agent: toolIdentity.agent,
      model: Model.Ref.make({ id: Model.ID.make("parent"), providerID: Provider.ID.make("test") }),
    })

    const callRun = (id: string, input: Record<string, unknown>, sessionID = caller.id) =>
      executeTool(tools, {
        sessionID,
        ...toolIdentity,
        call: {
          type: "tool-call" as const,
          id,
          name: "orchestration_run",
          input,
        },
      })

    return {
      workdir,
      location,
      locationContext,
      sessions,
      store,
      tools,
      agents,
      hooks,
      orchestrationData,
      orchestrationRun,
      ledger,
      blackboard: Context.get(context, Blackboard.Service),
      db: Context.get(context, Database.Service).db,
      artifactRegistry: Context.get(context, ArtifactRegistry.Service),
      kernel: Context.get(context, ExecutiveKernel.Service),
      budget: Context.get(context, BudgetLedger.Service),
      permissions,
      storage,
      bus: Context.get(context, Bus.Service),
      pool: Context.get(context, SkillPool.Service),
      stamp: Context.get(context, IdentityStamp.Service),
      blocks: Context.get(context, SessionBlock.Service),
      caller,
      callRun,
    }
  })

export const nodeSessions = (store: SessionStore.Interface, rootCallerID: Session.ID) =>
  store.list().pipe(
    Effect.map((all) => {
      const byID = new Map(all.map((item) => [item.id, item]))
      const isDescendant = (item: Session.Info): boolean => {
        if (!item.parentID) return false
        if (item.parentID === rootCallerID) return true
        const parent = byID.get(item.parentID)
        return parent ? isDescendant(parent) : false
      }
      // SessionID.create() uses descending monotonic IDs, so id descending is creation order.
      return all
        .filter(isDescendant)
        .toSorted((a, b) => (a.id > b.id ? -1 : a.id < b.id ? 1 : 0))
        .map((item) => ({
          id: item.id,
          agent: item.agent,
          parentID: item.parentID,
          title: item.title,
        }))
    }),
  )
