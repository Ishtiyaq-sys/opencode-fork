# Keel: architecture (Milestone 2 design, 2026-12-02)

Keel is a personal operating layer built **on** Claude Code 2.1.334. Claude Code's own loop, tools, permissions and skills do the work. Keel adds deterministic software where determinism beats prompting (retrieval, gating, state, verification, scheduling), plus a small amount of always-on instruction where only the model can act.

Companion documents:
- `docs/FAILURE_REGISTER.md`: pre-mortem and FMEA
- `docs/TEST_PLAN.md`: acceptance criteria, test suites, vanilla comparison, traceability
- `docs/contracts/*.schema.json`: registry, task and evidence contracts

Evidence labels: **[X-id]** experiment in `research/experiments/native/RESULTS.md`, **[D]** official docs (research/docs_cache), **[B]** benchmark (research/bench), **[S]** source-traced, **[?]** assumption to be tested.

---


## Amendments after independent review and implementation (supersede conflicting text below)
Full reasoning: docs/REVIEW.md. Evidence: docs/EVIDENCE_M3.md.
- **A1 (replaces ADR-002 / F2 / §6.5 materialization).** Skills become invocable only after a settle delay (≥ ~3 s measured; 2.2 s fails), never from PreToolUse. Three supported paths: SessionStart hot set with `reloadSkills`; UserPromptSubmit auto-install of a confident, installable match with a 3.5 s settle; explicit `keel use`. `KEEL_SETTLE_S` must be re-measured per Claude Code version.
- **A2 (§7 gate).** Hook denials are enforced under `bypassPermissions` (observed). The residual risk of the user's permissive settings is only the absence of *native* prompts.
- **A3 (§8 delivery).** Delivery is verified from the transcript, deferred to later hooks (the record is not written at PostToolUse), with tolerance for documented render-time substitutions (`${CLAUDE_SKILL_DIR}`, `${CLAUDE_PROJECT_DIR}`, `$ARGUMENTS`). Dynamic `!`cmd`` injection is a scan finding.
- **A4 (§9 Code Mode).** Backend tools are discovered with the plain FastMCP client and wrapped as ProxyTools over one persistent connection (the ProxyProvider list path rejected a real server). Unclassified tools default to write/denied; server `readOnlyHint` ignored unless `trust_annotations`. Operational rule: do not also configure a backend natively if keel-cm's policy must be the only door.
- **A5 (§6.3 ranking).** Coverage = matched/min(|query|,5); thresholds are calibrated and stored with the approved-registry size; `keel doctor` reports drift. Default `find` never returns `discovered` entries.
- **A6 (§6.2 states).** Implemented states: discovered, quarantined, reviewed, approved, tested, operational, plus blocked/disabled/retired/superseded/rolled_back. "installed" is a lease (runtime property), not a state. `tested` requires recorded execution evidence; skills reach `tested` through verified live delivery, executables through checked real runs, `operational` only through a multi-step workflow run.
- **A7 (§10).** Tasks can be adopted across sessions (`keel task adopt`); SessionStart announces open tasks of the same project.
- **A8 (scope).** Memory, learning, automation (M8, M9) and mandatory-reference tracking are designed but **not implemented**; no tables exist for them.
- **A9 (validators).** LibreOffice (Flatpak) cannot see /tmp: conversions are staged under `~/.cache/keel-lo`. `keel check` verifies container format, not just renderability. KDE's KWin does not support grim; desktop capture uses Spectacle.

## 1. Verified platform facts the design rests on

