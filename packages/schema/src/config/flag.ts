export * as ConfigFlag from "./flag.js"

/** The `OPENCODE_FLAGS` entry that enables all flags except opt-in-only flags, as in `all,-media_blob`. */
export const wildcard = "all"

/**
 * Flags default to on in local and dev builds and off in releases, except for `optInOnly` flags, which must be
 * named explicitly in `experimental.<key>` or `OPENCODE_FLAGS`. Read a flag with Core's `Flag.enabled("<key>")`.
 */
export const registry = {
  todo: "Enable the experimental todowrite tool. Off by default in every build, including local and dev; opt in with OPENCODE_FLAGS=todo or experimental.todo: true.",
  media_blob: "Store new session media once in a deduplicated blob table instead of inline in every message row.",
  artifacts: "Enable experimental artifacts backed by pluggable providers.",
  console_watches:
    "Watch Slack threads, GitHub pull requests, issues, commits and Actions runs, and the workspace's MCP servers' events through OpenCode Console, and wake sessions when they change.",
  model_promotions:
    "Send a model's promotion from models.dev with it (free, or a share off its price until a day), for the model picker to show what's on offer.",
  model_speeds:
    "Offer a model's faster and slower service tiers (fast, flex…) as speeds of that model: one entry in the model picker with a speed selector, instead of a separate entry per tier such as gpt-5.5-fast.",
  full_codemode: "Enable the full Code Mode work in progress.",
  codemode_repl:
    "Keep Code Mode top-level declarations alive across execute calls within a session, persisted to SQLite with lazy unloading of cold bindings. Requires full_codemode.",
  codemode_shell_timeout:
    "Give the shell tool in Code Mode a `timeout` (default 10 minutes, max 2 hours) that stops the command and returns its output so far with `timedOut: true`, instead of letting it run until it exits.",
  codemode_agents:
    "Let Code Mode scripts start subagents with agent() and make single model calls with llm(), each optionally returning a value checked against a schema, so one script can fan work out, verify it and combine the results.",
  machines: "Let a tool path name a machine, as in gpu:/work/train.py, and act on that machine's files and processes.",
  home_memory:
    "Give sessions a shared global memory/, docs/ and scripts/ workspace the agent can use freely, tidied by a daily maintenance session that reads recent conversations across projects.",
  project_overlay:
    "Load a personal config dir for each project from ~/.config/opencode/project/<project-id>/, read like an extra .opencode dir that ranks above the repo's own.",
  opencode_api:
    'Let Code Mode scripts call the OpenCode HTTP API with fetch("opencode:///api/..."), in-process and already signed in, with calls checked as the equivalent opencode api shell command. On by default in local and dev builds and unavailable in releases.',
  compaction_jobs:
    "List a session's subagents, with their session IDs, and its running background jobs in its compaction checkpoints, so the agent can still continue or account for them after compacting.",
  session_tools:
    "Let sessions create independent sessions with opencode.session.create and send prompts to other top-level sessions with opencode.session.prompt, for cross-session work the user asks for.",
  sqlite_fts:
    "Build an SQLite full-text index of session titles and message text in the background, and enable the opencode.session.search and opencode.session.read tools. The index covers every session in the database and starts while any loaded location enables it; SQLite keeps it current from then on, also after this is turned off.",
  orchestration: "Enable the registry-driven agent orchestration spine (experimental)",
  executive_kernel:
    "Enable the Dual-Brain Cognitive Executive and Deterministic Kernel with shared blackboard, artifact registry, verification evidence, durable task FSM, and operation ledger.",
  session_rollover:
    "Let a long session hand over to a fresh one when it reaches the limits in compaction.rollover (a share of the window, a token count, its second compaction, or a step count), instead of compacting again.",
  effects_min:
    "Before the write tool overwrites a file, save the old text under its hash and journal the write as started and settled, so it can be undone and a write cut short by a restart is reported as unknown.",
  edit_typecheck:
    "After a write or edit of a TypeScript file, run the package's own typecheck script (at most 60 seconds, shared by edits in the same package) and append the errors found in that file to the tool result.",
  lsp_diagnostics:
    "After a write or edit, ask the file's language server (from the lsp config, or a known one on PATH such as typescript-language-server, pyright, gopls or rust-analyzer) what is wrong and append the errors to the tool result.",
  mcp_pin:
    "Key each MCP tool's permission by a hash of its definition (name, description and schemas) instead of a wildcard, so an allow saved for one version of a tool does not carry over when the server changes the tool.",
  skill_pin:
    "Admit a skill pulled from an index only when the index gives a SHA-256 for every file of it, and keep a file only when its bytes match. Without this, hashes in an index are still checked, but an index without them is accepted as before.",
  admission:
    "Deny every MCP server, skill and plugin that is not listed in the reviewed extension manifest (extensions.json in the harness home). Statements in config still apply after it. An unreadable manifest admits nothing.",
  fs_ops:
    "Offer a move, copy and trash tool for files in a Location that is not a git repository; trash moves the file to .opencode/trash instead of deleting it.",
  mission_state:
    "Give the model a clauses tool to declare the separate parts of a multi-part request and mark each satisfied with evidence, show their status in every prompt, and remind it once per input when it stops with a clause still open.",
  spool_v2:
    "Store each oversized tool output once under its content hash, size the inline limit from the model's context window instead of a fixed 2,000 lines or 50 KiB, size the Code Mode tool catalog from the same window (1%, 500 to 8,000 tokens), and report a failed save as an error instead of showing a cut result.",
  judge_v2:
    "Judge self-upgrades on repeated paired runs of every vault task, with a lower confidence bound and per-task non-regression, instead of one run compared by fixed cost and latency ratios. Costs three times as many vault runs.",
  real_trial:
    "Add the person's own recent work to a self-upgrade's tournament: the missions of their last runs are worked again by both slots on copies of their projects, with outside effects dry, and judged by the project's own checks. Costs one more run per project per slot.",
  orch_prompt_order:
    "Put the project snapshot and project rules ahead of the per-node text in an orchestration node's first message, so sibling nodes share a longer cached prefix.",
  orch_escalation:
    "Promote a failing orchestration node to the next model tier when the same check keeps failing or an attempt repeats a tree it already left, for leads as well as workers, stop granting continuations for trees already seen, and let a verifier finding whose path:line citation does not exist stop failing a node.",
  adaptive_recovery:
    "Recover a failed orchestration node by its typed failure kind: back off and fail over on provider errors, move to a stronger model when one is out of its depth, give a skill clash to a different Keel specialist, offer trusted provisioning for a missing runtime, park a permission denial for you while siblings keep running, reconcile the node's ledger operations before any retry, and stop a branch whose identical failure repeats without new evidence.",
  recovery_intelligence:
    "Deepen orchestration recovery: investigate an ambiguous failure from gathered evidence (prior records, lessons, a reproduced check, installed dependency versions) with an independent read-only model, place nodes by provider health from past outcomes, warn workers about unreliable tools, stop a retry that produced the same output with no new evidence, keep app and MCP side effects in the Kernel ledger so one is never repeated blindly, file harness defects and skill refinement proposals for you, and compensate only operations the ledger marks reversible.",
  execution_lifecycle:
    "Let a running orchestration specialist ask mid-task for a tool, a skill, an app capability, context, research or another specialist: the Kernel checks the request against its authority, Keel resolves the skill, a separate isolated specialist or an ask-each-time tool grant is allocated when justified, and every request and decision is kept in the Kernel ledger. Helpers and recovery replacements start from a structured handoff built from the Blackboard, ledgers and evidence; the run's mode moves up and back down with the evidence; and a node waiting for you or for a helper gives its slot to independent work.",
  knowledge_index:
    "Index this project's files (code, Markdown, text, JSON, CSV, spreadsheets, Word, PowerPoint and PDF through the artifact extractors) and its orchestration lessons, failure records and decisions into an SQLite FTS5 knowledge index in the background: only unignored files of the folders you open, incrementally by content hash, with edits, renames and deletes invalidating old chunks and an interrupted scan resuming where it stopped. Enables the opencode.knowledge.search, read and status tools, whose results are retrieved, not verified. Turn it off with experimental.knowledge_index: false.",
  context_files:
    "Keep persistent context files for each session and specialist agent (mission.md, requirements.md, plan.json, progress.md, decisions.md, assumptions.md, research.md, patterns.md, findings.md, failures.md, handoff.md, verification.json, artifacts.json, checkpoint.json), generated from the harness's records: a durable, revisioned mission contract whose changes invalidate only the tasks, evidence, artifacts and files they touch, pinning, corrections written to the source record, a reconstruction of mission, requirements, task state, skills, remaining work and evidence after a model switch, restart or compaction, and the opencode.context tools to read, search, pin and inspect them. Turn it off with experimental.context_files: false.",
  advisory_learning:
    "Learn from real execution as advisory background knowledge: when an orchestration run ends, a durable background queue (restart-recoverable, cancellable and pausable, yielding while an interactive session runs or the machine is loaded) records verification techniques, recovery strategies, environment and dependency fixes, failed approaches, skill performance, specialist allocations and run lessons into memory, each with source, context, applicability, evidence ids and a trust level (confirmed by you, verified by evidence, observed, untrusted), secrets and personal data redacted and instruction-like text refused; your corrections and teaching (experimental.learning endpoints) are stored as confirmed. With executive_kernel on, retrieved knowledge enters prompts ordered and labelled by precedence (your current request, project requirements, security policy, verified facts, preferences, procedures, candidate learning, unverified suggestions) as advisory background, and each run's outcome counts as reuse evidence for the learned items its prompts carried. The opencode.learning tools discover patterns on demand (project files and symbols, git history, past sessions, Keel skills, learned items, verified artifacts, earlier failures and lessons), recall what was learned and note new observations. Turn it off with experimental.advisory_learning: false.",
  budget:
    "Count every model step's cost and tokens in one ledger per session, chain and person. An object sets the caps in dollars: session, chain and person_daily. A cap warns at 80% and stops the session at 100%.",
  change_record:
    "Record every tool call that changes files: which files, and the working-tree snapshots before and after, so a change can be listed and undone without discarding later edits. Needs the folder to be a git repository.",
  safe_undo:
    "Make an orchestration node's undo safer: its checkpoint also saves untracked files inside the write scope, a failed worker's rollback touches only the files its own tool calls changed, and its checkpoint is kept under refs/opencode/checkpoints so a crash does not lose it; the next run in that repository then opens a block offering to roll the interrupted work back.",
  shell_sandbox:
    "Run the shell of orchestration workers, leads and verifiers under bubblewrap with one profile per role: the verifier reads the repository and writes nothing and has no network, a worker writes only the folders its write scope names, every role sees Keel's folders read-only and the owner's credentials are hidden. Needs bwrap and user namespaces; where they are unavailable the shell runs as before and the reason is logged.",
  injection_firewall:
    "Treat web tool results and every MCP tool result as untrusted. Their text reaches the model inside a typed <external_content> provenance boundary (instruction-like text named, credentials masked, boundary spoofs made inert), MCP tool descriptions are labelled with their server (withheld when they carry instructions), and a subagent handoff that carries instruction-like text is wrapped too. After a session has read untrusted content, shell, subagent, web fetch and MCP calls are moved from allow to ask in the policy point (also over saved always-allow rules), and are denied when nobody is there to ask. The taint lasts for the process.",
  risk_isolation:
    "Choose where each delegated worker runs by the risk of its write scope: a narrow scope runs in place, a broad one in its own git worktree, and an unscoped or repository-root scope in a container (podman or docker) when one is installed, otherwise in a worktree.",
  skill_runtime:
    "Install the packages a skill's scripts need (requirements.txt into a venv, package.json with bun) once per skill version, keyed by its content hash, and put them first on PATH in the shell of any session that loaded the skill. Needs skill_pool.",
  device_rules:
    "Require human confirmation in the policy point for physical device actions (unlock, open door/garage/gate, disarm alarm, camera or microphone on, relay or heater on), irreversible device actions (factory reset, wipe, format, erase, delete all, purchase, send payment) and risky laptop actions, even when an allow or saved always-allow rule matches.",
  auto_verify:
    "After a request in the main chat that changed files, an independent verifier in a session of its own checks the result against everything the person asked: it reads the changes, runs the project's checks and the thing itself. What it finds goes back to be repaired, up to five times, and files it proved count as verified. `/goal` does this with or without the flag. Turn it off with experimental.auto_verify: false.",
  request_reader:
    "When the fixed wordings recognise no job in a request, and it is not plainly a question, let one small model call read it, in any language, before its mode and skills are chosen. It has eight seconds; without an answer the wordings decide alone.",
  orch_router_pick:
    "When the word-overlap router sends a mission to one specialist, shortlist the five best matches and let one cheap model call choose among them with a reason, so a mission is not sent to a specialist that only shares words with it. The choice and its reason are recorded with the run; any failure keeps the word-overlap pick.",
  skill_isolation:
    "Keep loaded skills whole and apart: a skill's text is never truncated (a long SKILL.md read is shown whole) and is put back whole after a compaction; a skill loaded again is not repeated; every request restates each loaded skill's scope and which one wins when two disagree; when a skill joins others, one model call reads them side by side for the task, picks the rule that serves it, marks the losing rule where it is written and keeps the losing skill from workers (once per pair and task). No cap on how many skills load.",
  skill_update:
    "When opencode opens a folder, fast-forward each skill that is its own git clone inside a skills folder and has no local changes, in the background; the skill reloads when its files change.",
  direct_edits:
    "With dispatch auto, let the main agent make a small edit itself (one or two files, about sixty changed lines) and route larger changes to orchestration_run, as dispatch balanced does.",
  page_check:
    "When an agent writes or edits an HTML file, load it in a headless browser and add its script errors and failed loads to the tool result.",
  laptop:
    "Enable openLaptop: a separate laptop agent that controls this computer through the shell, accessibility trees, browser DOM and vision, asking before every action. Opt-in only.",
  capability_blocks:
    "When a tool call needs something nobody is there to give, such as an approval in an unattended run, record a durable block, end the step with the other results and park the session instead of failing or denying. Answering the block admits one note that wakes the session.",
  capability_cards:
    "Offer open blocks to people as cards (a list and an answer route for clients, shown in the terminal UI) so a parked session can be answered. Needs capability_blocks.",
  preview:
    "Offer a preview tool: the model shows one card for a group of related actions (a commit, push and pull request) with a hash of the whole payload, and waits for the person's decision before acting.",
  review:
    "Offer a review tool: the model shows one card with work no test can check (an email, a document, a design) and waits for the person to approve it, or to say what to change, before it is sent or published.",
  quote_check:
    "Offer a quote_check tool: the model confirms that quoted text is in its source at the stated range before presenting it as evidence, and a passing check pins a saved tool output so it is kept.",
  keel_tools:
    "Offer Keel to the model as Code Mode tools (keel.find, keel.use, keel.check) over `keel api`, so it does not have to type shell commands, and when Keel is confident about a vault skill for the request, load that skill's text into the request instead of only naming it.",
  keel_doc_checks:
    "After an orchestration worker finishes, run Keel's objective check that fits each document it wrote or changed (doc for pdf and docx, prose_style for markdown and text, web for html, xlsx, json) and fail the node when a check fails. Without Keel installed nothing changes.",
  output_verifiers:
    "After an orchestration worker finishes, check the deliverables it changed without a model: recalculate spreadsheet formulas, render documents and slides and look for text off the page, resolve a report's citations, and compare amounts between spreadsheets and documents. A defect fails the node. A missing program (LibreOffice, poppler) is only noted.",
  harness_probe:
    "Test-only. Lets the breaker drill trip, drain and re-arm a flag without touching a real feature. Does nothing else.",
  litellm:
    "Offer LiteLLM in /connect, by signing in through the proxy or with a key, and load the models it allows with their limits, tool and image support.",
  portkey:
    "Offer Portkey in /connect and load the models a Portkey API key can use from its Model Catalog, with limits, capabilities and prices from models.dev.",
  kong: "Offer Kong AI Gateway in /connect, send its key in the key-auth header, and add the models a Kong route serves, with limits and capabilities from models.dev when their IDs are known.",
  browser_stream_tunnel:
    "Stream remote desktop browser TCP traffic over one prewarmed, ticket-authenticated binary WebSocket per live browser attachment instead of per-chunk RPC.",
  identities:
    "Let providers and remote MCP servers name an identity from `identities`, a company sign-in (OpenID Connect) or a token command, and send its token as a bearer token.",
  rich_media:
    "In the TUI, show videos inline, in a fullscreen viewer and in picture-in-picture, and attach videos to prompts.",
  mcp_apps:
    "Show MCP Apps (the io.modelcontextprotocol/ui extension) in the desktop app: the interactive view an MCP server attaches to a tool draws in a sandboxed frame under the call, and can call that server's tools with the session's permissions. Tools the server shows only to its app are hidden from the model.",
  sidebar_multi_select:
    "In the desktop and web app sidebar, select several sessions or tabs with shift-click and cmd/ctrl-click and act on them together: archive, delete, pin, mute, mark read, regenerate titles and close tabs.",
  workspace_intel:
    "Scan the workspace's manifests locally (no network, no secrets, no project scripts), keep a project profile, and tell the model the stack it found in a workspace prompt entry.",
  env_secrets:
    "Store write-only environment secrets, inject them into shell commands and scrub them from tool output. Off by default in every build, including local and dev; opt in with OPENCODE_FLAGS=env_secrets or experimental.env_secrets: true.",
} as const satisfies Record<string, string>
export type Key = keyof typeof registry

