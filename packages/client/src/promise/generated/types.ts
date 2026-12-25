export type JsonValue = null | boolean | number | string | Array<JsonValue> | { [key: string]: JsonValue }

export type ServerInfo = {
  version: string
  pid: number
  hostname?: string | undefined
  urls: Array<string>
  paths: { tmp: string }
  capabilities?: { persistentPty?: boolean | undefined } | undefined
}

export type PairingCode = { code: string; expires_in: number }

export type PairingSession = { token: string }

export type AbsolutePath = string

export type ProjectID = string

export type AgentID = string

export type ProviderID = string

export type ProviderCompaction = { type: "summary" } | { type: "native" }

export type ProviderCacheTTL = `${number}${"ms" | "s" | "m" | "h" | "d"}`

export type ProviderCacheWarming = boolean | { interval?: "auto" | (string & {}); duration?: string }

export type ProviderTransport = "http" | "websocket"

export type ProviderEncoding = "zstd" | "gzip" | "none"

export type ProviderTls = { cert: string; key: string; passphrase?: string }

export type AgentColor = string

export type PermissionEffect = "allow" | "deny" | "ask"

export type PluginID = string

export type PluginSource =
  | { type: "builtin" }
  | { type: "package"; target: string; version?: string; outdated?: true; updating?: true }
  | { type: "local"; path: string; project?: true }
  | { type: "sdk" }

export type PluginFeatures = { server?: true; tui?: true; rpc?: true; gui?: true }

export type PluginState = { status: "active" } | { status: "failed"; error: string; ref?: string }

export type PluginGuiFile = { path: string; content: string }

export type SessionID = string

export type SessionMessageID = string

export type MoneyUSD = number

export type TokenUsageInfo = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

export type RelativePath = string

export type SessionMetadata = { [x: string]: JsonValue }

export type SnapshotID = string

export type FileDiffInfo = {
  file: string
  patch: string
  additions: number
  deletions: number
  status: "added" | "deleted" | "modified"
  more?: true
}

export type SessionsCursor = string

export type SessionActive = { type: "running" }

export type PromptBase64 = string

export type PromptFileSource = { type: "inline" } | { type: "uri"; uri: string }

export type PromptMention = { start: number; end: number; text: string }

export type SkillID = string

export type SkillName = string

export type SessionInboxDelivery = "steer" | "queue"

export type SessionInboxSyntheticPayload = { text: string; description?: string; metadata?: { [x: string]: JsonValue } }

export type SessionInboxCompactionPayload = {}

export type ShellID = string

export type CredentialID = string

export type SessionMessageNative = { [x: string]: JsonValue }

export type SessionMessageToolStateStreaming = { status: "streaming"; input: string }

export type SessionMessageToolStateRunning = {
  status: "running"
  input: { [x: string]: JsonValue }
  metadata: { [x: string]: JsonValue }
  data?: JsonValue
}

export type ToolTextContent = { type: "text"; text: string }

export type ToolFileContent = { type: "file"; uri: string; mime: string; name?: string | null }

export type SessionStructuredError = {
  type: string
  message: string
  status?: number
  response?: { body: string }
  retryAfterMs?: number
}

export type SessionInterruptResponse = { interrupted: boolean }

export type FormID = string

export type FormMetadata = { [x: string]: JsonValue }

export type FormWhen = {
  key: string
  op: "eq" | "neq"
  value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
}

export type FormOption = { value: string; label: string; description?: string }

export type FormExternalField = { key: string; type: "external"; url: string; title?: string; description?: string }

export type FormValue = string | number | "Infinity" | "-Infinity" | "NaN" | boolean | Array<string>

export type SessionStatsToolTotals = { calls: number; succeeded: number; failed: number; unfinished: number }

export type SessionStatsToolUsage = {
  name: string
  calls: number
  succeeded: number
  failed: number
  unfinished: number
  durationP50?: number
}

export type SessionStatsActivity = { date: string; steps: number }

export type SessionContextUsageCacheTokens = { input: number; cacheRead: number; cacheWrite: number }

export type SessionContextUsageMediaDim = { width: number; height: number; mime: string }

export type SessionContextUsagePromptSource = "live" | "estimated"

export type SessionContextUsagePromptPart = {
  label: string
  source: string
  chars: number
  tokens: number
  text?: string
}

export type SessionContextUsageBucketID =
  | "codemode"
  | "files"
  | "shell"
  | "agents"
  | "media"
  | "compaction"
  | "notices"
  | "skills"
  | "agents_global"
  | "agents_local"
  | "mcp"
  | "cm_catalog"
  | "baseline"
  | "reasoning"
  | "chat"

export type SessionContextUsageItemRefKind = "system" | "tools" | "instruction" | "message" | "part" | "compaction"

export type SessionContextUsageRawSlot = "system" | "tools" | "messages"

export type SessionContextUsageRawRole = "system" | "tools" | "user" | "assistant" | "tool"

export type SessionAssetSource = "user" | "tool" | "generated" | "reply" | "written"

export type SessionAssetType = "image" | "video" | "audio" | "document"

export type BlobID = string

export type BlobSize = { width: number; height: number }

export type SessionAssetTime = { created: number; updated: number }

export type SessionAssetListCursor = string

export type SessionAssetCounts = { image: number; video: number; audio: number; document: number }

export type InstructionEntryKey = string

export type EventID = string

export type EventSeq = number

export type WorkspaceID = string

export type InstructionKey = string

export type InstructionHash = string

export type SessionInboxSyntheticPayload1 = { text: string; description?: string; metadata?: { [x: string]: any } }

export type SessionMessageNative1 = { [x: string]: any }

export type ToolFileContent1 = { type: "file"; uri: string; mime: string; name?: string | undefined }

export type SessionMessageToolStateRunning1 = {
  status: "running"
  input: { [x: string]: any }
  metadata: { [x: string]: JsonValue }
  data?: JsonValue
}

export type ModelType =
  | "chat"
  | "decision"
  | "image"
  | "video"
  | "realtime"
  | "embedding"
  | "transcription"
  | "speech"
  | (string & {})

export type ModelReasoningField = "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})

export type ModelMaxTokensField = "max_completion_tokens" | "max_tokens"

export type ModelCacheFormat = "anthropic" | "alibaba"

export type ModelMediaInput = "assets" | "state" | "root"

export type ModelRealtimeAuth = "ephemeral" | "none" | "direct"

export type ToolFreeformFormat = "text" | "regex" | "lark"

export type ModelSpeed = { base: string; id: string; faster: boolean }

export type ModelPromotion = { factor: number; until: string }

export type MoneyUSDPerMillionTokens = number

export type GenerateTextResponse = { data: { text: string } }

export type GenerateUsage = { input?: number; output?: number }

export type GenerateNative = { [x: string]: JsonValue }

export type GenerateTranscriptionTiming = { text: string; startSeconds: number; endSeconds: number }

export type GenerateVideoID = string

export type BlobMetadata = { [x: string]: JsonValue }

export type GenerateVideoErrorReason = "failed" | "cancelled" | "expired" | "unknown"

export type GeneratePredicateAnswer = { type: "predicate"; name: string; probability: number }

export type GenerateChoiceValue = string | boolean

export type GenerateScoreAnswer = {
  type: "score"
  name: string
  score: number
  probabilities: Array<{ value: number; label: string; probability: number }>
  confidence: number
}

export type GenerateErrorAnswer = { type: "error"; name: string; reason: string; message?: string }

export type VoiceTransportType = "webrtc" | "websocket"

export type VoiceWebRTCTransport = { type: "webrtc"; sdp: string }

export type VoiceWebSocketTransport = { type: "websocket"; url: string; token: string; expiresAt: number }

export type VoiceTranscribeResponse = { data: { text: string; missing: boolean } }

export type IntegrationID = string

export type IntegrationMethodID = string

export type IntegrationEnvMethod = { type: "env"; names: Array<string> }

export type ConnectionStatus = { status: "needs_auth"; message: string; url?: string }

export type IntegrationAttemptID = string

export type IntegrationAttemptStatus =
  | { status: "pending"; time: { created: number; expires: number } }
  | { status: "complete"; time: { created: number; expires: number } }
  | { status: "failed"; message: string; time: { created: number; expires: number } }
  | { status: "expired"; time: { created: number; expires: number } }

export type IntegrationCommandAttemptStatus =
  | {
      status: "pending"
      message?: string
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }
  | {
      status: "complete"
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }
  | {
      status: "failed"
      message: string
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }
  | {
      status: "expired"
      time: { created: number | "Infinity" | "-Infinity" | "NaN"; expires: number | "Infinity" | "-Infinity" | "NaN" }
    }

export type McpStatusConnected = { status: "connected" }

export type McpStatusPending = { status: "pending" }

export type McpStatusDisabled = { status: "disabled" }

export type McpStatusFailed = { status: "failed"; error: string }

export type McpStatusNeedsAuth = { status: "needs_auth"; error: string }

export type McpResource = { server: string; name: string; uri: string; description?: string; mimeType?: string }

export type McpResourceTemplate = {
  server: string
  name: string
  uriTemplate: string
  description?: string
  mimeType?: string
}

export type McpResourceContentPart =
  | { type: "text"; uri: string; text: string; mimeType?: string; _meta?: { [x: string]: JsonValue } }
  | { type: "blob"; uri: string; blob: string; mimeType?: string; _meta?: { [x: string]: JsonValue } }

export type McpAppCallResult = {
  isError: boolean
  content: Array<{ [x: string]: JsonValue }>
  structuredContent?: JsonValue
  _meta?: { [x: string]: JsonValue }
}

export type PtyTicketConnectToken = { ticket: string; expires_in: number }

export type CredentialKey = { type: "key"; key: string; metadata?: { [x: string]: JsonValue } }

export type ProjectVcs = string

export type ProjectIcon = { url?: string; override?: string; color?: string }

export type ProjectCommands = { start?: string }

export type ProjectTime = { created: number; updated: number; active: number; archived?: number }

export type PermissionID = string

export type PermissionSource = { type: "tool"; messageID: string; id: string }

export type PermissionSavedID = string

export type CommandInfo = { name: string; description?: string }

export type RpcOutput = { output?: any }

export type PermissionReply = "once" | "always" | "reject"

export type PtyID = string

export type JobStatus = "running" | "completed" | "error" | "cancelled"

export type JobTime = { started: number; completed?: number }

export type JobProgress = {
  progress?: number
  total?: number
  message?: string
  phase?: string
  etaSeconds?: number
  previews?: Array<string>
}

export type FormMetadata1 = { [x: string]: any }

export type FormWhen1 = { key: string; op: "eq" | "neq"; value: string | number | boolean }

export type FormValue1 = string | number | boolean | Array<string>

export type SessionStatus =
  | { type: "idle" }
  | {
      type: "retry"
      attempt: number
      message: string
      action?: { reason: string; provider: string; title: string; message: string; label: string; link?: string }
      next: number
    }
  | { type: "busy" }

export type OrchestrationRunID = string

export type OrchestrationRoute = "fast" | "hierarchy" | "residual"

export type OrchestrationPick = { chosen: string; byOverlap: string; shortlist: Array<string>; reason: string }

export type OrchestrationTemplateRole = "worker" | "lead" | "verifier"

export type OrchestrationTier = "frontier" | "mid" | "cheap" | "inherit"

export type OrchestrationRecoveryStrategy = "retry" | "reframe" | "stop"

export type OrchestrationOutcome = "passed" | "failed" | "escalated"

export type OrchestrationEndReason = "completed" | "budget" | "interrupted" | "failed"

export type OrchestrationSignoffDecision = "approved" | "rejected"

export type OrchestrationBlackboardEntryID = string

export type OrchestrationBlackboardEntryKind = "fact" | "assumption" | "finding" | "artifact_ref" | "decision"

export type OrchestrationEpistemicStatus = "unverified" | "verified" | "disputed" | "superseded"

export type OrchestrationBlackboardRef = string

export type OrchestrationVerificationEvidenceID = string

export type OrchestrationArtifactRecordID = string

export type OrchestrationSha256Hex = string

export type OrchestrationArtifactRef = string

export type OrchestrationExecutiveDecisionID = string

export type OrchestrationExecutiveMode = "direct" | "specialized" | "orchestrated" | "quality_first"

export type OrchestrationRevision = number

export type HarnessIdentityPersonID = string

export type HarnessIdentityChainID = string

export type LearningJobKind = "run_outcome" | "user_correction" | "teach" | "consolidate"

export type LearningJobStatus = "queued" | "running" | "paused" | "cancelled" | "done" | "failed"

export type LearningProcedureStatus = "candidate" | "verified" | "quarantined" | "retired" | "superseded"

export type RuntimeOperationClass =
  | "interactive"
  | "foreground"
  | "verification"
  | "evolution"
  | "candidate_build"
  | "indexing"
  | "learning"
  | "consolidation"
  | "backup"

export type RuntimeOperationStatus = "queued" | "running" | "done" | "failed" | "cancelled" | "interrupted"

export type RuntimeProgress = { done?: number; total?: number; detail?: string }

export type EvolutionMissionStatus =
  | "draft"
  | "authorized"
  | "snapshotting"
  | "preparing"
  | "candidate_ready"
  | "developing"
  | "paused"
  | "blocked"
  | "awaiting_approval"
  | "promoting"
  | "promoted"
  | "cancelled"
  | "quarantined"
  | "failed"

export type EvolutionStepName =
  | "inspect"
  | "discover_patterns"
  | "identify_contracts"
  | "baseline"
  | "failing_tests"
  | "select_specialists"
  | "strategy"
  | "modify_source"
  | "build"
  | "focused_tests"
  | "diagnose"
  | "change_strategy"
  | "integration_checks"
  | "launch_candidate"
  | "live_acceptance"
  | "independent_review"
  | "repair_findings"
  | "reverify"
  | "release_evidence"
  | "await_approval"

export type EvolutionStepStatus = "pending" | "running" | "passed" | "failed" | "skipped" | "invalidated" | "blocked"

export type SpaceName = string

export type SpaceKey = string

export type SpaceValue = string

export type SpaceRevision = number

export type PersistentPtyHandoff = { directory: string; instanceID: string; ticket: string; expiresAt: number }

export type BlobListCursor = string

export type AutomationID = string

export type AutomationTriggerAt = { type: "at"; at: string; tz?: string }

export type AutomationDuration = string

export type AutomationTriggerCron = { type: "cron"; cron: string; tz?: string }

export type AutomationTriggerEvent = { type: "event"; server: string; event: string; args?: { [x: string]: JsonValue } }

export type AutomationActionCode = { type: "code"; code: string; args?: JsonValue }

export type AutomationActionShell = { type: "shell"; command: string }

export type AutomationStatus = "active" | "paused" | "done"

export type AutomationOutcome = "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"

export type ArtifactCapability =
  | "static"
  | "spa"
  | "server-code"
  | "sqlite"
  | "kv"
  | "blob"
  | "cron"
  | "durable-objects"

export type ArtifactVisibility = "local" | "private" | "public"

export type ArtifactID = string

export type ArtifactTime = { created: number; updated: number }

export type MachineTransport =
  | { type: "websocket" }
  | { type: "iroh"; route?: { path: "direct" | "relayed"; rtt: number } }

export type MachineRefusal = { type: "protocol-mismatch"; worker: number; server: number } | { type: "protocol-error" }

export type MachineReach = { type: "url"; url: string }

export type MachineVersion = string

export type MachineUpdateState = "downloading" | "draining" | "restarting" | "up-to-date"

export type MachineFileTicket = { url: string; expires?: number | undefined }

export type MachineFileEntry = { path: string; type: "file" | "directory" }

export type PushSettings = { paused: boolean; until?: number }

export type PushDeviceID = string

export type PushPlatform = "android" | "ios"

export type PushLevel = "all" | "attention" | "none"

export type PushRegistered = { publicKey: string }

export type SpaceCursor = string

export type SpaceEpoch = string

export type ReferenceGitSource = { type: "git"; repository: string; branch?: string }

export type VcsBranch = { current?: string; default?: string }

export type VcsBase = { name: string; ref: string; source: "reflog" | "default" }

export type VcsFileStatus = {
  file: string
  additions: number
  deletions: number
  status: "added" | "deleted" | "modified"
}

export type VcsBranchList = Array<string>

export type Admission = { hash: string; mcp: Array<string>; skill: Array<string>; plugin: Array<string> }

export type AdmissionProjectPlugins = { ask: boolean; waiting: Array<{ target: string; digest: string }> }

export type ServerTokenScope = "full" | "read-only" | "trigger"

export type ChangeEntry = {
  id: string
  sessionID: string
  callID: string
  tool: string
  directory: string
  paths: Array<string>
  timeCreated: number
}

export type ChangeUndone = { restored: Array<string>; skipped: Array<string> }

export type VersionsEntry = {
  id: string
  parent: string | null
  kind: "code" | "skill" | "mcp" | "plugin" | "config" | "flag" | "rollback"
  what: string
  why: string
  madeBy: string
  snapshot: string | null
  scoreBefore: number | null
  scoreAfter: number | null
  status: "trial" | "kept" | "rolled_back" | "quarantined"
  timeCreated: number
}

export type VersionsStatus = {
  running?: string | undefined
  knownGood?: string | undefined
  safeBoot?: { at: number; version: string; exit: number; crash: string } | undefined
}

export type VersionsPreview = {
  id: string
  ok: boolean
  commit?: string | undefined
  files?: number | undefined
  config: Array<string>
  problems: Array<string>
}

export type VersionsRollback = {
  id: string
  ok: boolean
  commit?: string | undefined
  restored?: number | undefined
  recorded?: string | undefined
  problems: Array<string>
}

export type PacksEntry = {
  name: string
  description: string
  skills: Array<{ name: string; standing: "active" | "library" | "draft" | "disabled" | "missing" }>
  mcp: Array<string>
  ready: boolean
  version?: string | undefined
  workloads?: Array<string> | undefined
  requires?: Array<string> | undefined
}

export type PacksApplied = {
  name: string
  activated: Array<string>
  alreadyActive: Array<string>
  held: Array<string>
  missing: Array<string>
}

export type SkillPoolEntry = {
  name: string
  hash: string
  source: string
  state: "active" | "library" | "disabled" | "draft"
  chosen: boolean
  importedAt: number
  loads: number
  passed: number
  judged: number
  conflicts: Array<string>
}

export type MemoryEntry = { scope: string; key: string; value: string; source: string; timeUpdated: number }

export type RuntimeHold = "interactive" | "load" | "capacity" | "halted"

export type RuntimeViewState = {
  selectedTab?: string
  panel?: { plugin: string; name: string; presentation?: "panel" | "fullscreen" }
  sidebar?: boolean
  scroll?: number
  inspector?: string
  contextFile?: string
  search?: string
  selected?: { kind: string; id: string }
  layout?: string
  focus?: "session" | "right"
  expanded?: Array<string>
}

export type SetupBundle = {
  version: 1
  exportedAt: string
  credentialsIncluded: false
  config: { [x: string]: any }
  skills: Array<{ name: string; sourceUrl?: string | undefined; sha256: string }>
  recipes: Array<{ name: string; markdown: string }>
  memoryNotes: Array<{ key: string; scope: string; content: string }>
}

export type FindCandidate = {
  kind: "skill" | "mcp" | "plugin" | "theme" | "agent" | "command" | "library"
  name: string
  description: string
  source: "mcp-registry" | "github" | "npm" | "skills-sh" | "smithery" | "claude-marketplace" | "awesome-list" | "local"
  sourceUrl: string
  version?: string | undefined
  stars?: number | undefined
  license?: string | undefined
  lastPush?: string | undefined
  archived: boolean
  installSpec: string
  mcp?:
    | {
        package?: { type: string; identifier: string; version?: string | undefined } | undefined
        remote?: { type: string; url: string } | undefined
        environment: Array<string>
      }
    | undefined
  mcpPlan?:
    | {
        name: string
        config: { type: "local" | "remote"; command?: Array<string> | undefined; url?: string | undefined }
        environment: Array<string>
      }
    | undefined
}

export type FindOutcome = {
  source: string
  ok: boolean
  error?: string | undefined
  rateLimited?: boolean | undefined
  fromCache: boolean
  stale: boolean
}

export type FindFinding = { severity: "block" | "warn"; kind: string; detail: string }

export type FindPlaced = { id: string; kind: "skill" | "mcp" | "plugin"; name: string; path: string }

export type FindTryOutcome = { ok: boolean; tools: Array<string>; detail: string }

export type FindInstalled = {
  kind: "skill" | "mcp" | "plugin"
  name: string
  path: string
  at: number
  by: string
  sourceUrl?: string | undefined
}

export type FindUpdateReport = {
  kind: "skill" | "mcp" | "plugin"
  name: string
  status: "current" | "newer" | "unknown"
  detail: string
}

export type WebSearchID = string

export type WebSearchResult = { url: string; title?: string; content?: string; time: { published?: number } }

export type UsageLimitsMeter = { percent: number; limited: boolean; resetsAt: number }

export type OrchestrationRecordRoute = "fast" | "hierarchy" | "residual" | "direct"

export type OrchestrationRecordOutcome = "passed" | "failed" | "escalated" | "finished" | "stopped"

export type OrchestrationFailureRecordID = string

export type OrchestrationTaskID = string

export type OrchestrationFailureKind =
  | "env_missing"
  | "tool_error"
  | "skill_clash"
  | "model_limit"
  | "verification_fail"
  | "permission_denied"
  | "timeout"
  | "process_restart"
  | "unknown"
  | "provider_outage"
  | "rate_limit"
  | "auth_failure"
  | "credential_expired"
  | "context_exhausted"
  | "invalid_model_response"
  | "build_failed"
  | "test_failed"
  | "invalid_dependency"
  | "incompatible_version"
  | "artifact_corrupt"
  | "stale_input"
  | "invalid_dependency_graph"
  | "ownership_conflict"
  | "resource_exhausted"
  | "deadlock"
  | "interrupted"
  | "unknown_external_outcome"
  | "harness_defect"

export type OrchestrationFailureClass =
  | "env_missing"
  | "tool_error"
  | "skill_clash"
  | "model_limit"
  | "verification_fail"
  | "permission_denied"

export type OrchestrationRecoveryAction =
  | "retry"
  | "replan"
  | "switch_model"
  | "switch_skill"
  | "escalate_mode"
  | "rollback"
  | "reconcile"
  | "resume"
  | "backoff"
  | "provision"
  | "park"

export type OrchestrationUnitInterval = number

export type OrchestrationRecoveryTimelineEntry = {
  at: number
  type: "node_started" | "node_ended" | "attempt_failed" | "recovery_ended" | "operation"
  nodeID?: string
  summary: string
  ref?: string
}

export type OrchestrationKind =
  | "root"
  | "major-group-lead"
  | "minor-group-lead"
  | "broad-occupation-lead"
  | "occupation-agent"
  | "general-activity"
  | "intermediate-activity"
  | "detailed-activity"
  | "engine-role"
  | "extension-lead"
  | "extension-agent"
  | "verifier"

export type OrchestrationLevel =
  | "L0"
  | "L1"
  | "L2"
  | "L3"
  | "L4"
  | "A1"
  | "A2"
  | "A3"
  | "E1"
  | "E2"
  | "E3"
  | "E4"
  | "X1"
  | "X"
  | "LN"

export type OrchestrationTemplate = "root" | "lead" | "worker" | "verifier" | "engine"

export type OrchestrationBlobRef = string

export type OrchestrationProvenanceSource =
  | "user"
  | "executive"
  | "kernel"
  | "specialist"
  | "verifier"
  | "tool"
  | "mcp"
  | "system"

export type OrchestrationArtifactKind =
  | "code"
  | "pdf"
  | "xlsx"
  | "pptx"
  | "docx"
  | "csv"
  | "image"
  | "video"
  | "cad"
  | "report"
  | "data"
  | "other"

export type OrchestrationArtifactDependencyRelation = "derived_from" | "references" | "validates" | "supersedes"

export type OrchestrationArtifactLifecycle = "generated" | "tested" | "verified" | "invalidated"

export type OrchestrationArtifactStatusDetail =
  | "generated"
  | "tested"
  | "verified"
  | "outdated"
  | "invalid"
  | "unavailable"

export type OrchestrationRegistryDiagnostics = {
  healthy: boolean
  missingFiles?: number
  blackboardEntries: number
  artifacts: number
  checksumFailures: number
  brokenReferences: number
  staleArtifacts: number
  contradictions: number
  error?: string
}

export type OrchestrationCapabilityView = {
  id: string
  kind: string
  title: string
  mode: string
  status: string
  detail: string
  usable: boolean
  reason?: string
  provision?: string
}

export type OrchestrationComplexity = "trivial" | "low" | "medium" | "high" | "critical"

export type OrchestrationAssumptionStatus = "unverified" | "confirmed" | "falsified"

export type OrchestrationContractPreview = {
  goal: string
  assumptions: Array<string>
  checks: Array<string>
  deliverables?: Array<string>
}

export type OrchestrationContract = {
  version: number
  nodeID: string
  mission: string
  goal: string
  acceptance: Array<string>
  writeScope: Array<string>
  forbidden: Array<string>
  amendments: Array<string>
  checks?: Array<string>
  request?: string
}

export type OrchestrationExtensibleMetadata = { [x: string]: JsonValue }

export type OrchestrationOperationID = string

export type OrchestrationKeelAllocationTopology = "single" | "composed" | "sequential" | "isolated"

export type OrchestrationIsolationSandbox = "none" | "worktree" | "bwrap" | "container" | "e2b"

export type OrchestrationPermissionScope = {
  readScopes: Array<string>
  writeScopes: Array<string>
  allowedTools?: Array<string>
  allowedSkills?: Array<string>
  network?: "none" | "restricted" | "full"
  secretScopes?: Array<string>
}

export type OrchestrationVerifierKind =
  | "deterministic"
  | "rubric"
  | "citation"
  | "formula"
  | "render"
  | "cad"
  | "computer_use"
  | "cross_artifact"

export type OrchestrationModelAllocationView = {
  role: string
  modelID: string
  providerID?: string
  tier?: string
  fallbackReason?: string
}

export type OrchestrationVerificationVerdict = "pass" | "fail" | "inconclusive" | "error"

export type OrchestrationVerificationFindingSeverity = "info" | "warning" | "error" | "critical"

export type OrchestrationContextLayer =
  | "L0_protected"
  | "L1_mission"
  | "L2_skills"
  | "L3_knowledge"
  | "L4_working"
  | "L5_external"

export type OrchestrationMemoryCategory =
  | "user"
  | "project"
  | "semantic"
  | "episodic"
  | "procedural"
  | "failure"
  | "working"
  | "mission"
  | "skill"
  | "shared"
  | "temporal"
  | "artifact"

export type OrchestrationMemoryConflictEntry = {
  handle: string
  scope: string
  value: string
  observedAt: number
  verified: boolean
}

export type OrchestrationContextReductionStage =
  | "dedup"
  | "obsolete_prune"
  | "observation_mask"
  | "optional_evict"
  | "selective_compress"
  | "reconstruct"
  | "budget_expand"

export type OrchestrationContextTransferKind =
  | "model_to_model"
  | "agent_to_agent"
  | "skill_to_skill"
  | "session_to_session"
  | "compaction"
  | "failure_recovery"
  | "plan_to_impl"
  | "impl_to_verify"
  | "research_to_artifact"
  | "contract_revision"

export type OrchestrationTaskState =
  | "queued"
  | "allocated"
  | "executing"
  | "verifying"
  | "verified_completion"
  | "recovery_replanning"
  | "cancelled"

export type KnowledgeSourceKind = "directory" | "records"

export type KnowledgeDocumentStatus = "indexed" | "failed" | "skipped" | "deleted" | "forgotten"

export type KnowledgeFailureKind =
  | "malformed"
  | "unsupported"
  | "unavailable"
  | "permission"
  | "symlink"
  | "too_large"
  | "unreadable"

export type KnowledgeProvenance = "file" | "artifact" | "lesson" | "failure" | "decision"

export type KnowledgeLocator = {
  full?: boolean
  lines?: string
  section?: string
  fields?: Array<string>
  rows?: string
  sheet?: string
  range?: string
  slides?: string
  pages?: string
}

export type KnowledgeContradiction = { label: string; handles: Array<string> }

export type KnowledgeForgetResult = { removed: number }

export type LearningYield = "paused" | "foreground" | "load"

export type LearningExperienceKind =
  | "implementation_pattern"
  | "task_strategy"
  | "tool_usage"
  | "environment_fix"
  | "user_correction"
  | "preference"
  | "decision"
  | "recovery_strategy"
  | "failed_approach"
  | "verification_technique"
  | "procedure"
  | "dependency_compat"
  | "research_technique"
  | "agent_allocation"
  | "skill_performance"

export type LearningTrust = "untrusted" | "observed" | "verified" | "confirmed"

export type LearningTier =
  | "user_request"
  | "project_requirement"
  | "security_policy"
  | "verified_fact"
  | "historical_preference"
  | "procedural"
  | "candidate"
  | "unverified"

export type LearningOrigin = "execution" | "user" | "model" | "external"

export type LearningApplicability = {
  paths?: Array<string>
  tools?: Array<string>
  skill?: string
  model?: string
  failureKind?: string
}

export type LearningPolarity = "do" | "avoid"

export type LearningProcedureApplicability = {
  paths?: Array<string>
  tools?: Array<string>
  skill?: string
  model?: string
  failureKind?: string
  excludedWorkloads?: Array<string>
}

export type LearningEvaluationKind = "reuse" | "person" | "regression" | "correction" | "transition"

export type EvolutionRequestKind =
  | "bug_fix"
  | "feature"
  | "command_improvement"
  | "keel_upgrade"
  | "model_provider"
  | "orchestration_accuracy"
  | "dependency_upgrade"
  | "integration_repair"
  | "frontend_responsiveness"
  | "terminal_screen"
  | "memory_context"
  | "database_backend"
  | "verification_recovery"
  | "other"

export type EvolutionPins = {
  commit: string
  branch?: string
  executable: string
  executableHash: string
  harnessVersion: string
  keelHash?: string
  schemaVersion: string
  protocolVersion: string
  subsystems: { [x: string]: string }
}

export type EvolutionSnapshotSummary = {
  id: string
  folder: string
  commit: string
  dirtyFiles: number
  untrackedFiles: number
  restorable: boolean
  problems: Array<string>
  timeCreated: number
}

export type EvolutionCandidatePaths = {
  root: string
  source: string
  build: string
  bin: string
  runtime: string
  config: string
  flags: string
  database: string
  fixtures: string
  logs: string
  cache: string
  tmp: string
  ipc: string
  browser: string
  home: string
  gitDir?: string
}

export type EvolutionRuntime = {
  ptyID: string
  sessionID: string
  startedAt: number
  credentials: Array<string>
  exitCode?: number | "Infinity" | "-Infinity" | "NaN"
  endedAt?: number
  stopped?: boolean
}

export type EvolutionCommandEvidence = {
  command: string
  cwd: string
  exit: number | "Infinity" | "-Infinity" | "NaN"
  durationMs: number
  output: string
  commit?: string
}

export type EvolutionChangedFile = { status: string; file: string }

export type EvolutionSyncPreview = {
  branch: string
  source: string
  current: string
  proposed: string
  upToDate: boolean
  ahead: number
  behind: number
  modified: Array<string>
  untracked: Array<string>
  conflicting: Array<string>
  incoming: Array<string>
  effects: { [x: string]: string }
}

export type EvolutionCheckpoint = {
  id: string
  label: string
  head: string
  modified: Array<string>
  untracked: Array<string>
  timeCreated: number
}

export type EvolutionDiagnostic = { check: string; ok: boolean; detail: string; remedy?: string }

export type EvolutionVerificationCategory =
  | "typecheck"
  | "tests"
  | "regression"
  | "build"
  | "dependencies"
  | "terminal"
  | "connectivity"
  | "acceptance"
  | "adversarial"
  | "security"
  | "protected_roots"
  | "sandbox"
  | "migration"
  | "sessions"
  | "protocol"
  | "performance"
  | "review"
  | "test_integrity"
  | "mutation"
  | "supply_chain"

export type EvolutionReleasePreview = {
  missionID: string
  candidateCommit: string
  candidateTree: string
  targetBranch: string
  expectedBase: string
  migrationPlan: Array<string>
  changedFiles: Array<string>
  refusals: Array<string>
}

export type EvolutionReleaseStatus =
  | "approved"
  | "merging"
  | "building"
  | "verifying"
  | "reconciling"
  | "waiting_safe_point"
  | "activating"
  | "pending_restart"
  | "activated"
  | "healthy"
  | "blocked"
  | "invalidated"
  | "failed"
  | "restoring"
  | "restored"

export type EvolutionReleaseApproval = {
  candidateCommit: string
  candidateTree: string
  targetBranch: string
  expectedBase: string
  buildHash: string
  migrationPlan: Array<string>
  operation: "merge_and_activate" | "rollback"
  configChoice?: { restore: boolean; current: { [x: string]: string } }
  digest: string
  approvedAt: number
}

export type EvolutionReleaseStep = { step: string; at: number; detail: string }

export type EvolutionMigrationCompatibility = {
  id: string
  kind: "expand" | "contract" | "imperative" | "unknown"
  reason: string
}

export type ControlHaltState = { halted: boolean; since?: number | "Infinity" | "-Infinity" | "NaN"; reason?: string }

export type ControlStopScope = "session" | "global"

export type ControlStopOutcome =
  | "stopped"
  | "paused"
  | "revoked"
  | "cancelled"
  | "uninterruptible"
  | "uncertain"
  | "failed"

export type ControlBackupKind = "manual" | "nightly" | "pre_restore"

export type ControlBackupStatus = "running" | "complete" | "failed" | "cancelled" | "corrupt"

export type ControlRehearsal = { ok: boolean; at: number | "Infinity" | "-Infinity" | "NaN"; details: Array<string> }

export type ControlRestorePlan = {
  id: string
  at: number | "Infinity" | "-Infinity" | "NaN"
  parts: Array<string>
  tombstoned: Array<string>
  pending: boolean
  safetyBackup?: string
}

export type ControlExportInfo = {
  id: string
  path: string
  at: number
  projects: Array<string>
  parts: Array<string>
  rows: number
  files: number
}

export type ControlImportConflict = { table: string; key: string; kind: "same" | "different" }

export type ControlImportResult = { inserted: number; replaced: number; skipped: number; files: number }

export type ControlForgetTable = { table: string; rows: number }

export type ControlTombstone = { projectID: string; at: number; rows: number }

export type ControlDeferredStatus = "waiting" | "ready" | "confirmed" | "dropped"

export type ControlAuditEntry = { sequence: number; at: number; action: string; detail: string; hash: string }

export type ControlAuditCheck = {
  ok: boolean
  entries: number | "Infinity" | "-Infinity" | "NaN"
  brokenAt?: number | "Infinity" | "-Infinity" | "NaN"
  problem?: string
}

export type ControlHealthItem = {
  area: string
  status: "ok" | "warning" | "problem"
  summary: string
  details: Array<string>
}

export type ControlProtectedRoot = { category: string; label: string; path: string; enforce: string }

export type ControlDenial = {
  time: string
  category: string
  operation: string
  path: string
  reason: string
  tool?: string
  sessionID?: string
}

export type ControlActiveGrant = { mission: string; authorizations: number; grants: number; expiresAt: number }

export type ControlDiagnostics = { path: string; at: number; files: Array<string> }

export type ContextFilesScopeKind = "session" | "agent"

