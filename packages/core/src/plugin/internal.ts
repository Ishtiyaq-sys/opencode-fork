export * as PluginInternal from "./internal.js"

import type { Plugin } from "@opencode/plugin/effect/plugin"
import { LayerNode } from "@opencode/util/effect/layer-node"
import type { Generation } from "./service.js"
import { httpClient, httpFetch } from "@opencode/util/effect/app-node-platform"
import { AppProcess } from "@opencode/util/process"
import { Context, Effect, Scope } from "effect"
import { Agent } from "../agent.js"
import { App } from "../app.js"
import { Artifact } from "../artifact.js"
import { ArtifactRegistry } from "../artifact/registry.js"
import { BlobStore } from "../blob-store.js"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { Command } from "../command.js"
import { Config } from "../config.js"
import { Credential } from "../credential.js"
import { Database } from "../database/database.js"
import { aiClient, aiHttpClient } from "../effect/app-node-platform.js"
import { ConfigAgentPlugin } from "../config/plugin/agent.js"
import { ConfigCommandPlugin } from "../config/plugin/command.js"
import { ConfigFormatterPlugin } from "../config/plugin/formatter.js"
import { ConfigIdentityPlugin } from "../config/plugin/identity.js"
import { ConfigInstructionPlugin } from "../config/plugin/instruction.js"
import { ConfigMcpPlugin } from "../config/plugin/mcp.js"
import { ConfigObservers } from "../config/plugin/observers.js"
import { ConfigProviderPlugin } from "../config/plugin/provider.js"
import { ConfigPolicyPlugin } from "../config/plugin/policy.js"
import { ConfigReferencePlugin } from "../config/plugin/reference.js"
import { ConfigSessionSearchPlugin } from "../config/plugin/session-search.js"
import { ConfigKnowledgePlugin } from "../config/plugin/knowledge.js"
import { ConfigLearningPlugin } from "../config/plugin/learning.js"
import { ConfigSkillPlugin } from "../config/plugin/skill.js"
import { VideoGeneration } from "../video-generation.js"
import { Worktree } from "../worktree.js"
import { WorktreeStrategies } from "../worktree/strategies.js"
import { Bus } from "../bus.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { FileMutation } from "../file-mutation.js"
import { FileWrite } from "../file-write.js"
import { Flag } from "../flag.js"
import { Formatter } from "../formatter.js"
import { Generate } from "../generate.js"
import { Form } from "../form.js"
import { FileSystem } from "../filesystem.js"
import { LocationWatcherPolicy } from "../filesystem/location-watcher-policy.js"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Identity } from "../identity.js"
import { Image } from "../image.js"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Integration } from "../integration.js"
import { Job } from "../job.js"
import { KV } from "../kv.js"
import { Location } from "../location.js"
import { Machines } from "../machine/machines.js"
import { MemoryStore } from "../memory/store.js"
import { ModelsDev } from "../models-dev.js"
import { Mcp } from "../mcp/index.js"
import { Npm } from "@opencode/util/npm"
import { OrchestrationData } from "../orchestration/data.js"
import { Blackboard } from "../orchestration/blackboard.js"
import { ExecutiveKernel } from "../orchestration/kernel.js"
import { OrchestrationEvidence } from "../orchestration/evidence.js"
import { OrchestrationLedger } from "../orchestration/ledger.js"
import { OrchestrationPlugin } from "../orchestration/plugin.js"
import { KeelPlugin } from "../orchestration/keel-plugin.js"
import { SkillIsolationPlugin } from "../orchestration/skill-isolation-plugin.js"
import { ContextIntelligencePlugin } from "./context-intelligence.js"
import { PageCheckPlugin } from "./page-check.js"
import { LaptopPlugin } from "../orchestration/laptop/plugin.js"
import { EvolutionPlugin } from "../orchestration/evolution/plugin.js"
import { OrchestrationRegistry } from "../orchestration/registry.js"
import { OrchestrationRun } from "../orchestration/run.js"
import { KeelService } from "../orchestration/keel-service.js"
import { Permission } from "../permission.js"
import { Reference } from "../reference.js"
import { WebSearch } from "../websearch.js"
import { Ripgrep } from "../ripgrep.js"
import { RipgrepBinary } from "../ripgrep/binary.js"
import { Automation } from "../automation.js"
import { Session } from "../session.js"
import { SessionCompaction } from "../session/compaction.js"
import { SessionContext } from "../session/context.js"
import { SessionInstructions } from "../session/instructions.js"
import { SessionSearch } from "../session/search.js"
import { SessionSearchBuild } from "../session/search-build.js"
import { KnowledgeIndex } from "../knowledge/index.js"
import { KeelProcedures } from "../learning/procedures.js"
import { LearningService } from "../learning/service.js"
import { ContextWorkspace } from "../session/context-workspace.js"
import { SessionStore } from "../session/store.js"
import { SubagentJob } from "../session/subagent-job.js"
import { SharedCache } from "../shared-cache.js"
import { Shell } from "../shell.js"
import { ShellSelect } from "../shell/select.js"
import { Snapshot } from "../snapshot.js"
import { Skill } from "../skill.js"
import { SkillDiscovery } from "../skill/discovery.js"
import { IdentityStamp } from "../identity-stamp.js"
import { HarnessVersions } from "../version/record.js"
import { PolicyLog } from "../policy/log.js"
import { ChangeRecord } from "../change/record.js"
import { ChangeRecordPlugin } from "./change-record.js"
import { RequestReaderPlugin } from "./request-reader.js"
import { CommandLimitPlugin } from "./command-limit.js"
import { SubagentBesidePlugin } from "./subagent-beside.js"
import { Registry } from "../registry/registry.js"
import { BudgetLedger } from "../budget/ledger.js"
import { BudgetPlugin } from "./budget.js"
import { HarnessFeed } from "../harness/feed.js"
import { HarnessSnapshot } from "../harness/snapshot.js"
import { HarnessFeedPlugin } from "./harness-feed.js"
import { ConfigRecordPlugin } from "./config-record.js"
import { SessionIdentityPlugin } from "./session-identity.js"
import { SessionRolloverPlugin } from "./session-rollover.js"
import { ChainHandoff } from "../chain/handoff.js"
import { DeviceRulesPlugin } from "./device-rules.js"
import { InjectionFirewallPlugin } from "./injection-firewall.js"
import { SkillRuntimePlugin } from "./skill-runtime.js"
import { SkillRuntimes } from "../skill-runtime/runtime.js"
import { CapabilityRegistry } from "../orchestration/capability-registry.js"
import { SkillPool } from "../skill-pool/pool.js"
import { Watcher } from "../filesystem/watcher.js"
import { PatchTool } from "../tool/plugin/patch.js"
import { EditTool } from "../tool/plugin/edit.js"
import { GlobTool } from "../tool/plugin/glob.js"
import { GrepTool } from "../tool/plugin/grep.js"
import { ClassifyTool } from "../tool/plugin/classify.js"
import { ImageGenerateTool } from "../tool/plugin/image-generate.js"
import { VideoGenerateTool } from "../tool/plugin/video-generate.js"
import { CdTool } from "../tool/plugin/cd.js"
import { MachineTools } from "../tool/plugin/machine.js"
import { McpEventTools } from "../tool/plugin/mcp-events.js"
import { McpResourceTools } from "../tool/plugin/mcp-resource.js"
import { OpenCodeTools } from "../tool/plugin/opencode.js"
import { QuestionTool } from "../tool/plugin/question.js"
import { ReadTool } from "../tool/plugin/read.js"
import { ArtifactTools } from "../tool/plugin/artifact.js"
import { BlackboardTools } from "../tool/plugin/blackboard.js"
import { CapabilityTools } from "../tool/plugin/capability.js"
import { ExtensionTools } from "../tool/plugin/extension.js"
import { ResearchTool } from "../tool/plugin/research.js"
import { AutomationTools } from "../tool/plugin/automation.js"
import { AgentMessageTool } from "../tool/plugin/agent-message.js"
import { CrossSessionTools } from "../tool/plugin/cross-session.js"
import { SessionInterruptTool } from "../tool/plugin/session-interrupt.js"
import { CancelTool } from "../tool/plugin/cancel.js"
import { SessionSearchTools } from "../tool/plugin/session-search.js"
import { KnowledgeTools } from "../tool/plugin/knowledge.js"
import { LearningTools } from "../tool/plugin/learning.js"
import { ContextTools } from "../tool/plugin/context.js"
import { ShellTool } from "../tool/plugin/shell.js"
import { SkillTool } from "../tool/plugin/skill.js"
import { SubagentTool } from "../tool/plugin/subagent.js"
import { SessionClause } from "../session/clause.js"
import { FsOpsTool } from "../tool/plugin/fs-ops.js"
import { PreviewTool } from "../tool/plugin/preview.js"
import { ReviewTool } from "../tool/plugin/review.js"
import { SkillPoolTool } from "../tool/plugin/skill-pool.js"
import { QuarantineTool } from "../tool/plugin/quarantine.js"
import { UndoChangeTool } from "../tool/plugin/undo-change.js"
import { QuoteCheckTool } from "../tool/plugin/quote-check.js"
import { ClausesTool } from "../tool/plugin/clauses.js"
import { CodeModeAgentsPlugin } from "../tool/plugin/codemode-agents.js"
import { CodeModeAgents } from "../codemode/agents.js"
import { CodeModeRepl } from "../codemode/repl.js"
import { TodoTool } from "../tool/plugin/todo.js"
import { Tool } from "../tool.js"
import { ToolOutput } from "../tool-output.js"
import { WebFetchTool } from "../tool/plugin/webfetch.js"
import { WebSearchTool } from "../tool/plugin/websearch.js"
import { WellKnown } from "../wellknown.js"
import { WriteTool } from "../tool/plugin/write.js"
import { AgentPlugin } from "./agent.js"
import BrowserPlugin from "@opencode/plugin-browser"
import { BrowserTunnelHost } from "@opencode/plugin-browser/experimental/tunnel-host"
import { BrowserTunnelGateway } from "../experimental/browser-tunnel.js"
import { CommandPlugin } from "./command.js"
import { IdentityPlugin } from "./identity.js"
import { ForkNoticePlugin } from "./fork-notice.js"
import { HomeMemoryPlugin } from "./home-memory.js"
import { PlanPlugin } from "./plan.js"
import { ArtifactProofPlugin } from "./artifact-proof.js"
import { RunCommandTool } from "../tool/plugin/run-command.js"
import { GoalPlugin } from "./goal.js"
import { ModelsDevPlugin } from "./models-dev.js"
import { McpCodeModeDefaultsPlugin } from "./mcp-codemode-defaults.js"
import { ProviderPlugins } from "./provider.js"
import { ProviderRefresh } from "./provider/refresh.js"
import { GatewayDiscoveryPlugin } from "./provider/discovery.js"
import { DynamicProviderPlugin } from "./provider/dynamic.js"
import { OpencodePlugin } from "./provider/opencode.js"
import { ClaudeWebSearch } from "./provider/claude-agent/claude/websearch.js"
import { WebSearchPlugins } from "./websearch/index.js"
import { SkillPlugin } from "./skill.js"
import { PromptImproverPlugin } from "./prompt-improver.js"
import { McpSkillPlugin } from "./mcp-skill.js"
import { VcsHgPlugin } from "./vcs/hg.js"
import { WorkHabitsPlugin } from "./work-habits.js"
import { ToolInputRepairPlugin } from "./tool-input-repair.js"
import { OptimizePlugin } from "./optimize.js"
import { VcsGitPlugin } from "./vcs/git.js"
import { CodeCommentsPlugin } from "./code-comments.js"
import { VerbosityPlugin } from "./verbosity.js"
import { WarmingPlugin } from "./warming.js"
import { WellKnownPlugin } from "../wellknown/plugin.js"