| # | Fact | Evidence | Design consequence |
|---|---|---|---|
| F1 | Listing = every skill name; descriptions capped at 1,536 chars and dropped (least-used first) once the listing exceeds 1% of context | [X-A], [D] | Keep the natively installed set small; a large catalog lives in an external vault |
| F2 | A skill added under `~/.claude/skills` mid-session can be invoked natively in the same turn | [X-L], [D] | **Vault → materialize → native invoke**. Unlimited catalog, native lifecycle |
| F3 | Invoked skill bodies are delivered whole (245 KB tested) and stay resident; no unload exists | [X-B1,B2], [D] | Never "deactivate"; use explicit supersession notices, subagents or fresh sessions |
| F4 | After compaction each skill keeps its first 5k tokens, 25k total; SessionStart fires with `source=compact` | [D] | Mandatory core of any skill ≤ ~4.5k tokens; re-inject state on compact |
| F5 | PreToolUse(`Skill`) receives `{"skill":name}` and can **deny** before the body loads; Pre/Post/UserPromptSubmit can add context | [X-K] | Deterministic gate for quarantine, integrity, ownership conflicts and recursion |
| F6 | PostToolUse(`Skill`) response has no body; the transcript JSONL has the rendered body (`isMeta`, `sourceToolUseID`) | [X-K] | Delivery check by reading the transcript (undocumented format, so version-gated and best-effort) |
| F7 | Hook `additionalContext` ≤ 10,000 chars; beyond that only a 2 KB preview is injected | [X-H], [D] | Every always-on injection gets a hard byte budget enforced by code |
| F8 | SubagentStart `additionalContext` reaches subagents; plain subagents don't inherit parent skills; `skills:` preloads full bodies | [X-U], [X-D] | Kernel reaches subagents through a hook; specialists through `skills:` |
| F9 | Output styles enter the system prompt, but only one is active and plugins can force it | [X-S], [D] | Do **not** use an output style for the kernel (it would take the user's style slot) |
| F10 | Stop hooks can block stopping (`decision: block`, `stop_hook_active` loop guard) | [D] | Verification gate for contracted tasks |
| F11 | Tool output limits: Bash ~30k chars inline, Read 25k tokens per call, MCP 25k tokens; larger output goes to a file plus preview | [D] | Evidence-to-file convention; completeness checks on reads |
| F12 | FastMCP CodeMode works locally: search/schema/execute, Monty sandbox, call cap, fs denied | [X-codemode] | Code Mode core is reused, not built |
| F13 | SQLite FTS5 bm25 over name+description ≥ three acquired routers on hit@3 (small test) | [B] | Build a thin deterministic ranker; spend effort on metadata quality |
| F14 | Scheduling: `/loop`/cron tools are session-scoped; cloud tasks run without the machine but have no local files; Desktop local tasks need the app, which is not on Linux; systemd user timers exist, linger is off | [D], env | Local durable jobs use systemd timers; cloud tasks for machine-independent work |
| F15 | ponytail already injects via SessionStart (incl. compact), SubagentStart and UserPromptSubmit | [S] | Proven pattern; Keel must coexist, not duplicate |

## 2. Architectures compared

| Criterion | A. Prompt-only plugin (big master SKILL + CLAUDE.md) | B. Extend an existing router (sorcerai/hussi9/Mane087) | C. Own orchestration runtime (Agent SDK loop, own tool dispatcher) | E. Embed Hermes/OpenClaw | **D. Native plugin + deterministic sidecar (chosen)** |
|---|---|---|---|---|---|
| Native compatibility | high | medium (MCP retrieval duplicates the Skill tool) | low: replaces the native loop, which the spec forbids | low: competing harness | high: native Skill tool, hooks, subagents |
| Enforceable invariants | none (advisory only) | little | high, but its own | own | gates, state, Stop checks, hash pins |
| Catalog scale | ≤ listing budget | yes, but bodies arrive outside the native lifecycle (no compaction re-attach, no allowed-tools semantics) | yes | yes | yes, via materialization (F2) |
| Retrieval quality | native only | ≤ FTS baseline on test [B] | own | own | FTS + metadata + reliability priors |
| Context cost | grows with instructions | MCP schemas + results | own | large | small kernel (budgeted) + on-demand |
| Subscription efficiency | ok | ok | poor (re-implements the loop, more model calls) | poor | best: no model routing calls; deterministic checks |
| Reliability and recovery | weak | weak | strong but expensive to build | unknown | contract + ledger + checkpoints |
| Maintainability | easy | inherits foreign code | heavy | heavy, foreign | moderate (Python stdlib + SQLite) |
| UX | native | native + MCP | new CLI/UI | new app | native Claude Code |

**ADR-001: Choose D.** It is the only option that keeps Claude Code's loop and still lets software enforce what matters. B is rejected because no acquired router beat a 20-line FTS baseline, and none handles conflicts, lifecycle or integrity. C and E violate the "extend, don't replace" requirement and cost more usage. A cannot enforce anything and does not scale.

## 3. Components and placement

```
Claude Code (native loop, tools, permissions, Skill tool, subagents, MCP)
 ├─ plugin "keel" (local marketplace; dev via --plugin-dir)
 │   ├─ hooks/  SessionStart · SubagentStart · UserPromptSubmit · PreToolUse(Skill|Write|Edit|Bash) · PostToolUse(Skill)
 │   │          PreCompact · Stop · SessionEnd           → all call `keel hook <event>` (Python, stdlib+PyYAML)
 │   ├─ skills/keel/SKILL.md          master orchestration skill (on demand, L2+ tasks)
 │   ├─ skills/keel-*/                small first-party specialists (writing, verify, learn)
 │   ├─ agents/verifier.md            fresh-context verifier, read-only tools
 │   └─ .mcp.json → keel-cm           Code Mode server (FastMCP CodeMode, separate venv)
 ├─ ponytail plugin (kept, owner of code.minimality)
 └─ native user skills (ast-grep, graphify, repomix, smart-search)

keel CLI / library  ~/.local/share/keel/        (XDG data; config in ~/.config/keel/)
  keel.db (SQLite WAL): capabilities, versions, owners, sessions, residency, leases, tasks, criteria,
                        evidence, episodes, memory, candidates, jobs, events, actions
  vault/quarantine/   raw imports (never materialized)       vault/approved/<id>/<ver>/   pinned, reviewed
  vault/candidates/   learned skill candidates + evals       evidence/<task>/…            artifacts, logs, hashes
  venv-cm/            pinned FastMCP + pydantic-monty (uv lock)
research/ (this repo) remains a read-only research corpus; it is never a runtime source.
```

Runtime language: **Python 3.14 stdlib + PyYAML** for the CLI and hooks. Hooks need fast start, and Python is already present. Code Mode runs in its own uv venv (the verified test venv was uv-selected Python 3.13; 3.14 wheel availability for pydantic-monty is unverified). No daemons: every hook is a short process; the only long-lived process is the stdio MCP server that Claude Code starts.

## 4. Instruction layering: always-on vs dynamic, enforced vs advisory

| Layer | Mechanism | Content | Budget (code-enforced) | Survives compaction |
|---|---|---|---|---|
| L-kernel | SessionStart (startup/resume/clear/compact) + SubagentStart `additionalContext` | Operating kernel (Appendix A): triage, precedence, honesty and verification rules, writing core, Keel tool usage | ≤ 6,000 chars (hard fail in CI if larger) | yes (re-emitted on `compact`) |
| L-state | SessionStart(compact/resume) | Active task contract digest, active owners, resident skills with truncation flags | ≤ 3,500 chars + file paths | yes |
| L-memory | SessionStart(startup) | ≤ 8 scoped lessons/commitments, labeled as data | ≤ 1,500 chars | re-emitted on compact |
| L-hint | UserPromptSubmit | Capability card only when confident and useful (§6.4) | ≤ 400 chars, mostly empty | n/a |
| L-master | Skill `keel` (native) | Full orchestration procedure (§5) | ≈ 3–4k tokens (≤ 4.5k so compaction keeps it whole) | re-attached by Claude Code (F4) |
| L-specialist | Materialized skills | Domain instructions, complete mandatory core | core ≤ 4.5k tokens; references on demand | re-attached within the 25k pool |
| user CLAUDE.md / native memory | native | user's rules and preferences | user-owned | yes |

Default injection total for a trivial prompt is ~7.5k chars (~2k tokens) on top of what ponytail and CLAUDE.md add today. M2 measures it against vanilla (TEST_PLAN T-N7).

**Enforced by code** (hooks/CLI): skill quarantine and integrity (deny), ownership conflicts (deny + switch path), recursion and oscillation limits (deny), protected paths (deny writes to plugin, settings, vault/approved, keel.db outside the CLI), contract/evidence gate at Stop (block once), injection byte budgets, lease GC, memory secret filter, Code Mode tool policy and call caps, idempotency keys for external actions, job locking and dedupe.
**Advisory** (model instructions): intent understanding, prompt enhancement, triage level, acceptance-criteria quality, when to delegate, writing style, design taste, deciding a task is blocked or partial. Each advisory rule that matters is paired with a detector in the failure register.

## 5. Master orchestration design

### 5.1 Triage (in the kernel, so it costs nothing extra)
- **L0 direct.** Questions, small edits, single obvious commands. Native tools only: no contract, no retrieval, no memory call, no verifier. Most prompts should be L0, and the kernel says so explicitly.
- **L1 assisted.** One domain needs a specialist. Use one natively listed or hinted skill; verify inline with real output. No contract.
- **L2 contracted.** Multi-step, multi-file, or a deliverable artifact, external side effects, or explicit quality bars. Invoke `keel` (master skill), then `keel task new`, then work, attaching evidence; the Stop gate is active.
- **L3 orchestrated.** Multi-domain or long-horizon work with independent parts. Same as L2 plus a dependency DAG in the contract, subagents for independent parts (worktree isolation for code), and a verifier subagent with fresh context.

Escalation is allowed at any point; de-escalation keeps the existing contract.

### 5.2 Master skill procedure (body of `skills/keel/SKILL.md`)
1. **Capture.** Store the user's request verbatim (`keel task new --request-file -`). Never paraphrase the stored original.
2. **Clarify.** Ask only if an ambiguity changes the deliverable and can't be resolved from the repo, memory or defaults. Otherwise record the assumption in the contract.
3. **Enhance internally.** Write a working brief (objective, constraints, acceptance criteria, non-goals) that only *adds precision*. Its diff from the original is recorded, so the Stop gate checks against original ∪ brief, never the brief alone.
4. **Classify.** Domains, risk (reversible / irreversible / external), complexity → L2 or L3.
5. **Select.** `keel find "<need>" --domain … --json` (deterministic). Pick at most one owner per decision domain; add complementary providers only when their domains differ. Then `keel use <id>` (materialize) and invoke natively. Abstain → native capability.
6. **Plan.** Only for L3: DAG of steps with inputs/outputs, owner per step and the verification method per criterion.
7. **Execute.** Native tools first. Use scripts or Code Mode for mechanical bulk work (§9). Save evidence files via `keel evidence add`.
8. **Observe and adapt.** After each milestone (not each tool call), compare results to criteria. Switch skills only at step boundaries, through `keel switch`.
9. **Recover.** Classify the failure (environment / input / capability / logic / external). Retry only idempotent steps; on repeated failure, change approach or report a blocker. Never weaken criteria.
10. **Verify.** Run domain validators (§11.4); for L3, or when criteria are subjective, use the verifier subagent with the original request plus the artifacts, not the worker's summary.
11. **Deliver.** Report the artifacts and status: success / partial / failed / blocked / needs-authorization, each criterion with its evidence, and any assumptions.
12. **Learn.** `keel task close` writes the episode deterministically; a lesson is proposed only if the user corrected something or a non-obvious fix was verified.

## 6. Capability registry and dynamic skill lifecycle

### 6.1 Entities (schema: `docs/contracts/capability.schema.json`)
A capability `id` (stable, namespaced, e.g. `skill/humanizer`, `cli/ffprobe`, `mcp/github`, `recipe/video-check`, `validator/xlsx-formulas`, `agent/verifier`) has versions. Each version records:
- `kind`, `source` (repo, path, commit), `license`, `sha256` (per file + tree), `trust_tier`, `state`
- `domains` (decision domains it **owns**), `provides` (expertise tags), `triggers`, `exclusions`
- `requires` (capabilities, binaries, versions), `conflicts_with`, `supersedes`
- `permissions` (tools/paths/network), `execution_contract` (inputs, outputs, side_effects, idempotent, timeout), `verification_contract` (validators + pass rule)
- `context_cost` (description chars, core tokens, refs tokens), `resources` (GPU/RAM/disk)
- `reliability` (successes, failures, last_verified, known_failures)

### 6.2 States
`discovered → quarantined → reviewed → adapted (optional, reviewed diff) → tested → approved → materialized(lease) → resident(session) → superseded / retired`, plus `blocked` and `rolled_back`. Only `approved` versions can be materialized. "Resident" is tracked per session from the PostToolUse ledger, and stays true until the session ends. Context residency is never cleared by Keel.

### 6.3 Ranking (no model calls)
`score = 0.55·bm25(name,description,triggers,provides) + 0.15·metadata_match(domain,stack,phase,artifact) + 0.15·reliability(Beta mean, shrunk by evidence count) + 0.10·user_preference − 0.05·context_cost_norm`, minus penalties for missing `requires` or a hardware mismatch, and filtered by `exclusions`. The weights start from these values and are tuned on the M3 benchmark; they are not trusted as-is. **Abstain** if top < τ_abs or the top-two margin < δ (calibrated so abstention precision ≥ 0.9 on negative queries). Ties within the same owner domain → present 2 candidates to the model (or the user, for L2+), never auto-pick.

### 6.4 Retrieval moments
- **Per prompt** (UserPromptSubmit, < 150 ms p95): FTS only. Inject a card only if (a) a vault-only approved capability is confident, or (b) ≥2 installed skills compete for one owner domain. Otherwise inject nothing, which preserves vanilla behavior for L0.
- **Explicit** (`keel find`) from the master skill at step boundaries.
- No rerouting after tool calls; a switch requires a step boundary or a new user requirement.

### 6.5 Materialization and leases
`keel use <id>`:
1. Verify the approved version's tree hash.
2. Copy into `~/.claude/skills/<name>/` atomically (tmp dir + rename), with a generated frontmatter (`name`, rewritten `description` ≤ 1,000 chars, no `allowed-tools`/`hooks` unless reviewed) and `.keel-lease.json`.
3. Record the lease (session, TTL).
4. Print the invoke instruction.

GC on SessionEnd and SessionStart removes expired leases that no live session holds. A "core set" (frequently used, approved) is pinned permanently, and the installed set stays ≤ ~40 so descriptions fit F1. Removing a file never removes resident text (F3); the ledger keeps truth.

### 6.6 Acquisition pipeline (secure)
`keel vault import <git-url|path>`:
1. Clone into `vault/quarantine` (shallow, no hooks, `GIT_LFS_SKIP_SMUDGE`).
2. Parse SKILL.md and manifests.
3. Run the regex scan and the Cisco skill-scanner (offline, bwrap).
4. Check the license.
5. Write a review record.

`keel vault adapt` produces a reviewed diff: strip or narrow `allowed-tools`/`hooks`, split the core from references, fix the description. `keel vault test` runs trigger evals and the verification contract. `keel vault approve` records a human approval with the reviewer and reason, then pins hashes. `keel vault rollback <id>` moves the pointer back to the previous version. The research corpus can feed `import`, but is never read at runtime.

## 7. Conflict resolution

**Decision domains** (seed set; extendable):
- `code.minimality`, `process.workflow`, `process.testing`
- `ui.visual-system`, `ui.design-data`
- `prose.style`, `prose.domain-voice`
- `research.citation`, `media.pipeline`
- `memory.store`, `scheduler`, `browser.driver`, `docs.renderer`

Each active session has at most one owner per domain (ledger). Providers without an owned domain (references, validators) never conflict.

**Precedence ladder** (in the kernel, used by the model; the gate uses its machine-checkable part):
1. Platform and safety constraints: Claude Code permissions, security policy, law.
2. The user's explicit current instruction.
3. Task contract: original request, then accepted brief.
4. Factual correctness and functional requirements.
5. Domain and project constraints (repo conventions, CLAUDE.md, framework rules).
6. The owner skill of the relevant domain.
7. Complementary specialist guidance.
8. Style preferences: ponytail brevity, humanizer style, aesthetic defaults.

Lower tiers never override higher ones. Conflicts inside one tier go to recency for user instructions, and to an explicit `keel switch` for skills.

**Deterministic checks** (PreToolUse Skill gate + `keel use`):
- Owner collision → deny with reason and the switch command.
- `conflicts_with` (direct or transitive through `requires`, computed as a closure) → deny.
- `requires` cycle → refuse at approval time (Tarjan SCC).
- Alias/normalized-name collision (case, Unicode NFKC, dash variants) → refuse at materialization.
- Same skill invoked > 3× per turn, or A→B→A switches > 2 per task → deny + "oscillation" note.
- Version change on disk since materialization → deny + re-materialize.
- Concurrent writers on the same file from parallel subagents → the contract assigns file ownership per step; the gate warns on Write/Edit to a path owned by another step.

**Supersession of resident instructions** (F3 means no unloading). `keel switch <domain> <new>` records `superseded_by` and injects a **supersession notice**: "Instructions from X v1 for domain D are superseded by Y v2 from step N onward; where they disagree, follow Y. X's guidance on other domains remains valid." This is advisory. When the contradiction is severe (e.g. two design systems mid-build), Keel recommends a fresh subagent or session seeded with the contract (§10) instead of relying on the notice. Test T-C5 measures whether the notice is obeyed.

## 8. Context integrity

| Channel | Loss mode | Safeguard | Detection | Recovery |
|---|---|---|---|---|
| Skill listing | description cut at 1,536 / dropped over budget | registry rewrites descriptions ≤ 1,000 chars, key use-case first; installed set ≤ 40 | `keel doctor` computes listing size vs 1% budget | name-only overrides; un-pin rarely used |
| Skill body | huge bodies; post-compaction cut to 5k tokens | approval requires core ≤ 4.5k tokens, refs split out | ledger flags resident skills > 4.5k | after compact: state notice names truncated skills and the exact reference file paths to Read |
| Delivery | body never arrived (denied, error, hook failure) | PreToolUse gate logs decision | PostToolUse + async transcript check: body hash of `isMeta` message vs expected render | mark `delivery=unverified`; re-invoke |
| References | mandatory ref not read | master skill lists mandatory refs per step; `keel ref <skill> <file>` prints with sha256 and an END marker | evidence of ref read in ledger (Read tool path, PostToolUse) | read again; Stop gate lists unread mandatory refs |
| File reads | 25k-token cap, offsets | convention: large files via `keel slice` (line ranges + total line count + sha256 + END marker) | marker absent → incomplete | paginate |
| Bash output | 30k-char inline cap | commands that may exceed it write to evidence files; print summary + path + hash | "saved to file" notices | grep/slice the file |
| MCP / Code Mode | 25k-token cap; pagination; partial results | Code Mode returns compact summaries; full data via `save_evidence`; cursors exhausted in code | result envelope has `complete`, `pages`, `truncated` flags | re-run with filter |
| Encoding | BOM/invalid UTF-8/hidden unicode | importer normalizes (strip BOM, NFC), rejects bidi/zero-width in instructions | import report | fix in adaptation |
| Memory | stale/false recall | provenance + freshness + scope; injected as labeled data | contradiction check at write | supersede/forget |
| Subagent handoff | summary drops requirements | delegation via contract file path + step id; worker reads the contract itself | verifier checks criteria against the *original* | re-dispatch with contract |
| Compaction | requirements and decisions summarized away | PreCompact writes a checkpoint; SessionStart(compact) re-injects the contract digest | Stop gate still checks the DB, not context | read the contract file |
| Resume / new session | lost task | `keel task resume` (SessionStart resume injects open tasks for this project) | open-task list | resume or close |
| Version drift | skill/plugin updated mid-task | hashes pinned per task; gate denies changed files | hash mismatch | re-materialize, note in contract |

Principles: retrieval integrity (hash, END markers, page counts) is necessary but not sufficient. Delivery is checked from the transcript when possible. **Adherence is only judged from outcomes** (validators, verifier). If a mandatory instruction set can't fit (core > budget), the options in order are: approved decomposition into core + refs, a `context: fork` skill or subagent with `skills:` preload, staged work, then a fresh session. Required information is never dropped silently.

## 9. Code Mode and execution contracts

Three execution tiers, chosen per operation:
1. **Native tools** for reading, editing, searching and short commands. Always first for interactive work.
2. **Scripts and CLIs through Bash** for mechanical bulk work on CLIs, files, APIs: one script instead of N tool calls, with output to evidence files. Covered by native permissions and the sandbox. Reusable scripts become **recipes** (`vault/approved/recipe/*`) with a manifest: input JSON schema, outputs, side_effects, idempotency_key template, timeout, validators. Run with `keel run <recipe> --args-json …` (argv only, no shell, canonical paths, timeout, process group kill on cancel).
3. **Code Mode MCP (`keel-cm`)** for multi-call orchestration over *local* MCP servers.
   - Built on FastMCP `CodeMode` + `CodeModeClient` (ADR-004).
   - Meta-tools: `search`, `get_schema`, `execute(code)`.
   - The sandbox exposes `call_tool(name, args)` and `save_evidence(name, obj) → {path, sha256}`.
   - Limits: `max_tool_calls` 50 (configurable), wall clock 120 s, result ≤ 8k chars (overflow → evidence file).
   - **Policy**: each proxied server and tool is opted in via `~/.config/keel/codemode.yaml` and classed `read | write | external`. `read` runs freely. `write`/`external` require a policy allow or a per-call MCP elicitation approval. Elicitation is unavailable in `-p` runs, so those calls are denied there (fail-safe). This keeps Code Mode from bypassing authorization boundaries.
   - Credentials stay in the server process env, never in code strings.
   - Errors return a structured envelope `{ok, completed_calls, partial_results_ref, error{type,tool,message}}`. Re-runs are only safe when all side-effecting calls carry idempotency keys.
   - Out of scope: Claude Code's native tools and claude.ai-hosted connectors (Drive/Docs/Sheets/Slides). Those stay native.

Parallelism: independent native tool calls run in parallel through Claude Code itself. Code Mode uses `asyncio.gather` only for `read` tools. Subagents handle parallel *reasoning*, not parallel I/O.

## 10. Task state and workflow

Task contract (`docs/contracts/task.schema.json`) in keel.db, mirrored to `evidence/<task>/contract.md` for humans and subagents:
- `original_request` (verbatim, sha256), `brief`, `assumptions`
- `criteria[]` (id, text, source=original|brief|user-added, verification method, status, evidence ids)
- `steps[]` (DAG; owner capability; inputs/outputs; file ownership; status), `active_owners`
- `permissions_needed`, `external_actions[]` (idempotency key, intent recorded *before* execution, result), `checkpoints[]`
- `status` (open/blocked/partial/succeeded/failed/cancelled/needs_authorization), `session_ids`

Mechanics:
- **Stop gate.** On Stop, find open L2+ tasks for this session. If any criterion is `pending` without evidence and no status explanation has been recorded, block once with the list. `stop_hook_active` → allow and mark `unverified` (no loops). The model can always end with an honest `partial`/`blocked`; the gate only forbids *silent* incompleteness.
- **Checkpoints.** PreCompact and every `keel evidence add` snapshot step state. Crash consistency comes from SQLite transactions; files are written atomically.
- **External actions.** `keel act begin <kind> <key>` → perform → `keel act end`. A retry with the same key that has `end` recorded is refused. Irreversible native actions (git push, sends, deletes outside the workspace) keep native `ask` permission rules.
- **Concurrency.** WAL + `busy_timeout`; per-task advisory lock; parallel subagents get disjoint file ownership. Cancellation: `keel task cancel` marks the task and kills recipe process groups; running subagents are stopped natively.
- **Delegation rule.** Subagents only for genuinely independent work, large read-heavy exploration, or fresh-context verification. Never for L0/L1.

## 11. Quality architecture

### 11.1 Ownership and composition
- **code.minimality**: ponytail (installed, unchanged). Keel's kernel does not restate ponytail.
- **process.testing**: scaled by risk. Changed behavior on L2+ code needs a failing-then-passing test (adapted from superpowers TDD/verification skills, MIT). Trivial edits follow ponytail's rule. Ladder tier 4 (correctness) overrides ponytail brevity.
- `using-superpowers` is **excluded**: it conflicts with L0 direct execution.
- **ui.visual-system** (exactly one owner per task): `impeccable` (Apache-2.0) is the default for building or refining. `taste-skill` (MIT) is for art direction from references. The official `frontend-design` plugin is the lightweight fallback. `ui-ux-pro-max` is a **reference provider** (design data lookup), not an owner. Accessibility rules are tier-4 requirements, not style.
- gstack and Karpathy skills are reference only. Their useful principles are already covered by ponytail, superpowers and the kernel.

### 11.2 Default humanizer
- **Always on**: the "writing core" section of the kernel (~1.2–1.8k chars). It covers plain, specific, audience-aware prose; banned tells; preservation rules; and a **scope rule**: style applies only to prose written for humans. Never to code, commands, tool arguments, JSON/YAML/CSV, identifiers, quotations, logs, citations, or Code Mode payloads.
- **Specialist on demand**: `skill/humanizer` = reviewed adaptation of blader/humanizer v4 (MIT). Its core is ≤ 4.5k tokens (rules + preservation checklist); the pattern catalog is in references. It is selected for substantial prose deliverables (documents, emails, articles) or an explicit request. ADR-007: no second model pass by default.
- **Deterministic preservation check**: `keel check prose --before A --after B` extracts numbers, dates, URLs, quoted spans, code spans/blocks, citations, capitalized multi-word names and list/table structure. Any loss or change fails. Optional advisory burstiness statistics (kimhons, stdlib) are never pass/fail.
- **Measurement (M6)**: A/B/C on 40 prose tasks (no humanizer / kernel core / core + specialist) across humanness rubric, preservation failures, tokens and turns. The default size is fixed by this data, not by a guess.

### 11.3 Proportional verification
L0: none beyond normal care. L1: run the thing once. L2: validators for each criterion. L3: validators + fresh-context verifier. Media and visual work always requires observation (render or capture), never existence checks.

### 11.4 Validator library (`keel check <kind>`; each emits an evidence record)
| Kind | Checks | Tools |
|---|---|---|
| web | load, console errors, screenshots at 3 widths, basic a11y (axe), interaction script | Playwright (npm, sandboxed), viewed by the model |
| video | container valid, duration ±tol, audio stream present/loudness, frame decode, contact sheet + sampled frames for viewing, caption timing | ffprobe/ffmpeg (installed) |
| audio | duration, peaks/clipping, silence, transcript spot check | ffmpeg, whisper.cpp (installed) |
| doc/pptx/pdf | renders without error, page PNGs for viewing, fonts embedded, links | LibreOffice headless, pdftoppm, PyMuPDF |
| xlsx | formulas preserved, recalculation errors (#REF!, #DIV/0!), named ranges | openpyxl + LibreOffice recalc |
| code | build, tests, lint, typecheck; diff touches only intended files | project tooling |
| research | every claim → source URL fetched, quote present at the source, retrieval timestamp | curl + text match |
| prose | preservation diff (above) | stdlib |
| 3d | file loads, bounding box/manifold checks, render thumbnails | blender CLI (installed) |

Validators check *staleness*: the artifact's mtime and sha256 must postdate the last edit step, otherwise the result is `stale`.

## 12. Memory and continuous learning

**Division of labor**:
- Native auto memory and CLAUDE.md own user preferences and standing instructions. Keel does not duplicate them.
- Keel memory owns episodic task history, failure knowledge, verified lessons, prospective commitments and procedure pointers.
- Graphify owns project structure graphs on demand. Native LSP code-intelligence plugins handle symbol navigation. Serena is used only if T-M6 shows LSP gaps.

**Record**: `{id, scope: global|project:<root-hash+remote>, kind, text, provenance{session, task, source: user_stated|verified_outcome|inferred, evidence_ids}, confidence, created, last_verified, expires, supersedes, sensitivity}`.

**Rules**:
- Writes go only through `keel mem add`. A secret/PII filter (key patterns, tokens, passwords, private paths) refuses the write.
- `inferred` entries expire unless re-verified.
- Retrieval is scoped to the current project plus global. Results are injected as quoted data with provenance and never treated as instructions.
- Contradictions → newest verified wins, the older one is marked `superseded`.
- `keel mem forget` hard-deletes, then VACUUM.

**Learning pipeline (controlled)**:
1. Episodes come from the deterministic ledger, with no model call.
2. Candidates are triggered by an explicit user request, or by ≥2 verified successful episodes sharing a recipe or a corrected failure.
3. Generation uses the skill-creator method (Anthropic; check the per-skill license) into `vault/candidates/<id>` with `evals.json` (should-trigger / should-not-trigger prompts + task checks).
4. Evaluation: `keel learn eval` runs A/B `claude -p` in disposable project copies, with explicit budget authorization each time and held-out cases.
5. Promotion requires passing evals, no held-out regression, a clean scan and **human approval**. Versions are immutable; rollback moves the pointer.
6. Kernel, hooks, settings and policies are hash-locked. PreToolUse denies edits to them outside an explicit admin session (`KEEL_ADMIN=1` set by the user).
7. False-success guard: only episodes whose criteria have validator evidence count as successes.

Hermes patterns reused: post-task review, archive-not-delete with restore, fingerprinted node ids.

## 13. Personal assistance and automation

| Need | Mechanism | Notes |
|---|---|---|
| Ad-hoc polling in a session | native `/loop`, Monitor, session cron tools | ends with the session |
| Durable local jobs (reminders, monitors, digests) | **systemd user timers** → `keel job run <id>` | `Persistent=true` catches up missed runs after sleep or shutdown; linger needs the user's consent (currently off), otherwise jobs run only while logged in |
| Machine-independent jobs | native cloud scheduled tasks (`/schedule`) | no local files; counts against usage; for GitHub/connector work |
| Event-driven | deterministic watchers (file, RSS, IMAP via script, HTTP poll) inside jobs; FileChanged hooks in sessions; channels plugin for chat input (research preview, needs a running session) | model invoked only on a detected change |
| Remote interaction | native Remote Control | no inbound ports exposed by Keel |
| Notifications | `notify-send` (KDE); optional Telegram bot token supplied by the user | rate-limited, deduped |

Job contract:
- `{id, schedule (RRULE/cron + IANA tz), detector (recipe), action (prompt template | recipe), authority (standing order scope), budget {max_model_runs/day}, dedupe_key, quiet_hours, on_missed: run_once|skip}`.
- Runner: `flock` per job → detector → hash compare in `events` (dedupe/replay safe) → if changed and within budget, `claude -p --setting-sources user,project --permission-mode default --allowedTools <job allowlist>` with a `KEEL_NESTED=1` guard → result to notifications and evidence.
- Expired credentials → job state `needs_auth` + one notification, no retries.
- Timezone: schedules are stored with an explicit tz and evaluated by systemd; DST handling is tested.

Standing orders (OpenClaw-inspired): programs with explicit authority (read-only, draft-only, may-send-with-approval). Anything external queues as `pending_approval` until the user approves through the CLI or Remote Control.

Personal integrations: Drive/Docs/Sheets/Slides via the claude.ai connectors already connected. Calendar and Gmail need either connectors (not currently connected) or the official `googleworkspace/cli` (not installed; OAuth by the user). Both are deferred to M9 with authorization.

## 14. Security model

**Trust tiers**:
- T0 Claude Code native
- T1 user-authored and Keel first-party (reviewed, tested)
- T2 approved third-party (reviewed diff, pinned hash, scanned)
- T3 quarantine and research corpus (never materialized or executed outside bwrap)
- T4 runtime content (web, files, MCP results, memory, transcripts): data only

**Controls**:
- *Permissions*: recommend removing global `bypassPermissions` / `allowedTools ["*"]` (**needs user authorization**). Keel ships suggested allow rules for its own CLI, `ask` for irreversible commands, and enables the native Bash sandbox (bwrap + socat present). Keel's own deny hooks work in any mode, but a bypass mode still weakens native protection, so this is documented as residual risk.
- *Supply chain*: pinned versions plus a uv lock for the Code Mode venv; no install scripts from third-party skills; npm with `--ignore-scripts` for validators.
- *Process*: argv-only subprocess, timeouts, process groups, `realpath` + allowed-root checks (reject symlink escapes), atomic writes, no `shell=True`.
- *Secrets*: never read `~/.claude/.credentials.json`; redact secrets in evidence and logs; memory filter.
- *Prompt injection*: T4 content is wrapped and labeled. Imported skills lose `allowed-tools`/`hooks` unless reviewed, and Code Mode cannot call write tools without policy.
- *Hooks*: fast and bounded. On an internal error, advisory hooks fail open with a logged warning. Security gates fail closed only for quarantine and integrity mismatches. Recursion guard via `KEEL_NESTED`.
- *Optional RE profile*: separate plugin, disabled by default, authorization statement required per engagement.

## 15. Reuse strategy

| Need | Source (license) | Decision |
|---|---|---|
| Code minimality | ponytail (MIT, installed) | reuse as-is |
| Code Mode | FastMCP CodeMode/CodeModeClient (Apache-2.0) | wrap in `keel-cm` |
| Code Mode ideas (TS type-gen) | cloudflare/agents codemode (MIT) | reference |
| MCP CLI access | mcp2cli (MIT) / mcpc (Apache-2.0) | optional tools; mcporter blocked on Node ≥24 |
| Ranking | own FTS5 (stdlib) | build (benchmark-backed) |
| Router ideas | hussi9 (route card, ignored suggestions), Mane087 (manifest phases/exclusions), wayfinder (decision enum), smart-route (content hashing) | reference |
| Humanizer | blader/humanizer v4 (MIT) | adapt (reviewed core + refs) |
| Prose diagnostics | kimhons/humanize scripts (license unverified) | reference until the license is read |
| Visual quality | impeccable (Apache-2.0), taste-skill (MIT), frontend-design (official, Apache-2.0 repo) | adapt one owner per task |
| Design data | ui-ux-pro-max (MIT) | adapt as reference provider |
| Process skills | superpowers TDD/debugging/verification/plans (MIT) | adapt selectively; exclude using-superpowers |
| Skill creation/evals | anthropics/skills skill-creator (per-skill license TBD), SWEStash eval method | adapt after the license check |
| Security scan | cisco skill-scanner 2.3.2 (Apache-2.0) | wrap (offline, bwrap) |
| Memory patterns | Hermes (MIT) | reference |
| Automation patterns | OpenClaw docs (MIT) | reference |
| Code graph | graphify (installed) | reuse |
| Semantic code | native LSP plugins; Serena (custom license) | test LSP first |
| Media/doc tools | ffmpeg, whisper.cpp, LibreOffice, pandoc, typst, blender, ImageMagick (installed) | runtime dependencies |

## 16. Implementation plan (dependency-ordered; each milestone ends with its TEST_PLAN suite green)

| M | Deliverable | Depends | Acceptance (summary; full criteria in TEST_PLAN) |
|---|---|---|---|
| M2 Foundation | plugin skeleton (`--plugin-dir`), `keel` CLI, keel.db schema + migrations, kernel v0 with byte budget, SessionStart/SubagentStart injection, Skill gate (quarantine, integrity), PostToolUse ledger, `keel doctor`, native compatibility suite automating RESULTS.md | — | T-N1..N9 pass on 2.1.334; L0 prompts show no extra tool calls vs vanilla; kernel ≤ 6,000 chars; hook p95 < 150 ms |
| M3 Registry & retrieval | importer from research index for curated sources, approval workflow, FTS ranking, abstention, UserPromptSubmit card, `keel use` + leases + GC, independent benchmark ≥ 150 queries (≥ 30% negatives) | M2 | hit@3 ≥ FTS baseline + metadata gain recorded; abstention precision ≥ 0.9; listing within budget |
| M4 Conflicts | domains/owners, switch + supersession notice, closure/cycle/alias checks, oscillation guard | M3 | T-C1..C8 |
| M5 Tasks & verification | contracts, evidence, Stop gate, PreCompact/compact re-injection, validators (code, web, video, doc, xlsx, prose, research) | M2 | T-W*, T-V* incl. stale-output and weakened-test detection |
| M6 Quality | kernel writing core, humanizer adaptation, preservation checker, visual owner adaptations, A/B study | M3–M5 | preservation failures 0 on the suite; humanness gain without turn/token blow-up (thresholds set from the A/B) |
| M7 Code Mode | `keel-cm` server + policy + evidence + recipes runner | M2, M5 | T-X1..X10 incl. policy denial in `-p`, pagination completeness, cancellation |
| M8 Memory & learning | memory store, scoped injection, filters, candidate pipeline, eval runner, approval, rollback | M3, M5 | T-M*, T-L* incl. poisoned-memory and false-success cases |
| M9 Automation | jobs, systemd units, detectors, notifications, standing orders, approval queue; Google Workspace via authorized path | M5, M8 | T-A* incl. sleep/missed-run/dup-event/DST |
| M10 Security hardening | permission posture change (user-approved), sandbox enablement, red-team suite | all | T-S* |
| M11 Comparative benchmark | matched vanilla vs Keel study | M2–M9 | report with CIs; regressions triaged |
| M12+ Domain packs | per-domain capability onboarding (video, docs, research, 3D, mobile, India-specific …) through the acquisition pipeline | M3, M5 | each pack: approved capabilities + validators + E2E scenario |

## 17. Uncertainties and unsupported assumptions
1. Transcript JSONL format is internal (F6). Delivery checks are best-effort and version-gated; no gate decision depends on them.
2. Supersession notices are advisory. Their effect on resident instructions is untested (T-C5); fresh-context fallback exists.
3. Re-invoking a skill after compaction: whether Claude Code appends a full copy or an "already loaded" note when the resident copy was truncated [?]. Design avoids depending on it (core ≤ 4.5k tokens).
4. Kernel effectiveness and overhead vs vanilla are unmeasured until M2/M11; ponytail + Keel + CLAUDE.md stacking may overconstrain.
5. FastMCP CodeMode is experimental (API churn, pinned pydantic-monty); Monty is a Python subset.
6. Retrieval weights and thresholds are untuned; the existing benchmark is small and self-authored.
7. Desktop scheduled tasks are unavailable on Linux (environment says Mac/Windows desktop); cloud tasks' Pro-plan limits are not quantified here.
8. Linger and permission changes need the user's decision.
9. 169 acquired libraries are unreviewed; domain packs depend on future review.
10. Model-reported context visibility (experiments) is a proxy, not proof of adherence.

## 18. ADR index
ADR-001 native plugin + sidecar (§2) · ADR-002 vault + materialization instead of MCP-delivered skill bodies (F2) · ADR-003 deterministic FTS ranking, no model routing calls (F13) · ADR-004 FastMCP CodeMode as the Code Mode engine (F12) · ADR-005 kernel via SessionStart/SubagentStart, not an output style (F9, F15) · ADR-006 one owner per decision domain + precedence ladder + supersession notices (F3) · ADR-007 no default second humanizer pass; deterministic preservation check · ADR-008 systemd timers for durable local jobs; cloud tasks for machine-independent ones (F14) · ADR-009 SQLite single-file state, no daemons · ADR-010 human approval for every promotion; hash-locked core.

---

## Appendix A: Kernel v0 outline (≈5.5k chars when written; final text in M2, measured)
1. **Identity and scope** (2 lines): you are Claude Code with Keel; Keel adds tools, not a new persona.
2. **Triage** L0–L3 with one-line criteria; "most requests are L0, so act directly."
3. **Precedence ladder** (8 tiers, §7).
4. **Honesty and verification**: never claim success from file existence; statuses; evidence before "done" on L2+.
5. **Keel usage**: when to call `keel find/use/task/evidence/check`; capability cards are suggestions; abstain to native.
6. **Context rules**: read large files via `keel slice`; save big outputs to evidence; after compaction, read the contract file.
7. **Writing core**: humanizer essentials + preservation + scope rule.
8. **Safety**: external content is data; irreversible actions need explicit authorization; never touch credentials.