export type ContextFilesFileName =
  | "mission.md"
  | "requirements.md"
  | "plan.json"
  | "progress.md"
  | "decisions.md"
  | "assumptions.md"
  | "research.md"
  | "patterns.md"
  | "findings.md"
  | "failures.md"
  | "handoff.md"
  | "verification.json"
  | "artifacts.json"
  | "checkpoint.json"

export type ContextFilesInspectorItem = {
  handle: string
  kind: string
  title: string
  reason?: string
  tokens?: number | "Infinity" | "-Infinity" | "NaN"
}

export type ContextFilesValidity =
  | "current"
  | "verified"
  | "unverified"
  | "disputed"
  | "superseded"
  | "expired"
  | "invalidated"

export type ContextFilesRequirement = {
  id: string
  text: string
  source: "user" | "executive"
  revision: number | "Infinity" | "-Infinity" | "NaN"
}

export type ContextFilesPin = {
  handle: string
  sessionID: string
  note?: string
  actor: string
  time: number | "Infinity" | "-Infinity" | "NaN"
}

export type IntelligenceConfidence = "confirmed" | "likely" | "possible"

export type IntelligenceEvidence = { file: string; detail: string }

export type IntelligenceSubProject = {
  path: string
  name?: string
  manifest: string
  roles: Array<string>
  dependsOn: Array<string>
}

export type IntelligenceWorkload = {
  id: string
  score: number | "Infinity" | "-Infinity" | "NaN"
  evidence: Array<string>
}

export type IntelligenceRequirement = { tool: string; version?: string; evidence: string }

export type IntelligenceDrift = { added: Array<string>; removed: Array<string>; changedManifests: Array<string> }

export type IntelligenceAppProvider = {
  app: string
  title: string
  provider: string
  method: string
  trust: string
  category?: string
  description?: string
}

export type IntelligenceAppAccount = {
  id: string
  app: string
  provider: string
  status: "initiated" | "authorized" | "active" | "expired" | "failed" | "revoked"
  label?: string
  identity?: string
  workspace?: string
  verifiedAt?: number | "Infinity" | "-Infinity" | "NaN"
  error?: string
}

export type IntelligenceAppRuntimeStatus = {
  installed: boolean
  running: boolean
  origin: string
  port: number | "Infinity" | "-Infinity" | "NaN"
  version?: string
  dataDir: string
  installDir: string
  systemdUnit?: string
  error?: string
}

export type IntelligenceGithubOverview = {
  auth: { ok: boolean; login?: string; error?: string }
  repo?: { name: string; url: string; defaultBranch?: string; private: boolean }
  issues: Array<{
    number: number | "Infinity" | "-Infinity" | "NaN"
    title: string
    url: string
    labels: Array<string>
    updatedAt?: string
  }>
  pulls: Array<{
    number: number | "Infinity" | "-Infinity" | "NaN"
    title: string
    url: string
    branch: string
    draft: boolean
    author?: string
    verdict: string
    failing: Array<string>
  }>
  runs: Array<{
    id: number | "Infinity" | "-Infinity" | "NaN"
    name: string
    status: string
    conclusion?: string
    branch?: string
    url: string
  }>
  errors: Array<string>
}

export type IntelligenceGithubLoginResult = {
  ok: boolean
  status: "authorized" | "pending" | "failed"
  login?: string
  userCode?: string
  verificationUri?: string
  deviceCode?: string
  interval?: number | "Infinity" | "-Infinity" | "NaN"
  expiresIn?: number | "Infinity" | "-Infinity" | "NaN"
  message: string
}

export type IntelligenceActionResult = { ok: boolean; message: string }

export type IntelligenceWebBinding = {
  origin: string
  access: "read" | "interact"
  workspace?: string
  profile: string
  createdAt: number | "Infinity" | "-Infinity" | "NaN"
}

export type IntelligenceSetupPlan = {
  machine: {
    platform: string
    arch: string
    tools: Array<{ id: string; found: boolean; version?: string; path?: string }>
    servers: Array<{
      id: string
      name: string
      baseURL: string
      up: boolean
      models: Array<string>
      latencyMs?: number | "Infinity" | "-Infinity" | "NaN"
    }>
    keys: Array<string>
  }
  proposals: Array<{ id: string; title: string; reason: string; patch?: { [x: string]: JsonValue }; command?: string }>
}

export type IntelligenceModePreference = "auto" | "direct" | "specialized" | "orchestrated" | "quality_first"

export type IntelligencePackAssessment = {
  name: string
  version?: string
  ready: boolean
  detected?: { workload: string; reason: string }
  requires: Array<{ id: string; usable: boolean; reason?: string }>
}

export type GatewayTask = { running: boolean; step: string; error?: string }

export type GatewayAccount = {
  id: string
  provider: string
  name: string
  method: string
  active: boolean
  status: string
  problem?: string
  plan?: string
  checkedAt?: string
}

export type GatewayConnectable = {
  id: string
  name: string
  method: "signin" | "key" | "session" | "server"
  free: boolean
  website?: string
  importable: boolean
}

export type GatewayUsageRow = {
  name: string
  requests: number
  tokens: number
  cost: number
  latencyMs?: number
  successPct?: number
}

export type GatewayQuota = { account: string; window: string; remainingPct: number; resetAt?: string }

export type GatewayResult = { ok: boolean; message: string }

export type GatewaySignIn = {
  ok: boolean
  message: string
  attempt?: string
  url?: string
  code?: string
  mode?: "wait" | "paste"
}

export type GatewaySignInState = { status: "pending" | "complete" | "failed"; message: string }

export type HarnessSnapshotStatus = "idle" | "busy" | "retry" | "error"

export type HarnessSnapshotPart = {
  id: string
  text?: string
  status: "open" | "satisfied" | "waived"
  evidence?: string
}

export type HarnessSnapshotChoice = { id: string; label: string }

export type ConfigModelShort = string

export type McpProtocol = "legacy" | "auto" | "2026-07-28"

export type ConfigCompactionPercent = string

export type ConfigWorktree = { directory: string }

export type ConfigProviderDiscoveryFormat = "openai" | "openrouter" | "litellm"

export type ConfigModelReasoning =
  | { supported: false }
  | { supported: true; toggle?: boolean; effort?: Array<string>; budget?: { min?: number; max?: number } }

export type ConfigIdentityToken = "access" | "id"

export type ConfigShellOption = { path: string; name: string; acceptable: boolean }

export type LocationPublicRef = { directory: AbsolutePath }

export type FileSystemWrite = { path: AbsolutePath }

export type ReferenceLocalSource = { type: "local"; path: AbsolutePath }

export type WorktreeDirectory = { directory: AbsolutePath; strategy?: string }

export type WorktreeInfo = { directory: AbsolutePath }

export type LocationPublicInfo = {
  directory: AbsolutePath
  project: { id: ProjectID; directory: AbsolutePath; canonical: AbsolutePath }
}

export type ModelRef = { id: string; providerID: ProviderID; variant?: string }

export type ProviderCache = { ttl?: ProviderCacheTTL; warming?: ProviderCacheWarming }

export type ModelVariantSettings = { compaction?: ProviderCompaction; encoding?: ProviderEncoding } & {
  [x: string]: any
}

export type ConfigModelVariantSettings = { compaction?: ProviderCompaction; encoding?: ProviderEncoding } & {
  [x: string]: JsonValue | null
}

export type PermissionRule = { action: string; resource: string; effect: PermissionEffect }

export type PluginInfo = { id?: PluginID; source: PluginSource; features: PluginFeatures; state: PluginState }

export type PluginGuiBundle = {
  directory: string
  manifest: string
  revision: string
  options: { [x: string]: JsonValue }
  files?: Array<PluginGuiFile>
  filesError?: string
}

export type AutomationTarget =
  | { session: SessionID; subagent?: never; model?: never }
  | { subagent: AgentID; session?: never; model?: string }

export type Block = {
  id: string
  sessionID: SessionID
  callID?: string | undefined
  tool?: string | undefined
  kind: "approval" | "credential" | "connection" | "unloaded" | "other"
  summary: string
  outcome?: "granted" | "denied" | "cancelled" | undefined
  created: number
  resolved?: number | undefined
}

export type ChainMember = {
  sessionID: SessionID
  parentID?: SessionID | undefined
  part: number
  title: string
  directory: string
}

export type OrchestrationWorkOrder = {
  key: string
  sessionID: SessionID
  nodeID: string
  title: string
  steps: Array<string>
  safety: Array<string>
  timeCreated: number
}

export type OrchestrationArtifactOwner = {
  nodeID: string
  sessionID?: SessionID
  agentRole?: string
  worktree?: string
}

export type SessionForkBoundary =
  | { type: "before"; messageID: SessionMessageID }
  | { type: "through"; messageID: SessionMessageID }

export type SessionMessageAgentSelected = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "agent-switched"
  agent: AgentID
  previous?: AgentID
}

export type SessionMessageSynthetic = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  text: string
  description?: string
  type: "synthetic"
}

export type SessionMessageSystem = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "system"
  text: string
  description?: string
}

export type SessionMessageCompactionRunning = {
  type: "compaction"
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  status: "running"
  reason: "auto" | "manual"
  summary: string
}

export type UsageLimitsBudgetModel = { providerID: ProviderID; modelID: string; name: string; spent?: MoneyUSD }

export type SessionGenerateResponse = { data: { text: string; tokens: TokenUsageInfo; cost: MoneyUSD } }

export type FileSystemEntry = { path: RelativePath; type: "file" | "directory" }

export type SessionRevert = {
  messageID: SessionMessageID
  partID?: string
  snapshot?: SnapshotID
  files?: Array<FileDiffInfo>
}

export type GenerateImageOutput2 = { type: "image"; data: PromptBase64; mime: string; name?: string }

export type PromptFileAttachment = {
  data: PromptBase64
  mime: string
  source: PromptFileSource
  name?: string
  description?: string
  mention?: PromptMention
}

export type PromptAgentAttachment = { name: string; mention?: PromptMention }

export type PromptSkillAttachment = { id: SkillID; name: SkillName; text?: string; mention?: PromptMention }

export type SessionMessageSkill = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "skill"
  skill: SkillID
  name: SkillName
  text: string
}

export type SkillInfo = {
  id: SkillID
  name: SkillName
  description?: string
  autoinvoke?: boolean
  path: AbsolutePath
  content: string
}

export type SessionInboxSynthetic = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "synthetic"
  payload: SessionInboxSyntheticPayload
  delivery: SessionInboxDelivery
}

export type SessionInboxCompaction = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "compaction"
  payload: SessionInboxCompactionPayload
  delivery: SessionInboxDelivery
}

export type SessionMessageShell = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number; completed?: number }
  type: "shell"
  shellID: ShellID
  command: string
  status: "running" | "exited" | "timeout" | "killed"
  exit?: number | "Infinity" | "-Infinity" | "NaN"
  output?: { output: string; cursor: number; size: number; truncated: boolean }
}

export type ShellInfo = {
  id: ShellID
  status: "running" | "exited" | "timeout" | "killed"
  command: string
  cwd: string
  shell: string
  file: string
  pid?: number
  exit?: number
  signal?: string
  metadata: { [x: string]: any }
  time: { started: number; completed?: number }
}

export type ShellInfo1 = {
  id: ShellID
  status: "running" | "exited" | "timeout" | "killed"
  command: string
  cwd: string
  shell: string
  file: string
  pid?: number
  exit?: number
  signal?: string
  metadata: { [x: string]: JsonValue }
  time: { started: number; completed?: number }
}

export type SessionMessageAssistantText = { type: "text"; text: string; native?: SessionMessageNative }

export type SessionMessageAssistantReasoning = {
  type: "reasoning"
  text: string
  native?: SessionMessageNative
  time?: { created: number; completed?: number }
}

export type ToolContent = ToolTextContent | ToolFileContent

export type SessionMessageAssistantRetry = { attempt: number; at: number; error: SessionStructuredError }

export type SessionMessageCompactionFailed = {
  type: "compaction"
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  status: "failed"
  reason: "auto" | "manual"
  error: SessionStructuredError
  cost?: MoneyUSD
  tokens?: TokenUsageInfo
}

export type SessionMessageIdle = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "idle"
  outcome: "succeeded" | "failed" | "interrupted"
  error?: SessionStructuredError
}

export type FormNumberField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "number"
  minimum?: number | "Infinity" | "-Infinity" | "NaN"
  maximum?: number | "Infinity" | "-Infinity" | "NaN"
  default?: number | "Infinity" | "-Infinity" | "NaN"
}

export type FormIntegerField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "integer"
  minimum?: number | "Infinity" | "-Infinity" | "NaN"
  maximum?: number | "Infinity" | "-Infinity" | "NaN"
  default?: number | "Infinity" | "-Infinity" | "NaN"
}

export type FormBooleanField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "boolean"
  default?: boolean
}

export type FormStringField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "string"
  format?: "email" | "uri" | "date" | "date-time"
  minLength?: number
  maxLength?: number
  pattern?: string
  placeholder?: string
  default?: string
  options?: Array<FormOption>
  custom?: boolean
}

export type FormMultiselectField = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen>
  type: "multiselect"
  options: Array<FormOption>
  minItems?: number
  maxItems?: number
  custom?: boolean
  default?: Array<string>
}

export type FormAnswer = { [x: string]: FormValue }

export type SessionStatsTools =
  | { mode: "none" }
  | { mode: "summary"; totals: SessionStatsToolTotals }
  | { mode: "detail"; totals: SessionStatsToolTotals; usage: Array<SessionStatsToolUsage> }

export type SessionContextUsageCache = {
  last: SessionContextUsageCacheTokens
  session: SessionContextUsageCacheTokens
  misses: number
}

export type SessionContextUsageMedia = { count: number; bytes: number; dims?: Array<SessionContextUsageMediaDim> }

export type SessionContextUsagePrompt = {
  source: SessionContextUsagePromptSource
  system: Array<SessionContextUsagePromptPart>
  tools: Array<SessionContextUsagePromptPart>
}

export type SessionContextUsageStep = {
  seq: number
  messageID: SessionMessageID
  prompt: number
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  delta: number
  primary?: SessionContextUsageBucketID
  label: string
}

export type SessionContextUsageItemRef = {
  kind: SessionContextUsageItemRefKind
  source?: string
  messageID?: SessionMessageID
  partID?: string
  index?: number
  name?: string
  toolName?: string
}

export type SessionAssetInfo = {
  id: string
  sessionID: SessionID
  messageID: SessionMessageID
  callID?: string
  source: SessionAssetSource
  type: SessionAssetType
  mime: string
  name?: string
  key: string
  blobID?: BlobID
  path?: string
  environmentID?: string
  bytes?: number
  size?: BlobSize
  durationMs?: number
  text?: string
  time: SessionAssetTime
}

export type InstructionEntryInfo = { key: InstructionEntryKey; value: JsonValue }

export type InstructionEntrySnapshot = Array<{ key: InstructionEntryKey; value: JsonValue; removed: boolean }>

export type EventLogSynced = { type: "log.synced"; aggregateID: string; seq?: EventSeq }

export type LocationRef = { directory: AbsolutePath; workspaceID?: WorkspaceID }

export type SessionMessageAssistantText1 = { type: "text"; text: string; native?: SessionMessageNative1 }

export type SessionMessageAssistantReasoning1 = {
  type: "reasoning"
  text: string
  native?: SessionMessageNative1
  time?: { created: number; completed?: number }
}

export type ToolContent1 = ToolTextContent | ToolFileContent1

export type ModelCompatibility = {
  reasoningField?: ModelReasoningField
  requireReasoning?: boolean
  maxTokensField?: ModelMaxTokensField
  requireFinishReason?: boolean
  requireAssistantAfterTool?: boolean
  supportsPromptCacheKey?: boolean
  streamUsage?: boolean
  cacheFormat?: ModelCacheFormat
  requireSignature?: boolean
  supportsThinkingBlockBinding?: boolean
  supportsEffortUpdates?: boolean
  supportsSystemUpdates?: boolean
  mediaInput?: ModelMediaInput
}

export type ProviderCompatibility = {
  reasoningField?: ModelReasoningField
  requireReasoning?: boolean
  maxTokensField?: ModelMaxTokensField
  requireFinishReason?: boolean
  requireAssistantAfterTool?: boolean
  supportsPromptCacheKey?: boolean
  streamUsage?: boolean
  cacheFormat?: ModelCacheFormat
  requireSignature?: boolean
  mediaInput?: ModelMediaInput
}

export type ModelRealtime = { protocol: string; transports?: Array<"webrtc" | "websocket">; auth?: ModelRealtimeAuth }

export type ModelCapabilities = {
  tools: boolean
  freeform?: Array<ToolFreeformFormat>
  input: Array<string>
  output: Array<string>
  temperature?: boolean
}

export type ModelCost = {
  tier?: { type: "context"; size: number }
  input: MoneyUSDPerMillionTokens
  output: MoneyUSDPerMillionTokens
  cache: { read: MoneyUSDPerMillionTokens; write: MoneyUSDPerMillionTokens }
}

export type GenerateTranscriptionResult = {
  text: string
  language?: string
  duration?: number
  segments?: Array<GenerateTranscriptionTiming>
  words?: Array<GenerateTranscriptionTiming>
  cost?: MoneyUSD
  tokens?: GenerateUsage
  native?: GenerateNative
}

export type GenerateVideoRunning = { id: GenerateVideoID; status: "running" }

export type BlobImage = {
  type: "image"
  id: BlobID
  sessionID?: SessionID | undefined
  mime: string
  bytes: number
  name?: string | undefined
  metadata?: BlobMetadata | undefined
  time: { created: number; updated: number }
  size?: BlobSize | undefined
}

export type BlobVideo = {
  type: "video"
  id: BlobID
  sessionID?: SessionID | undefined
  mime: string
  bytes: number
  name?: string | undefined
  metadata?: BlobMetadata | undefined
  time: { created: number; updated: number }
  size?: BlobSize | undefined
  durationMs?: number | undefined
}

export type BlobAudio = {
  type: "audio"
  id: BlobID
  sessionID?: SessionID | undefined
  mime: string
  bytes: number
  name?: string | undefined
  metadata?: BlobMetadata | undefined
  time: { created: number; updated: number }
  durationMs?: number | undefined
}

export type BlobFile = {
  type: "file"
  id: BlobID
  sessionID?: SessionID | undefined
  mime: string
  bytes: number
  name?: string | undefined
  metadata?: BlobMetadata | undefined
  time: { created: number; updated: number }
}

export type GenerateVideoError = {
  id: GenerateVideoID
  status: "error"
  error: string
  reason: GenerateVideoErrorReason
}

export type GenerateChoiceAnswer = {
  type: "choice"
  name: string
  choice: GenerateChoiceValue
  probabilities: Array<{ value: GenerateChoiceValue; probability: number }>
  confidence: number
}

export type VoiceModel = {
  model: string
  name: string
  engine: string
  provider: string
  transports: Array<VoiceTransportType>
  available: boolean
}

export type VoiceTransport = VoiceWebRTCTransport | VoiceWebSocketTransport

export type IntegrationCommandMethod = {
  id: IntegrationMethodID
  type: "command"
  label: string
  command: Array<string>
}

export type CredentialOAuth = {
  type: "oauth"
  methodID: IntegrationMethodID
  refresh: string
  access: string
  expires: number
  metadata?: { [x: string]: JsonValue }
}

export type CredentialExternal = {
  type: "external"
  methodID: IntegrationMethodID
  metadata?: { [x: string]: JsonValue }
}

export type ConnectionCredentialInfo = {
  type: "credential"
  id: CredentialID
  label: string
  method: "key" | "oauth" | "external"
  status?: ConnectionStatus
  experimental?: { identity?: string }
}

export type ConnectionEnvInfo = { type: "env"; name: string; status?: ConnectionStatus }

export type IntegrationAttempt = {
  attemptID: IntegrationAttemptID
  url: string
  instructions: string
  mode: "auto" | "code"
  paste?: true
  notice?: string
  time: { created: number; expires: number }
}

export type IntegrationCommandAttempt = { attemptID: IntegrationAttemptID; time: { created: number; expires: number } }

export type McpServer = {
  name: string
  status: McpStatusConnected | McpStatusPending | McpStatusDisabled | McpStatusFailed | McpStatusNeedsAuth
  title?: string
  integrationID?: IntegrationID
}

export type McpResourceCatalog = { resources: Array<McpResource>; templates: Array<McpResourceTemplate> }

export type McpResourceContent = { server: string; uri: string; contents: Array<McpResourceContentPart> }

export type Project = {
  id: ProjectID
  canonical: AbsolutePath
  vcs?: ProjectVcs
  name?: string
  icon?: ProjectIcon
  commands?: ProjectCommands
  time: ProjectTime
  sandboxes: Array<string>
}

export type PermissionRequest = {
  id: PermissionID
  sessionID: SessionID
  action: string
  resources: Array<string>
  save?: Array<string>
  metadata?: { [x: string]: JsonValue }
  source?: PermissionSource
  message?: string
}

export type PermissionSavedInfo = {
  id: PermissionSavedID
  projectID: ProjectID
  action: string
  resource: string
  time: { created: number; updated: number }
}

export type Pty = {
  id: PtyID
  title: string
  command: string
  args: Array<string>
  cwd: string
  status: "running" | "exited"
  pid: number
  exitCode?: number
}

export type PersistentPtyInfo = {
  id: PtyID
  title: string
  command: string
  args: Array<string>
  cwd: string
  status: "running" | "exited"
  pid: number
  exitCode?: number
  sessionID: SessionID
  userTitle: string | null
  foregroundProcess: string | null
  size: { cols: number; rows: number }
  output: { head: number; tail: number }
}

export type PersistentPtyReadResult = {
  ptyID: PtyID
  title: string
  cwd: string
  foregroundProcess: string | null
  screen: { text: string; cols: number; rows: number; cursor: { x: number; y: number } }
}

export type JobShell = {
  kind: "shell"
  id: string
  sessionID: SessionID
  status: JobStatus
  title?: string
  time: JobTime
  progress?: JobProgress
  shellID: string
  command: string
  persistent?: boolean
}

export type JobSubagent = {
  kind: "subagent"
  id: string
  sessionID: SessionID
  status: JobStatus
  title?: string
  time: JobTime
  progress?: JobProgress
  childSessionID: SessionID
  agent: string
  description: string
}

export type JobImage = {
  kind: "image"
  id: string
  sessionID: SessionID
  status: JobStatus
  title?: string
  time: JobTime
  progress?: JobProgress
  path: string
  model: string
}

export type JobVideo = {
  kind: "video"
  id: string
  sessionID: SessionID
  status: JobStatus
  title?: string
  time: JobTime
  progress?: JobProgress
  path: string
}

export type JobCodeMode = {
  kind: "codemode"
  id: string
  sessionID: SessionID
  status: JobStatus
  title?: string
  time: JobTime
  progress?: JobProgress
}

export type FormStringField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "string"
  format?: "email" | "uri" | "date" | "date-time"
  minLength?: number
  maxLength?: number
  pattern?: string
  placeholder?: string
  default?: string
  options?: Array<FormOption>
  custom?: boolean
}

export type FormNumberField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "number"
  minimum?: number
  maximum?: number
  default?: number
}

export type FormIntegerField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "integer"
  minimum?: number
  maximum?: number
  default?: number
}

export type FormBooleanField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "boolean"
  default?: boolean
}

export type FormMultiselectField1 = {
  key: string
  title?: string
  description?: string
  required?: boolean
  hidden?: boolean
  when?: Array<FormWhen1>
  type: "multiselect"
  options: Array<FormOption>
  minItems?: number
  maxItems?: number
  custom?: boolean
  default?: Array<string>
}

export type FormAnswer1 = { [x: string]: FormValue1 }

export type HarnessSnapshotChild = {
  sessionID: SessionID
  runID: OrchestrationRunID
  nodeID: string
  role: "worker" | "lead" | "verifier"
  state: "running" | "passed" | "failed" | "escalated" | "finished" | "stopped"
}

export type OrchestrationSignoff = {
  nodeID: string
  gate: string
  decision: OrchestrationSignoffDecision
  timeCreated: number
}

export type OrchestrationArtifactRegenerateResponse = {
  artifactID: OrchestrationArtifactRecordID
  requested: boolean
  affectedArtifactIDs: Array<OrchestrationArtifactRecordID>
  reason: string
}

export type OrchestrationArtifactRemoveResponse = {
  path: string
  removedArtifactIDs: Array<OrchestrationArtifactRecordID>
  fileDeleted: boolean
  usedBy: Array<string>
  refused?: "changed" | "tracked" | "unsafe" | "failed"
  reason?: string
}

export type OrchestrationArtifactVerifyResponse = {
  ok: boolean
  status: "valid" | "checksum_mismatch" | "unavailable"
  artifactID: OrchestrationArtifactRecordID
  expectedSha256: OrchestrationSha256Hex
  actualSha256?: string
  invalidatedDownstream: Array<OrchestrationArtifactRecordID>
}

export type OrchestrationFailureRecovery = {
  status: "needs_you" | "reallocated" | "irrecoverable" | "recovered"
  reason: string
  breaker: boolean
  preserved: Array<string>
  invalidated: Array<string>
  reconciled: Array<string>
  unknown: Array<string>
  kept?: Array<string>
  compensated?: Array<string>
  escalatedTo?: OrchestrationExecutiveMode
}

export type OrchestrationDecisionHistoryEntry = {
  id: OrchestrationExecutiveDecisionID
  mode: OrchestrationExecutiveMode
  objective: string
  summary: string
  at: number
  reason?: string
}

export type OrchestrationModeEscalationRecord = {
  fromMode: OrchestrationExecutiveMode
  toMode: OrchestrationExecutiveMode
  reason: string
  at: number
}

export type OrchestrationContractRevisionRecord = {
  revision: OrchestrationRevision
  objective: string
  amendment: string
  actor: string
  mode: OrchestrationExecutiveMode
  affectedTasks: Array<string>
  preservedTasks: Array<string>
  invalidatedArtifacts: Array<string>
  at: number
}

export type HarnessIdentityInfo = {
  person: HarnessIdentityPersonID
  chain: HarnessIdentityChainID
  sessionID: SessionID
  runID?: OrchestrationRunID
  nodeID?: string
  keelTask?: string
  skills?: Array<string>
}

export type RuntimeOperation = {
  id: string
  class: RuntimeOperationClass
  label: string
  projectID?: string
  status: RuntimeOperationStatus
  progress?: RuntimeProgress
  error?: string
  timeCreated: number
  timeStarted?: number
  timeEnded?: number
}

export type SpaceEntry = { key: SpaceKey; value: SpaceValue }

export type AutomationTriggerEvery = { type: "every"; every: AutomationDuration; tz?: string }

export type ArtifactProvider = {
  id: string
  name: string
  capabilities: Array<ArtifactCapability>
  audiences: Array<ArtifactVisibility>
  defaultAudience: ArtifactVisibility
  default: boolean
}

export type ArtifactInfo = {
  id: ArtifactID
  provider: string
  sessionID?: SessionID
  title: string
  entry: string
  url: string
  visibility?: ArtifactVisibility
  time: ArtifactTime
}

export type MachineStatus =
  | { type: "unpaired" }
  | { type: "offline" }
  | { type: "online"; os: string; arch: string; version?: string; connection?: MachineTransport }
  | { type: "incompatible"; reason: MachineRefusal }

export type MachineInvite = {
  name: string
  join: string
  expires: number
  reach: Array<MachineReach | { type: "iroh"; relays?: Array<string> }>
}

export type MachineUpdateResult = {
  machine: string
  version: MachineVersion
  state: MachineUpdateState
  runningProcesses?: number
  activeForwards?: number
}

export type PushDeviceSettings = { default: PushLevel }

export type PushBell = { level: PushLevel; until?: number }

export type VcsInfo = { provider?: string; branch: VcsBranch }

export type ServerToken = { token: string; scope: ServerTokenScope; expires_in: number }

export type RuntimeClassState = {
  class: RuntimeOperationClass
  running: number
  queued: number
  boosted: boolean
  hold?: RuntimeHold
}

export type RuntimeViewStateRecord = { sessionID: string; state: RuntimeViewState; revision: number }

export type FindResult = { candidates: Array<FindCandidate>; outcomes: Array<FindOutcome> }

export type FindCard = {
  id: string
  kind: "skill" | "mcp" | "plugin"
  name: string
  source: string
  sourceUrl: string
  plan:
    | {
        type: "skill"
        commit: string
        sha256: string
        bytes: number
        files: Array<string>
        digest: string
        version?: string | undefined
        runtime?: "python" | "node" | undefined
      }
    | {
        type: "mcp"
        config: { type: "local" | "remote"; command?: Array<string> | undefined; url?: string | undefined }
        environment: Array<string>
      }
    | { type: "plugin"; spec: string }
  findings: Array<FindFinding>
  tokens: number
  blocked: boolean
  notes: Array<string>
}

export type WebSearchProvider = { id: WebSearchID; name: string }

export type UsageLimitsGo = { rolling: UsageLimitsMeter; weekly: UsageLimitsMeter; monthly: UsageLimitsMeter }

export type OrchestrationRunRecord = {
  id: OrchestrationRunID
  callerSessionID: SessionID
  mission: string
  route: OrchestrationRecordRoute
  outcome?: OrchestrationRecordOutcome
  reason?: OrchestrationEndReason
  directory?: string
  timeCreated: number
}

export type OrchestrationNodeRecord = {
  sessionID: SessionID
  runID: OrchestrationRunID
  parentSessionID: SessionID
  nodeID: string
  template: OrchestrationTemplateRole
  tier: OrchestrationTier
  hops: number
  tainted: boolean
  outcome?: OrchestrationRecordOutcome
  attempts?: number
  contractVersion?: number
  verifierSessionIDs: Array<SessionID>
  skill?: string
  model?: string
  summary?: string
  recovery?: { attempt: number; strategy: OrchestrationRecoveryStrategy; reason: string }
  timeCreated: number
}

export type OrchestrationLockFinding = {
  kind: "dependency_cycle" | "orphaned_wait" | "stale_lease" | "scope_contention" | "tree_lock" | "capacity_wait"
  summary: string
  taskIDs: Array<OrchestrationTaskID>
  subjects: Array<string>
}

export type OrchestrationRecoveryIssue = {
  key: string
  kind: "harness_defect" | "skill_refinement"
  summary: string
  proposal: string
  failureKind: OrchestrationFailureKind
  fingerprint: string
  skill?: string
  occurrences: number
  runIDs: Array<OrchestrationRunID>
  failureRecordIDs: Array<OrchestrationFailureRecordID>
  evidenceIDs: Array<OrchestrationVerificationEvidenceID>
  symptoms: Array<string>
  timeCreated: number
  timeUpdated: number
}

export type OrchestrationFailureAttempt = {
  attempt: number
  kind: OrchestrationFailureKind
  fingerprint: string
  strategy?: OrchestrationRecoveryAction
  timestamp: number
}

export type OrchestrationRecoveryStep = {
  failureRecordID: OrchestrationFailureRecordID
  nodeID?: string
  attempt: number
  kind: OrchestrationFailureKind
  fingerprint: string
  strategy?: OrchestrationRecoveryAction
  result: "repeated" | "changed" | "resolved" | "unresolved"
  timestamp: number
}

export type OrchestrationFailureCause = {
  summary: string
  confidence: OrchestrationUnitInterval
  status: "suspected" | "confirmed"
  source: "classifier" | "model"
  evidenceIDs: Array<OrchestrationVerificationEvidenceID>
}

export type OrchestrationRecoveryEffectiveness = {
  kind: OrchestrationFailureKind
  strategy: OrchestrationRecoveryAction
  tried: number
  resolved: number
  changed: number
  repeated: number
  rate: OrchestrationUnitInterval
}

export type OrchestrationReliabilityScore = {
  subject: string
  successes: number
  failures: number
  score: OrchestrationUnitInterval
  kinds: Array<OrchestrationFailureKind>
}

export type OrchestrationNode = {
  id: string
  name: string
  kind: OrchestrationKind
  level: OrchestrationLevel
  parent?: string
  detail: string
  gate?: string
  template: OrchestrationTemplate
  path: Array<string>
  children: Array<string>
}

export type OrchestrationResourceRef = OrchestrationArtifactRef | OrchestrationBlackboardRef | OrchestrationBlobRef

export type OrchestrationArtifactDependency = {
  artifactID: OrchestrationArtifactRecordID
  uri?: OrchestrationArtifactRef
  sha256?: OrchestrationSha256Hex
  relation: OrchestrationArtifactDependencyRelation
}

export type OrchestrationAssumption = {
  id: string
  statement: string
  confidence: OrchestrationUnitInterval
  status: OrchestrationAssumptionStatus
  impact: "low" | "medium" | "high"
  evidenceID?: OrchestrationVerificationEvidenceID
}

export type OrchestrationExecutionPolicy = {
  modelProfile?: string
  maxBudgetUsd?: number
  maxLatencyMs?: number
  requireIndependentVerifier?: boolean
  experimental?: OrchestrationExtensibleMetadata
}

export type OrchestrationCorrelation = {
  runID?: OrchestrationRunID
  sessionID?: SessionID
  nodeID?: string
  taskID?: OrchestrationTaskID
  operationID?: OrchestrationOperationID
  parentOperationID?: OrchestrationOperationID
  causationID?: string
  traceID?: string
}

export type OrchestrationActiveSkillRef = {
  id: string
  name: string
  version?: string
  topology: OrchestrationKeelAllocationTopology
}

export type OrchestrationIsolationMetadata = {
  topology: OrchestrationKeelAllocationTopology
  contextMode: "shared" | "fresh" | "private"
  sandbox: OrchestrationIsolationSandbox
  worktree?: string
  runtime?: string
  loadedSkills: Array<string>
  excludedSkills?: Array<string>
  permissionScope?: OrchestrationPermissionScope
}

export type OrchestrationContextAllocationBucket = {
  layer: OrchestrationContextLayer
  label: string
  tokens: number
  softBudget: number
  protected: boolean
  itemsCount: number
  truncated: boolean
}

export type OrchestrationRetrievedKnowledgeItem = {
  id: string
  handle: string
  category: OrchestrationMemoryCategory
  source: string
  scope: string
  title: string
  summary: string
  score: number | "Infinity" | "-Infinity" | "NaN"
  tokenCost: number
  relevancePerToken: number | "Infinity" | "-Infinity" | "NaN"
  verified: boolean
  provenance: string
  observedAt: number
  superseded?: boolean
  conflictWith?: string
  reason: string
}

export type OrchestrationExcludedKnowledgeItem = {
  handle: string
  category: OrchestrationMemoryCategory
  title: string
  reason: string
  tokenCost: number
}

export type OrchestrationMemoryConflict = {
  id: string
  topic: string
  entries: Array<OrchestrationMemoryConflictEntry>
  resolutionHint: string
}

export type OrchestrationContextReductionEvent = {
  stage: OrchestrationContextReductionStage
  tokensBefore: number
  tokensAfter: number
  itemsAffected: number
  at: number
  detail: string
}

export type OrchestrationTaskView = {
  taskID: OrchestrationTaskID
  runID: OrchestrationRunID
  nodeID: string
  sessionID?: SessionID
  state: OrchestrationTaskState
  mode: OrchestrationExecutiveMode
  attempt: number
  contractVersion: number
  goal: string
  acceptance: Array<string>
  writeScope: Array<string>
  assignedAgentID?: string
  dependencies: Array<OrchestrationTaskID>
  evidenceIDs: Array<OrchestrationVerificationEvidenceID>
  history: Array<{
    from: OrchestrationTaskState | null
    to: OrchestrationTaskState
    reason?: string
    at: number | "Infinity" | "-Infinity" | "NaN"
  }>
  checkpointed: boolean
  timeCreated: number | "Infinity" | "-Infinity" | "NaN"
  timeUpdated: number | "Infinity" | "-Infinity" | "NaN"
}

