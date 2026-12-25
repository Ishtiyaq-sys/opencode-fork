import { Layer } from "effect"
import { GenerateHandler } from "./handlers/generate"
import { VoiceHandler } from "./handlers/voice"
import { MessageHandler } from "./handlers/message"
import { ModelHandler } from "./handlers/model"
import { ProviderHandler } from "./handlers/provider"
import { SessionHandler } from "./handlers/session"
import { PermissionHandler } from "./handlers/permission"
import { FileSystemHandler } from "./handlers/fs"
import { FormHandler } from "./handlers/form"
import { CommandHandler } from "./handlers/command"
import { SkillHandler } from "./handlers/skill"
import { RpcHandler } from "./handlers/rpc"
import { EventHandler } from "./handlers/event"
import { AgentHandler } from "./handlers/agent"
import { PluginHandler } from "./handlers/plugin"
import { ServerHandler } from "./handlers/server"
import { DebugHandler } from "./handlers/debug"
import { PtyHandler } from "./handlers/pty"
import { PersistentPtyHandler } from "./handlers/persistent-pty"
import { ShellHandler } from "./handlers/shell"
import { ReferenceHandler } from "./handlers/reference"
import { LocationHandler } from "./handlers/location"
import { IntegrationHandler } from "./handlers/integration"
import { WebSearchHandler } from "./handlers/websearch"
import { UsageHandler } from "./handlers/usage"
import { AdmissionHandler } from "./handlers/admission"
import { BlockHandler } from "./handlers/block"
import { OrchestrationHandler } from "./handlers/orchestration"
import { KnowledgeHandler } from "./handlers/knowledge"
import { LearningHandler } from "./handlers/learning"
import { RuntimeHandler } from "./handlers/runtime"
import { EvolutionHandler } from "./handlers/evolution"
import { ControlHandler } from "./handlers/control"
import { ContextHandler } from "./handlers/context"
import { IntelligenceHandler } from "./handlers/intelligence"
import { AuthHandler } from "./handlers/auth"
import { ChainHandler } from "./handlers/chain"
import { ChangeHandler } from "./handlers/change"
import { GatewayHandler } from "./handlers/gateway"
import { PacksHandler } from "./handlers/packs"
import { SkillPoolHandler } from "./handlers/skillpool"
import { MemoryHandler, SetupHandler } from "./handlers/memory"
import { VersionsHandler } from "./handlers/versions"
import { FindHandler } from "./handlers/find"
import { FlagHandler } from "./handlers/flag"
import { HarnessHandler } from "./handlers/harness"
import { McpHandler } from "./handlers/mcp"
import { CredentialHandler } from "./handlers/credential"
import { ProjectHandler } from "./handlers/project"
import { WorktreeHandler } from "./handlers/worktree"
import { VcsHandler } from "./handlers/vcs"
import { EventFeed } from "./event-feed"
import { SpaceStore } from "./space-store"
import { MigrationHandler } from "./handlers/migration"
import { ConfigHandler } from "./handlers/config"

export const handlers = Layer.mergeAll(
  ServerHandler,
  DebugHandler,
  MigrationHandler,
  LocationHandler,
  AgentHandler,
  PluginHandler,
  SessionHandler,
  MessageHandler,
  ModelHandler,
  GenerateHandler,
  VoiceHandler,
  ProviderHandler,
  IntegrationHandler,
  WebSearchHandler,
  UsageHandler,
  OrchestrationHandler,
  KnowledgeHandler,
  LearningHandler,
  RuntimeHandler,
  EvolutionHandler,
  ControlHandler,
  ContextHandler,
  IntelligenceHandler,
  GatewayHandler,
  AuthHandler,
  ChainHandler,
  ChangeHandler,
  VersionsHandler,
  PacksHandler,
  SkillPoolHandler,
  MemoryHandler,
  SetupHandler,
  FindHandler,
  AdmissionHandler,
  BlockHandler,
  FlagHandler,
  HarnessHandler,
  McpHandler,
  CredentialHandler,
  ProjectHandler,
  FormHandler,
  PermissionHandler,
  FileSystemHandler,
  CommandHandler,
  SkillHandler,
  RpcHandler,
  EventHandler.pipe(Layer.provide(EventFeed.layer(SpaceStore.extension))),
  PtyHandler,
  PersistentPtyHandler,
  ShellHandler,
  ReferenceHandler,
  WorktreeHandler,
  VcsHandler,
  ConfigHandler,
)