/** Flags the server reports to clients at `GET /api/experimental/flag`, so they can adapt their UI. */
export const ui: readonly Key[] = [
  "full_codemode",
  "mcp_apps",
  "env_secrets",
  "sidebar_multi_select",
  // The switches a person can turn on and off, so a page can show each one and grey it while what it needs is off.
  "orchestration",
  "mission_state",
  "budget",
  "change_record",
  "compaction_jobs",
  "sqlite_fts",
  "knowledge_index",
  "context_files",
  "advisory_learning",
  "capability_blocks",
  "capability_cards",
  "injection_firewall",
  "admission",
]

export const optInOnly: ReadonlySet<Key> = new Set(["real_trial", "todo", "laptop", "harness_probe", "edit_typecheck", "mcp_pin", "skill_pin", "admission", "mission_state", "shell_sandbox", "safe_undo", "change_record", "device_rules", "budget", "injection_firewall", "risk_isolation", "skill_runtime", "session_rollover", "env_secrets", "model_speeds"])

/** Flags that stay off outside local and dev builds, whatever `OPENCODE_FLAGS` or config say. */
export const localOnly: ReadonlySet<Key> = new Set(["opencode_api"])

/**
 * Flags that cannot run without another flag. When a breaker turns the required flag off or drains it, the flags
 * that require it drain with it, and resolution turns a flag off while a flag it requires is off. A flag with no entry
 * stands alone.
 */
export const requires: Partial<Record<Key, readonly Key[]>> = {
  capability_cards: ["capability_blocks"],
  // Each of these is read only inside the orchestration plugins, which do nothing while `orchestration` is off.
  direct_edits: ["orchestration"],
  orch_prompt_order: ["orchestration"],
  orch_escalation: ["orchestration"],
  adaptive_recovery: ["orchestration", "executive_kernel"],
  recovery_intelligence: ["orchestration", "executive_kernel", "adaptive_recovery"],
  execution_lifecycle: ["orchestration", "executive_kernel"],
  context_files: ["executive_kernel"],
  auto_verify: ["executive_kernel"],
  request_reader: ["executive_kernel"],
  orch_router_pick: ["orchestration"],
  shell_sandbox: ["orchestration"],
  safe_undo: ["orchestration"],
  judge_v2: ["orchestration"],
  real_trial: ["orchestration"],
  risk_isolation: ["orchestration"],
}

/** The switches the Switches page shows with their dependencies and breaker state: the user-visible flags and what they need. */
export const shown: readonly Key[] = [...new Set([...ui, ...Object.keys(requires)] as Key[])]