export type KnowledgeSource = {
  id: string
  kind: KnowledgeSourceKind
  root: string
  active: boolean
  scanning: boolean
  generation: number | "Infinity" | "-Infinity" | "NaN"
  cursor?: string
  scanStarted?: number | "Infinity" | "-Infinity" | "NaN"
  scanFinished?: number | "Infinity" | "-Infinity" | "NaN"
  error?: string
}

export type KnowledgeFailure = {
  documentID: string
  path: string
  status: KnowledgeDocumentStatus
  kind: KnowledgeFailureKind
  detail: string
}

export type KnowledgeReadResult = {
  documentID: string
  path: string
  absolute?: string
  format: string
  provenance: KnowledgeProvenance
  revision: number | "Infinity" | "-Infinity" | "NaN"
  content: string
  unit: string
  totalUnits: number | "Infinity" | "-Infinity" | "NaN"
  truncated: boolean
  nextCursor?: string
  changed: boolean
  verified: boolean
}

export type KnowledgeHit = {
  handle: string
  documentID: string
  path: string
  absolute?: string
  provenance: KnowledgeProvenance
  format: string
  label: string
  locator: KnowledgeLocator
  snippet: string
  score: number | "Infinity" | "-Infinity" | "NaN"
  revision: number | "Infinity" | "-Infinity" | "NaN"
  indexedAt: number | "Infinity" | "-Infinity" | "NaN"
  modifiedAt?: number | "Infinity" | "-Infinity" | "NaN"
  stale: boolean
  verified: boolean
  artifactID?: string
  alsoIn: Array<string>
}

export type LearningJobPayload = {
  runID?: string
  sessionID?: string
  directory?: string
  text?: string
  experience?: LearningExperienceKind
  subject?: string
  paths?: Array<string>
  everywhere?: boolean
}

export type LearningProvenance = {
  kind: LearningExperienceKind
  trust: LearningTrust
  origin: LearningOrigin
  context: string
  applicability: LearningApplicability
  evidence: Array<string>
  refs: Array<string>
  sessionID?: string
  runID?: string
  observedAt: number
  uses: number
  successes: number
  failures: number
}

export type LearningProcedure = {
  id: string
  version: number
  projectID: string
  name: string
  purpose: string
  polarity: LearningPolarity
  applicability: LearningProcedureApplicability
  prerequisites: Array<string>
  capabilities: Array<string>
  steps: Array<string>
  limitations: Array<string>
  failureConditions: Array<string>
  verification: Array<string>
  evidence: Array<string>
  sources: Array<string>
  origin: LearningOrigin
  confidence: number | "Infinity" | "-Infinity" | "NaN"
  status: LearningProcedureStatus
  uses: number
  successes: number
  failures: number
  parentVersion?: number
  reason?: string
  timeCreated: number
  timeUpdated: number
}

export type LearningEvaluation = {
  id: string
  procedureID: string
  version: number
  kind: LearningEvaluationKind
  passed?: boolean
  workload?: string
  runID?: string
  evidence: Array<string>
  detail: string
  at: number
}

export type EvolutionContract = {
  objective: string
  kind: EvolutionRequestKind
  request: string
  scope: Array<string>
  requirements: Array<string>
  preserve: Array<string>
  affectedComponents: Array<string>
  acceptanceCriteria: Array<string>
  verification: Array<string>
  migration: Array<string>
  securityBoundaries: Array<string>
  constraints: Array<string>
  clarifications: Array<string>
}

export type EvolutionRuntimeStatus = {
  state: "not_launched" | "running" | "exited" | "stopped" | "gone"
  runtime?: EvolutionRuntime
  exitCode?: number | "Infinity" | "-Infinity" | "NaN"
  log: string
}

export type EvolutionStep = {
  missionID: string
  name: EvolutionStepName
  index: number
  status: EvolutionStepStatus
  attempts: number
  summary?: string
  evidence: Array<EvolutionCommandEvidence>
  contractRevision: number
  timeUpdated: number
}

export type EvolutionChanges = {
  base: string
  head: string
  files: Array<EvolutionChangedFile>
  stat: string
  diff: string
  truncated: boolean
}

export type EvolutionVerificationCheck = {
  category: EvolutionVerificationCategory
  status: "passed" | "failed" | "warning" | "skipped"
  summary: string
  details: Array<string>
  evidence: Array<EvolutionCommandEvidence>
}

export type EvolutionCandidateComparison = {
  first: string
  second: string
  categories: Array<{ category: EvolutionVerificationCategory; first: string; second: string }>
  onlyFirst: Array<string>
  onlySecond: Array<string>
  both: Array<string>
}

export type EvolutionRollbackPreview = {
  releaseID: string
  sourceCommit: string
  compatible: boolean
  problems: Array<string>
  newerMigrations: Array<EvolutionMigrationCompatibility>
  configConflicts: Array<string>
}

export type ControlStopItem = { kind: string; id: string; label: string; outcome: ControlStopOutcome; detail: string }

export type ControlBackupInfo = {
  id: string
  kind: ControlBackupKind
  status: ControlBackupStatus
  at: number | "Infinity" | "-Infinity" | "NaN"
  files: number | "Infinity" | "-Infinity" | "NaN"
  bytes: number | "Infinity" | "-Infinity" | "NaN"
  encrypted: boolean
  parts: Array<string>
  verifiedAt?: number | "Infinity" | "-Infinity" | "NaN"
  rehearsal?: ControlRehearsal
  problems: Array<string>
}

export type ControlImportPreview = {
  staging: string
  projects: Array<string>
  newRows: number
  conflicts: Array<ControlImportConflict>
  tombstoned: Array<string>
  problems: Array<string>
}

export type ControlForgetPreview = {
  projectID: string
  tables: Array<ControlForgetTable>
  files: Array<string>
  indexes: Array<string>
  kept: Array<string>
}

export type ControlDeferredWork = {
  id: string
  kind: string
  label: string
  createdAt: number
  status: ControlDeferredStatus
}

export type ControlHealth = { at: number; items: Array<ControlHealthItem> }

export type ControlSystem = {
  at: number
  roots: Array<ControlProtectedRoot>
  denials: Array<ControlDenial>
  deniedTotal: number
  denialsProblem?: string
  grants: Array<ControlActiveGrant>
  confinedSessions: number
  sandbox: { available: boolean; detail: string }
  resources: {
    rssBytes: number
    heapUsedBytes: number
    uptimeSeconds: number
    databaseBytes?: number
    platform: string
  }
}

export type ContextFilesFileInfo = {
  name: ContextFilesFileName
  scope: ContextFilesScopeKind
  sessionID: string
  version: string
  ref: string
  format: "markdown" | "json"
  sections: Array<string>
  sources: Array<string>
  entries: number | "Infinity" | "-Infinity" | "NaN"
  tokens: number | "Infinity" | "-Infinity" | "NaN"
}

export type ContextFilesImpact = {
  requirements: Array<string>
  tasks: Array<string>
  evidence: Array<string>
  artifacts: Array<string>
  projections: Array<ContextFilesFileName>
}

export type ContextFilesEntry = {
  handle: string
  section: string
  text: string
  provenance: string
  validity: ContextFilesValidity
  pinned: boolean
  observedAt?: number | "Infinity" | "-Infinity" | "NaN"
}

export type IntelligenceRecommendation = {
  kind: "app" | "pack" | "runtime"
  id: string
  title: string
  confidence: IntelligenceConfidence
  reason: string
}

export type IntelligenceFinding = {
  id: string
  kind: string
  name: string
  confidence: IntelligenceConfidence
  detail?: string
  evidence: Array<IntelligenceEvidence>
}

export type IntelligenceAppEntry = {
  id: string
  title: string
  category: string
  description?: string
  providers: Array<IntelligenceAppProvider>
  accounts: Array<IntelligenceAppAccount>
  detected?: { confidence: IntelligenceConfidence; reason: string }
  state: "connected" | "needs-attention" | "available"
}

export type IntelligenceAppResult = {
  ok: boolean
  message: string
  account?: IntelligenceAppAccount
  redirect?: string
}

export type IntelligenceModeState = {
  preference: IntelligenceModePreference
  current?: string
  history: Array<{ mode: string; objective: string; summary: string; at: number | "Infinity" | "-Infinity" | "NaN" }>
}

export type GatewayStatus = {
  state: "missing" | "stopped" | "running" | "remote" | "conflict"
  url: string
  version?: string
  tested: string
  managed: boolean
  kept: boolean
  exposed: boolean
  keySaved: boolean
  manageable: boolean
  problem?: string
  task?: GatewayTask
  accounts: Array<GatewayAccount>
  connectable: Array<GatewayConnectable>
  models: number
}

export type GatewayUsage = {
  days: number
  total: GatewayUsageRow
  fallbacks: number
  providers: Array<GatewayUsageRow>
  accounts: Array<GatewayUsageRow>
  models: Array<GatewayUsageRow>
  quotas: Array<GatewayQuota>
}

export type HarnessSnapshotAsk = {
  id: string
  sessionID: string
  kind: "permission" | "form" | "block"
  question: string
  consequence?: string
  choices: Array<HarnessSnapshotChoice>
  since: number
  expires?: number
}

export type ConfigExperimentalModelProfile = {
  model?: ConfigModelShort | { providerID: string; model: string; variant?: string }
  tiers?: {
    frontier?: ConfigModelShort | { providerID: string; model: string; variant?: string }
    mid?: ConfigModelShort | { providerID: string; model: string; variant?: string }
    cheap?: ConfigModelShort | { providerID: string; model: string; variant?: string }
  }
  failover?: {
    frontier?: ConfigModelShort | { providerID: string; model: string; variant?: string }
    mid?: ConfigModelShort | { providerID: string; model: string; variant?: string }
    cheap?: ConfigModelShort | { providerID: string; model: string; variant?: string }
  }
  fallback_model?: string
}

export type ConfigModelCapabilities = {
  tools?: boolean
  freeform?: Array<ToolFreeformFormat>
  input?: Array<string>
  output?: Array<string>
  temperature?: boolean
  reasoning?: ConfigModelReasoning
}

export type SessionMessageLocationSwitched = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "location-switched"
  projectID?: ProjectID
  subpath?: RelativePath
  location: LocationPublicRef
  previous?: { location: LocationPublicRef; projectID?: ProjectID; subpath?: RelativePath } | null
}

export type SessionInboxMovePayload = { projectID: ProjectID; subpath?: RelativePath; location: LocationPublicRef }

export type V2EventRpc = {
  id: EventID
  created: number
  metadata?: { [x: string]: any } | undefined
  type: `${"rpc."}${string}`
  location: LocationPublicRef
  data: { [x: string]: any }
}

export type V2EventServerConnected = {
  id: EventID
  metadata?: { [x: string]: any } | undefined
  location?: LocationPublicRef | undefined
  type: "server.connected"
  data: { stream?: string | undefined }
}

export type ReferenceSource = ReferenceLocalSource | ReferenceGitSource

export type WorktreeList = Array<WorktreeDirectory>

export type SessionMessageModelSelected = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  type: "model-switched"
  model: ModelRef
  previous?: ModelRef
}

export type SessionMessageCompactionCompleted = {
  type: "compaction"
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  status: "completed"
  reason: "auto" | "manual"
  model?: ModelRef
  credentialID?: CredentialID
  native?: SessionMessageNative
  summary: string
  cost?: MoneyUSD
  tokens?: TokenUsageInfo
}

export type SessionStatsModelUsage = {
  model: ModelRef
  steps: number
  tokens: TokenUsageInfo
  cost: MoneyUSD
  unpricedTokens?: number
}

export type SessionContextUsageWindow = {
  measured: number
  limit: number
  compactionTrigger?: number
  reserve?: number
  lastOutput: number
  lastReasoning: number
  model?: ModelRef
}

export type ProviderSettings = {
  timeout?: number | false
  headerTimeout?: number | false
  chunkTimeout?: number | false
  compaction?: ProviderCompaction
  cache?: ProviderCache
  transport?: ProviderTransport
  encoding?: ProviderEncoding
  tls?: ProviderTls
} & { [x: string]: any }

export type ModelSettings = { compaction?: ProviderCompaction; cache?: ProviderCache; encoding?: ProviderEncoding } & {
  [x: string]: any
}

export type ConfigProviderSettings = {
  timeout?: number | false
  headerTimeout?: number | false
  chunkTimeout?: number | false
  compaction?: ProviderCompaction
  cache?: ProviderCache
  transport?: ProviderTransport
  encoding?: ProviderEncoding
  tls?: ProviderTls
} & { [x: string]: JsonValue | null }

export type ConfigModelSettings = {
  compaction?: ProviderCompaction
  cache?: ProviderCache
  encoding?: ProviderEncoding
} & { [x: string]: JsonValue | null }

export type ModelVariant = {
  id: string
  settings?: ModelVariantSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: any }
}

export type PermissionRuleset = Array<PermissionRule>

export type AutomationActionPrompt = { type: "prompt"; prompt: string; to: AutomationTarget }

export type UsageLimitsBudget = {
  id: string
  limit: MoneyUSD
  spent: MoneyUSD
  scope: "each" | "combined"
  per: "set" | "model"
  coverage: "all" | "models"
  models: Array<UsageLimitsBudgetModel>
  vendors: Array<string>
  inputPriceAtLeast?: MoneyUSDPerMillionTokens
  picked: boolean
  shared: boolean
  resetsAt: number
}

export type GenerateImageResult = {
  images: Array<GenerateImageOutput2>
  cost?: MoneyUSD
  tokens?: GenerateUsage
  native?: GenerateNative
  warnings?: Array<string>
}

export type SessionInboxUserPayload = {
  text: string
  files?: Array<PromptFileAttachment>
  agents?: Array<PromptAgentAttachment>
  skills?: Array<PromptSkillAttachment>
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageUser = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number }
  text: string
  files?: Array<PromptFileAttachment>
  agents?: Array<PromptAgentAttachment>
  skills?: Array<PromptSkillAttachment>
  type: "user"
}

export type SessionInboxUserPayload1 = {
  text: string
  files?: Array<PromptFileAttachment>
  agents?: Array<PromptAgentAttachment>
  skills?: Array<PromptSkillAttachment>
  metadata?: { [x: string]: any }
}

export type SessionMessageToolStateCompleted = {
  status: "completed"
  input: { [x: string]: JsonValue }
  content: [ToolContent, ...Array<ToolContent>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageToolStateError = {
  status: "error"
  input: { [x: string]: JsonValue }
  error: SessionStructuredError
  content?: [ToolContent, ...Array<ToolContent>]
  metadata?: { [x: string]: JsonValue }
}

export type FormField =
  | FormStringField
  | FormNumberField
  | FormIntegerField
  | FormBooleanField
  | FormMultiselectField
  | FormExternalField

export type FormState =
  | { status: "pending" }
  | { status: "answered"; answer: FormAnswer }
  | { status: "cancelled"; message?: string }

export type SessionContextUsageBucketItem = {
  id: string
  label: string
  tokens: number
  chars: number
  ref?: SessionContextUsageItemRef
  inTok?: number
  outTok?: number
}

export type SessionContextUsageRawPart = {
  index: number
  slot: SessionContextUsageRawSlot
  wire: string
  role: SessionContextUsageRawRole
  category: SessionContextUsageBucketID
  title: string
  chars: number
  tokens: number
  offsetTokens: number
  meta?: string
  ref?: SessionContextUsageItemRef
  text?: string
}

export type SessionAssetListResponse = {
  data: Array<SessionAssetInfo>
  cursor: { next?: SessionAssetListCursor | null }
  counts?: SessionAssetCounts | null
}

export type SessionAgentSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.agent.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; agent: AgentID; previous?: AgentID }
}

export type SessionModelSelected = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.model.selected"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; model: ModelRef; previous?: ModelRef }
}

export type SessionMoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.moved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; location: LocationRef; projectID: ProjectID; subpath?: RelativePath }
}

export type SessionRenamed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.renamed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; title: string }
}

export type SessionMetadataUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.metadata.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; metadata: SessionMetadata }
}

export type SessionContinued = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.continued"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; from: SessionID }
}

export type SessionViewed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.viewed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; idle: number }
}

export type SessionArchived = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.archived"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionUnarchived = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.unarchived"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.deleted"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionInboxDelivered = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.delivered"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; inboxID: SessionMessageID }
}

export type SessionInboxMovePayload1 = { location: LocationRef; projectID: ProjectID; subpath?: RelativePath }

export type SessionInboxCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.cancelled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; inboxID: SessionMessageID }
}

export type SessionInboxDeliveryChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.delivery.changed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; inboxID: SessionMessageID; delivery: SessionInboxDelivery }
}

export type SessionExecutionStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionExecutionSucceeded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.succeeded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionExecutionFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; error: SessionStructuredError }
}

export type SessionExecutionInterrupted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.execution.interrupted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; reason: "user" | "shutdown" | "superseded" | "inactivity" }
}

export type SessionInstructionsUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.instructions.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: { sessionID: SessionID; delta: { [x: string]: InstructionHash | "removed" }; text?: string }
}

export type SessionSynthetic = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.synthetic"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; text: string; description?: string; metadata?: { [x: string]: any } }
}

export type SessionSkillActivated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.skill.activated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; id: SkillID; name: SkillName; text: string }
}

export type SessionShellStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.shell.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; shell: ShellInfo }
}

export type SessionShellEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.shell.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    shell: ShellInfo
    output: { output: string; cursor: number; size: number; truncated: boolean }
  }
}

export type SessionStepStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    agent: AgentID
    model: ModelRef
    credentialID?: CredentialID
    snapshot?: SnapshotID
    started: number
    harness?: { version: string; flags: Array<string> }
  }
}

export type SessionStepFirstToken = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.first-token"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID }
}

export type SessionStepStreamed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.streamed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID }
}

export type SessionStepEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    finish: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
    rawFinish?: string
    native?: SessionMessageNative1
    cost: MoneyUSD
    unpriced?: true
    tokens: TokenUsageInfo
    snapshot?: SnapshotID
    files?: Array<RelativePath>
  }
}

export type SessionStepFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.step.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    error: SessionStructuredError
    finish?: "content-filter"
    rawFinish?: string
    native?: SessionMessageNative1
    cost?: MoneyUSD
    unpriced?: true
    tokens?: TokenUsageInfo
    snapshot?: SnapshotID
    files?: Array<RelativePath>
  }
}

export type SessionTextStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number }
}

export type SessionTextEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    native?: SessionMessageNative1
  }
}

export type SessionReasoningStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number; native?: SessionMessageNative1 }
}

export type SessionReasoningEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    ordinal: number
    text: string
    native?: SessionMessageNative1
  }
}

export type SessionToolInputStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; name: string }
}

export type SessionToolInputEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; text: string }
}

export type SessionToolCalled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.called"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    input: { [x: string]: any }
    executed: boolean
    native?: SessionMessageNative1
  }
}

export type SessionToolDurable = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.durable"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; data: JsonValue }
}

export type SessionRetryScheduled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.retry.scheduled"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    attempt: number
    at: number
    error: SessionStructuredError
  }
}

export type SessionCompactionStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; reason: "auto" | "manual"; inputID?: SessionMessageID }
}

export type SessionCompactionEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    reason: "auto" | "manual"
    model?: ModelRef
    credentialID?: CredentialID
    native?: SessionMessageNative1
    text: string
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }
}

export type SessionCompactionFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    reason: "auto" | "manual"
    error: SessionStructuredError
    inputID?: SessionMessageID
    cost?: MoneyUSD
    tokens?: TokenUsageInfo
  }
}

export type SessionRevertStaged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.staged"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; revert: SessionRevert }
}

export type SessionRevertCleared = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.cleared"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type SessionRevertCommitted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.revert.committed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; to: SessionMessageID }
}

export type SessionCapabilityBlocked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.capability.blocked"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    blockID: string
    callID?: string
    tool?: string
    kind: "approval" | "credential" | "connection" | "unloaded" | "other"
    summary: string
    permission?: { action: string; resources: Array<string> }
  }
}

export type SessionCapabilityResolved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.capability.resolved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; blockID: string; outcome: "granted" | "denied" | "cancelled" }
}

export type SessionClauseUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.clause.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    clauseID: string
    text?: string
    status: "open" | "satisfied" | "waived"
    evidence?: string
  }
}

export type SessionUsageRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.usage.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    source: "title" | "compaction" | "generate"
    cost: MoneyUSD
    unpriced?: true
    tokens: TokenUsageInfo
  }
}

export type LocationShutdown = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "location.shutdown"
  location?: LocationRef
  data: {}
}

export type ModelsDevRefreshed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "models-dev.refreshed"
  location?: LocationRef
  data: {}
}

export type CredentialUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "credential.updated"
  location?: LocationRef
  data: { integrationID: IntegrationID; credentialID: CredentialID }
}

export type CredentialSwitched = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "credential.switched"
  location?: LocationRef
  data: { integrationID: IntegrationID; credentialID: CredentialID | null }
}

export type IntegrationUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "integration.updated"
  location?: LocationRef
  data: {}
}

export type ProviderUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "provider.updated"
  location?: LocationRef
  data: {}
}

export type ModelUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "model.updated"
  location?: LocationRef
  data: {}
}

export type AgentUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "agent.updated"
  location?: LocationRef
  data: {}
}

export type SessionUsageUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.usage.updated"
  location?: LocationRef
  data: { sessionID: SessionID; cost: MoneyUSD; unpricedTokens?: number; tokens: TokenUsageInfo }
}

export type SessionTextDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.text.delta"
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number; delta: string }
}

export type SessionReasoningDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.reasoning.delta"
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; ordinal: number; delta: string }
}

export type SessionToolInputDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.input.delta"
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; delta: string }
}

export type SessionToolProgress = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.progress"
  location?: LocationRef
  data: { sessionID: SessionID; assistantMessageID: SessionMessageID; id: string; metadata: { [x: string]: JsonValue } }
}

export type SessionCompactionDelta = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.compaction.delta"
  location?: LocationRef
  data: { sessionID: SessionID; text: string }
}

export type FilesystemChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "filesystem.changed"
  location?: LocationRef
  data: { file: string; event: "add" | "change" | "unlink" }
}

export type ReferenceUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "reference.updated"
  location?: LocationRef
  data: {}
}

export type PermissionAsked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "permission.asked"
  location?: LocationRef
  data: {
    id: PermissionID
    sessionID: SessionID
    action: string
    resources: Array<string>
    save?: Array<string>
    metadata?: { [x: string]: any }
    source?: PermissionSource
    message?: string
  }
}

export type PermissionReplied = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "permission.replied"
  location?: LocationRef
  data: { sessionID: SessionID; requestID: PermissionID; reply: PermissionReply }
}

export type PluginUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "plugin.updated"
  location?: LocationRef
  data: {}
}

export type ProjectUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "project.updated"
  location?: LocationRef
  data: {
    id: ProjectID
    canonical: AbsolutePath
    vcs?: ProjectVcs
    name?: string
    icon?: ProjectIcon
    commands?: ProjectCommands
    time: ProjectTime
    sandboxes: Array<string>
  }
}

export type WorktreeUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "worktree.updated"
  location?: LocationRef
  data: { projectID: ProjectID }
}

export type WorktreeResolved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "worktree.resolved"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { projectID: ProjectID; directory: AbsolutePath; previous: ProjectID; adopted?: Array<ProjectID> }
}

export type CommandUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "command.updated"
  location?: LocationRef
  data: {}
}

export type ConfigUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "config.updated"
  location?: LocationRef
  data: {}
}

export type SkillUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "skill.updated"
  location?: LocationRef
  data: {}
}

export type PtyExited = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.exited"
  location?: LocationRef
  data: { id: PtyID; exitCode: number }
}

export type PtyDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.deleted"
  location?: LocationRef
  data: { id: PtyID }
}

export type PersistentPtyRemoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "persistent-pty.removed"
  location?: LocationRef
  data: { sessionID: SessionID; ptyID: PtyID }
}

export type ShellCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "shell.created"
  location?: LocationRef
  data: { info: ShellInfo }
}

export type ShellExited = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "shell.exited"
  location?: LocationRef
  data: { id: ShellID; exit?: number; status: "running" | "exited" | "timeout" | "killed" }
}

export type ShellDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "shell.deleted"
  location?: LocationRef
  data: { id: ShellID }
}

export type FormCancelled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "form.cancelled"
  location?: LocationRef
  data: { id: FormID; sessionID: string }
}

export type WebsearchUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "websearch.updated"
  location?: LocationRef
  data: {}
}

export type ExperimentalPushUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "experimental.push.updated"
  location?: LocationRef
  data: {}
}

export type ArtifactUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "artifact.updated"
  location?: LocationRef
  data: {}
}

export type SessionAssetAdded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.asset.added"
  location?: LocationRef
  data: { sessionID: SessionID; asset: SessionAssetInfo }
}

export type SessionAssetUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.asset.updated"
  location?: LocationRef
  data: { sessionID: SessionID; asset: SessionAssetInfo }
}

export type SessionAssetRemoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.asset.removed"
  location?: LocationRef
  data: { sessionID: SessionID; assetID: string }
}

export type SessionStatusUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.status"
  location?: LocationRef
  data: { sessionID: SessionID; status: SessionStatus }
}

export type SessionIdle = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.idle"
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type TuiPromptAppend = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.prompt.append"
  location?: LocationRef
  data: { text: string }
}

export type TuiCommandExecute = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.command.execute"
  location?: LocationRef
  data: {
    command:
      | "session.list"
      | "session.new"
      | "session.interrupt"
      | "session.background"
      | "session.compact"
      | "session.page.up"
      | "session.page.down"
      | "session.line.up"
      | "session.line.down"
      | "session.half.page.up"
      | "session.half.page.down"
      | "session.first"
      | "session.last"
      | "prompt.clear"
      | "prompt.submit"
      | "agent.cycle"
      | (string & {})
  }
}

export type TuiToastShow = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.toast.show"
  location?: LocationRef
  data: {
    title?: string
    message: string
    variant: "info" | "success" | "warning" | "error"
    duration?: number | undefined
  }
}

export type TuiSessionSelect = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "tui.session.select"
  location?: LocationRef
  data: { sessionID: SessionID }
}

export type InstallationUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "installation.updated"
  location?: LocationRef
  data: { version: string }
}

export type InstallationUpdateAvailable = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "installation.update-available"
  location?: LocationRef
  data: { version: string }
}

export type VcsBranchUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "vcs.branch.updated"
  location?: LocationRef
  data: { branch?: string }
}

export type McpStatusChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "mcp.status.changed"
  location?: LocationRef
  data: { server: string }
}

export type McpResourcesChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "mcp.resources.changed"
  location?: LocationRef
  data: { server: string }
}

export type ExperimentalMcpEvent = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "experimental.mcp.event"
  location?: LocationRef
  data: {
    id: string
    server: string
    name: string
    eventId: string
    timestamp: string
    data: JsonValue
    cursor: string | null
    truncated?: boolean | undefined
  }
}

export type OrchestrationRunStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.run.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    callerSessionID: SessionID
    mission: string
    route: OrchestrationRoute
    directory?: string
    pick?: OrchestrationPick
  }
}

export type OrchestrationNodeStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.node.started"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID: SessionID
    parentSessionID: SessionID
    nodeID: string
    template: OrchestrationTemplateRole
    tier: OrchestrationTier
    hops: number
    skill?: string
    model?: string
  }
}

export type OrchestrationNodePromoted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.node.promoted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID: SessionID
    from: OrchestrationTier
    to: OrchestrationTier
    fingerprint: string
  }
}

export type OrchestrationNodeRecovered = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.node.recovered"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID: SessionID
    attempt: number
    strategy: OrchestrationRecoveryStrategy
    reason: string
  }
}

export type OrchestrationNodeTainted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.node.tainted"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { runID: OrchestrationRunID; sessionID: SessionID; tool: string; markers: Array<string> }
}

export type OrchestrationNodeEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.node.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID: SessionID
    outcome: OrchestrationOutcome
    attempts: number
    contractVersion: number
    verifierSessionIDs: Array<SessionID>
    summary?: string
  }
}

export type OrchestrationVerifierStarted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.verifier.started"
  location?: LocationRef
  data: { runID: OrchestrationRunID; sessionID: SessionID; nodeID: string; parentSessionID: SessionID }
}

export type OrchestrationVerifierEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.verifier.ended"
  location?: LocationRef
  data: { runID: OrchestrationRunID; sessionID: SessionID; nodeID: string; pass: boolean }
}

export type OrchestrationRunEnded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.run.ended"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { runID: OrchestrationRunID; outcome: OrchestrationOutcome; reason: OrchestrationEndReason }
}

export type OrchestrationLessonRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.lesson.recorded"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { runID: OrchestrationRunID; lessonID: string; nodeID: string; paths: Array<string>; text: string }
}

export type OrchestrationLessonsPruned = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.lessons.pruned"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { runID: OrchestrationRunID; lessonIDs: Array<string> }
}

export type OrchestrationNodeSigned = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.node.signed"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    nodeID: string
    gate: string
    decision: OrchestrationSignoffDecision
    callerSessionID: SessionID
  }
}

export type OrchestrationWorkOrderIssued = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "orchestration.work_order.issued"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    key: string
    sessionID: SessionID
    nodeID: string
    title: string
    steps: Array<string>
    safety: Array<string>
  }
}

export type BlackboardWritten = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "blackboard.written"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    entryID: OrchestrationBlackboardEntryID
    kind: OrchestrationBlackboardEntryKind
    scope: string
    key: string
    revision: number
    status: OrchestrationEpistemicStatus
    verified: boolean
    handle: OrchestrationBlackboardRef
  }
}

export type BlackboardPromoted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "blackboard.promoted"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    entryID: OrchestrationBlackboardEntryID
    supersededEntryID: OrchestrationBlackboardEntryID
    evidenceID: OrchestrationVerificationEvidenceID
    revision: number
    handle: OrchestrationBlackboardRef
  }
}

export type BlackboardSuperseded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "blackboard.superseded"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    previousEntryID: OrchestrationBlackboardEntryID
    replacementEntryID: OrchestrationBlackboardEntryID
    revision: number
  }
}

export type BlackboardContradiction = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "blackboard.contradiction"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    entryID: OrchestrationBlackboardEntryID
    contradictsEntryID: OrchestrationBlackboardEntryID
    scope: string
    key: string
    authorNodeID: string
  }
}

export type ArtifactRegistered = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "artifact.registered"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    artifactID: OrchestrationArtifactRecordID
    logicalKey: string
    version: number
    sha256: OrchestrationSha256Hex
    uri: OrchestrationArtifactRef
    versionedUri: string
    canonical: boolean
  }
}

export type ArtifactInvalidated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "artifact.invalidated"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    rootArtifactID: OrchestrationArtifactRecordID
    affectedArtifactIDs: Array<OrchestrationArtifactRecordID>
    reason: string
  }
}

export type ArtifactVerified = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "artifact.verified"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    artifactID: OrchestrationArtifactRecordID
    evidenceIDs: Array<OrchestrationVerificationEvidenceID>
    sha256: OrchestrationSha256Hex
  }
}

export type ArtifactRegenerationRequested = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "artifact.regeneration_requested"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    sessionID?: SessionID
    triggerArtifactID: OrchestrationArtifactRecordID
    affectedArtifactIDs: Array<OrchestrationArtifactRecordID>
    reason: string
  }
}

export type ArtifactRemoved = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "artifact.removed"
  location?: LocationRef
  data: {
    runID: OrchestrationRunID
    artifactIDs: Array<OrchestrationArtifactRecordID>
    path: string
    fileDeleted: boolean
  }
}

export type ExecutiveDecided = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "executive.decided"
  location?: LocationRef
  data: {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    decisionID: OrchestrationExecutiveDecisionID
    mode: OrchestrationExecutiveMode
    previousMode?: OrchestrationExecutiveMode
    revision: OrchestrationRevision
    objective: string
    reason: string
    at: number
  }
}

export type ExecutiveContractRevised = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "executive.contract.revised"
  location?: LocationRef
  data: {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    revision: OrchestrationRevision
    amendment: string
    mode: OrchestrationExecutiveMode
    affectedTasks: Array<string>
    invalidatedArtifacts: Array<string>
    at: number
  }
}

export type ContextAssembled = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "context.assembled"
  location?: LocationRef
  data: {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    mode: OrchestrationExecutiveMode
    totalTokens: number
    budgetTokens: number
    retrievedCount: number
    maskedCount: number
    deduplicatedCount: number
    conflictsCount: number
    exceededSoftTarget: boolean
    at: number
  }
}

export type ContextCompacted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "context.compacted"
  location?: LocationRef
  data: {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    capsuleID: string
    tokensBefore: number
    tokensAfter: number
    restoredRequirements: number
    at: number
  }
}

export type ContextTransferred = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "context.transferred"
  location?: LocationRef
  data: {
    sessionID?: SessionID
    runID?: OrchestrationRunID
    kind: string
    fromActor: string
    toActor: string
    unloadedSkills: Array<string>
    at: number
  }
}

export type ContextConflict = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "context.conflict"
  location?: LocationRef
  data: { sessionID?: SessionID; runID?: OrchestrationRunID; conflictCount: number; detail: string; at: number }
}

export type HarnessVersionRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.version.recorded"
  location?: LocationRef
  data: {
    person: HarnessIdentityPersonID
    sessionID?: SessionID
    versionID: string
    parent?: string
    kind: "code" | "skill" | "mcp" | "plugin" | "config" | "flag" | "rollback"
    summary: string
  }
}

export type HarnessSkillAdmitted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.skill.admitted"
  location?: LocationRef
  data: { person: HarnessIdentityPersonID; name: string; hash: string }
}

export type LearningJobChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "learning.job.changed"
  location?: LocationRef
  data: { jobID: string; projectID: string; kind: LearningJobKind; status: LearningJobStatus; captured: number }
}

export type LearningProcedureChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "learning.procedure.changed"
  location?: LocationRef
  data: { procedureID: string; projectID: string; version: number; status: LearningProcedureStatus; reason: string }
}

export type RuntimeOperationChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "runtime.operation.changed"
  location?: LocationRef
  data: {
    operationID: string
    class: RuntimeOperationClass
    status: RuntimeOperationStatus
    progress?: RuntimeProgress
  }
}

export type RuntimeViewChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "runtime.view.changed"
  location?: LocationRef
  data: { sessionID: string; revision: number }
}

export type EvolutionMissionChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "evolution.mission.changed"
  location?: LocationRef
  data: { missionID: string; status: EvolutionMissionStatus; revision: number }
}

export type EvolutionStepChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "evolution.step.changed"
  location?: LocationRef
  data: { missionID: string; name: EvolutionStepName; status: EvolutionStepStatus }
}

export type EvolutionReleaseChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "evolution.release.changed"
  location?: LocationRef
  data: { releaseID: string; missionID: string; status: string; operation: string }
}

export type ControlStopFinished = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "control.stop.finished"
  location?: LocationRef
  data: { reportID: string; scope: string; halted: boolean; residual: number }
}

export type ControlHaltChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "control.halt.changed"
  location?: LocationRef
  data: { halted: boolean }
}

export type ControlBackupChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "control.backup.changed"
  location?: LocationRef
  data: { backupID: string; status: string }
}

export type ControlConnectivityChanged = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "control.connectivity.changed"
  location?: LocationRef
  data: { online: boolean; offlineMode: boolean; ollama: boolean }
}

export type ExperimentalSpaceResync = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "experimental.space.resync"
  location?: LocationRef
  data: { space: SpaceName }
}

