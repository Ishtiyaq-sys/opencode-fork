export * as HarnessEvent from "./harness-event.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { HarnessIdentity } from "./harness-identity.js"
import { Orchestration } from "./orchestration.js"
import { optional } from "./schema.js"
import { SessionID } from "./session-id.js"

const identity = { identity: HarnessIdentity.Info }

/** A skill was opened for a session: the pinned version, by hash, not just the name. */
export const SkillLoaded = ephemeral({
  type: "harness.skill.loaded",
  schema: { ...identity, name: Schema.String, hash: Schema.String },
})

/** One policy decision for one action, with the reason it was made (rule 3). */
export const ActionDecided = ephemeral({
  type: "harness.action.decided",
  schema: {
    ...identity,
    action: Schema.String,
    resource: Schema.String,
    decision: Schema.Literals(["allow", "ask", "deny"]),
    reason: Schema.String,
  },
})

/** A file change was recorded before it happened (rule 4), shell included. */
export const ChangeRecorded = ephemeral({
  type: "harness.change.recorded",
  schema: { ...identity, tool: Schema.String, paths: Schema.Array(Schema.String), changeID: Schema.String },
})

/** The verifier's verdict on one node, credited to the skills that were loaded. */
export const VerdictRecorded = ephemeral({
  type: "harness.verdict.recorded",
  schema: { ...identity, pass: Schema.Boolean, findings: Schema.Int },
})

/** An automation fired, in its own chain unless it was delivered to an owner session as an inbox item. */
export const AutomationRan = ephemeral({
  type: "harness.automation.ran",
  schema: {
    ...identity,
    automationID: Schema.String,
    outcome: Schema.Literals(["completed", "failed", "skipped"]),
  },
})

/** openLaptop (or an MCP device) took or released control of the desktop. */
export const LaptopControl = ephemeral({
  type: "harness.laptop.control",
  schema: { ...identity, state: Schema.Literals(["started", "stopped"]), device: optional(Schema.String) },
})

/** Spend or steps crossed a limit at the scope it protects: session, chain or person. */
export const BudgetThreshold = ephemeral({
  type: "harness.budget.threshold",
  schema: {
    ...identity,
    scope: Schema.Literals(["session", "chain", "person"]),
    /** What `used` and `limit` count; dollars when absent. A token cap also holds for models with no known price. */
    unit: Schema.Literals(["usd", "tokens"]).pipe(optional),
    used: Schema.Finite,
    limit: Schema.Finite,
    percent: Schema.Finite,
  },
})

/** A change to the harness got a version id and a place in the history (`V4`). The record itself lives in the version table. */
export const VersionRecorded = ephemeral({
  type: "harness.version.recorded",
  schema: {
    // A change can be made outside any session (a config edit, the supervisor), so this carries the person and, when there is one, the session.
    person: HarnessIdentity.PersonID,
    sessionID: optional(SessionID),
    versionID: Schema.String,
    parent: optional(Schema.String),
    kind: Schema.Literals(["code", "skill", "mcp", "plugin", "config", "flag", "rollback"]),
    summary: Schema.String,
  },
})

/** A skill version became active in the pool: the moment it is read against the other active skills for clashes (`Y9`). */
export const SkillAdmitted = ephemeral({
  type: "harness.skill.admitted",
  schema: { person: HarnessIdentity.PersonID, name: Schema.String, hash: Schema.String },
})

/** `G1`: a session's snapshot changed. It carries only the new revision; a client that wants the content reads the snapshot. */
export const Updated = ephemeral({
  type: "harness.updated",
  schema: { ...identity, revision: Schema.Int },
})

export const Definitions = inventory(
  SkillLoaded,
  ActionDecided,
  ChangeRecorded,
  VerdictRecorded,
  AutomationRan,
  LaptopControl,
  BudgetThreshold,
  VersionRecorded,
  SkillAdmitted,
  Updated,
)

/**
 * The event contract between features (`Y14`): what is published, by whom, and who must hear it. `types` names the event
 * definitions that carry it. A feature that publishes or listens without being named here breaks the contract test.
 * The listed listeners are the ones that must exist once the phase that builds them lands; this table does not subscribe them.
 */
