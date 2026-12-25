import type { Permission } from "../permission.js"

/** The agent that checks a finished `/goal`; its shell is confined like an orchestration verifier's. */
export const GOAL_VERIFIER = "goal-verifier"

// Code Mode's `execute` is every agent's batching tool. It grants nothing by itself: each call a script makes is checked
// against the same rules as a direct call, so a read-only agent's scripts stay read-only.
export const EXECUTE_RULE = { action: "execute", resource: "*", effect: "allow" } as const
// The read-only git namespace (`tools.git.*`).
export const GIT_RULES: Permission.Ruleset = ["git_status", "git_diff", "git_log", "git_branches"].map((action) => ({ action, resource: "*", effect: "allow" as const }))

// Verifiers keep read-only file protection (`edit`/`write`/`patch`: deny) and `.env` protection while unlocking shell, skills, web, and MCP tools.
export const VERIFIER_PERMISSIONS: Permission.Ruleset = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "capability_provision", resource: "*", effect: "ask" },
  { action: "extension_install", resource: "*", effect: "deny" },
  EXECUTE_RULE,
  ...GIT_RULES,
  { action: "edit", resource: "*", effect: "deny" },
  { action: "write", resource: "*", effect: "deny" },
  { action: "patch", resource: "*", effect: "deny" },
  { action: "orchestration_run", resource: "*", effect: "deny" },
  { action: "orchestration_delegate", resource: "*", effect: "deny" },
  { action: "orchestration_done", resource: "*", effect: "deny" },
  { action: "orchestration_escalate", resource: "*", effect: "deny" },
  { action: "orchestration_verdict", resource: "*", effect: "allow" },
  { action: "agent_message", resource: "*", effect: "deny" },
  { action: "read", resource: "*.env", effect: "deny" },
  { action: "read", resource: "*.env.*", effect: "deny" },
  { action: "read", resource: "*.env.example", effect: "allow" },
  { action: "shell", resource: "*.env", effect: "deny" },
  { action: "shell", resource: "*.env.*", effect: "deny" },
  { action: "shell", resource: "*.env.example", effect: "allow" },
]