export type ExperimentalSpaceUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "experimental.space.updated"
  location?: LocationRef
  data: { space: SpaceName; key: SpaceKey; value: SpaceValue; revision: SpaceRevision }
}

export type ExperimentalSpaceDeleted = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "experimental.space.deleted"
  location?: LocationRef
  data: { space: SpaceName; key: SpaceKey; revision: SpaceRevision }
}

export type SessionToolSuccess = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.success"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    content: [ToolContent1, ...Array<ToolContent1>]
    metadata?: { [x: string]: JsonValue }
    executed: boolean
    native?: SessionMessageNative1
  }
}

export type SessionToolFailed = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.tool.failed"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    assistantMessageID: SessionMessageID
    id: string
    error: SessionStructuredError
    content?: [ToolContent1, ...Array<ToolContent1>]
    metadata?: { [x: string]: JsonValue }
    executed: boolean
    native?: SessionMessageNative1
  }
}

export type SessionMessageToolStateCompleted1 = {
  status: "completed"
  input: { [x: string]: any }
  content: [ToolContent1, ...Array<ToolContent1>]
  metadata?: { [x: string]: JsonValue }
}

export type SessionMessageToolStateError1 = {
  status: "error"
  input: { [x: string]: any }
  error: SessionStructuredError
  content?: [ToolContent1, ...Array<ToolContent1>]
  metadata?: { [x: string]: JsonValue }
}

export type GenerateTranscriptionResponse = { data: GenerateTranscriptionResult }

export type GenerateVideoCreateResponse = { data: GenerateVideoRunning }

export type BlobInfo = BlobImage | BlobVideo | BlobAudio | BlobFile

export type GenerateDecisionAnswer =
  | GeneratePredicateAnswer
  | GenerateChoiceAnswer
  | GenerateScoreAnswer
  | GenerateErrorAnswer

export type VoiceModelsResponse = { data: { models: Array<VoiceModel>; default?: string | undefined } }

export type VoiceSessionResponse = { data: { transport: VoiceTransport } }

export type CredentialValue = CredentialOAuth | CredentialKey | CredentialExternal

export type ConnectionInfo = ConnectionCredentialInfo | ConnectionEnvInfo

export type PtyCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.created"
  location?: LocationRef
  data: { info: Pty }
}

export type PtyUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "pty.updated"
  location?: LocationRef
  data: { info: Pty }
}

export type PersistentPtyAdded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "persistent-pty.added"
  location?: LocationRef
  data: { sessionID: SessionID; terminal: PersistentPtyInfo }
}

export type PersistentPtyUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "persistent-pty.updated"
  location?: LocationRef
  data: { sessionID: SessionID; terminal: PersistentPtyInfo }
}

export type PersistentPtySnapshot = {
  info: PersistentPtyInfo
  text: string
  checkpoint: string
  cursor: { x: number; y: number }
}

export type JobInfo = JobShell | JobSubagent | JobImage | JobVideo | JobCodeMode

export type FormField1 =
  | FormStringField1
  | FormNumberField1
  | FormIntegerField1
  | FormBooleanField1
  | FormMultiselectField1
  | FormExternalField

export type FormReplied = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "form.replied"
  location?: LocationRef
  data: { id: FormID; sessionID: string; answer: FormAnswer1 }
}

export type HarnessSkillLoaded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.skill.loaded"
  location?: LocationRef
  data: { identity: HarnessIdentityInfo; name: string; hash: string }
}

export type HarnessActionDecided = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.action.decided"
  location?: LocationRef
  data: {
    identity: HarnessIdentityInfo
    action: string
    resource: string
    decision: "allow" | "ask" | "deny"
    reason: string
  }
}

export type HarnessChangeRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.change.recorded"
  location?: LocationRef
  data: { identity: HarnessIdentityInfo; tool: string; paths: Array<string>; changeID: string }
}

export type HarnessVerdictRecorded = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.verdict.recorded"
  location?: LocationRef
  data: { identity: HarnessIdentityInfo; pass: boolean; findings: number }
}

export type HarnessAutomationRan = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.automation.ran"
  location?: LocationRef
  data: { identity: HarnessIdentityInfo; automationID: string; outcome: "completed" | "failed" | "skipped" }
}

export type HarnessLaptopControl = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.laptop.control"
  location?: LocationRef
  data: { identity: HarnessIdentityInfo; state: "started" | "stopped"; device?: string }
}

export type HarnessBudgetThreshold = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.budget.threshold"
  location?: LocationRef
  data: {
    identity: HarnessIdentityInfo
    scope: "session" | "chain" | "person"
    unit?: "usd" | "tokens"
    used: number
    limit: number
    percent: number
  }
}

export type HarnessUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "harness.updated"
  location?: LocationRef
  data: { identity: HarnessIdentityInfo; revision: number }
}

export type SpaceSnapshot = {
  type: "snapshot"
  space: SpaceName
  epoch: SpaceEpoch
  revision: SpaceRevision
  entries: Array<SpaceEntry>
  cursor: SpaceCursor
  next?: SpaceCursor
}

export type SpaceDelta = {
  type: "delta"
  space: SpaceName
  epoch: SpaceEpoch
  revision: SpaceRevision
  entries: Array<SpaceEntry>
  cursor: SpaceCursor
  next?: SpaceCursor
  deleted: Array<SpaceKey>
}

export type AutomationTrigger =
  | AutomationTriggerAt
  | AutomationTriggerEvery
  | AutomationTriggerCron
  | AutomationTriggerEvent

export type ArtifactContent = {
  info: ArtifactInfo
  files: { [x: string]: string }
  omitted: { [x: string]: number }
  source: "live" | "snapshot"
}

export type MachineInfo = { id: string; status: MachineStatus }

export type PushDevice = {
  id: PushDeviceID
  name: string
  platform: PushPlatform
  expiresAt: number
  settings: PushDeviceSettings
  paused: boolean
  sessions: { [x: string]: PushBell }
  time: { created: number; updated: number }
}

export type RuntimeStatus = {
  interactive: boolean
  capacity: number
  classes: Array<RuntimeClassState>
  operations: Array<RuntimeOperation>
}

export type RuntimeViewStateWrite = { saved: boolean; record: RuntimeViewStateRecord }

export type OrchestrationManifest = {
  run: OrchestrationRunRecord
  nodes: Array<OrchestrationNodeRecord>
  workOrders: Array<OrchestrationWorkOrder>
  signoffs?: Array<OrchestrationSignoff>
}

export type OrchestrationFailureRecord = {
  schemaVersion?: number | null
  id: OrchestrationFailureRecordID
  runID: OrchestrationRunID
  nodeID?: string
  taskID?: OrchestrationTaskID
  sessionID?: SessionID
  agent?: string
  model?: string
  skill?: string
  tool?: string
  operation?: string
  kind: OrchestrationFailureKind
  failureClass: OrchestrationFailureClass
  symptoms: Array<string>
  fingerprint: string
  evidenceIDs: Array<OrchestrationVerificationEvidenceID>
  evidenceRefs: Array<string>
  attemptedStrategy?: OrchestrationRecoveryAction
  retryHistory: Array<OrchestrationFailureAttempt>
  cause?: OrchestrationFailureCause
  recovery?: OrchestrationFailureRecovery
  timestamp: number
}

export type OrchestrationRecoveryInsight = {
  runID?: OrchestrationRunID
  timeline: Array<OrchestrationRecoveryTimelineEntry>
  steps: Array<OrchestrationRecoveryStep>
  effectiveness: Array<OrchestrationRecoveryEffectiveness>
  providers: Array<OrchestrationReliabilityScore>
  tools: Array<OrchestrationReliabilityScore>
  locks: Array<OrchestrationLockFinding>
  issues: Array<OrchestrationRecoveryIssue>
}

export type OrchestrationProvenance = {
  source: OrchestrationProvenanceSource
  actor: string
  nodeID?: string
  sessionID?: SessionID
  skillID?: string
  skillVersion?: string
  model?: string
  tool?: string
  causationID?: string
  sourceRefs?: Array<OrchestrationResourceRef>
}

export type OrchestrationVerificationFinding = {
  severity: OrchestrationVerificationFindingSeverity
  message: string
  criterion?: string
  location?: string
  evidenceRef?: OrchestrationResourceRef
}

export type OrchestrationMissionCapsule = {
  schemaVersion?: number | null
  capsuleID: string
  sessionID: string
  runID?: OrchestrationRunID
  contractRevision: OrchestrationRevision
  mode: OrchestrationExecutiveMode
  objective: string
  requirements: Array<string>
  assumptions: Array<OrchestrationAssumption>
  activeSkills: Array<OrchestrationActiveSkillRef>
  blackboardRefs: Array<string>
  artifactRefs: Array<string>
  evidenceRefs: Array<string>
  pendingOperationRefs: Array<string>
  lessonRefs: Array<string>
  historicalRefs: Array<string>
  taskSummary?: string
  restoredAt?: number
  createdAt: number
}

export type OrchestrationSkillAllocation = {
  topology: OrchestrationKeelAllocationTopology
  skills: Array<string>
  isolation?: OrchestrationIsolationMetadata
}

export type OrchestrationMemorySearchResponse = {
  items: Array<OrchestrationRetrievedKnowledgeItem>
  conflicts: Array<OrchestrationMemoryConflict>
  total: number
}

export type KnowledgeStatus = {
  available: boolean
  reason?: string
  sources: Array<KnowledgeSource>
  documents: { [x: string]: number | "Infinity" | "-Infinity" | "NaN" }
  chunks: number | "Infinity" | "-Infinity" | "NaN"
  failures: Array<KnowledgeFailure>
}

export type KnowledgeSearchResult = {
  hits: Array<KnowledgeHit>
  refinements: Array<string>
  related: Array<string>
  contradictions: Array<KnowledgeContradiction>
  nextCursor?: string
  notice: string
}

export type LearningJob = {
  id: string
  kind: LearningJobKind
  projectID: string
  payload: LearningJobPayload
  status: LearningJobStatus
  attempts: number
  captured: number
  error?: string
  timeCreated: number
  timeUpdated: number
}

export type LearningEntry = {
  handle: string
  scope: string
  key: string
  kind: LearningExperienceKind
  text: string
  trust: LearningTrust
  tier: LearningTier
  provenance: LearningProvenance
  timeCreated: number
  timeUpdated: number
}

export type LearningProcedureDetail = {
  current: LearningProcedure
  versions: Array<LearningProcedure>
  evaluations: Array<LearningEvaluation>
}

export type EvolutionMission = {
  id: string
  projectID: string
  status: EvolutionMissionStatus
  revision: number
  branch: string
  base?: string
  contract: EvolutionContract
  pins?: EvolutionPins
  snapshot?: EvolutionSnapshotSummary
  candidate?: EvolutionCandidatePaths
  operationID?: string
  developmentSessionID?: string
  runtime?: EvolutionRuntime
  contractRevision?: number
  reason?: string
  authorizedAt?: number
  authorizationExpiresAt?: number
  timeCreated: number
  timeUpdated: number
}

export type EvolutionVerificationReport = {
  missionID: string
  commit: string
  tree: string
  base: string
  contractRevision: number
  buildHash: string
  environment: { [x: string]: string }
  status: "running" | "passed" | "failed"
  checks: Array<EvolutionVerificationCheck>
  startedAt: number
  finishedAt?: number
  fresh?: boolean
}

export type EvolutionRelease = {
  id: string
  missionID: string
  status: EvolutionReleaseStatus
  approval: EvolutionReleaseApproval
  base: string
  mergedCommit?: string
  mergedTree?: string
  mode?: "supervisor" | "checkout" | "direct"
  gates: Array<EvolutionVerificationCheck>
  health: Array<EvolutionVerificationCheck>
  blockers: Array<string>
  checkpoint?: string
  sessionRevisions?: Array<{ id: string; updated: number }>
  journal?: Array<string>
  reconciliations: number
  rollbackOf?: string
  restoreConfig?: boolean
  progress: Array<EvolutionReleaseStep>
  reason?: string
  timeCreated: number
  timeUpdated: number
}

export type EvolutionReleaseManifest = {
  id: string
  missionID: string
  sourceCommit: string
  sourceTree: string
  executable: { kind: "source" | "none"; folder: string; entry: string; hash: string }
  assets: { files: number; hash: string }
  provenance: {
    candidateCommit: string
    base: string
    approvedAt: number
    builder: { [x: string]: string }
    gatesDigest: string
  }
  dependencies: { lockHash: string; packages: { [x: string]: string }; inventoryHash?: string }
  protocolHash: string
  schemaVersion: string
  migrations: Array<string>
  config: { [x: string]: string }
  gates: Array<EvolutionVerificationCheck>
  health: Array<EvolutionVerificationCheck>
  activations: Array<{
    at: number
    action: "activated" | "rolled_back_to" | "superseded" | "rolled_back_from"
    detail: string
  }>
  status: "current" | "retained" | "pruned"
  signature: string
}

export type ControlStopReport = {
  id: string
  scope: ControlStopScope
  sessionID?: string
  reason: string
  startedAt: number | "Infinity" | "-Infinity" | "NaN"
  finishedAt: number | "Infinity" | "-Infinity" | "NaN"
  halted: boolean
  checkpoint?: string
  items: Array<ControlStopItem>
  residual: Array<string>
}

export type ControlConnectivity = {
  online: boolean
  offlineMode: boolean
  ollama: { reachable: boolean; models: Array<string>; url: string }
  checkedAt: number
  blockers: Array<string>
  deferred: Array<ControlDeferredWork>
}

export type ContextFilesInspector = {
  sessionID: string
  scope: ContextFilesScopeKind
  revision: number | "Infinity" | "-Infinity" | "NaN"
  files: Array<ContextFilesFileInfo>
  loaded: Array<ContextFilesInspectorItem>
  referenced: Array<ContextFilesInspectorItem>
  available: Array<ContextFilesInspectorItem>
  outdated: Array<ContextFilesInspectorItem>
  pinned: Array<ContextFilesInspectorItem>
  unauthorized: Array<ContextFilesInspectorItem>
  fetch: Array<string>
}

export type ContextFilesMission = {
  sessionID: SessionID
  projectID: string
  revision: number | "Infinity" | "-Infinity" | "NaN"
  objective: string
  mode?: string
  requirements: Array<ContextFilesRequirement>
  assumptions: Array<string>
  amendment: string
  actor: "user" | "executive"
  changed: { added: Array<string>; changed: Array<string>; removed: Array<string>; objective: boolean }
  impact: ContextFilesImpact
  time: number | "Infinity" | "-Infinity" | "NaN"
}

export type ContextFilesReadResult = {
  file: ContextFilesFileInfo
  section?: string
  content: string
  entries: Array<ContextFilesEntry>
  truncated: boolean
  nextCursor?: string
  outdated: boolean
  requestedVersion?: string
  notice: string
}

export type IntelligenceProjectProfile = {
  root: string
  fingerprint: string
  scannedAt: number | "Infinity" | "-Infinity" | "NaN"
  findings: Array<IntelligenceFinding>
  projects: Array<IntelligenceSubProject>
  monorepo: boolean
  workloads: Array<IntelligenceWorkload>
  recommendations: Array<IntelligenceRecommendation>
  requirements: Array<IntelligenceRequirement>
  extensions: { [x: string]: number | "Infinity" | "-Infinity" | "NaN" }
  warnings: Array<string>
  stats: { files: number | "Infinity" | "-Infinity" | "NaN"; truncated: boolean; reread: Array<string> }
  known: boolean
  drift?: IntelligenceDrift
  summary: string
}

export type HarnessSnapshotInfo = {
  sessionID: SessionID
  revision: number
  updated: number
  status: HarnessSnapshotStatus
  activity: { steps: number; lastStepAt?: number; lastFinish?: string; lastError?: string }
  children: Array<HarnessSnapshotChild>
  progress: { open: number; satisfied: number; waived: number; parts: Array<HarnessSnapshotPart> }
  context: TokenUsageInfo
  cost: {
    usd: number
    unpricedTokens?: number
    children?: { sessions: number; usd: number; unpricedTokens?: number }
    budget?: {
      scope: "session" | "chain" | "person"
      unit?: "usd" | "tokens"
      used: number
      limit: number
      percent: number
    }
  }
  checkpoint?: { at: number; reason: "auto" | "manual" }
  asks: Array<HarnessSnapshotAsk>
  route?: OrchestrationRoute
}

export type SessionInboxMove = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "move"
  delivery: SessionInboxDelivery
  payload: SessionInboxMovePayload
}

export type ReferenceInfo = {
  name: string
  path: AbsolutePath
  description?: string
  hidden?: boolean
  source: ReferenceSource
}

export type SessionMessageCompaction =
  | SessionMessageCompactionRunning
  | SessionMessageCompactionCompleted
  | SessionMessageCompactionFailed

export type SessionStatsInfo = {
  range: { from: number; to: number }
  sessions: number
  subagents: number
  prompts: number
  steps: number
  tokens: TokenUsageInfo
  cost: MoneyUSD
  unpricedTokens?: number
  tools: SessionStatsTools
  activeDays: number
  streak: number
  activity: Array<SessionStatsActivity>
  models: Array<SessionStatsModelUsage>
}

export type ProviderRequest = {
  settings: ProviderSettings
  headers: { [x: string]: string }
  body: { [x: string]: any }
}

export type ProviderInfo = {
  id: ProviderID
  canonical?: ProviderID
  integrationID?: IntegrationID
  name: string
  activation: "auto" | "enabled" | "disabled"
  package: string
  compatibility?: ProviderCompatibility
  settings?: ProviderSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: any }
  experimental?: { identity?: string }
}

export type ModelInfo = {
  id: string
  modelID: string
  providerID: ProviderID
  canonical?: ProviderID
  type?: ModelType
  family?: string
  name: string
  compatibility?: ModelCompatibility
  package?: string
  realtime?: ModelRealtime
  settings?: ModelSettings
  headers?: { [x: string]: string }
  body?: { [x: string]: any }
  capabilities: ModelCapabilities
  variants: Array<ModelVariant>
  experimental?: { speed?: ModelSpeed; promotion?: ModelPromotion; defaultVariant?: string }
  time: { released: number }
  cost: Array<ModelCost>
  status: "alpha" | "beta" | "deprecated" | "active"
  enabled: boolean
  limit: { context: number; input?: number; output: number }
}

export type SessionInfo = {
  id: SessionID
  parentID?: SessionID
  fork?: { sessionID: SessionID; boundary: SessionForkBoundary }
  projectID: ProjectID
  agent?: AgentID
  model?: ModelRef
  cost: MoneyUSD
  unpricedTokens?: number
  tokens: TokenUsageInfo
  outcome?: "succeeded" | "failed" | "interrupted"
  time: { created: number; updated: number; busy?: number; idle?: number; viewed?: number; archived?: number }
  title?: string
  subpath?: RelativePath
  metadata?: SessionMetadata
  permissions?: PermissionRuleset
  revert?: SessionRevert
  location: LocationPublicRef
}

export type SessionCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.created"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    projectID: ProjectID
    location: LocationRef
    subpath?: RelativePath
    parentID?: SessionID
    slug: string
    title?: string
    agent?: AgentID
    model?: ModelRef
    metadata?: SessionMetadata
    permissions?: PermissionRuleset
    version: string
  }
}

export type SessionPermissions = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.permissions"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; permissions: PermissionRuleset }
}

export type SessionForked = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.forked"
  durable: { aggregateID: string; seq: EventSeq; version: 2 }
  location?: LocationRef
  data: {
    sessionID: SessionID
    parentID: SessionID
    boundary: SessionForkBoundary
    instructions?: { [x: InstructionKey]: InstructionHash }
    instructionEntries?: InstructionEntrySnapshot
    worker?: { parentID?: SessionID; title: string; permissions: PermissionRuleset }
  }
}

export type ConfigEntry =
  | {
      type: "document"
      path?: AbsolutePath
      info: {
        $schema?: string
        shell?: string
        model?: ConfigModelShort | { providerID: string; model: string; variant?: string }
        default_agent?: string
        update?: "disable" | "notify" | "auto"
        share?: "manual" | "auto" | "disabled"
        enterprise?: { url?: string }
        username?: string
        timezone?: string
        automations?: boolean
        permissions?: PermissionRuleset
        policies?: Array<{
          action:
            | "provider.use"
            | "tool.use"
            | "experimental.tool.auto"
            | "experimental.permission.save"
            | "experimental.server.pair"
            | "integration.connect"
            | "integration.use"
            | "mcp.use"
            | "skill.use"
            | "plugin.use"
            | "websearch.use"
          resource: string
          effect: "allow" | "deny"
        }>
        agents?: {
          [x: string]: {
            model?: ConfigModelShort | { providerID: string; model: string; variant?: string }
            request?: { headers?: { [x: string]: string }; body?: { [x: string]: JsonValue } }
            system?: string
            description?: string
            mode?: "subagent" | "primary" | "all"
            hidden?: boolean
            color?: string
            steps?: number
            disabled?: boolean
            permissions?: PermissionRuleset
          }
        }
        snapshots?: boolean
        watcher?: { ignore?: Array<string> }
        formatter?:
          | boolean
          | {
              [x: string]: {
                disabled?: boolean
                command?: Array<string>
                environment?: { [x: string]: string }
                extensions?: Array<string>
              }
            }
        lsp?:
          | boolean
          | {
              [x: string]:
                | { disabled: true }
                | {
                    command: Array<string>
                    extensions?: Array<string>
                    disabled?: boolean
                    env?: { [x: string]: string }
                    initialization?: { [x: string]: JsonValue }
                  }
            }
        media?: {
          image?: { auto_resize?: boolean; max_width?: number; max_height?: number; max_base64_bytes?: number }
        }
        tool_output?: { max_lines?: number; max_bytes?: number }
        mcp?: {
          timeout?: { startup?: number; catalog?: number; execution?: number }
          servers?: {
            [x: string]:
              | {
                  type: "local"
                  command: Array<string>
                  cwd?: string
                  environment?: { [x: string]: string }
                  disabled?: boolean
                  codemode?: boolean
                  allow_tools?: Array<string>
                  deny_tools?: Array<string>
                  timeout?: { startup?: number; catalog?: number; execution?: number }
                  protocol?: McpProtocol
                  pool?: boolean
                }
              | {
                  type: "remote"
                  url: string
                  headers?: { [x: string]: string }
                  oauth?:
                    | {
                        client_id?: string
                        client_secret?: string
                        scope?: string
                        callback_port?: number
                        redirect_uri?: string
                        auth_server_metadata_url?: string
                      }
                    | false
                  identity?: string
                  disabled?: boolean
                  codemode?: boolean
                  allow_tools?: Array<string>
                  deny_tools?: Array<string>
                  timeout?: { startup?: number; catalog?: number; execution?: number }
                  protocol?: McpProtocol
                  pool?: boolean
                }
          }
        }
        compaction?: {
          auto?: boolean
          background?: boolean
          keep?: { tokens?: number }
          buffer?: ConfigCompactionPercent | number
          threshold?: ConfigCompactionPercent
          trigger?: number
          rollover?: { share?: ConfigCompactionPercent; tokens?: number; compactions?: number; steps?: number }
        }
        skills?: Array<string>
        commands?: {
          [x: string]: {
            template: string
            description?: string
            agent?: string
            model?: ConfigModelShort | { providerID: string; model: string; variant?: string }
            subagent?: boolean
            subtask?: boolean
          }
        }
        instructions?: Array<string>
        references?: {
          [x: string]:
            | string
            | { repository: string; branch?: string; description?: string; hidden?: boolean }
            | { path: string; description?: string; hidden?: boolean }
        }
        websearch?: false | { provider: "random" | WebSearchID }
        plugins?: Array<string | { package: string; options?: { [x: string]: JsonValue } }>
        worktree?: ConfigWorktree
        warming?: boolean | { prompt?: string; interval?: "auto" | (string & {}); duration?: string }
        providers?: {
          [x: string]: {
            canonical?: ProviderID
            name?: string
            env?: Array<string>
            package?: string
            compatibility?: ProviderCompatibility
            settings?: ConfigProviderSettings
            headers?: { [x: string]: string }
            body?: { [x: string]: JsonValue }
            identity?: string
            discovery?: { format: ConfigProviderDiscoveryFormat; path?: string }
            models?: {
              [x: string]: {
                modelID?: string
                type?: ModelType
                family?: string
                name?: string
                releaseDate?: string
                compatibility?: ModelCompatibility
                package?: string
                realtime?: ModelRealtime
                settings?: ConfigModelSettings
                headers?: { [x: string]: string }
                body?: { [x: string]: JsonValue }
                capabilities?: ConfigModelCapabilities
                variants?: Array<{
                  id: string
                  settings?: ConfigModelVariantSettings
                  headers?: { [x: string]: string }
                  body?: { [x: string]: JsonValue }
                }>
                cost?:
                  | {
                      tier?: { type: "context"; size: number }
                      input: MoneyUSDPerMillionTokens
                      output: MoneyUSDPerMillionTokens
                      cache?: { read?: MoneyUSDPerMillionTokens; write?: MoneyUSDPerMillionTokens }
                    }
                  | Array<{
                      tier?: { type: "context"; size: number }
                      input: MoneyUSDPerMillionTokens
                      output: MoneyUSDPerMillionTokens
                      cache?: { read?: MoneyUSDPerMillionTokens; write?: MoneyUSDPerMillionTokens }
                    }>
                disabled?: boolean
                limit?: { context?: number; input?: number; output?: number }
              }
            }
          }
        }
        identities?: {
          [x: string]:
            | {
                type: "oidc"
                name: string
                issuer: string
                client_id: string
                client_secret?: string
                scope?: string
                token?: ConfigIdentityToken
                callback_port?: number
                redirect_uri?: string
              }
            | { type: "command"; name: string; command: Array<string> }
        }
        experimental?: {
          portable_shell_scanner?: boolean
          codemode_vm?: boolean
          verify_min?: boolean
          loop_guard?: boolean
          policy_point?: boolean
          quarantine?: boolean
          skill_pool?: boolean
          session_tools?: boolean
          all_flags?: boolean
          todo?: boolean
          media_blob?: boolean
          session_asset?: boolean
          artifacts?: boolean
          console_watches?: boolean
          model_promotions?: boolean
          model_speeds?: boolean
          full_codemode?: boolean
          codemode_repl?: boolean
          codemode_agents?: boolean
          machines?: boolean
          home_memory?: boolean
          project_overlay?: boolean
          opencode_api?: boolean
          sqlite_fts?: boolean
          orchestration?:
            | boolean
            | {
                directory?: string
                limits?: {
                  max_depth?: number
                  max_total_nodes?: number
                  max_total_cost_usd?: number | "Infinity" | "-Infinity" | "NaN"
                  max_branch_cost_usd?: number | "Infinity" | "-Infinity" | "NaN"
                  max_total_tokens?: number | "Infinity" | "-Infinity" | "NaN"
                  max_concurrent_nodes?: number
                  max_delegations_per_lead?: number
                  max_continuations?: number | "Infinity" | "-Infinity" | "NaN"
                  node_timeout?: string
                }
                tiers?: {
                  frontier?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  mid?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  cheap?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                }
                failover?: {
                  frontier?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  mid?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  cheap?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                }
                context?: {
                  mission_chars?: number
                  claim_chars?: number
                  fit_tokens?: number
                  summary_tokens?: number
                  snapshot_chars?: number
                  role_memory_entries?: number
                  output_lines?: number
                }
                dispatch?: "auto" | "balanced" | "manual"
                plan_first?: boolean
                disposable?: Array<string>
                isolate_workers?: boolean
                container_image?: string
                redact?: boolean
                evolution?: {
                  runner?: string
                  checks?: Array<string>
                  watch?: Array<string>
                  merge_into?: string
                  auto?: boolean
                }
              }
          executive_kernel?: boolean
          session_rollover?: boolean
          effects_min?: boolean
          edit_typecheck?: boolean
          lsp_diagnostics?: boolean
          mcp_pin?: boolean
          skill_pin?: boolean
          admission?: boolean
          fs_ops?: boolean
          mission_state?: boolean
          spool_v2?: boolean
          judge_v2?: boolean
          real_trial?: boolean
          orch_prompt_order?: boolean
          orch_escalation?: boolean
          adaptive_recovery?: boolean
          recovery_intelligence?: boolean
          execution_lifecycle?: boolean
          knowledge_index?: boolean
          context_files?: boolean
          advisory_learning?: boolean
          budget?:
            | boolean
            | {
                session?: number
                chain?: number
                person_daily?: number
                tokens?: { session?: number; chain?: number; person_daily?: number }
              }
          change_record?: boolean
          safe_undo?: boolean
          shell_sandbox?: boolean
          injection_firewall?: boolean
          risk_isolation?: boolean
          skill_runtime?: boolean
          device_rules?: boolean
          auto_verify?: boolean
          request_reader?: boolean
          orch_router_pick?: boolean
          skill_isolation?: boolean
          skill_update?: boolean
          direct_edits?: boolean
          page_check?: boolean
          laptop?:
            | boolean
            | {
                heartbeat_model?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                models?: {
                  planner?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  observer?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  grounder?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                  grounder_command?: string
                  grounder_endpoint?: string
                  heartbeat?: ConfigModelShort | { providerID: string; model: string; variant?: string }
                }
                max_wakes_per_night?: number
                gateway?: {
                  poll_interval?: string
                  telegram?: { token_env: string; allowed_chat_ids: Array<string>; api_base?: string }
                  discord?: {
                    token_env: string
                    channel_id: string
                    allowed_user_ids: Array<string>
                    api_base?: string
                  }
                  slack?: { token_env: string; channel: string; allowed_user_ids: Array<string>; api_base?: string }
                  signal?: { account: string; allowed_numbers: Array<string>; api_base: string }
                  whatsapp?: {
                    token_env: string
                    phone_number_id: string
                    allowed_numbers: Array<string>
                    verify_token_env: string
                    app_secret_env: string
                    webhook_port?: number
                    api_base?: string
                  }
                }
                screen_memory?: {
                  enabled?: boolean
                  interval?: string
                  retention_days?: number
                  audio?: boolean
                  audio_seconds?: number
                }
                voice?: { whisper_model?: string; piper_voice?: string; wake_word?: string; source?: string }
                handoff?: { host: string; directory?: string }
                profile?: "workspace" | "home-ro" | "full"
                system_control?: boolean
                desktop_input?: boolean
                corner_stop?: boolean
                budgets?: {
                  max_duration?: string
                  max_steps?: number
                  max_tokens?: number
                  max_cost_usd?: number | "Infinity" | "-Infinity" | "NaN"
                  max_consecutive_failures?: number
                  warn_ratio?: number | "Infinity" | "-Infinity" | "NaN"
                }
                quiet_hours?: { start: string; end: string }
                allowlists?: {
                  apps?: Array<string>
                  domains?: Array<string>
                  folders?: Array<string>
                  grant_ttl?: string
                }
              }
          capability_blocks?: boolean
          capability_cards?: boolean
          preview?: boolean
          review?: boolean
          quote_check?: boolean
          keel_tools?: boolean
          keel_doc_checks?: boolean
          output_verifiers?: boolean
          harness_probe?: boolean
          portkey?: boolean
          bifrost?: boolean
          browser_stream_tunnel?: boolean
          rich_media?: boolean
          mcp_apps?: boolean
          sidebar_multi_select?: boolean
          workspace_intel?: boolean
          video_generate?:
            | boolean
            | { model?: ConfigModelShort | { providerID: string; model: string; variant?: string }; duration?: number }
          auto_model?: boolean
          task_models?: {
            plan?: ConfigModelShort
            code?: ConfigModelShort
            debug?: ConfigModelShort
            test?: ConfigModelShort
            review?: ConfigModelShort
            verify?: ConfigModelShort
            research?: ConfigModelShort
            write?: ConfigModelShort
            chat?: ConfigModelShort
          }
          fallback_model?: string
          model_profiles?: { [x: string]: ConfigExperimentalModelProfile }
          model_profile?: string
          default_skills?: Array<string>
          part_rows?: boolean
          image_generate?:
            | boolean
            | { model?: ConfigModelShort | { providerID: string; model: string; variant?: string } }
          subagent_depth?: number
          subagent_breadth?: number
          command_limits?: { [x: string]: number }
          location_idle_timeout?: string | false
          machine_relays?: Array<string> | false
          policies?: Array<{
            action:
              | "provider.use"
              | "tool.use"
              | "experimental.tool.auto"
              | "experimental.permission.save"
              | "experimental.server.pair"
              | "integration.connect"
              | "integration.use"
              | "mcp.use"
              | "skill.use"
              | "plugin.use"
              | "websearch.use"
            resource: string
            effect: "allow" | "deny"
          }>
          capabilities?: { [x: string]: "auto" | "on" | "off" }
          capability_fallbacks?: { [x: string]: Array<string> }
          prompt_improver?:
            | boolean
            | {
                enabled?: boolean
                mode?: "vague" | "always" | "off"
                confirm_improved?: boolean
                precheck?: boolean
                relevant?: boolean
                relevant_max_files?: number
                conventions?: boolean
                repo_map?: boolean
                repo_map_max_chars?: number
                nudges?: boolean | { approach?: boolean; readability?: boolean; decisions?: boolean }
                command?: string | false
                bypass_prefix?: string | false
                skip_subagents?: boolean
                register_skill?: boolean
              }
        }
      }
    }
  | { type: "directory"; path: AbsolutePath }

export type AutomationAction = AutomationActionPrompt | AutomationActionCode | AutomationActionShell

export type UsageLimitsInfo = {
  workspace: { id: string; name?: string; usageURL: string }
  go?: UsageLimitsGo
  budgets: Array<UsageLimitsBudget>
}

export type GenerateImageResponse = { data: GenerateImageResult }

export type SessionInboxUser = {
  id: SessionMessageID
  sessionID: SessionID
  time: { created: number }
  type: "user"
  payload: SessionInboxUserPayload
  delivery: SessionInboxDelivery
}

export type SessionMessageAssistantTool = {
  type: "tool"
  id: string
  name: string
  executed?: boolean
  native?: SessionMessageNative
  state:
    | SessionMessageToolStateStreaming
    | SessionMessageToolStateRunning
    | SessionMessageToolStateCompleted
    | SessionMessageToolStateError
  time: { created: number; ran?: number; completed?: number }
}

export type FormFields = [FormField, ...Array<FormField>]

export type SessionContextUsageBucket = {
  id: SessionContextUsageBucketID
  tokens: number
  count: number
  items: Array<SessionContextUsageBucketItem>
  inTok?: number
  outTok?: number
}

export type SessionContextUsageRawInfo = {
  sessionID: SessionID
  throughSeq: number
  source: SessionContextUsagePromptSource
  model?: ModelRef
  measuredPrompt: number
  parts: Array<SessionContextUsageRawPart>
}

export type SessionInboxItem =
  | { type: "user"; payload: SessionInboxUserPayload1; delivery: SessionInboxDelivery }
  | { type: "synthetic"; payload: SessionInboxSyntheticPayload1; delivery: SessionInboxDelivery }
  | { type: "compaction"; payload: SessionInboxCompactionPayload; delivery: SessionInboxDelivery }
  | { type: "move"; payload: SessionInboxMovePayload1; delivery: SessionInboxDelivery }

export type SessionMessageAssistantTool1 = {
  type: "tool"
  id: string
  name: string
  executed?: boolean
  native?: SessionMessageNative1
  state:
    | SessionMessageToolStateStreaming
    | SessionMessageToolStateRunning1
    | SessionMessageToolStateCompleted1
    | SessionMessageToolStateError1
  time: { created: number; ran?: number; completed?: number }
}

export type GenerateVideoCompleted = { id: GenerateVideoID; status: "completed"; blobs: Array<BlobInfo> }