export const Contract = [
  {
    id: "prompt-admitted",
    name: "Prompt admitted",
    publisher: "Session core",
    listeners: ["Keel retrieval start", "Budget check", "Screens"],
    types: ["session.inbox.enqueued"],
  },
  {
    id: "step-ended",
    name: "Step ended (tokens, cost, cache hits)",
    publisher: "Runner",
    listeners: ["Budget", "Compaction and rollover triggers", "Heartbeat"],
    types: ["session.step.ended"],
  },
  {
    id: "skill-loaded",
    name: "Skill loaded (hash)",
    publisher: "Skill tool",
    listeners: ["Registry statistics", "Skill isolation", "Prompt assembler", "Keel"],
    types: [SkillLoaded.type],
  },
  {
    id: "skill-admitted",
    name: "Skill admitted (became active)",
    publisher: "Skill pool",
    listeners: ["Skill isolation"],
    types: [SkillAdmitted.type],
  },
  {
    id: "action-decided",
    name: "Action decided (allow, ask or deny, with reason)",
    publisher: "Policy point",
    listeners: ["/safety", "/report", "Audit view"],
    types: [ActionDecided.type],
  },
  {
    id: "change-recorded",
    name: "Change recorded",
    publisher: "Change record",
    listeners: ["Undo drawer", "Rollback scope", "Receipt", "Live code view"],
    types: [ChangeRecorded.type],
  },
  {
    id: "block",
    name: "Block opened or closed",
    publisher: "Blocks",
    listeners: ["Waiting inbox", "Phone card", "Desktop notification", "The paused worker"],
    types: ["session.capability.blocked", "session.capability.resolved"],
  },
  {
    id: "run-or-node",
    name: "Run or node started or finished",
    publisher: "Orchestration",
    listeners: ["Ledger view", "Board", "Budget", "Registry verdicts", "Keel evidence", "Phone receipt"],
    types: [
      Orchestration.Event.RunStarted.type,
      Orchestration.Event.NodeStarted.type,
      Orchestration.Event.NodeEnded.type,
      Orchestration.Event.RunEnded.type,
    ],
  },
  {
    id: "verdict-recorded",
    name: "Verdict recorded",
    publisher: "Verifier",
    listeners: ["Registry", "Keel checks", "/report"],
    types: [VerdictRecorded.type],
  },
  {
    id: "catalog-updated",
    name: "Plugin, integration, skill and model updated",
    publisher: "Plugin loading",
    listeners: ["Close stale blocks", "Refresh tool search", "Refresh lists"],
    types: ["plugin.updated", "integration.updated", "skill.updated", "model.updated"],
  },
  {
    id: "automation-ran",
    name: "Automation ran",
    publisher: "Automations",
    listeners: ["Health view", "Phone", "Budget"],
    types: [AutomationRan.type],
  },
  {
    id: "laptop-control",
    name: "Laptop control started or stopped",
    publisher: "openLaptop",
    listeners: ["Banner", "Kill switch", "Device rules"],
    types: [LaptopControl.type],
  },
  {
    id: "budget-threshold",
    name: "Budget threshold crossed",
    publisher: "Budget ledger",
    listeners: ["Toast", "Phone", "Stop at 100%"],
    types: [BudgetThreshold.type],
  },
  {
    id: "version-recorded",
    name: "Harness version recorded",
    publisher: "Version record",
    listeners: ["Header", "UPGRADE_HISTORY view"],
    types: [VersionRecorded.type],
  },
  {
    id: "snapshot-updated",
    name: "Session snapshot changed",
    publisher: "Harness snapshot",
    listeners: ["Home", "Status line", "Needs-you inbox", "Bot", "Nexus"],
    types: [Updated.type],
  },
  {
    id: "config-changed",
    name: "Config or flag changed",
    publisher: "Config",
    listeners: ["Every feature, applied at the next step boundary"],
    types: ["config.updated"],
  },
] as const
