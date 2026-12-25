# Implementation truth matrix

2026-12-23, branch `dev-merge`. Status is that of the weakest part a feature needs.

**Status:** *Not implemented*, *Placeholder*, *Implemented* (nothing uses it), *Partial*, *Integrated*, *Tested* (automated only), *Runtime
verified* (seen working in the built program), *Production verified* (also under failure, restart and hostile use), *Blocked*.
**Evidence:** **L** live in this audit on the built program, **T** its suite passed in this audit, **E** an earlier session's record, not repeated.
Paths are under `packages/core/src` unless they start with a package name. Every endpoint, table, event, flag, tool and command is in
[INVENTORY.md](INVENTORY.md); defects (D1 to D189) are in [DEFECTS.md](../internal/audit/DEFECTS.md).

## Kernel and orchestration

| ID | Capability | Reached from | Code | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- | --- | --- |
| K1 | Mode choice (Auto) and `/why` | every prompt, `/exec-mode`, `/why` | `orchestration/executive.ts` | Runtime verified | L, T | The mode only advises the model |
| K2 | Kernel task records | `/recovery`, `/board` | `orchestration/kernel.ts` | Runtime verified | L (`verified_completion` stored), T | They record runs and do not control them |
| K3 | External effects never repeated | app and MCP calls of workers | `orchestration/recovery.ts` `beginExternal` | Tested | T | No live app send in this audit |
| K4 | Kernel `validatePlan`: contracts, dependencies and write scopes of a whole fan-out before it starts | every fan-out | `orchestration/kernel.ts` | Runtime verified | L 2026-12-24 (a plan accepted, three workers; a plan with two tasks on one file refused), T | `validatePermission` and `validateCapabilities` have no caller: the Permission service and the capability registry do that work |
| K5 | Run, worker, verifier | `orchestration_run` | `orchestration/run.ts` | Runtime verified | L, T | - |
| K6 | Parallel workers and merge gate | same | `orchestration/fanout.ts` | Runtime verified | L (after D7), T | Workers start only if the model calls the tool |
| K7 | Failure kinds, retry, failover | runs | `failure.ts`, `recovery.ts`, `agent-manager.ts` | Runtime verified | L, T | - |
| K8 | Run survives a crash; two processes | restart | `orchestration/ledger.ts` | Runtime verified | L (after D4), T; L 2026-12-24: `kill -9`, then "it stopped, carry on" kept the mode and delivered what was missing | An interrupted run ends; the session goes on and starts another |
| K11 | Runs at once in one folder | several `orchestration_run` calls | `orchestration/run.ts`, `harness/firewall.ts` | Runtime verified | L 2026-12-24 (after D63), T | Plain subagents too: L, T. A file made while another agent's command already runs is not protected |
| K9 | Steer, cancel | `/steer`, `/board`, `/floor` | `orchestration/api.ts` | Runtime verified | E, T | - |
| K10 | Sign-off by a licensed professional | runs on such roles, `/board` | `run.ts` `signoff` | Tested | T | A rejected sign-off starts no agent, so only the stored record shows it |

## Modes

| ID | Mode | Status | Evidence |
| --- | --- | --- | --- |
| M1 | Direct | Runtime verified | L: `direct` workload, 8 s, no run |
| M2 | Specialized | Runtime verified | L: `skill-use` workload |
| M3 | Orchestrated | Runtime verified | L: `fan-out` workload, three workers |
| M4 | Quality First | Runtime verified | L: separate verifier session, evidence row, 32 s |
| M5 | Auto | Runtime verified | L: arithmetic went Direct, a mission went Orchestrated |

## Agents, skills, tools