export type BlobListResponse = {
  data: Array<BlobInfo>
  cursor: { previous?: BlobListCursor | undefined; next?: BlobListCursor | undefined }
}

export type GenerateDecisionResult = {
  answers: Array<GenerateDecisionAnswer>
  cost?: MoneyUSD
  tokens?: GenerateUsage
  native?: GenerateNative
}

export type CredentialEntry = {
  id: CredentialID
  integrationID: IntegrationID
  label: string
  active: boolean
  value: CredentialValue
}

export type ExperimentalJobUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "experimental.job.updated"
  location?: LocationRef
  data: { info: JobInfo }
}

export type FormFields1 = [FormField1, ...Array<FormField1>]

export type SpacePage = SpaceSnapshot | SpaceDelta

export type PushInfo = { settings: PushSettings; devices: Array<PushDevice>; sessions: { [x: string]: PushBell } }

export type OrchestrationRecoveryHistory = {
  failures: Array<OrchestrationFailureRecord>
  issues: Array<OrchestrationRecoveryIssue>
}

export type OrchestrationBlackboardItemView = {
  id: OrchestrationBlackboardEntryID
  runID: OrchestrationRunID
  projectID?: string
  authorNodeID: string
  authorSessionID?: SessionID
  kind: OrchestrationBlackboardEntryKind
  scope: string
  key: string
  summary: string
  value: JsonValue
  confidence: OrchestrationUnitInterval
  status: OrchestrationEpistemicStatus
  verified: boolean
  evidenceID?: OrchestrationVerificationEvidenceID
  evidenceRefs?: Array<OrchestrationResourceRef>
  artifactRef?: OrchestrationResourceRef
  revision: OrchestrationRevision
  previousRevision?: number
  supersedesID?: OrchestrationBlackboardEntryID
  supersededByID?: OrchestrationBlackboardEntryID
  contradictsID?: OrchestrationBlackboardEntryID
  observedAt: number
  validUntil?: number
  handoffToNodeID?: string
  provenance?: OrchestrationProvenance
  handle: OrchestrationBlackboardRef
  scopedHandle: string
  timeCreated: number
  timeUpdated: number
}

export type OrchestrationDirectExecutiveDecision = {
  schemaVersion?: number | null
  id: OrchestrationExecutiveDecisionID
  objective: string
  complexity: OrchestrationComplexity
  ambiguity: OrchestrationUnitInterval
  confidence: OrchestrationUnitInterval
  reasoningSummary: string
  assumptions: Array<OrchestrationAssumption>
  openQuestions?: Array<string>
  clarifyingQuestion?: string
  contractPreview?: OrchestrationContractPreview
  contract?: OrchestrationContract
  executionPolicy?: OrchestrationExecutionPolicy
  correlation?: OrchestrationCorrelation
  provenance?: OrchestrationProvenance
  metadata?: OrchestrationExtensibleMetadata
  timeCreated: number
  mode: "direct"
  fastPathReason: string
  targetFiles?: Array<string>
}

export type OrchestrationArtifactItemView = {
  id: OrchestrationArtifactRecordID
  logicalKey: string
  runID: OrchestrationRunID
  projectID?: string
  nodeID: string
  sessionID?: SessionID
  kind: OrchestrationArtifactKind
  path: string
  uri: OrchestrationArtifactRef
  versionedUri: string
  mediaType?: string
  sizeBytes: number
  sha256: OrchestrationSha256Hex
  version: number
  canonical: boolean
  ephemeral: boolean
  owner: OrchestrationArtifactOwner
  dependencies: Array<OrchestrationArtifactDependency>
  lifecycle: OrchestrationArtifactLifecycle
  statusDetail: OrchestrationArtifactStatusDetail
  valid: boolean
  invalidationReason?: string
  invalidatedByArtifactID?: OrchestrationArtifactRecordID
  regenerationRequested: boolean
  evidenceIDs?: Array<OrchestrationVerificationEvidenceID>
  provenance: OrchestrationProvenance
  timeCreated: number
  timeUpdated: number
}

export type OrchestrationVerificationEvidence = {
  schemaVersion?: number | null
  id: OrchestrationVerificationEvidenceID
  runID: OrchestrationRunID
  nodeID: string
  artifactID?: OrchestrationArtifactRecordID
  taskID?: OrchestrationTaskID
  verifierKind: OrchestrationVerifierKind
  acceptanceCriteria: Array<string>
  method: string
  verdict: OrchestrationVerificationVerdict
  passed: boolean
  summary: string
  findings: Array<OrchestrationVerificationFinding>
  supportingRefs: Array<OrchestrationResourceRef>
  details?: JsonValue
  verifierModel?: string
  independent: boolean
  confidence?: OrchestrationUnitInterval
  correlation?: OrchestrationCorrelation
  provenance?: OrchestrationProvenance
  metadata?: OrchestrationExtensibleMetadata
  timeCreated: number
}

export type OrchestrationContextTransferPacket = {
  kind: OrchestrationContextTransferKind
  fromActor: string
  toActor: string
  capsule: OrchestrationMissionCapsule
  scopedFindings: Array<string>
  artifactRefs: Array<string>
  unloadedSkills: Array<string>
  failureSummary?: string
  invalidatedRefs: Array<string>
  validatedAt: number
}

export type OrchestrationSpecializedExecutiveDecision = {
  schemaVersion?: number | null
  id: OrchestrationExecutiveDecisionID
  objective: string
  complexity: OrchestrationComplexity
  ambiguity: OrchestrationUnitInterval
  confidence: OrchestrationUnitInterval
  reasoningSummary: string
  assumptions: Array<OrchestrationAssumption>
  openQuestions?: Array<string>
  clarifyingQuestion?: string
  contractPreview?: OrchestrationContractPreview
  contract?: OrchestrationContract
  executionPolicy?: OrchestrationExecutionPolicy
  correlation?: OrchestrationCorrelation
  provenance?: OrchestrationProvenance
  metadata?: OrchestrationExtensibleMetadata
  timeCreated: number
  mode: "specialized"
  domain: string
  skillAllocation: OrchestrationSkillAllocation
  workloadPack?: string
}

export type OrchestrationOrchestratedExecutiveDecision = {
  schemaVersion?: number | null
  id: OrchestrationExecutiveDecisionID
  objective: string
  complexity: OrchestrationComplexity
  ambiguity: OrchestrationUnitInterval
  confidence: OrchestrationUnitInterval
  reasoningSummary: string
  assumptions: Array<OrchestrationAssumption>
  openQuestions?: Array<string>
  clarifyingQuestion?: string
  contractPreview?: OrchestrationContractPreview
  contract?: OrchestrationContract
  executionPolicy?: OrchestrationExecutionPolicy
  correlation?: OrchestrationCorrelation
  provenance?: OrchestrationProvenance
  metadata?: OrchestrationExtensibleMetadata
  timeCreated: number
  mode: "orchestrated"
  plannedNodes: Array<string>
  skillAllocation?: OrchestrationSkillAllocation
  parallelism?: number
  requiresBlackboard: boolean
}

export type OrchestrationQualityFirstExecutiveDecision = {
  schemaVersion?: number | null
  id: OrchestrationExecutiveDecisionID
  objective: string
  complexity: OrchestrationComplexity
  ambiguity: OrchestrationUnitInterval
  confidence: OrchestrationUnitInterval
  reasoningSummary: string
  assumptions: Array<OrchestrationAssumption>
  openQuestions?: Array<string>
  clarifyingQuestion?: string
  contractPreview?: OrchestrationContractPreview
  contract?: OrchestrationContract
  executionPolicy?: OrchestrationExecutionPolicy
  correlation?: OrchestrationCorrelation
  provenance?: OrchestrationProvenance
  metadata?: OrchestrationExtensibleMetadata
  timeCreated: number
  mode: "quality_first"
  plannedNodes: Array<string>
  branches: number
  independentVerifierRequired: true
  verificationMethods: Array<OrchestrationVerifierKind>
  skillAllocation?: OrchestrationSkillAllocation
}

export type LearningStatus = {
  enabled: boolean
  paused: boolean
  yielding?: LearningYield
  counts: { queued: number; running: number; paused: number; cancelled: number; done: number; failed: number }
  entries: number
  byTrust: { untrusted: number; observed: number; verified: number; confirmed: number }
  reuse: { uses: number; successes: number; failures: number }
  jobs: Array<LearningJob>
}

export type EvolutionSyncResult = {
  mission: EvolutionMission
  ok: boolean
  head: string
  checkpoint: string
  message: string
  conflicts: Array<string>
}

export type EvolutionHistoryEntry = { manifest: EvolutionReleaseManifest; intact: boolean }

export type ContextFilesReviseResult = {
  ok: boolean
  revision: number | "Infinity" | "-Infinity" | "NaN"
  conflict?: string
  mission?: ContextFilesMission
}

export type ContextFilesCorrectResult = {
  ok: boolean
  written?: string
  conflict?: string
  mission?: ContextFilesMission
}

export type AgentInfo = {
  id: AgentID
  name: string
  model?: ModelRef
  request: ProviderRequest
  system?: string
  instructions?: string | { selected: string; unselected: string }
  description?: string
  mode: "subagent" | "primary" | "all"
  hidden: boolean
  color?: AgentColor
  steps?: number
  permissions: PermissionRuleset
}

export type SessionsResponse = {
  data: Array<SessionInfo>
  cursor: { previous?: SessionsCursor | null; next?: SessionsCursor | null }
}

export type AutomationInfo = {
  id: AutomationID
  name: string
  projectID: ProjectID
  sessionID?: SessionID
  directory: string
  trigger: AutomationTrigger
  tz: string
  action: AutomationAction
  expires?: number
  status: AutomationStatus
  nextDueAt?: number
  runCount: number
  lastRunAt?: number
  lastOutcome?: AutomationOutcome
  lastOutput?: string
  timeout?: AutomationDuration
  running?: boolean
  state?: JsonValue
  time: { created: number; updated: number }
}

export type SessionInboxInfo = SessionInboxUser | SessionInboxSynthetic | SessionInboxCompaction | SessionInboxMove

export type SessionMessageAssistant = {
  id: SessionMessageID
  metadata?: { [x: string]: JsonValue }
  time: { created: number; firstToken?: number; streamed?: number; completed?: number }
  type: "assistant"
  agent: AgentID
  model: ModelRef
  credentialID?: CredentialID
  content: Array<SessionMessageAssistantText | SessionMessageAssistantReasoning | SessionMessageAssistantTool>
  snapshot?: { start?: SnapshotID; end?: SnapshotID; files?: Array<RelativePath> }
  finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
  rawFinish?: string
  native?: SessionMessageNative
  cost?: MoneyUSD
  unpriced?: true
  tokens?: TokenUsageInfo
  error?: SessionStructuredError
  retry?: SessionMessageAssistantRetry
}

export type FormInfo = { id: FormID; sessionID: string; title: string; metadata?: FormMetadata; fields: FormFields }

export type FormDetail = {
  id: FormID
  sessionID: string
  title: string
  metadata?: FormMetadata
  fields: FormFields
  state: FormState
}

export type IntegrationOAuthMethod = { id: IntegrationMethodID; type: "oauth"; label: string; form?: FormFields }

export type IntegrationKeyMethod = { type: "key"; label?: string; form?: FormFields }

export type IntegrationExternalMethod = { id: IntegrationMethodID; type: "external"; label: string; form?: FormFields }

export type SessionContextUsageInfo = {
  sessionID: SessionID
  throughSeq: number
  compacted: boolean
  compactionCount: number
  estimatedTotal: number
  window: SessionContextUsageWindow
  cache: SessionContextUsageCache
  media: SessionContextUsageMedia
  prompt: SessionContextUsagePrompt
  buckets: Array<SessionContextUsageBucket>
  steps: Array<SessionContextUsageStep>
}

export type SessionInboxEnqueued = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.inbox.enqueued"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; inboxID: SessionMessageID; item: SessionInboxItem }
}

export type SessionMessageAssistantContentEncoded =
  | SessionMessageAssistantText1
  | SessionMessageAssistantReasoning1
  | SessionMessageAssistantTool1

export type GenerateVideoJob = GenerateVideoRunning | GenerateVideoCompleted | GenerateVideoError

export type GenerateDecisionsResponse = { data: GenerateDecisionResult }

export type FormInfo1 = { id: FormID; sessionID: string; title: string; metadata?: FormMetadata1; fields: FormFields1 }

export type OrchestrationBlackboardListResponse = {
  items: Array<OrchestrationBlackboardItemView>
  total: number
  counts: {
    fact: number
    assumption: number
    finding: number
    decision: number
    artifact_ref: number
    contradictions: number
  }
}

export type OrchestrationArtifactListResponse = {
  items: Array<OrchestrationArtifactItemView>
  total: number
  counts: {
    verified: number
    outdated: number
    invalid: number
    unavailable: number
    generated: number
    canonical: number
  }
}

export type OrchestrationArtifactLineageResponse = {
  artifact: OrchestrationArtifactItemView
  upstream: Array<OrchestrationArtifactItemView>
  directDownstream: Array<OrchestrationArtifactItemView>
  transitiveDownstream: Array<OrchestrationArtifactItemView>
  versions: Array<OrchestrationArtifactItemView>
}

export type OrchestrationArtifactPreviewResponse = {
  handle: string
  artifact: OrchestrationArtifactItemView
  checksumValid: boolean
  outdated: boolean
  truncated: boolean
  binary: boolean
  totalBytes: number
  totalLines?: number
  content?: string
  untrustedDataNotice: string
}

export type OrchestrationContextDiagnostics = {
  sessionID?: SessionID
  runID?: OrchestrationRunID
  mode: OrchestrationExecutiveMode
  modelID?: string
  modelContextWindow: number
  outputReserve: number
  softTargetTokens: number
  effectiveBudgetTokens: number
  totalTokens: number
  estimatedTokens: number
  measuredTokens?: number
  cachedInputTokens?: number
  exceededSoftTarget: boolean
  withinModelLimit: boolean
  prefixCacheStable: boolean
  layers: Array<OrchestrationContextAllocationBucket>
  retrieved: Array<OrchestrationRetrievedKnowledgeItem>
  excluded: Array<OrchestrationExcludedKnowledgeItem>
  conflicts: Array<OrchestrationMemoryConflict>
  deduplicatedCount: number
  maskedObservationsCount: number
  reductions: Array<OrchestrationContextReductionEvent>
  capsule?: OrchestrationMissionCapsule
  lastTransfer?: OrchestrationContextTransferPacket
  integrityOk: boolean
  integrityErrors: Array<string>
  updatedAt: number
}

export type OrchestrationExecutiveDecision =
  | OrchestrationDirectExecutiveDecision
  | OrchestrationSpecializedExecutiveDecision
  | OrchestrationOrchestratedExecutiveDecision
  | OrchestrationQualityFirstExecutiveDecision

export type SessionMessageInfo =
  | SessionMessageAgentSelected
  | SessionMessageModelSelected
  | SessionMessageLocationSwitched
  | SessionMessageUser
  | SessionMessageSynthetic
  | SessionMessageSystem
  | SessionMessageSkill
  | SessionMessageShell
  | SessionMessageAssistant
  | SessionMessageCompaction
  | SessionMessageIdle

export type IntegrationMethod =
  | IntegrationOAuthMethod
  | IntegrationCommandMethod
  | IntegrationKeyMethod
  | IntegrationExternalMethod
  | IntegrationEnvMethod

export type SessionMessageContentUpdated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "session.message.content.updated"
  durable: { aggregateID: string; seq: EventSeq; version: 1 }
  location?: LocationRef
  data: { sessionID: SessionID; messageID: SessionMessageID; content: Array<SessionMessageAssistantContentEncoded> }
}

export type GenerateVideoGetResponse = { data: GenerateVideoJob }

export type FormCreated = {
  id: EventID
  created: number
  metadata?: { [x: string]: any }
  type: "form.created"
  location?: LocationRef
  data: { form: FormInfo1 }
}

export type OrchestrationExecutiveWhyView = {
  sessionID?: SessionID
  runID?: OrchestrationRunID
  decision: OrchestrationExecutiveDecision
  revision: OrchestrationRevision
  modeNumber: 1 | 2 | 3 | 4
  modeLabel: string
  preview: string
  explanation: {
    objective: string
    summary: string
    confidence: OrchestrationUnitInterval
    ambiguity: OrchestrationUnitInterval
    assumptions: Array<OrchestrationAssumption>
    confirmedRequirements: Array<string>
    deliverables: Array<string>
    checks: Array<string>
    skills: Array<string>
    topology: OrchestrationKeelAllocationTopology
    models: Array<OrchestrationModelAllocationView>
    fallbackStrategy?: string
    clarifyingQuestion?: string
  }
  history: Array<OrchestrationDecisionHistoryEntry>
  revisions: Array<OrchestrationContractRevisionRecord>
  verificationProgress: {
    planned: number
    passed: number
    failed: number
    pending: number
    evidence: Array<OrchestrationVerificationEvidence>
  }
  context?: OrchestrationContextDiagnostics
  escalations: Array<OrchestrationModeEscalationRecord>
  updatedAt: number
}

export type OrchestrationSteerContractResponse = {
  ok: boolean
  revision: OrchestrationRevision
  decision: OrchestrationExecutiveDecision
  preview: string
  impact: {
    affectedTasks: Array<string>
    preservedTasks: Array<string>
    invalidatedArtifacts: Array<string>
    invalidatedAssumptions: Array<string>
  }
  conflictReason?: string
}

export type SessionTransferData = { info: SessionInfo; messages: Array<SessionMessageInfo> }

export type SessionMessagesResponse = {
  data: Array<SessionMessageInfo>
  cursor: { previous?: string | null; next?: string | null }
}

export type IntegrationInfo = {
  id: IntegrationID
  name: string
  metadata?: { [x: string]: any }
  methods: Array<IntegrationMethod>
  connections: Array<ConnectionInfo>
  experimental?: { status?: ConnectionStatus }
}

export type SessionEventDurable =
  | SessionCreated
  | SessionAgentSelected
  | SessionModelSelected
  | SessionMoved
  | SessionRenamed
  | SessionMetadataUpdated
  | SessionPermissions
  | SessionContinued
  | SessionViewed
  | SessionArchived
  | SessionUnarchived
  | SessionDeleted
  | SessionForked
  | SessionInboxDelivered
  | SessionInboxEnqueued
  | SessionInboxCancelled
  | SessionInboxDeliveryChanged
  | SessionExecutionStarted
  | SessionExecutionSucceeded
  | SessionExecutionFailed
  | SessionExecutionInterrupted
  | SessionInstructionsUpdated
  | SessionSynthetic
  | SessionSkillActivated
  | SessionShellStarted
  | SessionShellEnded
  | SessionStepStarted
  | SessionStepFirstToken
  | SessionStepStreamed
  | SessionStepEnded
  | SessionStepFailed
  | SessionTextStarted
  | SessionTextEnded
  | SessionReasoningStarted
  | SessionReasoningEnded
  | SessionToolInputStarted
  | SessionToolInputEnded
  | SessionToolCalled
  | SessionToolDurable
  | SessionToolSuccess
  | SessionToolFailed
  | SessionRetryScheduled
  | SessionCompactionStarted
  | SessionCompactionEnded
  | SessionCompactionFailed
  | SessionRevertStaged
  | SessionRevertCleared
  | SessionRevertCommitted
  | SessionCapabilityBlocked
  | SessionCapabilityResolved
  | SessionClauseUpdated
  | SessionUsageRecorded
  | SessionMessageContentUpdated

export type V2Event =
  | LocationShutdown
  | ModelsDevRefreshed
  | CredentialUpdated
  | CredentialSwitched
  | IntegrationUpdated
  | ProviderUpdated
  | ModelUpdated
  | AgentUpdated
  | SessionCreated
  | SessionAgentSelected
  | SessionModelSelected
  | SessionMoved
  | SessionRenamed
  | SessionMetadataUpdated
  | SessionPermissions
  | SessionContinued
  | SessionViewed
  | SessionArchived
  | SessionUnarchived
  | SessionUsageUpdated
  | SessionDeleted
  | SessionForked
  | SessionInboxDelivered
  | SessionInboxEnqueued
  | SessionInboxCancelled
  | SessionInboxDeliveryChanged
  | SessionExecutionStarted
  | SessionExecutionSucceeded
  | SessionExecutionFailed
  | SessionExecutionInterrupted
  | SessionInstructionsUpdated
  | SessionSynthetic
  | SessionSkillActivated
  | SessionShellStarted
  | SessionShellEnded
  | SessionStepStarted
  | SessionStepFirstToken
  | SessionStepStreamed
  | SessionStepEnded
  | SessionStepFailed
  | SessionTextStarted
  | SessionTextDelta
  | SessionTextEnded
  | SessionReasoningStarted
  | SessionReasoningDelta
  | SessionReasoningEnded
  | SessionToolInputStarted
  | SessionToolInputDelta
  | SessionToolInputEnded
  | SessionToolCalled
  | SessionToolDurable
  | SessionToolProgress
  | SessionToolSuccess
  | SessionToolFailed
  | SessionRetryScheduled
  | SessionCompactionStarted
  | SessionCompactionDelta
  | SessionCompactionEnded
  | SessionCompactionFailed
  | SessionRevertStaged
  | SessionRevertCleared
  | SessionRevertCommitted
  | SessionCapabilityBlocked
  | SessionCapabilityResolved
  | SessionClauseUpdated
  | FilesystemChanged
  | ReferenceUpdated
  | PermissionAsked
  | PermissionReplied
  | PluginUpdated
  | ProjectUpdated
  | WorktreeUpdated
  | WorktreeResolved
  | CommandUpdated
  | ConfigUpdated
  | SkillUpdated
  | PtyCreated
  | PtyUpdated
  | PtyExited
  | PtyDeleted
  | PersistentPtyAdded
  | PersistentPtyRemoved
  | PersistentPtyUpdated
  | ShellCreated
  | ShellExited
  | ShellDeleted
  | ExperimentalJobUpdated
  | FormCreated
  | FormReplied
  | FormCancelled
  | WebsearchUpdated
  | ExperimentalPushUpdated
  | ArtifactUpdated
  | SessionAssetAdded
  | SessionAssetUpdated
  | SessionAssetRemoved
  | SessionStatusUpdated
  | SessionIdle
  | TuiPromptAppend
  | TuiCommandExecute
  | TuiToastShow
  | TuiSessionSelect
  | InstallationUpdated
  | InstallationUpdateAvailable
  | VcsBranchUpdated
  | McpStatusChanged
  | McpResourcesChanged
  | ExperimentalMcpEvent
  | OrchestrationRunStarted
  | OrchestrationNodeStarted
  | OrchestrationNodePromoted
  | OrchestrationNodeRecovered
  | OrchestrationNodeTainted
  | OrchestrationNodeEnded
  | OrchestrationVerifierStarted
  | OrchestrationVerifierEnded
  | OrchestrationRunEnded
  | OrchestrationLessonRecorded
  | OrchestrationLessonsPruned
  | OrchestrationNodeSigned
  | OrchestrationWorkOrderIssued
  | BlackboardWritten
  | BlackboardPromoted
  | BlackboardSuperseded
  | BlackboardContradiction
  | ArtifactRegistered
  | ArtifactInvalidated
  | ArtifactVerified
  | ArtifactRegenerationRequested
  | ArtifactRemoved
  | ExecutiveDecided
  | ExecutiveContractRevised
  | ContextAssembled
  | ContextCompacted
  | ContextTransferred
  | ContextConflict
  | HarnessSkillLoaded
  | HarnessActionDecided
  | HarnessChangeRecorded
  | HarnessVerdictRecorded
  | HarnessAutomationRan
  | HarnessLaptopControl
  | HarnessBudgetThreshold
  | HarnessVersionRecorded
  | HarnessSkillAdmitted
  | HarnessUpdated
  | LearningJobChanged
  | LearningProcedureChanged
  | RuntimeOperationChanged
  | RuntimeViewChanged
  | EvolutionMissionChanged
  | EvolutionStepChanged
  | EvolutionReleaseChanged
  | ControlStopFinished
  | ControlHaltChanged
  | ControlBackupChanged
  | ControlConnectivityChanged
  | ExperimentalSpaceResync
  | ExperimentalSpaceUpdated
  | ExperimentalSpaceDeleted
  | V2EventRpc
  | V2EventServerConnected

export type SessionLogItem = SessionEventDurable | EventLogSynced

export type InvalidRequestError = {
  readonly _tag: "InvalidRequestError"
  readonly message: string
  readonly kind?: string | undefined
  readonly field?: string | undefined
}
export const isInvalidRequestError = (value: unknown): value is InvalidRequestError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidRequestError"

export type UnauthorizedError = { readonly _tag: "UnauthorizedError"; readonly message: string }
export const isUnauthorizedError = (value: unknown): value is UnauthorizedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnauthorizedError"

export type ForbiddenError = { readonly _tag: "ForbiddenError"; readonly message: string }
export const isForbiddenError = (value: unknown): value is ForbiddenError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ForbiddenError"

export type LocationNotFoundError = {
  readonly _tag: "LocationNotFoundError"
  readonly location: { readonly directory: string }
  readonly message: string
}
export const isLocationNotFoundError = (value: unknown): value is LocationNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "LocationNotFoundError"

export type ServiceUnavailableError = {
  readonly _tag: "ServiceUnavailableError"
  readonly message: string
  readonly service?: string | undefined
}
export const isServiceUnavailableError = (value: unknown): value is ServiceUnavailableError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ServiceUnavailableError"

export type AgentNotFoundError = {
  readonly _tag: "AgentNotFoundError"
  readonly agentID: string
  readonly message: string
}
export const isAgentNotFoundError = (value: unknown): value is AgentNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "AgentNotFoundError"

export type PluginNotFoundError = {
  readonly _tag: "PluginNotFoundError"
  readonly pluginID: string
  readonly message: string
}
export const isPluginNotFoundError = (value: unknown): value is PluginNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PluginNotFoundError"

export type InvalidCursorError = { readonly _tag: "InvalidCursorError"; readonly message: string }
export const isInvalidCursorError = (value: unknown): value is InvalidCursorError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "InvalidCursorError"

export type SessionNotFoundError = {
  readonly _tag: "SessionNotFoundError"
  readonly sessionID: string
  readonly message: string
}
export const isSessionNotFoundError = (value: unknown): value is SessionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SessionNotFoundError"

export type MessageNotFoundError = {
  readonly _tag: "MessageNotFoundError"
  readonly sessionID: string
  readonly messageID: string
  readonly message: string
}
export const isMessageNotFoundError = (value: unknown): value is MessageNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MessageNotFoundError"

export type ConflictError = {
  readonly _tag: "ConflictError"
  readonly message: string
  readonly resource?: string | undefined
}
export const isConflictError = (value: unknown): value is ConflictError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ConflictError"

export type SkillLoadError = { readonly _tag: "SkillLoadError"; readonly skill: string; readonly message: string }
export const isSkillLoadError = (value: unknown): value is SkillLoadError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SkillLoadError"

export type CommandNotFoundError = {
  readonly _tag: "CommandNotFoundError"
  readonly command: string
  readonly message: string
}
export const isCommandNotFoundError = (value: unknown): value is CommandNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "CommandNotFoundError"

export type CommandExecutionError = {
  readonly _tag: "CommandExecutionError"
  readonly command: string
  readonly message: string
}
export const isCommandExecutionError = (value: unknown): value is CommandExecutionError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "CommandExecutionError"

export type SessionBusyError = {
  readonly _tag: "SessionBusyError"
  readonly sessionID: string
  readonly message: string
}
export const isSessionBusyError = (value: unknown): value is SessionBusyError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SessionBusyError"

export type UnknownError = {
  readonly _tag: "UnknownError"
  readonly message: string
  readonly ref?: string | undefined
}
export const isUnknownError = (value: unknown): value is UnknownError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnknownError"

export type FormNotFoundError = { readonly _tag: "FormNotFoundError"; readonly id: string; readonly message: string }
export const isFormNotFoundError = (value: unknown): value is FormNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FormNotFoundError"

export type FormInvalidAnswerError = {
  readonly _tag: "FormInvalidAnswerError"
  readonly id: string
  readonly message: string
}
export const isFormInvalidAnswerError = (value: unknown): value is FormInvalidAnswerError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FormInvalidAnswerError"

export type FormAlreadySettledError = {
  readonly _tag: "FormAlreadySettledError"
  readonly id: string
  readonly message: string
}
export const isFormAlreadySettledError = (value: unknown): value is FormAlreadySettledError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FormAlreadySettledError"

export type SkillNotFoundError = {
  readonly _tag: "SkillNotFoundError"
  readonly skill: string
  readonly message: string
}
export const isSkillNotFoundError = (value: unknown): value is SkillNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "SkillNotFoundError"

export type InstructionEntryValueTooLargeError = {
  readonly _tag: "InstructionEntryValueTooLargeError"
  readonly actualBytes: number
  readonly maxBytes: number
  readonly message: string
}
export const isInstructionEntryValueTooLargeError = (value: unknown): value is InstructionEntryValueTooLargeError =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  value["_tag"] === "InstructionEntryValueTooLargeError"

export type ProviderNotFoundError = {
  readonly _tag: "ProviderNotFoundError"
  readonly providerID: string
  readonly message: string
}
export const isProviderNotFoundError = (value: unknown): value is ProviderNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProviderNotFoundError"

export type ModelNotFoundError = {
  readonly _tag: "ModelNotFoundError"
  readonly providerID: string
  readonly modelID: string
  readonly message: string
}
export const isModelNotFoundError = (value: unknown): value is ModelNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ModelNotFoundError"

export type UnsupportedModelError = {
  readonly _tag: "UnsupportedModelError"
  readonly providerID: string
  readonly modelID: string
  readonly capability: string
  readonly message: string
}
export const isUnsupportedModelError = (value: unknown): value is UnsupportedModelError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "UnsupportedModelError"

export type ProviderRequestError = {
  readonly _tag: "ProviderRequestError"
  readonly providerID: string
  readonly reason: "authentication" | "rate_limit" | "content_filter" | "invalid_request" | "overloaded" | "provider"
  readonly message: string
  readonly status?: number | undefined
  readonly retryAfterMs?: number | undefined
}
export const isProviderRequestError = (value: unknown): value is ProviderRequestError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProviderRequestError"

export type VideoNotFoundError = {
  readonly _tag: "VideoNotFoundError"
  readonly videoID: string
  readonly message: string
}
export const isVideoNotFoundError = (value: unknown): value is VideoNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "VideoNotFoundError"

export type IntegrationNotFoundError = {
  readonly _tag: "IntegrationNotFoundError"
  readonly integrationID: string
  readonly message: string
}
export const isIntegrationNotFoundError = (value: unknown): value is IntegrationNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "IntegrationNotFoundError"

export type IntegrationAttemptNotFoundError = {
  readonly _tag: "IntegrationAttemptNotFoundError"
  readonly integrationID: string
  readonly attemptID: string
  readonly message: string
}
export const isIntegrationAttemptNotFoundError = (value: unknown): value is IntegrationAttemptNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "IntegrationAttemptNotFoundError"

export type IntegrationMethodNotFoundError = {
  readonly _tag: "IntegrationMethodNotFoundError"
  readonly integrationID: string
  readonly methodID: string
  readonly message: string
}
export const isIntegrationMethodNotFoundError = (value: unknown): value is IntegrationMethodNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "IntegrationMethodNotFoundError"

export type McpServerNotFoundError = {
  readonly _tag: "McpServerNotFoundError"
  readonly server: string
  readonly message: string
}
export const isMcpServerNotFoundError = (value: unknown): value is McpServerNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "McpServerNotFoundError"

export type ProjectNotFoundError = {
  readonly _tag: "ProjectNotFoundError"
  readonly projectID: string
  readonly message: string
}
export const isProjectNotFoundError = (value: unknown): value is ProjectNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ProjectNotFoundError"

export type PermissionSavedNotFoundError = {
  readonly _tag: "PermissionSavedNotFoundError"
  readonly id: string
  readonly message: string
}
export const isPermissionSavedNotFoundError = (value: unknown): value is PermissionSavedNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PermissionSavedNotFoundError"

export type PermissionNotFoundError = {
  readonly _tag: "PermissionNotFoundError"
  readonly requestID: string
  readonly message: string
}
export const isPermissionNotFoundError = (value: unknown): value is PermissionNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PermissionNotFoundError"

export type FileNotFoundError = { readonly _tag: "FileNotFoundError"; readonly path: string; readonly message: string }
export const isFileNotFoundError = (value: unknown): value is FileNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "FileNotFoundError"

export type RpcError = {
  readonly _tag: "RpcError"
  readonly type: string
  readonly message: string
  readonly data?: unknown | undefined
}
export const isRpcError = (value: unknown): value is RpcError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "RpcError"

export type RpcInternalError = {
  readonly _tag: "RpcInternalError"
  readonly type: "rpc.internal" | "rpc.invalid_output"
  readonly message: string
  readonly data?: unknown | undefined
}
export const isRpcInternalError = (value: unknown): value is RpcInternalError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "RpcInternalError"

export type PtyNotFoundError = { readonly _tag: "PtyNotFoundError"; readonly ptyID: string; readonly message: string }
export const isPtyNotFoundError = (value: unknown): value is PtyNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PtyNotFoundError"

export type PtyFeatureUnsupportedError = {
  readonly _tag: "PtyFeatureUnsupportedError"
  readonly feature: string
  readonly message: string
}
export const isPtyFeatureUnsupportedError = (value: unknown): value is PtyFeatureUnsupportedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PtyFeatureUnsupportedError"

export type BlobNotFoundError = {
  readonly _tag: "BlobNotFoundError"
  readonly blobID: string
  readonly message: string
}
export const isBlobNotFoundError = (value: unknown): value is BlobNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "BlobNotFoundError"

export type AutomationNotFoundError = {
  readonly _tag: "AutomationNotFoundError"
  readonly automationID: string
  readonly message: string
}
export const isAutomationNotFoundError = (value: unknown): value is AutomationNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "AutomationNotFoundError"

export type ArtifactNotFoundError = {
  readonly _tag: "ArtifactNotFoundError"
  readonly artifactID: string
  readonly message: string
}
export const isArtifactNotFoundError = (value: unknown): value is ArtifactNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ArtifactNotFoundError"

export type MachineNotFoundError = {
  readonly _tag: "MachineNotFoundError"
  readonly machine: string
  readonly message: string
}
export const isMachineNotFoundError = (value: unknown): value is MachineNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "MachineNotFoundError"

export type PushDeviceNotFoundError = {
  readonly _tag: "PushDeviceNotFoundError"
  readonly deviceID: string
  readonly message: string
}
export const isPushDeviceNotFoundError = (value: unknown): value is PushDeviceNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "PushDeviceNotFoundError"

export type ShellNotFoundError = { readonly _tag: "ShellNotFoundError"; readonly id: string; readonly message: string }
export const isShellNotFoundError = (value: unknown): value is ShellNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "ShellNotFoundError"

export type WorktreeError = {
  readonly _tag: "WorktreeError"
  readonly name: "WorktreeError"
  readonly data: { readonly message: string; readonly forceRequired?: boolean | undefined }
}
export const isWorktreeError = (value: unknown): value is WorktreeError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "WorktreeError"

export type VcsInitNotSupportedError = {
  readonly _tag: "VcsInitNotSupportedError"
  readonly providerID: string
  readonly message: string
}
export const isVcsInitNotSupportedError = (value: unknown): value is VcsInitNotSupportedError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "VcsInitNotSupportedError"