const nodes = [
  SessionClause.node,
  Agent.node,
  // Activation clears the ambient context, so built-ins see the configured build channel only through this.
  App.node,
  Artifact.node,
  ArtifactRegistry.node,
  AppProcess.node,
  BrowserTunnelGateway.node,
  BlobStore.node,
  ClaudeWebSearch.node,
  CodeModeAgents.node,
  CodeModeRepl.node,
  Provider.node,
  Model.node,
  Command.node,
  Config.node,
  Credential.node,
  Database.node,
  Bus.node,
  Environment.node,
  FileAccess.node,
  FileMutation.node,
  FileWrite.node,
  Flag.node,
  Formatter.node,
  Generate.node,
  LocationWatcherPolicy.node,
  FileSystem.node,
  FSUtil.node,
  Global.node,
  httpClient,
  httpFetch,
  Identity.node,
  Image.node,
  InstructionDiscovery.node,
  Integration.node,
  Job.node,
  KV.node,
  aiClient,
  aiHttpClient,
  Location.node,
  Machines.node,
  ModelsDev.node,
  Mcp.node,
  Npm.node,
  OrchestrationRegistry.node,
  OrchestrationData.node,
  Blackboard.node,
  ExecutiveKernel.node,
  OrchestrationLedger.node,
  OrchestrationEvidence.node,
  OrchestrationRun.stateNode,
  OrchestrationRun.node,
  Permission.node,
  Form.node,
  ProviderRefresh.node,
  Reference.node,
  WebSearch.node,
  Ripgrep.node,
  RipgrepBinary.node,
  Automation.node,
  Session.node,
  SessionCompaction.node,
  SessionContext.node,
  SessionInstructions.node,
  SessionSearch.node,
  SessionSearchBuild.node,
  KnowledgeIndex.node,
  KeelProcedures.node,
  LearningService.node,
  ContextWorkspace.node,
  SessionStore.node,
  SubagentJob.node,
  SharedCache.node,
  Shell.node,
  ShellSelect.node,
  Snapshot.node,
  Skill.node,
  KeelService.node,
  CapabilityRegistry.node,
  SkillDiscovery.node,
  SkillPool.node,
  Registry.node,
  IdentityStamp.node,
  ChainHandoff.node,
  Database.node,
  MemoryStore.node,
  HarnessVersions.node,
  SkillRuntimes.node,
  PolicyLog.node,
  ChangeRecord.node,
  BudgetLedger.node,
  HarnessFeed.node,
  HarnessSnapshot.node,
  Tool.node,
  ToolOutput.node,
  Watcher.node,
  WellKnown.node,
  VideoGeneration.node,
  Worktree.node,
  WorktreeStrategies.node,
] as const