| ID | Capability | Reached from | Code | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | Subagents, background work, stop and continue | `subagent`, `agent()` | `tool/plugin/subagent.ts` | Runtime verified | L 2026-12-24: stopped, server killed, continued in the same session; T | Going on as a stopped orchestration worker: T only |
| A7 | Agents message each other: a helper or worker to its parent or an agent beside it | `agent_message` | `tool/plugin/agent-message.ts` | Runtime verified | L 2026-12-24: question, `waiting`, answer, woken by it; a false claim refused; T | Between orchestration workers: T only |
| A10 | A finished helper sleeps and is woken by a question; every helper stays named to its parent | `agent_message` with `wake`, `subagent` with `sessionID` | `tool/plugin/agent-message.ts`, `session/execution/subagent-report.ts` | Runtime verified | L 2026-12-24, T | Within one chat; orchestration workers are not woken |
| A11 | A skill or MCP server that is missing is searched for, scanned, installed and used in the same turn | by itself when no skill matches; `extension_search`, `extension_install`; `/find` | `tool/plugin/extension.ts`, `find/` | Runtime verified | L 2026-12-24, T | A server that needs keys goes through `/find` |
| A12 | `/goal` until an independent verifier proves it | `/goal` | `plugin/goal.ts` | Runtime verified | L 2026-12-24; L 2026-12-25: server killed in the middle, the goal went on; T | - |
| A14 | Work in the main chat is verified by itself, and proven files are marked | every request that changed or made files, also outside the project | `plugin/goal.ts`, `artifact/proof.ts` | Runtime verified | L 2026-12-25: `owner-video`, found wanting, repaired, proven; T | Files that neither a command nor the answer names |
| A15 | Agents start the person's slash commands | `run_command` | `tool/plugin/run-command.ts` | Runtime verified | L 2026-12-24, T | - |
| A13 | Proven lessons used in every project | by itself, `/learning` (`o`) | `learning/share.ts` | Runtime verified | L 2026-12-25: a wish told in one project was followed in another and passed the verifier; T | What two projects proved without being told: T only |
| A9 | Reports and messages carry the harness's own record: passed, failed, unverified | every helper's report, `agent_message` | `session/run-report.ts` `evidence` | Runtime verified | L 2026-12-24: all three; T | Covers checks, not other facts |
| A8 | Code without comments, on every model | every request of an agent that may edit | `plugin/code-comments.ts` | Runtime verified | L 2026-12-24: six files, none; T | An instruction, not a check |
| A2 | Skills of a context: single, composed, sequential, isolated | every request, runs, subagents | `orchestration/keel-service.ts` | Runtime verified | L: composed in one chat, isolated in parallel runs; T | Sequential: T only |
| A3 | Skill isolation and clash handling | every prompt | `orchestration/skill-isolation.ts` | Tested | T | - |
| A4 | Skill pool | `/pool`, `skill_pool` | `skill-pool/` | Runtime verified | L (page), T | `mise`, watcher indexing |
| A5 | Capability registry and install | `/apps`, `capability_*` | `orchestration/capability-registry.ts` | Runtime verified | E, T | - |
| A6 | Keel vault and checks (runtime 0.3.0) | `keel.find`, `keel.use`, `keel.check`, shell | `orchestration/keel-plugin.ts`, `keel.ts` | Runtime verified | L 2026-12-24, on a copy of the vault: find, open, a passing and a failing check, own session in the shell, a write into the vault refused | - |
| T1 | Code Mode and its tools | `execute` | `codemode/` | Production verified | L (after D1), T | - |
| T2 | File tools | same | `tool/plugin/{read,write,edit,patch}.ts` | Production verified | L (refusals, full disk, crash), T | - |
| T3 | Shell | same | `shell.ts` | Production verified | L (timeout, cancel, sandbox), T | Does not run without bubblewrap (macOS, Windows) |
| T4 | MCP servers | `/mcps`, config | `mcp/` | Production verified | L (killed, came back, answered), T | Remote servers: T only |
| T5 | Research, web search | `research`, `webfetch` | `orchestration/research.ts`, `plugin/websearch` | Runtime verified | L 2026-12-25, T | A provider, or a connected MCP server that searches the web |
| T6 | Formatter, language server, typecheck after an edit | edits | `formatter.ts`, `lsp.ts`, `file-check.ts` | Runtime verified | L (after D2), T | - |

## Models

| ID | Capability | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- |
| P1 | Antigravity through OmniRoute | Runtime verified | L: 17 workloads, `gemini-3.8-flash-low` | - |
| P2 | GPT through OmniRoute | **Blocked** | L: HTTP 429, quota used up. E: earlier today `gpt-5.6-terra-low` passed 16 of 17 | A run on the final build |
| P3 | Fallback on a used-up quota, also without a configured one | Runtime verified | L: real 429 from GPT, Antigravity finished in 8 s; 2026-12-24 with the same reply from a proxy and no `fallback_model` | - |
| P4 | Fallback on 500 and a cut stream; on a bad key, a malformed reply or a missing model when one is configured, else an error | Runtime verified | L, scripted provider, for 500 and the cut stream; T for the rest | - |
| P5 | Cancel of a hanging call | Runtime verified | L: under 3 s | - |
| P6 | Cost and budget caps | Tested | T | Opt-in; the owner stopped further budget work |

## Context, memory, knowledge