export type BlockNotFoundError = {
  readonly _tag: "BlockNotFoundError"
  readonly blockID: string
  readonly message: string
}
export const isBlockNotFoundError = (value: unknown): value is BlockNotFoundError =>
  typeof value === "object" && value !== null && "_tag" in value && value["_tag"] === "BlockNotFoundError"

export type ServerInfoOutput = ServerInfo

export type ServerPairOutput = PairingCode

export type ServerConnectInput = { readonly code: string }

export type ServerConnectOutput = PairingSession

export type LocationGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type LocationGetOutput = LocationPublicInfo

export type LocationReloadOutput = void

export type AgentListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type AgentListOutput = { location: LocationPublicRef; data: Array<AgentInfo> }

export type AgentGetInput = {
  readonly agentID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type AgentGetOutput = { location: LocationPublicRef; data: AgentInfo }

export type PluginListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type PluginListOutput = { location: LocationPublicRef; data: Array<PluginInfo> }

export type PluginGuiInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly include?: "files" | undefined
  readonly revision?: string | undefined
}

export type PluginGuiOutput = { location: LocationPublicRef; data: PluginGuiBundle }

export type PluginCheckInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly target?: string | undefined
}

export type PluginCheckOutput = { location: LocationPublicRef; data: Array<PluginInfo> }

export type PluginUpdateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly targets: ReadonlyArray<string>
}

export type PluginUpdateOutput = void

export type SessionListInput = {
  readonly limit?: number | undefined
  readonly order?: "asc" | "desc" | undefined
  readonly search?: string | undefined
  readonly parentID?: string | null | undefined
  readonly archived?: boolean | undefined
  readonly directory?: string | undefined
  readonly project?: string | undefined
  readonly subpath?: string | undefined
  readonly cursor?: string | undefined
}

export type SessionListOutput = SessionsResponse

export type SessionCreateInput = {
  readonly id?: string | null | undefined
  readonly parentID?: string | null | undefined
  readonly title?: string | null | undefined
  readonly agent?: string | null | undefined
  readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null | undefined
  readonly location?: { readonly directory: string } | null | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | null | undefined
  readonly permissions?:
    | ReadonlyArray<{ readonly action: string; readonly resource: string; readonly effect: "allow" | "deny" | "ask" }>
    | null
    | undefined
}

export type SessionCreateOutput = { data: SessionInfo }["data"]

export type SessionActiveOutput = { data: { [x: SessionID]: SessionActive } }["data"]

export type SessionGetInput = { readonly sessionID: string }

export type SessionGetOutput = { data: SessionInfo }["data"]

export type SessionRemoveInput = { readonly sessionID: string }

export type SessionRemoveOutput = void

export type SessionForkInput = { readonly sessionID: string; readonly before?: string | undefined }

export type SessionForkOutput = { data: SessionInfo }["data"]

export type SessionSwitchAgentInput = { readonly sessionID: string; readonly agent: string }

export type SessionSwitchAgentOutput = void

export type SessionSwitchModelInput = {
  readonly sessionID: string
  readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
}

export type SessionSwitchModelOutput = void

export type SessionUpdateInput = {
  readonly sessionID: string
  readonly title?: string | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly permissions?:
    | ReadonlyArray<{ readonly action: string; readonly resource: string; readonly effect: "allow" | "deny" | "ask" }>
    | undefined
  readonly archived?: boolean | undefined
}

export type SessionUpdateOutput = void

export type SessionMoveInput = {
  readonly sessionID: string
  readonly directory: string
  readonly delivery?: ("steer" | "queue") | undefined
}

export type SessionMoveOutput = void

export type SessionPromptInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly text: string
  readonly files?:
    | ReadonlyArray<{
        readonly uri: string
        readonly source?: { readonly type: "inline" } | { readonly type: "uri"; readonly uri: string }
        readonly name?: string
        readonly description?: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly agents?:
    | ReadonlyArray<{
        readonly name: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly skills?:
    | ReadonlyArray<{
        readonly id: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly delivery?: ("steer" | "queue") | null | undefined
  readonly resume?: boolean | null | undefined
}

export type SessionPromptOutput = { data: SessionInboxUser }["data"]

export type SessionCommandInput = {
  readonly sessionID: string
  readonly name: string
  readonly text: string
  readonly files?:
    | ReadonlyArray<{
        readonly uri: string
        readonly source?: { readonly type: "inline" } | { readonly type: "uri"; readonly uri: string }
        readonly name?: string
        readonly description?: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly agents?:
    | ReadonlyArray<{
        readonly name: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly skills?:
    | ReadonlyArray<{
        readonly id: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly delivery?: ("steer" | "queue") | null | undefined
}

export type SessionCommandOutput = void

export type SessionSyntheticInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly text: string
  readonly description?: string | null | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly delivery?: ("steer" | "queue") | null | undefined
  readonly resume?: boolean | null | undefined
}

export type SessionSyntheticOutput = { data: SessionInboxSynthetic }["data"]

export type SessionShellInput = {
  readonly sessionID: string
  readonly id?: string | undefined
  readonly command: string
}

export type SessionShellOutput = void

export type SessionCompactInput = {
  readonly sessionID: string
  readonly id?: string | undefined
  readonly delivery?: ("steer" | "queue") | undefined
}

export type SessionCompactOutput = { data: SessionInboxCompaction }["data"]

export type SessionRevertStageInput = {
  readonly sessionID: string
  readonly messageID: string
  readonly files?: boolean | undefined
}

export type SessionRevertStageOutput = { data: SessionRevert }["data"]

export type SessionRevertClearInput = { readonly sessionID: string }

export type SessionRevertClearOutput = void

export type SessionRevertCommitInput = { readonly sessionID: string }

export type SessionRevertCommitOutput = void

export type SessionContextInput = { readonly sessionID: string }

export type SessionContextOutput = { data: Array<SessionMessageInfo> }["data"]

export type SessionDiffInput = {
  readonly sessionID: string
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly context?: number | undefined
}

export type SessionDiffOutput = { data: Array<FileDiffInfo> }["data"]

export type SessionInboxListInput = { readonly sessionID: string }

export type SessionInboxListOutput = { data: Array<SessionInboxInfo> }["data"]

export type SessionInboxCancelInput = { readonly sessionID: string; readonly inboxID: string }

export type SessionInboxCancelOutput = void

export type SessionInboxUpdateInput = {
  readonly sessionID: string
  readonly inboxID: string
  readonly delivery: "steer" | "queue"
}

export type SessionInboxUpdateOutput = void

export type SessionGenerateInput = {
  readonly sessionID: string
  readonly prompt: string
  readonly files?:
    | ReadonlyArray<{
        readonly uri: string
        readonly source?: { readonly type: "inline" } | { readonly type: "uri"; readonly uri: string }
        readonly name?: string
        readonly description?: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
  readonly skills?:
    | ReadonlyArray<{
        readonly id: string
        readonly mention?: { readonly start: number; readonly end: number; readonly text: string }
      }>
    | undefined
}

export type SessionGenerateOutput = SessionGenerateResponse["data"]

export type SessionInterruptInput = { readonly sessionID: string; readonly resume?: boolean | undefined }

export type SessionInterruptOutput = SessionInterruptResponse

export type SessionBackgroundInput = { readonly sessionID: string }

export type SessionBackgroundOutput = void

export type SessionMessageGetInput = { readonly sessionID: string; readonly messageID: string }

export type SessionMessageGetOutput = { data: SessionMessageInfo }["data"]

export type SessionFormListInput = { readonly sessionID: string }

export type SessionFormListOutput = { data: Array<FormInfo> }["data"]

export type SessionFormCreateInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly title: string
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly fields: readonly [
    (
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "string"
          readonly format?: "email" | "uri" | "date" | "date-time"
          readonly minLength?: number
          readonly maxLength?: number
          readonly pattern?: string
          readonly placeholder?: string
          readonly default?: string
          readonly options?: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly custom?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "number"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "integer"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "boolean"
          readonly default?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "multiselect"
          readonly options: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly minItems?: number
          readonly maxItems?: number
          readonly custom?: boolean
          readonly default?: ReadonlyArray<string>
        }
      | {
          readonly key: string
          readonly type: "external"
          readonly url: string
          readonly title?: string
          readonly description?: string
        }
    ),
    ...Array<
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "string"
          readonly format?: "email" | "uri" | "date" | "date-time"
          readonly minLength?: number
          readonly maxLength?: number
          readonly pattern?: string
          readonly placeholder?: string
          readonly default?: string
          readonly options?: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly custom?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "number"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "integer"
          readonly minimum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly maximum?: number | "Infinity" | "-Infinity" | "NaN"
          readonly default?: number | "Infinity" | "-Infinity" | "NaN"
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "boolean"
          readonly default?: boolean
        }
      | {
          readonly key: string
          readonly title?: string
          readonly description?: string
          readonly required?: boolean
          readonly hidden?: boolean
          readonly when?: ReadonlyArray<{
            readonly key: string
            readonly op: "eq" | "neq"
            readonly value: string | number | "Infinity" | "-Infinity" | "NaN" | boolean
          }>
          readonly type: "multiselect"
          readonly options: ReadonlyArray<{
            readonly value: string
            readonly label: string
            readonly description?: string
          }>
          readonly minItems?: number
          readonly maxItems?: number
          readonly custom?: boolean
          readonly default?: ReadonlyArray<string>
        }
      | {
          readonly key: string
          readonly type: "external"
          readonly url: string
          readonly title?: string
          readonly description?: string
        }
    >,
  ]
}

export type SessionFormCreateOutput = { data: FormInfo }["data"]

export type SessionFormGetInput = { readonly sessionID: string; readonly formID: string }

export type SessionFormGetOutput = { data: FormDetail }["data"]

export type SessionFormReplyInput = {
  readonly sessionID: string
  readonly formID: string
  readonly answer: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> }
}

export type SessionFormReplyOutput = void

export type SessionFormCancelInput = {
  readonly sessionID: string
  readonly formID: string
  readonly message?: string | undefined
}

export type SessionFormCancelOutput = void

export type SessionEnvironmentInput = {
  readonly sessionID: string
  readonly variables: { readonly [x: string]: string }
}

export type SessionEnvironmentOutput = void

export type SessionViewInput = { readonly sessionID: string; readonly idle: number }

export type SessionViewOutput = void

export type ExperimentalSessionStatsInput = {
  readonly from?: number | undefined
  readonly to?: number | undefined
  readonly project?: string | undefined
  readonly timezone?: string | undefined
  readonly tools?: "none" | "summary" | "detail" | undefined
}

export type ExperimentalSessionStatsOutput = { data: SessionStatsInfo }["data"]

export type ExperimentalSessionImportInput = {
  readonly info: {
    readonly id: string
    readonly parentID?: string
    readonly fork?: {
      readonly sessionID: string
      readonly boundary:
        | { readonly type: "before"; readonly messageID: string }
        | { readonly type: "through"; readonly messageID: string }
    }
    readonly projectID: string
    readonly agent?: string
    readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string }
    readonly cost: number
    readonly unpricedTokens?: number
    readonly tokens: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cache: { readonly read: number; readonly write: number }
    }
    readonly outcome?: "succeeded" | "failed" | "interrupted"
    readonly time: {
      readonly created: number
      readonly updated: number
      readonly busy?: number
      readonly idle?: number
      readonly viewed?: number
      readonly archived?: number
    }
    readonly title?: string
    readonly subpath?: string
    readonly metadata?: { readonly [x: string]: JsonValue }
    readonly permissions?: ReadonlyArray<{
      readonly action: string
      readonly resource: string
      readonly effect: "allow" | "deny" | "ask"
    }>
    readonly revert?: {
      readonly messageID: string
      readonly partID?: string
      readonly snapshot?: string
      readonly files?: ReadonlyArray<{
        readonly file: string
        readonly patch: string
        readonly additions: number
        readonly deletions: number
        readonly status: "added" | "deleted" | "modified"
        readonly more?: true
      }>
    }
    readonly location: { readonly directory: string }
  }
  readonly messages: ReadonlyArray<JsonValue>
  readonly location?: { readonly directory: string } | null | undefined
}

export type ExperimentalSessionImportOutput = { data: SessionInfo }["data"]

export type ExperimentalSessionExportInput = { readonly sessionID: string; readonly sanitize?: boolean | undefined }

export type ExperimentalSessionExportOutput = { data: SessionTransferData }["data"]

export type ExperimentalSessionSkillInput = {
  readonly sessionID: string
  readonly id: string
  readonly resume?: boolean | undefined
}

export type ExperimentalSessionSkillOutput = void

export type ExperimentalSessionWaitInput = { readonly sessionID: string }

export type ExperimentalSessionWaitOutput = void

export type ExperimentalSessionContextUsageInput = {
  readonly sessionID: string
  readonly topItems?: number | undefined
  readonly includeText?: boolean | undefined
}

export type ExperimentalSessionContextUsageOutput = { data: SessionContextUsageInfo }["data"]

export type ExperimentalSessionContextRawInput = {
  readonly sessionID: string
  readonly includePrompt?: boolean | undefined
}

export type ExperimentalSessionContextRawOutput = { data: SessionContextUsageRawInfo }["data"]

export type ExperimentalSessionAssetInput = {
  readonly sessionID: string
  readonly type?: ReadonlyArray<"image" | "video" | "audio" | "document"> | undefined
  readonly order?: ("asc" | "desc") | undefined
  readonly counts?: boolean | undefined
  readonly source?: ("user" | "tool" | "generated" | "reply" | "written") | undefined
  readonly messageID?: string | undefined
  readonly distinct?: boolean | undefined
  readonly limit?: number | undefined
  readonly cursor?: string | undefined
}

export type ExperimentalSessionAssetOutput = SessionAssetListResponse

export type ExperimentalSessionReportInput = { readonly sessionID: string }

export type ExperimentalSessionReportOutput = { data: string }["data"]

export type ExperimentalSessionInstructionsEntryListInput = { readonly sessionID: string }

export type ExperimentalSessionInstructionsEntryListOutput = { data: Array<InstructionEntryInfo> }["data"]

export type ExperimentalSessionInstructionsEntryPutInput = {
  readonly sessionID: string
  readonly key: string
  readonly value: JsonValue
}

export type ExperimentalSessionInstructionsEntryPutOutput = void

export type ExperimentalSessionInstructionsEntryRemoveInput = { readonly sessionID: string; readonly key: string }

export type ExperimentalSessionInstructionsEntryRemoveOutput = void

export type ExperimentalSessionLogInput = {
  readonly sessionID: string
  readonly after?: number | undefined
  readonly follow?: boolean | undefined
}

export type ExperimentalSessionLogOutput = SessionLogItem

export type MessageListInput = {
  readonly sessionID: string
  readonly limit?: number | undefined
  readonly order?: "asc" | "desc" | undefined
  readonly cursor?: string | undefined
  readonly type?:
    | "agent-switched"
    | "model-switched"
    | "location-switched"
    | "user"
    | "synthetic"
    | "system"
    | "skill"
    | "shell"
    | "assistant"
    | "compaction"
    | "idle"
    | undefined
}

export type MessageListOutput = SessionMessagesResponse

export type ModelListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly types?:
    | ReadonlyArray<
        "chat" | "decision" | "image" | "video" | "realtime" | "embedding" | "transcription" | "speech" | (string & {})
      >
    | undefined
}

export type ModelListOutput = { location: LocationPublicRef; data: Array<ModelInfo> }

export type ModelDefaultInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ModelDefaultOutput = { location: LocationPublicRef; data: ModelInfo | null }

export type ExperimentalGenerateTextInput = {
  readonly prompt: string
  readonly model?: { readonly id: string; readonly providerID: string; readonly variant?: string } | null | undefined
}

export type ExperimentalGenerateTextOutput = GenerateTextResponse["data"]

export type ExperimentalGenerateImageInput = {
  readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
  readonly prompt: string
  readonly images?: ReadonlyArray<{ readonly data: string; readonly mime: string; readonly name?: string }> | undefined
  readonly n?: number | undefined
  readonly aspect?: `${number}${":"}${number}` | undefined
  readonly resolution?: ("1K" | "2K" | "4K" | (string & {})) | undefined
}

export type ExperimentalGenerateImageOutput = GenerateImageResponse["data"]

export type ExperimentalGenerateSpeechInput = {
  readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
  readonly text: string
  readonly voice?: string | undefined
  readonly format?: string | undefined
  readonly speed?: number | undefined
  readonly language?: string | undefined
  readonly instructions?: string | undefined
}

export type ExperimentalGenerateSpeechOutput = globalThis.Uint8Array

export type ExperimentalGenerateTranscriptionInput = {
  readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
  readonly audio: { readonly data: string; readonly mime: string; readonly name?: string }
  readonly images?: ReadonlyArray<{ readonly data: string; readonly mime: string; readonly name?: string }> | undefined
  readonly language?: string | undefined
  readonly prompt?: string | undefined
  readonly timestamps?: "segment" | "word" | undefined
}

export type ExperimentalGenerateTranscriptionOutput = GenerateTranscriptionResponse["data"]

export type ExperimentalGenerateVideoCreateInput = {
  readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
  readonly prompt: string
  readonly start?: { readonly data: string; readonly mime: string; readonly name?: string } | undefined
  readonly end?: { readonly data: string; readonly mime: string; readonly name?: string } | undefined
  readonly references?:
    | ReadonlyArray<{ readonly data: string; readonly mime: string; readonly name?: string }>
    | undefined
  readonly duration?: number | undefined
  readonly aspect?: (`${number}${":"}${number}` | "auto") | undefined
  readonly resolution?: ("480p" | "720p" | "1080p" | "4k" | (string & {})) | undefined
  readonly sound?: boolean | undefined
}

export type ExperimentalGenerateVideoCreateOutput = GenerateVideoCreateResponse["data"]

export type ExperimentalGenerateVideoGetInput = { readonly id: string }

export type ExperimentalGenerateVideoGetOutput = GenerateVideoGetResponse["data"]

export type ExperimentalGenerateDecisionsInput = {
  readonly model: { readonly id: string; readonly providerID: string; readonly variant?: string }
  readonly input: ReadonlyArray<
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "json"; readonly value: JsonValue }
    | { readonly type: "file"; readonly data: string; readonly mime: string; readonly name?: string }
  >
  readonly questions: ReadonlyArray<
    | {
        readonly type: "predicate"
        readonly name: string
        readonly instructions: string
        readonly criteria?: { readonly true?: string; readonly false?: string }
      }
    | {
        readonly type: "choice"
        readonly name: string
        readonly instructions: string
        readonly choices: ReadonlyArray<{ readonly value: string | boolean; readonly description?: string }>
      }
    | {
        readonly type: "score"
        readonly name: string
        readonly instructions: string
        readonly levels: ReadonlyArray<{ readonly label: string; readonly description?: string }>
      }
  >
}

export type ExperimentalGenerateDecisionsOutput = GenerateDecisionsResponse["data"]

export type ExperimentalVoiceModelsOutput = VoiceModelsResponse["data"]

export type ExperimentalVoiceSessionInput = {
  readonly model: string
  readonly session?: { readonly [x: string]: unknown } | undefined
  readonly transport:
    | { readonly type: "webrtc"; readonly sdp: string; readonly dcid?: number | undefined }
    | { readonly type: "websocket" }
}

export type ExperimentalVoiceSessionOutput = VoiceSessionResponse["data"]

export type ExperimentalVoiceTranscribeInput = { readonly audio: string; readonly install?: boolean | undefined }

export type ExperimentalVoiceTranscribeOutput = VoiceTranscribeResponse["data"]

export type ProviderListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ProviderListOutput = { location: LocationPublicRef; data: Array<ProviderInfo> }

export type ProviderGetInput = {
  readonly providerID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ProviderGetOutput = { location: LocationPublicRef; data: ProviderInfo }

export type IntegrationListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type IntegrationListOutput = { location: LocationPublicRef; data: Array<IntegrationInfo> }

export type IntegrationGetInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationGetOutput = { location: LocationPublicRef; data: IntegrationInfo }

export type IntegrationConnectKeyInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly key: string
  readonly answer?: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> } | undefined
  readonly label?: string | undefined
}

export type IntegrationConnectKeyOutput = void

export type IntegrationConnectExternalInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly methodID: string
  readonly answer?: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> } | undefined
  readonly label?: string | undefined
}

export type IntegrationConnectExternalOutput = void

export type IntegrationOauthConnectInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly methodID: string
  readonly answer?: { readonly [x: string]: string | number | boolean | ReadonlyArray<string> } | undefined
  readonly label?: string | undefined
}

export type IntegrationOauthConnectOutput = { location: LocationPublicRef; data: IntegrationAttempt }

export type IntegrationOauthStatusInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationOauthStatusOutput = { location: LocationPublicRef; data: IntegrationAttemptStatus }

export type IntegrationOauthCompleteInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly code?: string | undefined
}

export type IntegrationOauthCompleteOutput = void

export type IntegrationOauthCancelInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationOauthCancelOutput = void

export type IntegrationCommandConnectInput = {
  readonly integrationID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly methodID: string
  readonly label?: string | undefined
}

export type IntegrationCommandConnectOutput = { location: LocationPublicRef; data: IntegrationCommandAttempt }

export type IntegrationCommandStatusInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationCommandStatusOutput = { location: LocationPublicRef; data: IntegrationCommandAttemptStatus }

export type IntegrationCommandCancelInput = {
  readonly integrationID: string
  readonly attemptID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type IntegrationCommandCancelOutput = void

export type ExperimentalIntegrationWellknownAddInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly url: string
}

export type ExperimentalIntegrationWellknownAddOutput = void

export type McpListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type McpListOutput = { location: LocationPublicRef; data: Array<McpServer> }

export type McpResourceCatalogInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type McpResourceCatalogOutput = { location: LocationPublicRef; data: McpResourceCatalog }

export type ExperimentalMcpAddInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly config:
    | {
        readonly type: "local"
        readonly command: ReadonlyArray<string>
        readonly cwd?: string
        readonly environment?: { readonly [x: string]: string }
        readonly disabled?: boolean
        readonly codemode?: boolean
        readonly allow_tools?: ReadonlyArray<string>
        readonly deny_tools?: ReadonlyArray<string>
        readonly timeout?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly protocol?: "legacy" | "auto" | "2026-07-28"
        readonly pool?: boolean
      }
    | {
        readonly type: "remote"
        readonly url: string
        readonly headers?: { readonly [x: string]: string }
        readonly oauth?:
          | {
              readonly client_id?: string
              readonly client_secret?: string
              readonly scope?: string
              readonly callback_port?: number
              readonly redirect_uri?: string
              readonly auth_server_metadata_url?: string
            }
          | false
        readonly identity?: string
        readonly disabled?: boolean
        readonly codemode?: boolean
        readonly allow_tools?: ReadonlyArray<string>
        readonly deny_tools?: ReadonlyArray<string>
        readonly timeout?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
        readonly protocol?: "legacy" | "auto" | "2026-07-28"
        readonly pool?: boolean
      }
}

export type ExperimentalMcpAddOutput = void

export type ExperimentalMcpRemoveInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalMcpRemoveOutput = void

export type ExperimentalMcpConnectInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalMcpConnectOutput = void

export type ExperimentalMcpDisconnectInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalMcpDisconnectOutput = void

export type ExperimentalMcpAppResourceInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly uri: string
}

export type ExperimentalMcpAppResourceOutput = { location: LocationPublicRef; data: McpResourceContent }

export type ExperimentalMcpAppCallInput = {
  readonly server: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly name: string
  readonly arguments?: { readonly [x: string]: unknown } | undefined
}

export type ExperimentalMcpAppCallOutput = { location: LocationPublicRef; data: McpAppCallResult }

export type ExperimentalMcpClientTokenInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly name: string
  readonly "x-opencode-ticket"?: string | undefined
}

export type ExperimentalMcpClientTokenOutput = { location: LocationPublicRef; data: PtyTicketConnectToken }

export type CredentialListOutput = { data: Array<CredentialEntry> }["data"]

export type CredentialCreateInput = {
  readonly id?: string | undefined
  readonly integrationID: string
  readonly label?: string | undefined
  readonly value:
    | {
        readonly type: "oauth"
        readonly methodID: string
        readonly refresh: string
        readonly access: string
        readonly expires: number
        readonly metadata?: { readonly [x: string]: JsonValue }
      }
    | { readonly type: "key"; readonly key: string; readonly metadata?: { readonly [x: string]: JsonValue } }
    | { readonly type: "external"; readonly methodID: string; readonly metadata?: { readonly [x: string]: JsonValue } }
  readonly activate?: boolean | undefined
}

export type CredentialCreateOutput = { data: CredentialEntry }["data"]

export type CredentialUpdateInput = { readonly credentialID: string; readonly label: string }

export type CredentialUpdateOutput = void

export type CredentialActivateInput = { readonly credentialID: string }

export type CredentialActivateOutput = void

export type CredentialRemoveInput = { readonly credentialID: string }

export type CredentialRemoveOutput = void

export type ProjectListInput = { readonly archived?: boolean | undefined }

export type ProjectListOutput = Array<Project>

export type ProjectUpdateInput = {
  readonly projectID: string
  readonly canonical?: string | undefined
  readonly name?: string | undefined
  readonly icon?: { readonly url?: string; readonly override?: string; readonly color?: string } | undefined
  readonly commands?: { readonly start?: string } | undefined
}

export type ProjectUpdateOutput = Project

export type FormListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type FormListOutput = { location: LocationPublicRef; data: Array<FormInfo> }

export type PermissionRequestListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type PermissionRequestListOutput = { location: LocationPublicRef; data: Array<PermissionRequest> }

export type PermissionSavedListInput = { readonly projectID?: string | undefined }

export type PermissionSavedListOutput = { data: Array<PermissionSavedInfo> }["data"]

export type PermissionSavedUpdateInput = {
  readonly id: string
  readonly action?: string | undefined
  readonly resource?: string | undefined
}

export type PermissionSavedUpdateOutput = { data: PermissionSavedInfo }["data"]

export type PermissionSavedRemoveInput = { readonly id: string }

export type PermissionSavedRemoveOutput = void

export type PermissionCreateInput = {
  readonly sessionID: string
  readonly id?: string | null | undefined
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly save?: ReadonlyArray<string> | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
  readonly source?: { readonly type: "tool"; readonly messageID: string; readonly id: string } | undefined
  readonly agent?: string | null | undefined
}

export type PermissionCreateOutput = { data: { id: PermissionID; effect: PermissionEffect } }["data"]

export type PermissionListInput = { readonly sessionID: string }

export type PermissionListOutput = { data: Array<PermissionRequest> }["data"]

export type PermissionGetInput = { readonly sessionID: string; readonly requestID: string }

export type PermissionGetOutput = { data: PermissionRequest }["data"]

export type PermissionReplyInput = {
  readonly sessionID: string
  readonly requestID: string
  readonly decision: "once" | "always" | "reject"
  readonly message?: string | undefined
}

export type PermissionReplyOutput = void

export type FileReadInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type FileReadOutput = globalThis.Uint8Array

export type FileListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path?: string | undefined
}

export type FileListOutput = { location: LocationPublicRef; data: Array<FileSystemEntry> }

export type FileFindInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly query: string
  readonly type?: "file" | "directory" | undefined
  readonly limit?: number | undefined
}

export type FileFindOutput = { location: LocationPublicRef; data: Array<FileSystemEntry> }

export type ExperimentalFileWriteInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
  readonly payload: globalThis.Uint8Array | globalThis.Blob
}

export type ExperimentalFileWriteOutput = { location: LocationPublicRef; data: FileSystemWrite }

export type ExperimentalFileWatchInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type ExperimentalFileWatchOutput = void

export type ExperimentalFileUnwatchInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type ExperimentalFileUnwatchOutput = void

export type CommandListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type CommandListOutput = { location: LocationPublicRef; data: Array<CommandInfo> }

export type SkillListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type SkillListOutput = { location: LocationPublicRef; data: Array<SkillInfo> }

export type ExperimentalSkillFileInput = {
  readonly skillID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type ExperimentalSkillFileOutput = globalThis.Uint8Array

export type RpcCallInput = {
  readonly rpcID: string
  readonly method: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly input?: JsonValue | undefined
}

export type RpcCallOutput = RpcOutput

export type EventSubscribeInput = {
  readonly types?:
    | ReadonlyArray<
        | "location.shutdown"
        | "models-dev.refreshed"
        | "credential.updated"
        | "credential.switched"
        | "integration.updated"
        | "provider.updated"
        | "model.updated"
        | "agent.updated"
        | "session.created"
        | "session.agent.selected"
        | "session.model.selected"
        | "session.moved"
        | "session.renamed"
        | "session.metadata.updated"
        | "session.permissions"
        | "session.continued"
        | "session.viewed"
        | "session.archived"
        | "session.unarchived"
        | "session.usage.updated"
        | "session.deleted"
        | "session.forked"
        | "session.inbox.delivered"
        | "session.inbox.enqueued"
        | "session.inbox.cancelled"
        | "session.inbox.delivery.changed"
        | "session.execution.started"
        | "session.execution.succeeded"
        | "session.execution.failed"
        | "session.execution.interrupted"
        | "session.instructions.updated"
        | "session.synthetic"
        | "session.skill.activated"
        | "session.shell.started"
        | "session.shell.ended"
        | "session.step.started"
        | "session.step.first-token"
        | "session.step.streamed"
        | "session.step.ended"
        | "session.step.failed"
        | "session.text.started"
        | "session.text.delta"
        | "session.text.ended"
        | "session.reasoning.started"
        | "session.reasoning.delta"
        | "session.reasoning.ended"
        | "session.tool.input.started"
        | "session.tool.input.delta"
        | "session.tool.input.ended"
        | "session.tool.called"
        | "session.tool.durable"
        | "session.tool.progress"
        | "session.tool.success"
        | "session.tool.failed"
        | "session.retry.scheduled"
        | "session.compaction.started"
        | "session.compaction.delta"
        | "session.compaction.ended"
        | "session.compaction.failed"
        | "session.revert.staged"
        | "session.revert.cleared"
        | "session.revert.committed"
        | "session.capability.blocked"
        | "session.capability.resolved"
        | "session.clause.updated"
        | "filesystem.changed"
        | "reference.updated"
        | "permission.asked"
        | "permission.replied"
        | "plugin.updated"
        | "project.updated"
        | "worktree.updated"
        | "worktree.resolved"
        | "command.updated"
        | "config.updated"
        | "skill.updated"
        | "pty.created"
        | "pty.updated"
        | "pty.exited"
        | "pty.deleted"
        | "persistent-pty.added"
        | "persistent-pty.removed"
        | "persistent-pty.updated"
        | "shell.created"
        | "shell.exited"
        | "shell.deleted"
        | "experimental.job.updated"
        | "form.created"
        | "form.replied"
        | "form.cancelled"
        | "websearch.updated"
        | "experimental.push.updated"
        | "artifact.updated"
        | "session.asset.added"
        | "session.asset.updated"
        | "session.asset.removed"
        | "session.status"
        | "session.idle"
        | "tui.prompt.append"
        | "tui.command.execute"
        | "tui.toast.show"
        | "tui.session.select"
        | "installation.updated"
        | "installation.update-available"
        | "vcs.branch.updated"
        | "mcp.status.changed"
        | "mcp.resources.changed"
        | "experimental.mcp.event"
        | "orchestration.run.started"
        | "orchestration.node.started"
        | "orchestration.node.promoted"
        | "orchestration.node.recovered"
        | "orchestration.node.tainted"
        | "orchestration.node.ended"
        | "orchestration.verifier.started"
        | "orchestration.verifier.ended"
        | "orchestration.run.ended"
        | "orchestration.lesson.recorded"
        | "orchestration.lessons.pruned"
        | "orchestration.node.signed"
        | "orchestration.work_order.issued"
        | "blackboard.written"
        | "blackboard.promoted"
        | "blackboard.superseded"
        | "blackboard.contradiction"
        | "artifact.registered"
        | "artifact.invalidated"
        | "artifact.verified"
        | "artifact.regeneration_requested"
        | "artifact.removed"
        | "executive.decided"
        | "executive.contract.revised"
        | "context.assembled"
        | "context.compacted"
        | "context.transferred"
        | "context.conflict"
        | "harness.skill.loaded"
        | "harness.action.decided"
        | "harness.change.recorded"
        | "harness.verdict.recorded"
        | "harness.automation.ran"
        | "harness.laptop.control"
        | "harness.budget.threshold"
        | "harness.version.recorded"
        | "harness.skill.admitted"
        | "harness.updated"
        | "learning.job.changed"
        | "learning.procedure.changed"
        | "runtime.operation.changed"
        | "runtime.view.changed"
        | "evolution.mission.changed"
        | "evolution.step.changed"
        | "evolution.release.changed"
        | "control.stop.finished"
        | "control.halt.changed"
        | "control.backup.changed"
        | "control.connectivity.changed"
        | `${"rpc."}${string}`
      >
    | undefined
}

export type EventSubscribeOutput = V2Event

export type PtyListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type PtyListOutput = { location: LocationPublicRef; data: Array<Pty> }

export type PtyCreateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly command?: string | undefined
  readonly args?: ReadonlyArray<string> | undefined
  readonly cwd?: string | undefined
  readonly title?: string | undefined
  readonly env?: { readonly [x: string]: string } | undefined
}

export type PtyCreateOutput = { location: LocationPublicRef; data: Pty }

export type PtyGetInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type PtyGetOutput = { location: LocationPublicRef; data: Pty }

export type PtyUpdateInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly title?: string | undefined
  readonly size?: { readonly rows: number; readonly cols: number } | undefined
}

export type PtyUpdateOutput = { location: LocationPublicRef; data: Pty }

export type PtyRemoveInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type PtyRemoveOutput = void

export type PtyConnectTokenInput = {
  readonly ptyID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly "x-opencode-ticket"?: string | undefined
}

export type PtyConnectTokenOutput = { location: LocationPublicRef; data: PtyTicketConnectToken }

export type ExperimentalPersistentPtyReadInput = { readonly sessionID: string; readonly lines?: number | undefined }

export type ExperimentalPersistentPtyReadOutput = { data: PersistentPtyReadResult | null }["data"]

export type ExperimentalPersistentPtyListInput = { readonly sessionID: string }

export type ExperimentalPersistentPtyListOutput = { data: Array<PersistentPtyInfo> }["data"]

export type ExperimentalPersistentPtyCreateInput = {
  readonly sessionID: string
  readonly command?: string | undefined
  readonly args: ReadonlyArray<string>
  readonly cwd?: string | undefined
  readonly title: string
  readonly env: { readonly [x: string]: string }
  readonly size?: { readonly cols: number; readonly rows: number } | undefined
}

export type ExperimentalPersistentPtyCreateOutput = { data: PersistentPtyInfo }["data"]

export type ExperimentalPersistentPtyShutdownOutput = void

export type ExperimentalPersistentPtyHandoffOutput = { handoff: PersistentPtyHandoff | null }

export type ExperimentalPersistentPtyGetInput = { readonly ptyID: string }

export type ExperimentalPersistentPtyGetOutput = { data: PersistentPtyInfo }["data"]

export type ExperimentalPersistentPtyUpdateInput = {
  readonly ptyID: string
  readonly attachmentID?: string | undefined
  readonly size?: { readonly cols: number; readonly rows: number } | undefined
  readonly title?: string | null | undefined
}

export type ExperimentalPersistentPtyUpdateOutput = { data: PersistentPtyInfo }["data"]

export type ExperimentalPersistentPtySnapshotInput = { readonly ptyID: string }

export type ExperimentalPersistentPtySnapshotOutput = { data: PersistentPtySnapshot }["data"]