// Built-in plugins see exactly these nodes' services, each declared with its `service` so it can be picked.
export const requirements = LayerNode.group(nodes)

export type Requirements = LayerNode.Output<typeof requirements>

export type InternalPlugin = Plugin<Requirements | Scope.Scope>

const pre = [
  ToolInputRepairPlugin.Plugin,
  CommandLimitPlugin.Plugin,
  ChangeRecordPlugin.Plugin,
  BudgetPlugin.Plugin,
  HarnessFeedPlugin.Plugin,
  SessionIdentityPlugin.Plugin,
  SessionRolloverPlugin.Plugin,
  ConfigRecordPlugin.Plugin,
  DeviceRulesPlugin.Plugin,
  InjectionFirewallPlugin.Plugin,
  SkillRuntimePlugin.Plugin,
  ConfigObservers.worktree,
  ConfigMcpPlugin.Plugin,
  McpCodeModeDefaultsPlugin.Plugin,
  WellKnownPlugin.Plugin,
  VcsGitPlugin.Plugin,
  AgentPlugin.Plugin,
  ForkNoticePlugin.Plugin,
  HomeMemoryPlugin.Plugin,
  PlanPlugin.Plugin,
  CommandPlugin.Plugin,
  GoalPlugin.Plugin,
  ArtifactProofPlugin.Plugin,
  RunCommandTool.Plugin,
  SkillPlugin.Plugin,
  PromptImproverPlugin.Plugin,
  VcsHgPlugin.Plugin,
  ModelsDevPlugin,
  ...ProviderPlugins,
  ...WebSearchPlugins,
  PatchTool.Plugin,
  ...OptimizePlugin.Plugins,
  VerbosityPlugin.Plugin,
  CodeCommentsPlugin.Plugin,
  WorkHabitsPlugin.Plugin,
  IdentityPlugin.Plugin,
  EditTool.Plugin,
  GlobTool.Plugin,
  GrepTool.Plugin,
  ImageGenerateTool.Plugin,
  VideoGenerateTool.Plugin,
  ClassifyTool.Plugin,
  OpenCodeTools.Plugin,
  McpEventTools.Plugin,
  McpResourceTools.Plugin,
  QuestionTool.Plugin,
  ReadTool.Plugin,
  ArtifactTools.Plugin,
  BlackboardTools.Plugin,
  CapabilityTools.Plugin,
  ExtensionTools.Plugin,
  ResearchTool.Plugin,
  RequestReaderPlugin.Plugin,
  ContextIntelligencePlugin.Plugin,
  AutomationTools.Plugin,
  CancelTool.Plugin,
  CdTool.Plugin,
  MachineTools.Plugin,
  AgentMessageTool.Plugin,
  CrossSessionTools.Plugin,
  SessionInterruptTool.Plugin,
  SessionSearchTools.Plugin,
  KnowledgeTools.Plugin,
  LearningTools.Plugin,
  ContextTools.Plugin,
  ShellTool.Plugin,
  SkillTool.Plugin,
  SubagentTool.Plugin,
  KeelPlugin.Plugin,
  SkillIsolationPlugin.Plugin,
  OrchestrationPlugin.Plugin,
  LaptopPlugin.Plugin,
  EvolutionPlugin.Plugin,
  CodeModeAgentsPlugin.Plugin,
  TodoTool.Plugin,
  ClausesTool.Plugin,
  FsOpsTool.Plugin,
  PreviewTool.Plugin,
  ReviewTool.Plugin,
  SkillPoolTool.Plugin,
  QuoteCheckTool.Plugin,
  QuarantineTool.Plugin,
  UndoChangeTool.Plugin,
  WebFetchTool.Plugin,
  WebSearchTool.Plugin,
  WriteTool.Plugin,
  PageCheckPlugin.Plugin,
  SubagentBesidePlugin.Plugin,
  WarmingPlugin.Plugin,
] as const satisfies readonly InternalPlugin[]