| ID | Capability | Code | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- | --- |
| C1 | Prompt assembly, room per model, `/context` | `session/prompt-assembler.ts` | Runtime verified | L, T | - |
| C2 | Background compaction from 60%, and restore | `session/compaction.ts` | Runtime verified | L 2026-12-24: two compactions in one task, nothing lost; T | A failing compaction: T only |
| C3 | Model switch keeps context | `session/` | Runtime verified | L | - |
| C4 | Notes that last between sessions | `plugin/home-memory.ts`, `memory/store.ts` | Runtime verified | L: `memory` workload | Projects whose folders share a name share one notes folder |
| C5 | Blackboard | `orchestration/blackboard.ts` | Runtime verified | L (rows written), T | - |
| C6 | Knowledge index (FTS5) | `knowledge/` | Runtime verified | E, L (page), T | Opt-in, off by default |
| C7 | Context files, advisory learning | `session/context-workspace.ts`, `learning/` | Tested | T, L (pages) | Opt-in, off by default |

## Data and control

| ID | Capability | Code | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- | --- |
| S1 | Database, 115 migrations | `database/` | Production verified | L: `kill -9`, integrity check, full disk; T | - |
| S2 | Session resumes after a crash | `session/execution/restart.ts` | Production verified | L, T | Managed server only, by design |
| S3 | Forget a project | `control/forget.ts` | Runtime verified | L (after D3), T | Freed database pages are not wiped; shared notes and saved tool output stay, and the preview says so |
| S4 | Backup, verify, restore rehearsal | `control/backup.ts` | Runtime verified | L: acceptance script, T | - |
| S5 | Export, import | `control/transfer.ts` | Runtime verified | L, T | - |
| S6 | Stop-All, offline mode, audit log | `control/` | Runtime verified | L, T | - |
| S7 | Artifacts: versions, stale check | `artifact/registry.ts` | Runtime verified | L: a changed file is refused | - |
| S8 | Generators: PDF, Word, slides, Excel, CSV, video, CAD | `artifact/generators.ts` | Runtime verified | L for PDF, Word, Excel (after D6); T for the rest | Remotion, Slidev, Mermaid, CadQuery not built |
| S9 | Automations | `automation.ts`, `/automations` (`tui/src/feature-plugins/system/automations.tsx`) | Tested | T | The page (make one, run now, on and off, last result, delete) came on 2026-12-25; not yet left running for days |

## Terminal

| ID | Capability | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- |
| U1 | 85 slash commands open and close | Runtime verified | L at 120x36 and 60x24: no crash, no stuck page | Acting on every page: E, T |
| U2 | Resize during work, clean exit | Runtime verified | L: five sizes from 40x12 to 200x50 | - |
| U3 | Approvals, Needs-You | Runtime verified | L: only the person's reply runs the call | - |
| U4 | Board, floor, recovery, replay, artifacts, blackboard | Runtime verified | L (pages), E | - |
| N1 | Nexus | Runtime verified | E, L (opens) | Reads the live run; not a separate workflow editor |
| N2 | Saved workflow templates: the verified runs of a chat as a slash command (`/recipe`, `Recipe.workflowSteps`) | Tested | T | Not run live |
| V1 | Ethereal: idle, thinking, working, awaiting approval, compacting, success, failed | Runtime verified | L: state against real events | - |
| V2 | Ethereal: research, delegating, repairing, recovering, evolving | Tested | T | Not triggered by a real event in this audit |

## Security and evolution

| ID | Capability | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- |
| X1 | Harness files, database and password closed to a task | Production verified | L: 20 hostile calls refused (after D1, D2), T | Linux with bubblewrap |
| X2 | A script cannot act as the person | Runtime verified | L (after D1, D13), T | - |
| X6 | Quarantine for unreviewed commands | Tested | T (after D14) | Needs bubblewrap; flag `quarantine` |
| X3 | Injection firewall, sandbox per role, `/safety` | Tested | T, L (page) | Off until switched on |
| X4 | `/evolve`: authorize, isolate, verify, approve | Runtime verified | L: authorization boundary, isolated change and build; a finished mission on 2026-12-24 | - |
| X7 | Accounts of one computer: own port, private folders | Tested | T: ports, modes, a planted folder refused | No run with two real accounts |
| X8 | Profiles (`OPENCODE_PROFILE`): two services at once | Runtime verified | L 2026-12-25 with the built program: an agent of one profile, told to find a word from the other, did not see it; T with two real services | OmniRoute's sign-ins are shared; not in the Rust client |
| X5 | Release rollback | Runtime verified | L: 2026-12-24, with `recover.ts` | - |