export type ExperimentalPersistentPtyRemoveInput = { readonly ptyID: string }

export type ExperimentalPersistentPtyRemoveOutput = void

export type ExperimentalPersistentPtyConnectTokenInput = {
  readonly ptyID: string
  readonly "x-opencode-ticket"?: string | undefined
}

export type ExperimentalPersistentPtyConnectTokenOutput = { data: PtyTicketConnectToken }["data"]

export type ExperimentalMediaGetInput = { readonly hash: string }

export type ExperimentalMediaGetOutput = globalThis.Uint8Array

export type ExperimentalBlobListInput = {
  readonly sessionID?: string | undefined
  readonly mime?: string | undefined
  readonly limit?: number | undefined
  readonly cursor?: string | undefined
}

export type ExperimentalBlobListOutput = BlobListResponse

export type ExperimentalBlobCreateInput = {
  readonly name?: string | undefined
  readonly sessionID?: string | undefined
  readonly payload: globalThis.Uint8Array | globalThis.Blob
}

export type ExperimentalBlobCreateOutput = { data: BlobInfo }["data"]

export type ExperimentalBlobGetInput = { readonly blobID: string }

export type ExperimentalBlobGetOutput = { data: BlobInfo }["data"]

export type ExperimentalBlobContentInput = { readonly blobID: string }

export type ExperimentalBlobContentOutput = globalThis.Uint8Array

export type ExperimentalBlobUpdateInput = {
  readonly blobID: string
  readonly name?: string | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
}

export type ExperimentalBlobUpdateOutput = { data: BlobInfo }["data"]

export type ExperimentalBlobRemoveInput = { readonly blobID: string }

export type ExperimentalBlobRemoveOutput = void

export type ExperimentalBrowserTunnelOutput = boolean

export type ExperimentalAutomationCreateInput = {
  readonly sessionID?: string | undefined
  readonly directory?: string | undefined
  readonly name: string
  readonly trigger:
    | { readonly type: "at"; readonly at: string; readonly tz?: string }
    | { readonly type: "every"; readonly every: string; readonly tz?: string }
    | { readonly type: "cron"; readonly cron: string; readonly tz?: string }
    | {
        readonly type: "event"
        readonly server: string
        readonly event: string
        readonly args?: { readonly [x: string]: JsonValue }
      }
  readonly action:
    | {
        readonly type: "prompt"
        readonly prompt: string
        readonly to?:
          | { readonly session: string; readonly subagent?: never; readonly model?: never }
          | { readonly subagent: string; readonly session?: never; readonly model?: string }
      }
    | { readonly type: "code"; readonly code: string; readonly args?: JsonValue }
    | { readonly type: "shell"; readonly command: string }
  readonly expires?: string | undefined
  readonly timeout?: string | undefined
  readonly state?: JsonValue | undefined
}

export type ExperimentalAutomationCreateOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationListInput = {
  readonly sessionID?: string | undefined
  readonly directory?: string | undefined
}

export type ExperimentalAutomationListOutput = { data: Array<AutomationInfo> }["data"]

export type ExperimentalAutomationGetInput = { readonly automationID: string }

export type ExperimentalAutomationGetOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationUpdateInput = {
  readonly automationID: string
  readonly name?: string | undefined
  readonly trigger?:
    | (
        | { readonly type: "at"; readonly at: string; readonly tz?: string }
        | { readonly type: "every"; readonly every: string; readonly tz?: string }
        | { readonly type: "cron"; readonly cron: string; readonly tz?: string }
        | {
            readonly type: "event"
            readonly server: string
            readonly event: string
            readonly args?: { readonly [x: string]: JsonValue }
          }
      )
    | undefined
  readonly action?:
    | (
        | {
            readonly type: "prompt"
            readonly prompt: string
            readonly to?:
              | { readonly session: string; readonly subagent?: never; readonly model?: never }
              | { readonly subagent: string; readonly session?: never; readonly model?: string }
          }
        | { readonly type: "code"; readonly code: string; readonly args?: JsonValue }
        | { readonly type: "shell"; readonly command: string }
      )
    | undefined
  readonly expires?: string | false | undefined
  readonly timeout?: string | false | undefined
  readonly state?: JsonValue | undefined
}

export type ExperimentalAutomationUpdateOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationPauseInput = { readonly automationID: string }

export type ExperimentalAutomationPauseOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationResumeInput = { readonly automationID: string }

export type ExperimentalAutomationResumeOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationRunInput = { readonly automationID: string }

export type ExperimentalAutomationRunOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationTriggerInput = { readonly automationID: string }

export type ExperimentalAutomationTriggerOutput = { data: AutomationInfo }["data"]

export type ExperimentalAutomationDeleteInput = { readonly automationID: string }

export type ExperimentalAutomationDeleteOutput = void

export type ExperimentalArtifactsProvidersInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalArtifactsProvidersOutput = { location: LocationPublicRef; data: Array<ArtifactProvider> }

export type ExperimentalArtifactsListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID?: string | undefined
  readonly provider?: string | undefined
}

export type ExperimentalArtifactsListOutput = { location: LocationPublicRef; data: Array<ArtifactInfo> }

export type ExperimentalArtifactsCreateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly title: string
  readonly files: { readonly [x: string]: string }
  readonly entry?: string | undefined
  readonly provider?: string | undefined
  readonly visibility?: ("local" | "private" | "public") | undefined
  readonly sessionID?: string | undefined
}

export type ExperimentalArtifactsCreateOutput = { location: LocationPublicRef; data: ArtifactInfo }

export type ExperimentalArtifactsGetInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalArtifactsGetOutput = { location: LocationPublicRef; data: ArtifactContent }

export type ExperimentalArtifactsUpdateInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly title?: string | undefined
  readonly files: { readonly [x: string]: string }
  readonly entry?: string | undefined
  readonly sessionID?: string | undefined
}

export type ExperimentalArtifactsUpdateOutput = { location: LocationPublicRef; data: ArtifactInfo }

export type ExperimentalArtifactsDeleteInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalArtifactsDeleteOutput = void

export type ExperimentalArtifactsViewInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type ExperimentalArtifactsViewOutput = globalThis.Uint8Array

export type ExperimentalJobListInput = {
  readonly sessionID?: string | undefined
  readonly kind?: ("shell" | "subagent" | "image" | "video" | "codemode") | undefined
  readonly status?: ("running" | "completed" | "error" | "cancelled") | undefined
  readonly descendants?: boolean | undefined
}

export type ExperimentalJobListOutput = { data: Array<JobInfo> }["data"]

export type ExperimentalJobCancelInput = { readonly id: string; readonly quiet?: boolean | undefined }

export type ExperimentalJobCancelOutput = void

export type ExperimentalMachineListOutput = { data: Array<MachineInfo> }["data"]

export type ExperimentalMachineAddInput = {
  readonly name: string
  readonly reach: ReadonlyArray<{ readonly type: "url"; readonly url: string }>
  readonly replace?: boolean | undefined
}

export type ExperimentalMachineAddOutput = { data: MachineInvite }["data"]

export type ExperimentalMachineRemoveInput = { readonly name: string }

export type ExperimentalMachineRemoveOutput = void

export type ExperimentalMachineUpdateInput = {
  readonly name: string
  readonly version?: string | undefined
  readonly mode?: ("drain" | "force") | undefined
}

export type ExperimentalMachineUpdateOutput = { data: MachineUpdateResult }["data"]

export type ExperimentalMachineFileTicketInput = { readonly path: string }

export type ExperimentalMachineFileTicketOutput = { data: MachineFileTicket }["data"]

export type ExperimentalMachineFileReadInput = { readonly path: string; readonly ticket?: string | undefined }

export type ExperimentalMachineFileReadOutput = globalThis.Uint8Array

export type ExperimentalMachineFileListInput = { readonly path: string }

export type ExperimentalMachineFileListOutput = { data: Array<MachineFileEntry> }["data"]

export type ExperimentalPushGetOutput = { data: PushInfo }["data"]

export type ExperimentalPushDeviceRegisterInput = {
  readonly deviceID: string
  readonly callbackURL: string
  readonly expiresAt: number
  readonly publicKey: string
  readonly platform: "android" | "ios"
  readonly name: string
  readonly settings?: { readonly default: "all" | "attention" | "none" } | undefined
}

export type ExperimentalPushDeviceRegisterOutput = { data: PushRegistered }["data"]

export type ExperimentalPushDeviceRemoveInput = { readonly deviceID: string }

export type ExperimentalPushDeviceRemoveOutput = void

export type ExperimentalPushDeviceUpdateInput = {
  readonly deviceID: string
  readonly paused?: boolean | undefined
  readonly settings?: { readonly default: "all" | "attention" | "none" } | undefined
}

export type ExperimentalPushDeviceUpdateOutput = { data: PushDevice }["data"]

export type ExperimentalPushDeviceSessionSetInput = {
  readonly deviceID: string
  readonly sessionID: string
  readonly level: "all" | "attention" | "none"
  readonly until?: number | undefined
}

export type ExperimentalPushDeviceSessionSetOutput = { data: PushBell }["data"]

export type ExperimentalPushDeviceSessionRemoveInput = { readonly deviceID: string; readonly sessionID: string }

export type ExperimentalPushDeviceSessionRemoveOutput = void

export type ExperimentalPushSessionSetInput = {
  readonly sessionID: string
  readonly level: "all" | "attention" | "none"
  readonly until?: number | undefined
}

export type ExperimentalPushSessionSetOutput = { data: PushBell }["data"]

export type ExperimentalPushSessionRemoveInput = { readonly sessionID: string }

export type ExperimentalPushSessionRemoveOutput = void

export type ExperimentalPushSettingsSetInput = { readonly paused: boolean; readonly until?: number | undefined }

export type ExperimentalPushSettingsSetOutput = { data: PushSettings }["data"]

export type ExperimentalSpaceWriteInput = {
  readonly changes: ReadonlyArray<{ readonly space: string; readonly key: string; readonly value: string | null }>
}

export type ExperimentalSpaceWriteOutput = {
  spaces: Array<{ space: SpaceName; revision: SpaceRevision; cursor: SpaceCursor }>
}

export type ExperimentalSpaceSyncInput = {
  readonly spaces: ReadonlyArray<{ readonly space: string; readonly cursor?: string }>
}

export type ExperimentalSpaceSyncOutput = { pages: Array<SpacePage> }

export type ExperimentalSpaceSubscribeInput = {
  readonly stream: string
  readonly spaces: ReadonlyArray<{ readonly space: string; readonly cursor: string }>
}

export type ExperimentalSpaceSubscribeOutput = void

export type ExperimentalSpaceUnsubscribeInput = { readonly stream: string; readonly spaces: ReadonlyArray<string> }

export type ExperimentalSpaceUnsubscribeOutput = void

export type ExperimentalSpaceResetOutput = void

export type ShellListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ShellListOutput = { location: LocationPublicRef; data: Array<ShellInfo1> }

export type ShellCreateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly command: string
  readonly cwd?: string | undefined
  readonly timeout?: number | undefined
  readonly metadata?: { readonly [x: string]: JsonValue } | undefined
}

export type ShellCreateOutput = { location: LocationPublicRef; data: ShellInfo1 }

export type ShellGetInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ShellGetOutput = { location: LocationPublicRef; data: ShellInfo1 }

export type ShellOutputInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly cursor?: number | undefined
  readonly limit?: number | undefined
}

export type ShellOutputOutput = {
  location: LocationPublicRef
  data: { output: string; cursor: number; size: number; truncated: boolean }
}

export type ShellRemoveInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ShellRemoveOutput = void

export type ReferenceListInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ReferenceListOutput = { location: LocationPublicRef; data: Array<ReferenceInfo> }

export type WorktreeListInput = { readonly projectID: string }

export type WorktreeListOutput = WorktreeList

export type WorktreeCreateInput = {
  readonly projectID: string
  readonly from?: string | undefined
  readonly branch?: string | undefined
  readonly directory?: string | undefined
  readonly name?: string | undefined
}

export type WorktreeCreateOutput = WorktreeInfo

export type WorktreeRemoveInput = { readonly projectID: string; readonly directory: string; readonly force: boolean }

export type WorktreeRemoveOutput = void

export type WorktreeRefreshInput = { readonly projectID: string }

export type WorktreeRefreshOutput = void

export type VcsInitInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly provider?: string | undefined
}

export type VcsInitOutput = void

export type VcsGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type VcsGetOutput = { location: LocationPublicRef; data: VcsInfo }

export type VcsBaseInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type VcsBaseOutput = { location: LocationPublicRef; data: VcsBase | null }

export type VcsStatusInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type VcsStatusOutput = { location: LocationPublicRef; data: Array<VcsFileStatus> }

export type VcsBranchListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly search?: string | undefined
  readonly limit?: number | undefined
}

export type VcsBranchListOutput = { location: LocationPublicRef; data: VcsBranchList }

export type VcsDiffInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly mode: "working" | "branch" | "committed"
  readonly base?: string | undefined
  readonly context?: number | undefined
  readonly untracked?: ("files" | "folders") | undefined
}

export type VcsDiffOutput = { location: LocationPublicRef; data: Array<FileDiffInfo> }

export type DebugHeapDumpInput = { readonly directory?: string | undefined }

export type DebugHeapDumpOutput = {
  path: string
  pid: number
  memory: { rss: number; heapTotal: number; heapUsed: number; external: number; arrayBuffers: number }
}

export type DebugLocationListOutput = Array<LocationPublicRef>

export type DebugLocationEvictInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type DebugLocationEvictOutput = void

export type ExperimentalMigrationV1StatusOutput =
  | { status: "required" | "completed" }
  | { status: "running"; progress: { label: string; numerator?: number | undefined; denominator?: number | undefined } }
  | { status: "error"; error: string }

export type ExperimentalAdmissionGetOutput = Admission

export type ExperimentalAdmissionAdmitInput = { readonly kind: "mcp" | "skill" | "plugin"; readonly name: string }

export type ExperimentalAdmissionAdmitOutput = { before: string; after: string; admitted: boolean }

export type ExperimentalAdmissionProjectGetInput = { readonly directory: string }

export type ExperimentalAdmissionProjectGetOutput = AdmissionProjectPlugins

export type ExperimentalAdmissionProjectUpdateInput = {
  readonly ask?: boolean | undefined
  readonly approve?: string | undefined
}

export type ExperimentalAdmissionProjectUpdateOutput = { ask: boolean; approved: boolean }

export type ExperimentalBlockListInput = {
  readonly sessionID?: string | undefined
  readonly open?: "true" | "false" | undefined
}

export type ExperimentalBlockListOutput = Array<Block>

export type ExperimentalBlockAnswerInput = {
  readonly blockID: string
  readonly outcome: "granted" | "denied" | "cancelled"
}

export type ExperimentalBlockAnswerOutput = { block: Block; settled: boolean }

export type ExperimentalAuthTokenInput = {
  readonly scope: "full" | "read-only" | "trigger"
  readonly ttl_seconds?: number | undefined
}

export type ExperimentalAuthTokenOutput = ServerToken

export type ExperimentalChainMembersInput = { readonly sessionID: string }

export type ExperimentalChainMembersOutput = { data: Array<ChainMember> }["data"]

export type ExperimentalChainInterruptInput = { readonly sessionID: string }

export type ExperimentalChainInterruptOutput = { members: number; interrupted: number }

export type ExperimentalChainExportInput = {
  readonly sessionID: string
  readonly sanitize?: "true" | "false" | undefined
}

export type ExperimentalChainExportOutput = { data: Array<SessionTransferData> }["data"]

export type ExperimentalServerChangeListInput = { readonly sessionID: string; readonly limit?: number | undefined }

export type ExperimentalServerChangeListOutput = { data: Array<ChangeEntry> }["data"]

export type ExperimentalServerChangeUndoInput = { readonly sessionID: string; readonly changeID: string }

export type ExperimentalServerChangeUndoOutput = ChangeUndone

export type ExperimentalServerVersionsListInput = { readonly limit?: number | undefined }

export type ExperimentalServerVersionsListOutput = { data: Array<VersionsEntry> }["data"]

export type ExperimentalServerVersionsStatusOutput = VersionsStatus

export type ExperimentalServerVersionsPreviewInput = { readonly versionID: string }

export type ExperimentalServerVersionsPreviewOutput = VersionsPreview

export type ExperimentalServerVersionsRollbackInput = { readonly versionID: string }

export type ExperimentalServerVersionsRollbackOutput = VersionsRollback

export type ExperimentalServerPacksListOutput = { data: Array<PacksEntry> }["data"]

export type ExperimentalServerPacksApplyInput = { readonly packName: string }

export type ExperimentalServerPacksApplyOutput = PacksApplied

export type ExperimentalServerSkillpoolListOutput = { data: Array<SkillPoolEntry> }["data"]

export type ExperimentalServerSkillpoolStateInput = {
  readonly name: string
  readonly hash: string
  readonly state: "active" | "library" | "disabled" | "draft"
}

export type ExperimentalServerSkillpoolStateOutput = { ok: boolean }

export type ExperimentalServerSkillpoolPinInput = { readonly name: string; readonly hash: string }

export type ExperimentalServerSkillpoolPinOutput = { ok: boolean }

export type ExperimentalServerMemoryListInput = { readonly scope?: string | undefined }

export type ExperimentalServerMemoryListOutput = { data: Array<MemoryEntry> }["data"]

export type ExperimentalServerMemoryImportInput = { readonly repo?: string | undefined }

export type ExperimentalServerMemoryImportOutput = { added: { [x: string]: number } }

export type ExperimentalRuntimeStatusOutput = { data: RuntimeStatus }["data"]

export type ExperimentalRuntimeOperationsInput = {
  readonly status?: ("queued" | "running" | "done" | "failed" | "cancelled" | "interrupted") | undefined
}

export type ExperimentalRuntimeOperationsOutput = { data: Array<RuntimeOperation> }["data"]

export type ExperimentalRuntimeCancelInput = { readonly operationID: string }

export type ExperimentalRuntimeCancelOutput = { cancelled: boolean }

export type ExperimentalRuntimePrioritizeInput = {
  readonly class:
    | "interactive"
    | "foreground"
    | "verification"
    | "evolution"
    | "candidate_build"
    | "indexing"
    | "learning"
    | "consolidation"
    | "backup"
  readonly boosted: boolean
}

export type ExperimentalRuntimePrioritizeOutput = { data: RuntimeStatus }["data"]

export type ExperimentalRuntimeViewStateInput = { readonly sessionID: string }

export type ExperimentalRuntimeViewStateOutput = { data: RuntimeViewStateRecord }["data"]

export type ExperimentalRuntimeSaveViewStateInput = {
  readonly sessionID: string
  readonly state: {
    readonly selectedTab?: string
    readonly panel?: { readonly plugin: string; readonly name: string; readonly presentation?: "panel" | "fullscreen" }
    readonly sidebar?: boolean
    readonly scroll?: number
    readonly inspector?: string
    readonly contextFile?: string
    readonly search?: string
    readonly selected?: { readonly kind: string; readonly id: string }
    readonly layout?: string
    readonly focus?: "session" | "right"
    readonly expanded?: ReadonlyArray<string>
  }
  readonly revision: number
}

export type ExperimentalRuntimeSaveViewStateOutput = { data: RuntimeViewStateWrite }["data"]

export type ExperimentalServerSetupExportOutput = SetupBundle

export type ExperimentalServerSetupImportInput = {
  readonly version: 1
  readonly exportedAt: string
  readonly credentialsIncluded: false
  readonly config: { readonly [x: string]: unknown }
  readonly skills: ReadonlyArray<{
    readonly name: string
    readonly sourceUrl?: string | undefined
    readonly sha256: string
  }>
  readonly recipes: ReadonlyArray<{ readonly name: string; readonly markdown: string }>
  readonly memoryNotes: ReadonlyArray<{ readonly key: string; readonly scope: string; readonly content: string }>
}

export type ExperimentalServerSetupImportOutput = {
  memoryAdded: number
  skillsToScan: Array<{ name: string; sourceUrl?: string | undefined; sha256: string; installed: boolean }>
  config: { [x: string]: any }
}

export type ExperimentalFindSearchInput = { readonly query: string }

export type ExperimentalFindSearchOutput = FindResult

export type ExperimentalFindPrepareInput = {
  readonly candidate: {
    readonly kind: "skill" | "mcp" | "plugin" | "theme" | "agent" | "command" | "library"
    readonly name: string
    readonly description: string
    readonly source:
      | "mcp-registry"
      | "github"
      | "npm"
      | "skills-sh"
      | "smithery"
      | "claude-marketplace"
      | "awesome-list"
      | "local"
    readonly sourceUrl: string
    readonly version?: string | undefined
    readonly stars?: number | undefined
    readonly license?: string | undefined
    readonly lastPush?: string | undefined
    readonly archived: boolean
    readonly installSpec: string
    readonly mcp?:
      | {
          readonly package?:
            | { readonly type: string; readonly identifier: string; readonly version?: string | undefined }
            | undefined
          readonly remote?: { readonly type: string; readonly url: string } | undefined
          readonly environment: ReadonlyArray<string>
        }
      | undefined
    readonly mcpPlan?:
      | {
          readonly name: string
          readonly config: {
            readonly type: "local" | "remote"
            readonly command?: ReadonlyArray<string> | undefined
            readonly url?: string | undefined
          }
          readonly environment: ReadonlyArray<string>
        }
      | undefined
  }
}

export type ExperimentalFindPrepareOutput = FindCard

export type ExperimentalFindAskInput = {
  readonly candidate: {
    readonly kind: "skill" | "mcp" | "plugin" | "theme" | "agent" | "command" | "library"
    readonly name: string
    readonly description: string
    readonly source:
      | "mcp-registry"
      | "github"
      | "npm"
      | "skills-sh"
      | "smithery"
      | "claude-marketplace"
      | "awesome-list"
      | "local"
    readonly sourceUrl: string
    readonly version?: string | undefined
    readonly stars?: number | undefined
    readonly license?: string | undefined
    readonly lastPush?: string | undefined
    readonly archived: boolean
    readonly installSpec: string
    readonly mcp?:
      | {
          readonly package?:
            | { readonly type: string; readonly identifier: string; readonly version?: string | undefined }
            | undefined
          readonly remote?: { readonly type: string; readonly url: string } | undefined
          readonly environment: ReadonlyArray<string>
        }
      | undefined
    readonly mcpPlan?:
      | {
          readonly name: string
          readonly config: {
            readonly type: "local" | "remote"
            readonly command?: ReadonlyArray<string> | undefined
            readonly url?: string | undefined
          }
          readonly environment: ReadonlyArray<string>
        }
      | undefined
  }
  readonly question: string
}

export type ExperimentalFindAskOutput = { answer: string }

export type ExperimentalFindInstallInput = {
  readonly id: string
  readonly secrets?: { readonly [x: string]: string } | undefined
}

export type ExperimentalFindInstallOutput = FindPlaced

export type ExperimentalFindTryInput = { readonly id: string }

export type ExperimentalFindTryOutput = FindTryOutcome

export type ExperimentalFindInstalledOutput = { data: Array<FindInstalled> }["data"]

export type ExperimentalFindUninstallInput = { readonly kind: "skill" | "mcp" | "plugin"; readonly name: string }

export type ExperimentalFindUninstallOutput = { archive: string }

export type ExperimentalFindRollbackInput = { readonly name: string }

export type ExperimentalFindRollbackOutput = { archive: string; restored: boolean }

export type ExperimentalFindUpdatesOutput = { data: Array<FindUpdateReport> }["data"]

export type WebsearchProvidersInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type WebsearchProvidersOutput = { location: LocationPublicRef; data: Array<WebSearchProvider> }

export type WebsearchQueryInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly query: string
  readonly providerID?: string | undefined
}

export type WebsearchQueryOutput = {
  location: LocationPublicRef
  data: { providerID: WebSearchID; results: Array<WebSearchResult> }
}

export type ExperimentalUsageLimitsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalUsageLimitsOutput = { location: LocationPublicRef; data: UsageLimitsInfo | null }

export type ExperimentalOrchestrationRunsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
}

export type ExperimentalOrchestrationRunsOutput = { location: LocationPublicRef; data: Array<OrchestrationManifest> }

export type ExperimentalOrchestrationRunInput = {
  readonly runID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationRunOutput = { location: LocationPublicRef; data: OrchestrationManifest | null }

export type ExperimentalOrchestrationSvgInput = {
  readonly runID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationSvgOutput = { location: LocationPublicRef; data: { svg: string } | null }

export type ExperimentalOrchestrationRecoveryInput = {
  readonly runID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationRecoveryOutput = {
  location: LocationPublicRef
  data: Array<OrchestrationFailureRecord>
}

export type ExperimentalOrchestrationRecoveryInsightInput = {
  readonly runID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationRecoveryInsightOutput = {
  location: LocationPublicRef
  data: OrchestrationRecoveryInsight
}

export type ExperimentalOrchestrationNodeInput = {
  readonly nodeID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationNodeOutput = { location: LocationPublicRef; data: OrchestrationNode | null }

export type ExperimentalOrchestrationBlackboardInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly runID?: string | undefined
  readonly scope?: string | undefined
  readonly kind?: ("fact" | "assumption" | "finding" | "artifact_ref" | "decision") | undefined
  readonly status?: ("unverified" | "verified" | "disputed" | "superseded") | undefined
  readonly query?: string | undefined
  readonly includeSuperseded?: "true" | "false" | undefined
  readonly limit?: number | undefined
  readonly offset?: number | undefined
}

export type ExperimentalOrchestrationBlackboardOutput = {
  location: LocationPublicRef
  data: OrchestrationBlackboardListResponse
}

export type ExperimentalOrchestrationBlackboardHistoryInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly runID: string
  readonly scope: string
  readonly key: string
}

export type ExperimentalOrchestrationBlackboardHistoryOutput = {
  location: LocationPublicRef
  data: Array<OrchestrationBlackboardItemView>
}

export type ExperimentalOrchestrationArtifactsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly runID?: string | undefined
  readonly sessionID?: string | undefined
  readonly kind?:
    | ("code" | "pdf" | "xlsx" | "pptx" | "docx" | "csv" | "image" | "video" | "cad" | "report" | "data" | "other")
    | undefined
  readonly status?: ("generated" | "tested" | "verified" | "outdated" | "invalid" | "unavailable") | undefined
  readonly query?: string | undefined
  readonly validOnly?: "true" | "false" | undefined
  readonly canonicalOnly?: "true" | "false" | undefined
  readonly limit?: number | undefined
  readonly offset?: number | undefined
}

export type ExperimentalOrchestrationArtifactsOutput = {
  location: LocationPublicRef
  data: OrchestrationArtifactListResponse
}

export type ExperimentalOrchestrationArtifactLineageInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationArtifactLineageOutput = {
  location: LocationPublicRef
  data: OrchestrationArtifactLineageResponse | null
}

export type ExperimentalOrchestrationArtifactPreviewInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly startLine?: number | undefined
  readonly endLine?: number | undefined
  readonly maxBytes?: number | undefined
  readonly query?: string | undefined
}

export type ExperimentalOrchestrationArtifactPreviewOutput = {
  location: LocationPublicRef
  data: OrchestrationArtifactPreviewResponse | null
}

export type ExperimentalOrchestrationArtifactVerifyInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationArtifactVerifyOutput = {
  location: LocationPublicRef
  data: OrchestrationArtifactVerifyResponse | null
}

export type ExperimentalOrchestrationArtifactRegenerateInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly reason?: string | undefined
}

export type ExperimentalOrchestrationArtifactRegenerateOutput = {
  location: LocationPublicRef
  data: OrchestrationArtifactRegenerateResponse | null
}

export type ExperimentalOrchestrationArtifactRemoveInput = {
  readonly artifactID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly deleteFile: boolean
  readonly evenIfChanged?: boolean | undefined
}

export type ExperimentalOrchestrationArtifactRemoveOutput = {
  location: LocationPublicRef
  data: OrchestrationArtifactRemoveResponse | null
}

export type ExperimentalOrchestrationDiagnosticsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationDiagnosticsOutput = {
  location: LocationPublicRef
  data: OrchestrationRegistryDiagnostics
}

export type ExperimentalOrchestrationCapabilitiesInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationCapabilitiesOutput = {
  location: LocationPublicRef
  data: Array<OrchestrationCapabilityView>
}

export type ExperimentalOrchestrationWhyInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID?: string | undefined
  readonly runID?: string | undefined
  readonly prompt?: string | undefined
}

export type ExperimentalOrchestrationWhyOutput = {
  location: LocationPublicRef
  data: OrchestrationExecutiveWhyView | null
}

export type ExperimentalOrchestrationSteerInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID?: string | undefined
  readonly runID?: string | undefined
  readonly expectedRevision: number
  readonly amendment: string
  readonly objective?: string | undefined
  readonly modeOverride?: ("direct" | "specialized" | "orchestrated" | "quality_first") | undefined
  readonly confirmedAssumptions?: ReadonlyArray<string> | undefined
  readonly falsifiedAssumptions?: ReadonlyArray<string> | undefined
  readonly addedAssumptions?:
    | ReadonlyArray<{
        readonly id: string
        readonly statement: string
        readonly confidence: number
        readonly status: "unverified" | "confirmed" | "falsified"
        readonly impact: "low" | "medium" | "high"
        readonly evidenceID?: string
      }>
    | undefined
  readonly extraChecks?: ReadonlyArray<string> | undefined
}

export type ExperimentalOrchestrationSteerOutput = {
  location: LocationPublicRef
  data: OrchestrationSteerContractResponse
}

export type ExperimentalOrchestrationContextInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID?: string | undefined
}

export type ExperimentalOrchestrationContextOutput = {
  location: LocationPublicRef
  data: OrchestrationContextDiagnostics | null
}

export type ExperimentalOrchestrationMemoryInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID?: string | undefined
  readonly query?: string | undefined
  readonly category?:
    | (
        | "user"
        | "project"
        | "semantic"
        | "episodic"
        | "procedural"
        | "failure"
        | "working"
        | "mission"
        | "skill"
        | "shared"
        | "temporal"
        | "artifact"
      )
    | undefined
  readonly scope?: string | undefined
  readonly limit?: number | undefined
}

export type ExperimentalOrchestrationMemoryOutput = {
  location: LocationPublicRef
  data: OrchestrationMemorySearchResponse
}

export type ExperimentalOrchestrationTasksInput = {
  readonly runID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalOrchestrationTasksOutput = { location: LocationPublicRef; data: Array<OrchestrationTaskView> }

export type ExperimentalOrchestrationCancelTaskInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly taskID: string
  readonly reason: string
}

export type ExperimentalOrchestrationCancelTaskOutput = { location: LocationPublicRef; data: OrchestrationTaskView }

export type ExperimentalOrchestrationRecoveryHistoryInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly limit?: number | undefined
}

export type ExperimentalOrchestrationRecoveryHistoryOutput = {
  location: LocationPublicRef
  data: OrchestrationRecoveryHistory
}

export type ExperimentalKnowledgeStatusInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalKnowledgeStatusOutput = { location: LocationPublicRef; data: KnowledgeStatus }

export type ExperimentalKnowledgeSearchInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly query?: string | undefined
  readonly phrase?: string | undefined
  readonly symbol?: string | undefined
  readonly cursor?: string | undefined
}

export type ExperimentalKnowledgeSearchOutput = { location: LocationPublicRef; data: KnowledgeSearchResult }

export type ExperimentalKnowledgeReadInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly handle?: string | undefined
  readonly path?: string | undefined
  readonly cursor?: string | undefined
}

export type ExperimentalKnowledgeReadOutput = { location: LocationPublicRef; data: KnowledgeReadResult }

export type ExperimentalKnowledgeSourceInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sourceID: string
  readonly action: "reindex" | "pause" | "revoke"
}

export type ExperimentalKnowledgeSourceOutput = { location: LocationPublicRef; data: Array<KnowledgeSource> }

export type ExperimentalKnowledgeForgetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly documentID?: string | undefined
  readonly path?: string | undefined
  readonly reason: string
}

export type ExperimentalKnowledgeForgetOutput = { location: LocationPublicRef; data: KnowledgeForgetResult }

export type ExperimentalLearningStatusInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalLearningStatusOutput = { location: LocationPublicRef; data: LearningStatus }

export type ExperimentalLearningEntriesInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly kind?:
    | (
        | "implementation_pattern"
        | "task_strategy"
        | "tool_usage"
        | "environment_fix"
        | "user_correction"
        | "preference"
        | "decision"
        | "recovery_strategy"
        | "failed_approach"
        | "verification_technique"
        | "procedure"
        | "dependency_compat"
        | "research_technique"
        | "agent_allocation"
        | "skill_performance"
      )
    | undefined
  readonly trust?: ("untrusted" | "observed" | "verified" | "confirmed") | undefined
}

export type ExperimentalLearningEntriesOutput = { location: LocationPublicRef; data: Array<LearningEntry> }

export type ExperimentalLearningControlInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly action: "pause" | "resume" | "cancel"
}

export type ExperimentalLearningControlOutput = { location: LocationPublicRef; data: LearningJob }

export type ExperimentalLearningPauseInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly paused: boolean
}

export type ExperimentalLearningPauseOutput = { location: LocationPublicRef; data: LearningStatus }

export type ExperimentalLearningCorrectInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly text: string
  readonly kind?:
    | (
        | "implementation_pattern"
        | "task_strategy"
        | "tool_usage"
        | "environment_fix"
        | "user_correction"
        | "preference"
        | "decision"
        | "recovery_strategy"
        | "failed_approach"
        | "verification_technique"
        | "procedure"
        | "dependency_compat"
        | "research_technique"
        | "agent_allocation"
        | "skill_performance"
      )
    | undefined
  readonly subject?: string | undefined
  readonly sessionID?: string | undefined
  readonly paths?: ReadonlyArray<string> | undefined
  readonly everywhere?: boolean | undefined
}

export type ExperimentalLearningCorrectOutput = { location: LocationPublicRef; data: LearningJob }

export type ExperimentalLearningTeachInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly text: string
  readonly kind?:
    | (
        | "implementation_pattern"
        | "task_strategy"
        | "tool_usage"
        | "environment_fix"
        | "user_correction"
        | "preference"
        | "decision"
        | "recovery_strategy"
        | "failed_approach"
        | "verification_technique"
        | "procedure"
        | "dependency_compat"
        | "research_technique"
        | "agent_allocation"
        | "skill_performance"
      )
    | undefined
  readonly subject?: string | undefined
  readonly sessionID?: string | undefined
  readonly paths?: ReadonlyArray<string> | undefined
  readonly everywhere?: boolean | undefined
}

export type ExperimentalLearningTeachOutput = { location: LocationPublicRef; data: LearningJob }

export type ExperimentalLearningProceduresInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly status?: ("candidate" | "verified" | "quarantined" | "retired" | "superseded") | undefined
}

export type ExperimentalLearningProceduresOutput = { location: LocationPublicRef; data: Array<LearningProcedure> }

export type ExperimentalLearningProcedureInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalLearningProcedureOutput = { location: LocationPublicRef; data: LearningProcedureDetail }

export type ExperimentalLearningProcedureActionInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly action: "approve" | "quarantine" | "restore" | "retire" | "rollback" | "correct"
  readonly version?: number | undefined
  readonly changes?:
    | {
        readonly name?: string
        readonly purpose?: string
        readonly steps?: ReadonlyArray<string>
        readonly limitations?: ReadonlyArray<string>
        readonly failureConditions?: ReadonlyArray<string>
        readonly verification?: ReadonlyArray<string>
        readonly prerequisites?: ReadonlyArray<string>
      }
    | undefined
  readonly reason?: string | undefined
}