const post = [
  ConfigInstructionPlugin.Plugin,
  ConfigReferencePlugin.Plugin,
  ConfigAgentPlugin.Plugin,
  BrowserPlugin,
  ConfigCommandPlugin.Plugin,
  ConfigObservers.compaction,
  ConfigFormatterPlugin.Plugin,
  ConfigObservers.image,
  ConfigObservers.locationWatcher,
  ConfigObservers.shell,
  ConfigSessionSearchPlugin.Plugin,
  ConfigKnowledgePlugin.Plugin,
  ConfigLearningPlugin.Plugin,
  ConfigObservers.snapshot,
  ConfigObservers.toolOutput,
  ConfigSkillPlugin.CompatibilityPlugin,
  ConfigSkillPlugin.Plugin,
  McpSkillPlugin.Plugin,
  ConfigIdentityPlugin.Plugin,
  ConfigProviderPlugin.Plugin,
  // After config's plugin, so the providers it discovers for already carry their configured settings and headers.
  GatewayDiscoveryPlugin,
  // Run the dynamic npm SDK loader after SDK, instance, and external plugins register their `sdk` hooks.
  DynamicProviderPlugin,
  ConfigObservers.websearch,
  ConfigPolicyPlugin.Plugin,
] as const satisfies readonly InternalPlugin[]

// Repository config must not switch off policy enforcement or the Console connection that delivers
// organization statements, so plugin remove operations skip these IDs.
export const guarded: ReadonlySet<string> = new Set([OpencodePlugin.id, ConfigPolicyPlugin.Plugin.id])

export const list = Effect.fn("PluginInternal.list")(function* () {
  // Capture only services; activation supplies the child Scope and batching context.
  const context = Context.pick(...nodes.map((node) => node.service))(yield* Effect.context<Requirements>())
  const gateway = Context.get(context, BrowserTunnelGateway.Service)
  const flags = Context.get(context, Flag.Service)
  const browserContext = Context.add(
    context,
    BrowserTunnelHost.Reference,
    gateway.hostForLocation(flags.enabled("browser_stream_tunnel")),
  )
  const resolve = (plugins: readonly InternalPlugin[]) =>
    plugins.map(
      (plugin) =>
        ({
          id: plugin.id,
          effect: (host) =>
            plugin.effect(host).pipe(Effect.provide(plugin.id === BrowserPlugin.id ? browserContext : context)),
          revision: "internal",
          source: { type: "builtin" },
        }) satisfies Generation,
    )
  return {
    pre: resolve(pre),
    post: resolve(post),
  }
})