## Install and operations

| ID | Capability | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- |
| O1 | Install, upgrade while running | Runtime verified | L: isolated home, `dd289062a5` then `1a95f54f29`; integrity check ok | - |
| O4 | Version rollback, crash restart | Runtime verified | E: earlier today on `2155c04428`; L: refused past a schema change | A completed rollback was not repeated |
| O2 | `/doctor`, health, logs | Runtime verified | L | - |
| O3 | Native Rust client | Partial | T and L 2026-12-24: every harness command but the five of the animated companion | Those five. The seven missing CLI commands came on 2026-12-25; does not ship |

## Computer use (`laptop`, opt-in)

| ID | Capability | Status | Evidence | What is missing |
| --- | --- | --- | --- | --- |
| L1 | Nested desktop, browser, screen reading, macros, documents | Runtime verified | E, T | Not repeated here |
| L5 | Actions report their effect; plan steps need `laptop_verify`; plan kept in view | Runtime verified | L 2026-12-24 (nested KWin), T | Real desktop: T only |
| L2 | Every laptop function has a caller | Runtime verified in part | T; L 2026-12-25 night for the background command, undo, notes, search by label and the virtual clipboard | Table below says what no one has seen on a real device |
| L6 | Clicking and typing on the real desktop, opt-in | Runtime verified | L 2026-12-25 (KWrite), T | KDE Plasma 6; single actions only |
| L3 | Laptop MCP server | Implemented | source | Off on purpose |
| L4 | Android | Blocked | no device | - |

L2, where the last 38 functions are reached:

| Functions | Reached by |
| --- | --- |
| `cards`: domain, boundary and risk cards, inbox | Each question about a risky action, sent to the phone as a card and listed by `laptop_gateway status`. A wider access profile is never approved from a phone |
| `cards.bannerHtml`, `outbox.buildReleaseCard`, `secrets.createBroker` | `laptop_takeover banner`, `laptop_outbox release choose`, a `secret` field on `laptop_card` |
| `daemon.createSupervisor`, `spawnChildAgent`, `sandbox.startScoped` | `laptop_task run`: a watched background command (`laptop/jobs.ts`) |
| `memory.appendWorkingNote`, `compactAtBoundary`, `snapshot.rollbackByTaskId` | `laptop_task note`, a stage without its own handoff, `laptop_task undo` |
| `recall.loadOrCreateKey`, `saveEvidencePair` | Screen memory, when switched on: text is encrypted, before and after pictures are kept |
| `triggers.selectModelForStep`, `estimateRoutingSavings` | The screening model of a trigger and the grounder; `laptop_trigger status`. No model is switched for the conversation |
| `skills.distillFromTraces`, `evaluateDistilledSkill` | `laptop_macro distill` and `admit` |
| `vision` helpers, `change.detectSpinner` | `laptop_screen`, `laptop_verify`, the kill switch, `models.grounder_endpoint` |
| `risk.inspectVisualClick`, `workspace.canPerform`, `system.createTaskNotifier`, `outbox.createClipboardBridge` | The risk check, the gate, long plans and background commands, `clipboard_in` and `clipboard_out` |
| `sandbox.startAllowlistProxy` | The agent's browser, when `allowlists.domains` is set |
| `handoff.prepareRemoteWorkspaceBundle`, `userServiceUnit`, `sandbox.containerBackendDecision` | `laptop_handoff workspace`, `laptop_trigger at_login`, `laptop_doctor` |
| `handoff.acquireSleepInhibitor` | While the agent acts the screen does not lock itself; closing the lid still sleeps |
| `panic.cornerWatch` | `experimental.laptop.corner_stop`, X11 only |
| `vm.buildGuestImageScript`, `parseUiAutomationTree` | `laptop_virtual guest_script` and `attach windows:` |

Not seen on the real thing: a phone, a Windows guest, a personal server, an X11 session, a UI-TARS model. Those have tests with stand-ins only.

## Code nothing uses

Removed on 2026-12-25: `log-analyzer/`, `vectordb/`, `graph-physics/`, `cron-lab/`, `games/arcade.ts`, `util/batch-stats.ts` and `orchestration/layout.ts`, with the tests that
tested only them. Left: three account tables and demo pages in `packages/cli`.

Never built, and no later plan asks for them: speculative branches, a `compute` tool, playbooks for cheaper models, predictions, workload
layouts (ledger 7.2, 7.3, 7.4, 7.6, 7.7).
