export * as EventManifest from "./event-manifest.js"

import { Schema } from "effect"
import { Agent } from "./agent.js"
import { Artifact } from "./artifact.js"
import { Command } from "./command.js"
import { Config } from "./config.js"
import { Credential } from "./credential.js"
import { Durable } from "./durable-event-manifest.js"
import { Event } from "./event.js"
import { FileSystem } from "./filesystem.js"
import { FileSystemV1 } from "./filesystem-v1.js"
import { Form } from "./form.js"
import { HarnessEvent } from "./harness-event.js"
import { InstallationEvent } from "./installation-event.js"
import { Job } from "./job.js"
import { Integration } from "./integration.js"
import { Learning } from "./learning.js"
import { Runtime } from "./runtime.js"
import { Evolution } from "./evolution.js"
import { Control } from "./control.js"
import { LegacyEventV1 } from "./legacy-event.js"
import { LspEvent } from "./lsp-event.js"
import { LocationEvent } from "./location-event.js"
import { McpEvent } from "./mcp-event.js"
import { Model } from "./model.js"
import { Orchestration } from "./orchestration.js"
import { ModelsDev } from "./models-dev.js"
import { Permission } from "./permission.js"
import { PersistentPty } from "./persistent-pty.js"
import { Plugin } from "./plugin.js"
import { Project } from "./project.js"
import { Provider } from "./provider.js"
import { Worktree } from "./worktree.js"
import { Pty } from "./pty.js"
import { Reference } from "./reference.js"
import { ServerEvent } from "./server-event.js"
import { Shell } from "./shell.js"
import { Skill } from "./skill.js"
import { SessionAsset } from "./session-asset.js"
import { SessionEvent } from "./session-event.js"
import { SessionStatusEvent } from "./session-status-event.js"
import { TuiEvent } from "./tui-event.js"
import { VcsEvent } from "./vcs-event.js"
import { WorkspaceEvent } from "./workspace-event.js"
import { WorktreeEvent } from "./worktree-event.js"
import { WebSearch } from "./websearch.js"
import { Push } from "./push.js"

const coreDefinitions = Event.inventory(...SessionEvent.Definitions)

const foundationDefinitions = Event.inventory(
  ...LocationEvent.Definitions,
  ...ModelsDev.Event.Definitions,
  ...Credential.Event.Definitions,
  ...Integration.Event.Definitions,
  ...Provider.Event.Definitions,
  ...Model.Event.Definitions,
  ...Agent.Event.Definitions,
  ...coreDefinitions,
)

const featureDefinitions = Event.inventory(
  ...FileSystem.Event.Definitions,
  ...Reference.Event.Definitions,
  ...Permission.Event.Definitions,
  ...Plugin.Event.Definitions,
  ...Project.Event.Definitions,
  ...Worktree.Event.Definitions,
  ...Command.Event.Definitions,
  ...Config.Event.Definitions,
  ...Skill.Event.Definitions,
  ...Pty.Event.Definitions,
  ...PersistentPty.Event.Definitions,
  ...Shell.Event.Definitions,
  ...Job.Event.Definitions,
  ...Form.Event.Definitions,
  ...WebSearch.Event.Definitions,
  ...Push.Event.Definitions,
  ...Artifact.Event.Definitions,
  ...SessionAsset.Event.Definitions,
)

export const ServerDefinitions = Event.inventory(
  ...foundationDefinitions,
  ...featureDefinitions,
  // Current events the TUI consumes from the public stream.
  ...SessionStatusEvent.Definitions,
  ...TuiEvent.Definitions,
  ...InstallationEvent.Definitions,
  ...VcsEvent.Definitions,
  McpEvent.StatusChanged,
  McpEvent.ResourcesChanged,
  McpEvent.ExperimentalEvent,
  // `X6`: runs, nodes, steps and blocks, and what the harness decided, reach clients as they happen instead of being polled.
  // Experimental: the payloads may change without compatibility guarantees.
  ...Orchestration.Event.Definitions,
  ...Orchestration.LiveEvent.Definitions,
  ...HarnessEvent.Definitions,
  // `§7.5`: background learning jobs as they are queued, run, paused, cancelled or finish.
  ...Learning.Event.Definitions,
  ...Runtime.Event.Definitions,
  ...Evolution.Event.Definitions,
  ...Control.Event.Definitions,
)
export const Server = Event.latest(ServerDefinitions)
export type ServerEvent = Schema.Schema.Type<(typeof ServerDefinitions)[number]>
export const isServer = (event: { readonly type: string }): event is ServerEvent => Server.has(event.type)

export const Definitions = Event.inventory(
  ...foundationDefinitions,
  ...InstallationEvent.Definitions,
  ...featureDefinitions,
  ...LspEvent.Definitions,
  ...TuiEvent.Definitions,
  ...McpEvent.Definitions,
  ...LegacyEventV1.Definitions,
  ...FileSystemV1.Event.Definitions,
  ...SessionStatusEvent.Definitions,
  ...VcsEvent.Definitions,
  ...WorkspaceEvent.Definitions,
  ...WorktreeEvent.Definitions,
  ...ServerEvent.Definitions,
  ...Learning.Event.Definitions,
  ...Runtime.Event.Definitions,
  ...Evolution.Event.Definitions,
  ...Control.Event.Definitions,
)
export const Latest = Event.latest(Definitions)
export { Durable }