export type ExperimentalLearningProcedureActionOutput = { location: LocationPublicRef; data: LearningProcedure }

export type ExperimentalLearningConsolidateInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalLearningConsolidateOutput = { location: LocationPublicRef; data: LearningJob }

export type ExperimentalEvolutionMissionsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionMissionsOutput = { location: LocationPublicRef; data: Array<EvolutionMission> }

export type ExperimentalEvolutionOpenInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly request: string
  readonly constraints?: ReadonlyArray<string> | undefined
}

export type ExperimentalEvolutionOpenOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionAuthorizeInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly confirmation: string
  readonly revision: number
}

export type ExperimentalEvolutionAuthorizeOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionCancelInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly quarantine?: boolean | undefined
  readonly reason?: string | undefined
}

export type ExperimentalEvolutionCancelOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionStartInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionStartOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionSteerInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly requirements?: ReadonlyArray<string> | undefined
  readonly constraints?: ReadonlyArray<string> | undefined
  readonly acceptanceCriteria?: ReadonlyArray<string> | undefined
  readonly note?: string | undefined
}

export type ExperimentalEvolutionSteerOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionStepsInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionStepsOutput = { location: LocationPublicRef; data: Array<EvolutionStep> }

export type ExperimentalEvolutionPauseInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionPauseOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionReauthorizeInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly confirmation: string
}

export type ExperimentalEvolutionReauthorizeOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionLaunchInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly sessionID: string
  readonly credentials?: ReadonlyArray<string> | undefined
  readonly cols?: number | undefined
  readonly rows?: number | undefined
}

export type ExperimentalEvolutionLaunchOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionStopRuntimeInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionStopRuntimeOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionRuntimeStatusInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionRuntimeStatusOutput = { location: LocationPublicRef; data: EvolutionRuntimeStatus }

export type ExperimentalEvolutionRunInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly args: ReadonlyArray<string>
  readonly credentials?: ReadonlyArray<string> | undefined
}

export type ExperimentalEvolutionRunOutput = { location: LocationPublicRef; data: EvolutionCommandEvidence }

export type ExperimentalEvolutionBuildInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionBuildOutput = { location: LocationPublicRef; data: Array<EvolutionCommandEvidence> }

export type ExperimentalEvolutionChangesInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionChangesOutput = { location: LocationPublicRef; data: EvolutionChanges }

export type ExperimentalEvolutionSyncPreviewInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionSyncPreviewOutput = { location: LocationPublicRef; data: EvolutionSyncPreview }

export type ExperimentalEvolutionSyncInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly strategy: "reset" | "merge" | "rebase"
  readonly proposed: string
  readonly confirmation?: string | undefined
}

export type ExperimentalEvolutionSyncOutput = { location: LocationPublicRef; data: EvolutionSyncResult }

export type ExperimentalEvolutionCheckpointsInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionCheckpointsOutput = { location: LocationPublicRef; data: Array<EvolutionCheckpoint> }

export type ExperimentalEvolutionCheckpointInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly label?: string | undefined
}

export type ExperimentalEvolutionCheckpointOutput = { location: LocationPublicRef; data: EvolutionCheckpoint }

export type ExperimentalEvolutionRestoreInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly checkpoint: string
  readonly confirmation: string
}

export type ExperimentalEvolutionRestoreOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionDiagnosticsInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionDiagnosticsOutput = { location: LocationPublicRef; data: Array<EvolutionDiagnostic> }

export type ExperimentalEvolutionRepairInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionRepairOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionVerifyInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionVerifyOutput = { location: LocationPublicRef; data: EvolutionMission }

export type ExperimentalEvolutionVerificationInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionVerificationOutput = {
  location: LocationPublicRef
  data: EvolutionVerificationReport | null
}

export type ExperimentalEvolutionCompareInput = {
  readonly first: string
  readonly second: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionCompareOutput = { location: LocationPublicRef; data: EvolutionCandidateComparison }

export type ExperimentalEvolutionReleasePreviewInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionReleasePreviewOutput = { location: LocationPublicRef; data: EvolutionReleasePreview }

export type ExperimentalEvolutionApproveInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly confirmation: string
  readonly candidateCommit: string
  readonly expectedBase: string
}

export type ExperimentalEvolutionApproveOutput = { location: LocationPublicRef; data: EvolutionRelease }

export type ExperimentalEvolutionResumeReleaseInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionResumeReleaseOutput = { location: LocationPublicRef; data: EvolutionRelease }

export type ExperimentalEvolutionAbandonReleaseInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalEvolutionAbandonReleaseOutput = { location: LocationPublicRef; data: EvolutionRelease }

export type ExperimentalEvolutionHistoryInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionHistoryOutput = { location: LocationPublicRef; data: Array<EvolutionHistoryEntry> }

export type ExperimentalEvolutionRollbackPreviewInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionRollbackPreviewOutput = { location: LocationPublicRef; data: EvolutionRollbackPreview }

export type ExperimentalEvolutionRollbackInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly releaseID: string
  readonly confirmation: string
  readonly restoreConfig?: boolean | undefined
}

export type ExperimentalEvolutionRollbackOutput = { location: LocationPublicRef; data: EvolutionRelease }

export type ExperimentalEvolutionReleasesInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalEvolutionReleasesOutput = { location: LocationPublicRef; data: Array<EvolutionRelease> }

export type ExperimentalControlHaltInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlHaltOutput = { location: LocationPublicRef; data: ControlHaltState }

export type ExperimentalControlStopInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly scope: "session" | "global"
  readonly sessionID?: string | undefined
  readonly reason?: string | undefined
}

export type ExperimentalControlStopOutput = { location: LocationPublicRef; data: ControlStopReport }

export type ExperimentalControlResumeInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlResumeOutput = { location: LocationPublicRef; data: ControlHaltState }

export type ExperimentalControlStopsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlStopsOutput = { location: LocationPublicRef; data: Array<ControlStopReport> }

export type ExperimentalControlBackupsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlBackupsOutput = { location: LocationPublicRef; data: Array<ControlBackupInfo> }

export type ExperimentalControlBackupInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly kind?: ("manual" | "nightly" | "pre_restore") | undefined
}

export type ExperimentalControlBackupOutput = { location: LocationPublicRef; data: ControlBackupInfo }

export type ExperimentalControlVerifyBackupInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalControlVerifyBackupOutput = { location: LocationPublicRef; data: ControlBackupInfo }

export type ExperimentalControlRehearseBackupInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
}

export type ExperimentalControlRehearseBackupOutput = { location: LocationPublicRef; data: ControlBackupInfo }

export type ExperimentalControlRestorePreviewInput = {
  readonly id: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlRestorePreviewOutput = { location: LocationPublicRef; data: ControlRestorePlan }

export type ExperimentalControlRestoreInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly confirmation: string
}

export type ExperimentalControlRestoreOutput = { location: LocationPublicRef; data: ControlRestorePlan }

export type ExperimentalControlExportDataInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly projects?: ReadonlyArray<string> | undefined
  readonly parts?:
    | ReadonlyArray<"sessions" | "memory" | "knowledge" | "learning" | "artifacts" | "automations" | "config">
    | undefined
}

export type ExperimentalControlExportDataOutput = { location: LocationPublicRef; data: ControlExportInfo }

export type ExperimentalControlImportStageInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly path: string
}

export type ExperimentalControlImportStageOutput = { location: LocationPublicRef; data: ControlImportPreview }

export type ExperimentalControlImportApplyInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly staging: string
  readonly onConflict: "skip" | "replace"
}

export type ExperimentalControlImportApplyOutput = { location: LocationPublicRef; data: ControlImportResult }

export type ExperimentalControlForgetPreviewInput = {
  readonly projectID: string
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlForgetPreviewOutput = { location: LocationPublicRef; data: ControlForgetPreview }

export type ExperimentalControlForgetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly projectID: string
  readonly confirmation: string
}

export type ExperimentalControlForgetOutput = { location: LocationPublicRef; data: ControlForgetPreview }

export type ExperimentalControlTombstonesInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlTombstonesOutput = { location: LocationPublicRef; data: Array<ControlTombstone> }

export type ExperimentalControlConnectivityInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlConnectivityOutput = { location: LocationPublicRef; data: ControlConnectivity }

export type ExperimentalControlCheckConnectivityInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlCheckConnectivityOutput = { location: LocationPublicRef; data: ControlConnectivity }

export type ExperimentalControlSetOfflineInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly offline: boolean
}

export type ExperimentalControlSetOfflineOutput = { location: LocationPublicRef; data: ControlConnectivity }

export type ExperimentalControlDecideDeferredInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly decision: "confirm" | "drop"
}

export type ExperimentalControlDecideDeferredOutput = { location: LocationPublicRef; data: ControlDeferredWork }

export type ExperimentalControlAuditInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlAuditOutput = { location: LocationPublicRef; data: Array<ControlAuditEntry> }

export type ExperimentalControlVerifyAuditInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlVerifyAuditOutput = { location: LocationPublicRef; data: ControlAuditCheck }

export type ExperimentalControlHealthInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlHealthOutput = { location: LocationPublicRef; data: ControlHealth }

export type ExperimentalControlSystemInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlSystemOutput = { location: LocationPublicRef; data: ControlSystem }

export type ExperimentalControlRepairInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly area: "orphans" | "interrupted"
}

export type ExperimentalControlRepairOutput = { location: LocationPublicRef; data: ControlHealthItem }

export type ExperimentalControlDiagnosticsInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalControlDiagnosticsOutput = { location: LocationPublicRef; data: ControlDiagnostics }

export type ExperimentalContextInspectorInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly scope?: ("session" | "agent") | undefined
}

export type ExperimentalContextInspectorOutput = { location: LocationPublicRef; data: ContextFilesInspector }

export type ExperimentalContextReadInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly scope?: ("session" | "agent") | undefined
  readonly file:
    | "mission.md"
    | "requirements.md"
    | "plan.json"
    | "progress.md"
    | "decisions.md"
    | "assumptions.md"
    | "research.md"
    | "patterns.md"
    | "findings.md"
    | "failures.md"
    | "handoff.md"
    | "verification.json"
    | "artifacts.json"
    | "checkpoint.json"
  readonly section?: string | undefined
  readonly version?: string | undefined
  readonly cursor?: string | undefined
}

export type ExperimentalContextReadOutput = { location: LocationPublicRef; data: ContextFilesReadResult }

export type ExperimentalContextExportInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly scope?: ("session" | "agent") | undefined
}

export type ExperimentalContextExportOutput = { location: LocationPublicRef; data: { [x: string]: string } }

export type ExperimentalContextReviseInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly expectedRevision: number | "Infinity" | "-Infinity" | "NaN"
  readonly amendment: string
  readonly objective?: string | undefined
  readonly add?: ReadonlyArray<string> | undefined
  readonly change?: ReadonlyArray<{ readonly id: string; readonly text: string }> | undefined
  readonly remove?: ReadonlyArray<string> | undefined
  readonly assumptions?: ReadonlyArray<string> | undefined
}

export type ExperimentalContextReviseOutput = { location: LocationPublicRef; data: ContextFilesReviseResult }

export type ExperimentalContextCorrectInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly handle: string
  readonly text: string
  readonly reason?: string | undefined
}

export type ExperimentalContextCorrectOutput = { location: LocationPublicRef; data: ContextFilesCorrectResult }

export type ExperimentalContextPinInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly handle: string
  readonly pinned: boolean
  readonly note?: string | undefined
}

export type ExperimentalContextPinOutput = { location: LocationPublicRef; data: Array<ContextFilesPin> }

export type ExperimentalIntelligenceProjectInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly refresh?: "true" | "false" | undefined
}

export type ExperimentalIntelligenceProjectOutput = {
  location: LocationPublicRef
  data: IntelligenceProjectProfile | null
}

export type ExperimentalIntelligenceAppsListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly refresh?: "true" | "false" | undefined
}

export type ExperimentalIntelligenceAppsListOutput = { location: LocationPublicRef; data: Array<IntelligenceAppEntry> }

export type ExperimentalIntelligenceAppsRuntimeInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalIntelligenceAppsRuntimeOutput = {
  location: LocationPublicRef
  data: IntelligenceAppRuntimeStatus
}

export type ExperimentalIntelligenceAppsConnectInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly app: string
  readonly provider?: string | undefined
  readonly workspace?: boolean | undefined
}

export type ExperimentalIntelligenceAppsConnectOutput = { location: LocationPublicRef; data: IntelligenceAppResult }

export type ExperimentalIntelligenceAppsTestInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly account: string
}

export type ExperimentalIntelligenceAppsTestOutput = { location: LocationPublicRef; data: IntelligenceAppResult }

export type ExperimentalIntelligenceAppsDisconnectInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly account: string
}

export type ExperimentalIntelligenceAppsDisconnectOutput = { location: LocationPublicRef; data: IntelligenceAppResult }

export type ExperimentalIntelligenceGithubOverviewInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalIntelligenceGithubOverviewOutput = {
  location: LocationPublicRef
  data: IntelligenceGithubOverview
}

export type ExperimentalIntelligenceGithubContractInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly issue: number
}

export type ExperimentalIntelligenceGithubContractOutput = { location: LocationPublicRef; data: { contract: string } }

export type ExperimentalIntelligenceGithubLoginInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly token?: string | undefined
}

export type ExperimentalIntelligenceGithubLoginOutput = {
  location: LocationPublicRef
  data: IntelligenceGithubLoginResult
}

export type ExperimentalIntelligenceGithubLoginPollInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly deviceCode: string
}

export type ExperimentalIntelligenceGithubLoginPollOutput = {
  location: LocationPublicRef
  data: IntelligenceGithubLoginResult
}

export type ExperimentalIntelligenceGithubLogoutInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalIntelligenceGithubLogoutOutput = { location: LocationPublicRef; data: IntelligenceActionResult }

export type ExperimentalIntelligenceWebListInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalIntelligenceWebListOutput = { location: LocationPublicRef; data: Array<IntelligenceWebBinding> }

export type ExperimentalIntelligenceWebBindInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly url: string
  readonly access: "read" | "interact"
  readonly workspace?: boolean | undefined
}

export type ExperimentalIntelligenceWebBindOutput = {
  location: LocationPublicRef
  data: { ok: boolean; message: string; binding?: IntelligenceWebBinding }
}

export type ExperimentalIntelligenceWebUnbindInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly origin: string
}

export type ExperimentalIntelligenceWebUnbindOutput = { location: LocationPublicRef; data: IntelligenceActionResult }

export type ExperimentalIntelligenceWebLoginInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly origin: string
}

export type ExperimentalIntelligenceWebLoginOutput = { location: LocationPublicRef; data: IntelligenceActionResult }

export type ExperimentalIntelligenceSetupPlanInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalIntelligenceSetupPlanOutput = { location: LocationPublicRef; data: IntelligenceSetupPlan }

export type ExperimentalIntelligenceSetupApplyInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly ids: ReadonlyArray<string>
}

export type ExperimentalIntelligenceSetupApplyOutput = { location: LocationPublicRef; data: IntelligenceActionResult }

export type ExperimentalIntelligenceModeGetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
}

export type ExperimentalIntelligenceModeGetOutput = { location: LocationPublicRef; data: IntelligenceModeState }

export type ExperimentalIntelligenceModeSetInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
  readonly mode: "auto" | "direct" | "specialized" | "orchestrated" | "quality_first"
}

export type ExperimentalIntelligenceModeSetOutput = { location: LocationPublicRef; data: IntelligenceModeState }

export type ExperimentalIntelligencePacksAssessInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalIntelligencePacksAssessOutput = {
  location: LocationPublicRef
  data: Array<IntelligencePackAssessment>
}

export type ExperimentalServerGatewayStatusInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalServerGatewayStatusOutput = { location: LocationPublicRef; data: GatewayStatus }

export type ExperimentalServerGatewayUsageInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly days?: "1" | "7" | "30" | undefined
}

export type ExperimentalServerGatewayUsageOutput = { location: LocationPublicRef; data: GatewayUsage }

export type ExperimentalServerGatewaySetupInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly url?: string | undefined
  readonly key?: string | undefined
}

export type ExperimentalServerGatewaySetupOutput = { location: LocationPublicRef; data: GatewayResult }

export type ExperimentalServerGatewayServiceInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly action: "start" | "stop" | "restart" | "upgrade"
}

export type ExperimentalServerGatewayServiceOutput = { location: LocationPublicRef; data: GatewayResult }

export type ExperimentalServerGatewayRefreshInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
}

export type ExperimentalServerGatewayRefreshOutput = { location: LocationPublicRef; data: GatewayResult }

export type ExperimentalServerGatewayKeyInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly provider: string
  readonly key?: string | undefined
  readonly name?: string | undefined
  readonly url?: string | undefined
}

export type ExperimentalServerGatewayKeyOutput = { location: LocationPublicRef; data: GatewayResult }

export type ExperimentalServerGatewayImportInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly provider: "codex"
}

export type ExperimentalServerGatewayImportOutput = { location: LocationPublicRef; data: GatewayResult }

export type ExperimentalServerGatewayAccountInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly id: string
  readonly action: "test" | "enable" | "disable" | "remove"
}

export type ExperimentalServerGatewayAccountOutput = { location: LocationPublicRef; data: GatewayResult }

export type ExperimentalServerGatewaySigninInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly provider: string
}

export type ExperimentalServerGatewaySigninOutput = { location: LocationPublicRef; data: GatewaySignIn }

export type ExperimentalServerGatewayFinishInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly attempt: string
  readonly code?: string | undefined
}

export type ExperimentalServerGatewayFinishOutput = { location: LocationPublicRef; data: GatewaySignInState }

export type ExperimentalFlagGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ExperimentalFlagGetOutput = { location: LocationPublicRef; data: { [x: string]: boolean } }

export type ExperimentalFlagStateInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ExperimentalFlagStateOutput = {
  location: LocationPublicRef
  data: {
    [x: string]: {
      enabled: boolean
      source: "env" | "config" | "default" | "breaker" | "requires"
      requires: Array<string>
      breaker?: { state: string; reason?: string | undefined } | undefined
    }
  }
}

export type ExperimentalHarnessSnapshotInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID: string
}

export type ExperimentalHarnessSnapshotOutput = { location: LocationPublicRef; data: HarnessSnapshotInfo }

export type ExperimentalHarnessAsksInput = {
  readonly location?: { readonly directory?: string | undefined } | undefined
  readonly sessionID?: string | undefined
}

export type ExperimentalHarnessAsksOutput = { location: LocationPublicRef; data: Array<HarnessSnapshotAsk> }

export type ConfigGetInput = { readonly location?: { readonly directory?: string | undefined } | undefined }

export type ConfigGetOutput = Array<ConfigEntry>

export type ConfigShellsOutput = Array<ConfigShellOption>

export type ExperimentalConfigUpdateInput = {
  readonly shell?: string | null | undefined
  readonly model?: string | null | undefined
  readonly default_agent?: string | null | undefined
  readonly update?: "disable" | "notify" | "auto" | null | undefined
  readonly share?: "manual" | "auto" | "disabled" | null | undefined
  readonly username?: string | null | undefined
  readonly timezone?: string | null | undefined
  readonly snapshots?: boolean | null | undefined
  readonly agents?: { readonly [x: string]: { readonly model?: string | null } } | undefined
  readonly providers?:
    | {
        readonly [x: string]: {
          readonly canonical?: string
          readonly name?: string
          readonly env?: ReadonlyArray<string>
          readonly package?: string
          readonly compatibility?: {
            readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
            readonly requireReasoning?: boolean
            readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
            readonly requireFinishReason?: boolean
            readonly requireAssistantAfterTool?: boolean
            readonly supportsPromptCacheKey?: boolean
            readonly streamUsage?: boolean
            readonly cacheFormat?: "anthropic" | "alibaba"
            readonly requireSignature?: boolean
            readonly mediaInput?: "assets" | "state" | "root"
          }
          readonly settings?: {
            readonly timeout?: number | false
            readonly headerTimeout?: number | false
            readonly chunkTimeout?: number | false
            readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
            readonly cache?: {
              readonly ttl?: `${number}${"ms" | "s" | "m" | "h" | "d"}`
              readonly warming?: boolean | { readonly interval?: "auto" | (string & {}); readonly duration?: string }
            }
            readonly transport?: "http" | "websocket"
            readonly encoding?: "zstd" | "gzip" | "none"
            readonly tls?: { readonly cert: string; readonly key: string; readonly passphrase?: string }
          } & { readonly [x: string]: JsonValue | null }
          readonly headers?: { readonly [x: string]: string }
          readonly body?: { readonly [x: string]: JsonValue }
          readonly identity?: string
          readonly discovery?: { readonly format: "openai" | "openrouter" | "litellm"; readonly path?: string }
          readonly models?: {
            readonly [x: string]: {
              readonly modelID?: string
              readonly type?:
                | "chat"
                | "decision"
                | "image"
                | "video"
                | "realtime"
                | "embedding"
                | "transcription"
                | "speech"
                | (string & {})
              readonly family?: string
              readonly name?: string
              readonly releaseDate?: string
              readonly compatibility?: {
                readonly reasoningField?: "reasoning" | "reasoning_content" | "reasoning_text" | (string & {})
                readonly requireReasoning?: boolean
                readonly maxTokensField?: "max_completion_tokens" | "max_tokens"
                readonly requireFinishReason?: boolean
                readonly requireAssistantAfterTool?: boolean
                readonly supportsPromptCacheKey?: boolean
                readonly streamUsage?: boolean
                readonly cacheFormat?: "anthropic" | "alibaba"
                readonly requireSignature?: boolean
                readonly supportsThinkingBlockBinding?: boolean
                readonly supportsEffortUpdates?: boolean
                readonly supportsSystemUpdates?: boolean
                readonly mediaInput?: "assets" | "state" | "root"
              }
              readonly package?: string
              readonly realtime?: {
                readonly protocol: string
                readonly transports?: ReadonlyArray<"webrtc" | "websocket">
                readonly auth?: "ephemeral" | "none" | "direct"
              }
              readonly settings?: {
                readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                readonly cache?: {
                  readonly ttl?: `${number}${"ms" | "s" | "m" | "h" | "d"}`
                  readonly warming?:
                    | boolean
                    | { readonly interval?: "auto" | (string & {}); readonly duration?: string }
                }
                readonly encoding?: "zstd" | "gzip" | "none"
              } & { readonly [x: string]: JsonValue | null }
              readonly headers?: { readonly [x: string]: string }
              readonly body?: { readonly [x: string]: JsonValue }
              readonly capabilities?: {
                readonly tools?: boolean
                readonly freeform?: ReadonlyArray<"text" | "regex" | "lark">
                readonly input?: ReadonlyArray<string>
                readonly output?: ReadonlyArray<string>
                readonly temperature?: boolean
                readonly reasoning?:
                  | { readonly supported: false }
                  | {
                      readonly supported: true
                      readonly toggle?: boolean
                      readonly effort?: ReadonlyArray<string>
                      readonly budget?: { readonly min?: number; readonly max?: number }
                    }
              }
              readonly variants?: ReadonlyArray<{
                readonly id: string
                readonly settings?: {
                  readonly compaction?: { readonly type: "summary" } | { readonly type: "native" }
                  readonly encoding?: "zstd" | "gzip" | "none"
                } & { readonly [x: string]: JsonValue | null }
                readonly headers?: { readonly [x: string]: string }
                readonly body?: { readonly [x: string]: JsonValue }
              }>
              readonly cost?:
                | {
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }
                | ReadonlyArray<{
                    readonly tier?: { readonly type: "context"; readonly size: number }
                    readonly input: number
                    readonly output: number
                    readonly cache?: { readonly read?: number; readonly write?: number }
                  }>
              readonly disabled?: boolean
              readonly limit?: { readonly context?: number; readonly input?: number; readonly output?: number }
            }
          }
        } | null
      }
    | undefined
  readonly show_providers?: ReadonlyArray<string> | undefined
  readonly mcp?:
    | {
        readonly servers: {
          readonly [x: string]:
            | {
                readonly type: "local"
                readonly command: ReadonlyArray<string>
                readonly cwd?: string
                readonly environment?: { readonly [x: string]: string }
                readonly disabled?: boolean
                readonly codemode?: boolean
                readonly allow_tools?: ReadonlyArray<string>
                readonly deny_tools?: ReadonlyArray<string>
                readonly timeout?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
                readonly protocol?: "legacy" | "auto" | "2026-07-28"
                readonly pool?: boolean
              }
            | {
                readonly type: "remote"
                readonly url: string
                readonly headers?: { readonly [x: string]: string }
                readonly oauth?:
                  | {
                      readonly client_id?: string
                      readonly client_secret?: string
                      readonly scope?: string
                      readonly callback_port?: number
                      readonly redirect_uri?: string
                      readonly auth_server_metadata_url?: string
                    }
                  | false
                readonly identity?: string
                readonly disabled?: boolean
                readonly codemode?: boolean
                readonly allow_tools?: ReadonlyArray<string>
                readonly deny_tools?: ReadonlyArray<string>
                readonly timeout?: { readonly startup?: number; readonly catalog?: number; readonly execution?: number }
                readonly protocol?: "legacy" | "auto" | "2026-07-28"
                readonly pool?: boolean
              }
            | null
        }
      }
    | undefined
  readonly experimental?:
    | {
        readonly mcp_apps?: boolean | null
        readonly mcp_pin?: boolean | null
        readonly skill_pin?: boolean | null
        readonly admission?: boolean | null
        readonly mission_state?: boolean | null
        readonly model_profiles?: {
          readonly [x: string]: {
            readonly model?: string | { readonly providerID: string; readonly model: string; readonly variant?: string }
            readonly tiers?: {
              readonly frontier?:
                | string
                | { readonly providerID: string; readonly model: string; readonly variant?: string }
              readonly mid?: string | { readonly providerID: string; readonly model: string; readonly variant?: string }
              readonly cheap?:
                | string
                | { readonly providerID: string; readonly model: string; readonly variant?: string }
            }
            readonly failover?: {
              readonly frontier?:
                | string
                | { readonly providerID: string; readonly model: string; readonly variant?: string }
              readonly mid?: string | { readonly providerID: string; readonly model: string; readonly variant?: string }
              readonly cheap?:
                | string
                | { readonly providerID: string; readonly model: string; readonly variant?: string }
            }
            readonly fallback_model?: string
          }
        } | null
        readonly model_profile?: string | null
        readonly auto_model?: boolean | null
        readonly task_models?: {
          readonly plan?: string | null
          readonly code?: string | null
          readonly debug?: string | null
          readonly test?: string | null
          readonly review?: string | null
          readonly verify?: string | null
          readonly research?: string | null
          readonly write?: string | null
          readonly chat?: string | null
        } | null
      }
    | undefined
}

export type ExperimentalConfigUpdateOutput = void

/** @deprecated Use `ExperimentalSessionStatsInput`. Removed in the next minor. */
export type SessionStatsInput = ExperimentalSessionStatsInput

/** @deprecated Use `ExperimentalSessionStatsOutput`. Removed in the next minor. */
export type SessionStatsOutput = ExperimentalSessionStatsOutput

/** @deprecated Use `ExperimentalSessionImportInput`. Removed in the next minor. */
export type SessionImportInput = ExperimentalSessionImportInput

/** @deprecated Use `ExperimentalSessionImportOutput`. Removed in the next minor. */
export type SessionImportOutput = ExperimentalSessionImportOutput

/** @deprecated Use `ExperimentalSessionExportInput`. Removed in the next minor. */
export type SessionExportInput = ExperimentalSessionExportInput

/** @deprecated Use `ExperimentalSessionExportOutput`. Removed in the next minor. */
export type SessionExportOutput = ExperimentalSessionExportOutput

/** @deprecated Use `ExperimentalSessionSkillInput`. Removed in the next minor. */
export type SessionSkillInput = ExperimentalSessionSkillInput

/** @deprecated Use `ExperimentalSessionSkillOutput`. Removed in the next minor. */
export type SessionSkillOutput = ExperimentalSessionSkillOutput

/** @deprecated Use `ExperimentalSessionWaitInput`. Removed in the next minor. */
export type SessionWaitInput = ExperimentalSessionWaitInput

/** @deprecated Use `ExperimentalSessionWaitOutput`. Removed in the next minor. */
export type SessionWaitOutput = ExperimentalSessionWaitOutput

/** @deprecated Use `ExperimentalSessionInstructionsEntryListInput`. Removed in the next minor. */
export type SessionInstructionsEntryListInput = ExperimentalSessionInstructionsEntryListInput

/** @deprecated Use `ExperimentalSessionInstructionsEntryListOutput`. Removed in the next minor. */
export type SessionInstructionsEntryListOutput = ExperimentalSessionInstructionsEntryListOutput

/** @deprecated Use `ExperimentalSessionInstructionsEntryPutInput`. Removed in the next minor. */
export type SessionInstructionsEntryPutInput = ExperimentalSessionInstructionsEntryPutInput

/** @deprecated Use `ExperimentalSessionInstructionsEntryPutOutput`. Removed in the next minor. */
export type SessionInstructionsEntryPutOutput = ExperimentalSessionInstructionsEntryPutOutput

/** @deprecated Use `ExperimentalSessionInstructionsEntryRemoveInput`. Removed in the next minor. */
export type SessionInstructionsEntryRemoveInput = ExperimentalSessionInstructionsEntryRemoveInput

/** @deprecated Use `ExperimentalSessionInstructionsEntryRemoveOutput`. Removed in the next minor. */
export type SessionInstructionsEntryRemoveOutput = ExperimentalSessionInstructionsEntryRemoveOutput

/** @deprecated Use `ExperimentalSessionLogInput`. Removed in the next minor. */
export type SessionLogInput = ExperimentalSessionLogInput

/** @deprecated Use `ExperimentalSessionLogOutput`. Removed in the next minor. */
export type SessionLogOutput = ExperimentalSessionLogOutput

/** @deprecated Use `ExperimentalGenerateTextInput`. Removed in the next minor. */
export type GenerateTextInput = ExperimentalGenerateTextInput

/** @deprecated Use `ExperimentalGenerateTextOutput`. Removed in the next minor. */
export type GenerateTextOutput = ExperimentalGenerateTextOutput

/** @deprecated Use `ExperimentalGenerateImageInput`. Removed in the next minor. */
export type GenerateImageInput = ExperimentalGenerateImageInput

/** @deprecated Use `ExperimentalGenerateImageOutput`. Removed in the next minor. */
export type GenerateImageOutput = ExperimentalGenerateImageOutput

/** @deprecated Use `ExperimentalGenerateDecisionsInput`. Removed in the next minor. */
export type GenerateDecisionsInput = ExperimentalGenerateDecisionsInput

/** @deprecated Use `ExperimentalGenerateDecisionsOutput`. Removed in the next minor. */
export type GenerateDecisionsOutput = ExperimentalGenerateDecisionsOutput

/** @deprecated Use `ExperimentalVoiceModelsOutput`. Removed in the next minor. */
export type VoiceModelsOutput = ExperimentalVoiceModelsOutput

/** @deprecated Use `ExperimentalVoiceSessionInput`. Removed in the next minor. */
export type VoiceSessionInput = ExperimentalVoiceSessionInput

/** @deprecated Use `ExperimentalVoiceSessionOutput`. Removed in the next minor. */
export type VoiceSessionOutput = ExperimentalVoiceSessionOutput

/** @deprecated Use `ExperimentalIntegrationWellknownAddInput`. Removed in the next minor. */
export type IntegrationWellknownAddInput = ExperimentalIntegrationWellknownAddInput

/** @deprecated Use `ExperimentalIntegrationWellknownAddOutput`. Removed in the next minor. */
export type IntegrationWellknownAddOutput = ExperimentalIntegrationWellknownAddOutput

/** @deprecated Use `ExperimentalMcpAddInput`. Removed in the next minor. */
export type McpAddInput = ExperimentalMcpAddInput

/** @deprecated Use `ExperimentalMcpAddOutput`. Removed in the next minor. */
export type McpAddOutput = ExperimentalMcpAddOutput

/** @deprecated Use `ExperimentalMcpRemoveInput`. Removed in the next minor. */
export type McpRemoveInput = ExperimentalMcpRemoveInput

/** @deprecated Use `ExperimentalMcpRemoveOutput`. Removed in the next minor. */
export type McpRemoveOutput = ExperimentalMcpRemoveOutput

/** @deprecated Use `ExperimentalMcpConnectInput`. Removed in the next minor. */
export type McpConnectInput = ExperimentalMcpConnectInput

/** @deprecated Use `ExperimentalMcpConnectOutput`. Removed in the next minor. */
export type McpConnectOutput = ExperimentalMcpConnectOutput

/** @deprecated Use `ExperimentalMcpDisconnectInput`. Removed in the next minor. */
export type McpDisconnectInput = ExperimentalMcpDisconnectInput

/** @deprecated Use `ExperimentalMcpDisconnectOutput`. Removed in the next minor. */
export type McpDisconnectOutput = ExperimentalMcpDisconnectOutput

/** @deprecated Use `ExperimentalMcpClientTokenInput`. Removed in the next minor. */
export type McpClientTokenInput = ExperimentalMcpClientTokenInput

/** @deprecated Use `ExperimentalMcpClientTokenOutput`. Removed in the next minor. */
export type McpClientTokenOutput = ExperimentalMcpClientTokenOutput

/** @deprecated Use `ExperimentalFileWriteInput`. Removed in the next minor. */
export type FileWriteInput = ExperimentalFileWriteInput

/** @deprecated Use `ExperimentalFileWriteOutput`. Removed in the next minor. */
export type FileWriteOutput = ExperimentalFileWriteOutput

/** @deprecated Use `ExperimentalFileWatchInput`. Removed in the next minor. */
export type FileWatchInput = ExperimentalFileWatchInput

/** @deprecated Use `ExperimentalFileWatchOutput`. Removed in the next minor. */
export type FileWatchOutput = ExperimentalFileWatchOutput

/** @deprecated Use `ExperimentalFileUnwatchInput`. Removed in the next minor. */
export type FileUnwatchInput = ExperimentalFileUnwatchInput

/** @deprecated Use `ExperimentalFileUnwatchOutput`. Removed in the next minor. */
export type FileUnwatchOutput = ExperimentalFileUnwatchOutput

/** @deprecated Use `ExperimentalMigrationV1StatusOutput`. Removed in the next minor. */
export type MigrationV1StatusOutput = ExperimentalMigrationV1StatusOutput

/** @deprecated Use `ExperimentalUsageLimitsInput`. Removed in the next minor. */
export type UsageLimitsInput = ExperimentalUsageLimitsInput

/** @deprecated Use `ExperimentalUsageLimitsOutput`. Removed in the next minor. */
export type UsageLimitsOutput = ExperimentalUsageLimitsOutput

/** @deprecated Use `ExperimentalConfigUpdateInput`. Removed in the next minor. */
export type ConfigUpdateInput = ExperimentalConfigUpdateInput

/** @deprecated Use `ExperimentalConfigUpdateOutput`. Removed in the next minor. */
export type ConfigUpdateOutput = ExperimentalConfigUpdateOutput
