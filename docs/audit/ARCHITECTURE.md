# Architecture as built

Read from source on 2026-12-23, updated 2026-12-25. A solid arrow is a call that exists in the named file. A dotted arrow marked `MISSING` was drawn in
an earlier picture and is not in the code. Paths are under `packages/`.

## 1. System

```mermaid
flowchart TD
  TUI["Terminal app<br/>tui/src/app.tsx"] -->|HTTP + event stream| SRV["Server<br/>server/src/routes.ts, handlers/*"]
  CLI["CLI: run, mini, acp, service<br/>cli/src/index.ts"] --> SRV
  APP["Web and desktop app<br/>app, desktop"] --> SRV
  SRV --> SES["Session services<br/>core/src/session.ts, session/*"]
  SRV --> CTL["Control: backup, forget, stop, offline, audit<br/>core/src/control/*"]
  SRV --> EVO["Evolution engine<br/>core/src/evolution/*"]
  SES --> RUN["Step runner<br/>core/src/session/runner/llm.ts, step.ts"]
  RUN -->|llm.stream| AI["Provider adapters<br/>packages/ai, core/src/plugin/provider"]
  RUN --> TOOL["Tool registry<br/>core/src/tool.ts"]
  RUN <-->|hooks| PLG["About 100 built-in plugins<br/>core/src/plugin/internal.ts"]
  TOOL --> FW["Firewall and permissions<br/>core/src/harness/firewall.ts, permission.ts"]
  TOOL --> ORC["Orchestration run<br/>core/src/orchestration/run.ts"]
  ORC --> SES
  ORC --> KRN["Kernel records<br/>core/src/orchestration/kernel.ts"]
  SES & ORC & KRN & CTL & EVO --> DB[("One SQLite database<br/>core/src/database")]
  SES & ORC --> BUS["Event bus<br/>core/src/bus.ts"] --> SRV
```

Dependencies run Schema → Core and Protocol → Server → clients. The terminal app talks only to the HTTP API; it has no private path
into Core.

## 2. A prompt, end to end

```mermaid
sequenceDiagram
  participant U as Person
  participant T as Terminal app
  participant H as handlers/session.ts
  participant I as session/inbox.ts
  participant X as session/execution.ts
  participant R as runner/llm.ts
  participant P as Provider
  participant B as bus.ts
  U->>T: types a prompt
  T->>H: POST /api/session/{id}/prompt
  H->>I: admit: event session.inbox.enqueued, row in session_inbox
  I->>X: wake
  X->>B: execution.started and its claim, one transaction
  X->>R: run steps
  R->>R: hooks assemble context (section 6)
  R->>P: llm.stream (one call per step)
  P-->>R: text and tool calls
  R->>B: each part is an event and a projected row
  B-->>T: event stream, screen updates
  R-->>X: ends; the claim is released
```

A claim left by a dead process is resumed at the next start of the managed server (`session/execution/restart.ts`). Plain `serve` and
`--standalone` never resume, by design.

## 3. Modes, orchestration and the Kernel

```mermaid
flowchart TD
  P["Prompt"] --> EX["Executive: plan()<br/>orchestration/executive.ts<br/>rules, no model call"]
  PREF["/mode choice, kept in KV"] --> EX
  EX -->|direct, specialized, orchestrated, quality_first| CI["Mission block in the prompt<br/>plugin/context-intelligence.ts"]
  CI --> M["The session's model"]
  M -->|orchestration_run| RT["Router: worker or lead<br/>orchestration/router.ts"]
  M -->|does it itself| T["Tools"]
  RT --> N["runNode: own session, its skills, write scope<br/>orchestration/run.ts"]
  N -->|lead| F["Fan-out: a worktree each, one merge gate<br/>orchestration/fanout.ts"] --> N
  N --> C["Checks run by the harness, in the sandbox"]
  C --> V["Verifier: separate read-only session"]
  V -->|pass| E["Evidence row"] --> D["Result to the caller"]
  V -->|fail| RC["Typed recovery<br/>failure.ts, recovery.ts"] --> N
  N -->|may this attempt start? is this complete?| K["Kernel task state machine"]
  K -->|yes, or the reason why not| N
```

- **Auto is a policy**, not a mode: `ExecutiveMode` has four values.
- **The Kernel's answer counts at the start and the end of a node** (flag `executive_kernel`). An attempt it refuses does not run. A result that passed the
  harness's checks and the verifier is `passed` only when its evidence is stored and the Kernel records completion; otherwise it waits for the person as
  `escalated`. The moves between them are a record. At start, tasks of runs a dead process left are closed (`recoverInterrupted`). A fan-out starts only after
  `validatePlan` accepted every contract, the dependencies and the write scopes. `validatePermission` and `validateCapabilities` have no production caller: the permission service
  and the capability registry do those checks.
- **The mode and the skills rest on one reading of the request** (`OrchestrationSkills.described`): several things to make, both halves of an app, or a request for agents is Orchestrated; one job with a skill is
  Specialized; a question or a small edit to a named file is Direct; a wish for certainty is Quality First.
- **Runs with separate write scopes work in one folder at the same time.** Each worker knows the others' scopes: their files are read-only in its shell and never count against it.
- **The Kernel does decide** two things: an external side effect is not repeated (`beginOperation`), and whether a worker may ask for a
  tool, skill or helper (`validateCapabilityRequest`).
- The mode in the prompt is advice to the session's model. Only a call to `orchestration_run` starts agents.

### Long work in one chat

`/goal` is the loop outside orchestration, the same for every model: work, review by the session's model, then proof. "Done" from the review only opens the proof
(`plugin/goal.ts`): the harness's record of the commands that ran, then the `goal-verifier` agent in a session of its own, with the verifier's read-only rules. A
finding goes back as the next round; three rounds without progress, 50 rounds, or no verifier pause the goal.

### Task states

```mermaid
stateDiagram-v2
  queued --> allocated --> executing --> verifying --> verified_completion
  allocated --> recovery_replanning
  executing --> recovery_replanning
  verifying --> recovery_replanning
  recovery_replanning --> allocated
  recovery_replanning --> executing
  queued --> cancelled
  executing --> cancelled
```

## 4. Agents and skills

```mermaid
flowchart LR
  CAT["Skill folders, pool, Keel vault<br/>skill.ts, skill-pool/, keel.ts"] --> KS["KeelService.allocate<br/>orchestration/keel-service.ts"]
  KS -->|a main skill and those that go with it| W["Worker session"]
  KS -->|order only| L["Lead session"]
  W --> PR["Session permissions: write scope, those skills<br/>workerSessionPermissions"]
  W --> WT["Worktree or container by risk<br/>isolation.ts, flag risk_isolation"]
  W -->|orchestration_done| J["Judged"]
  J -->|ends, cancelled or failed| X["Permit, sandbox and worktree released"]
```

Keel plans who starts with which skill; it never stops an agent from loading another one later. There is no fixed number of either. A child's `skill` rules are its
parents' combined rules (`KeelService.inherited`), so a skill the person denied stays denied. It picks one of four shapes. **Single:** one skill. **Composed:** a main skill with the ways of working that go with it (testing, debugging, review) in one
context, each loaded when that part begins. **Sequential:** a skill whose manifest requires another starts after it, in a fresh context that gets the result.
**Isolated:** separate deliverables, two skills for one job, or skills whose rules were found to contradict each get a context of their own.

A subagent is a session, so it outlives its process. Stopping it ends the work and keeps the conversation; its parent sees it listed on every request and continues it by
its `sessionID`. The states are `running`, `finished`, `stopped` and `failed`; the last two can be continued.

There are three agent templates: worker, lead, verifier. A worker takes its role from an occupation in the registry folder
(`experimental.orchestration.directory`), not from a fixed set of six specialists.

## 5. Tools and permissions

```mermaid
flowchart LR
  C["Tool call"] --> S["Input schema"] --> G["Firewall gate<br/>toolDenial, tool.ts"] --> P["Permission rules<br/>permission.ts"]
  P -->|allow| E["Run"]
  P -->|ask| Q["Needs-You card"] -->|person replies| E
  P -->|deny| X["Refused"]
  E --> FS["Files: guardFiles<br/>refuses protected paths"]
  E --> SH["Shell, MCP server, checks, formatter, language server, setup command:<br/>bubblewrap, harness files read-only"]
  E --> API["opencode:// call from a script:<br/>server/src/codemode-authority.ts"]
  API -->|person's route| X
```

## 6. Context and memory

```mermaid
flowchart LR
  subgraph hooks["session model.request hooks"]
    K["kernel, dispatch, research"] --> M["memory"] --> SK["skill rules"] --> MI["mission"] --> DG["digest after compaction"]
  end
  HN["Notes about the person and this project<br/>plugin/home-memory.ts, read once per session"] --> M
  HN --> VF["Goal judge and verifier<br/>plugin/goal.ts"]
  MS[("memory_entry")] --> M
  BB[("blackboard_entry")] --> M
  KN[("knowledge FTS5, opt-in")] --> M
  hooks --> PA["PromptAssembler: fixed order, room measured per model"] --> R["Request"]
  R -->|60% of the usable context, in the background| CP["Compaction<br/>session/compaction.ts"] --> CAP["Capsule kept, then restored"]
```

What lasts, and where it lies: the person's wishes in `files/memory`, notes of one project in `files/memory/projects/<name>` (its `.project` file names the
owner, so two folders of one name stay apart), lessons in `memory_entry`, the state of the task in clauses, plan and checkpoint, and proof in
`verification_evidence`. Long notes are listed by their first words with the file to read; nothing is left out without a word.

The checkpoint of a compaction names requirements, decisions, what was ruled out and why, work with its proof, blockers, next steps and sources, and ends with the
first request word for word.

There is no fixed token budget. Compaction starts at a share of what the model at hand can take. 8,000 tokens is only the size above which `/why` calls a request large.

## 7. Models and fallback

A simple worker starts on the `mid` model and moves to `frontier` when it fails, only where the person named both (`startTier` in `orchestration/run.ts`). In the
chat, three different tries that end in one error bring a short second opinion from the person's frontier or default model (`plugin/work-habits.ts`).

```mermaid
flowchart LR
  S["Session model, agent model, tier"] --> RS["ModelResolver"] --> CALL["llm.stream"]
  CALL -->|429 or 5xx| RY["Retry with backoff"]
  RY -->|third failure, or quota used up| FB["experimental.fallback_model"]
  RY -->|quota used up, none set| LS["First listed model<br/>behind another account"]
  CALL -->|worker, provider outage| FO["Tier failover, provider cools down<br/>agent-manager.ts"]
  CALL -->|bad key without fallback, bad reply| ER["Shown as an error"]
```

## 8. Data, events and artifacts

```mermaid
flowchart LR
  A["publish(durable event)"] --> TX["One transaction: event row, projectors, commit hook"] --> DB[("SQLite, WAL, synchronous FULL")]
  TX --> SUB["Subscribers"] --> ST["Event stream"] --> CL["Terminal: snapshot, then revisions"]
  G["artifact_generate, artifact_register"] --> AR[("artifact_registry: sha256, version, lineage")]
  AR -->|hash differs| RF["Refused as stale"]
```

Each table has one owning module; see the tables section of [INVENTORY.md](INVENTORY.md). The live feed of a workflow and Nexus read the
same run, node and task records; Nexus keeps no copy.

## 9. `/evolve`

```mermaid
stateDiagram-v2
  [*] --> draft: request
  draft --> authorized: person types the branch name, from the terminal or app only
  authorized --> preparing: snapshot, own worktree
  preparing --> developing: 20 steps, each recorded
  developing --> blocked: repair rounds used up
  developing --> awaiting_approval: tests, live acceptance, independent review
  awaiting_approval --> promoting: verified against its exact tree, then approved by the person
  promoting --> promoted: built, sealed, restarted, healthy
  promoted --> [*]: retained, so it can be rolled back
```

## 10. Install and release

```mermaid
flowchart LR
  I["scripts/install-harness.sh"] --> B["Build, channel local"] --> BIN["~/.local/bin/opencode"] --> SV["Background service"]
  I --> V["Version hv_0000 recorded"]
  SV -->|crash| REV["revive.ts restarts, or returns to the last version"]
  RB["rollback"] --> REV
```

## 11. Measure

```mermaid
flowchart LR
  USE["Real sessions"] --> DB[("Session database")] --> M1["scripts/measure.ts<br/>outcomes, tool calls, repeats, recovery,<br/>tokens per step, verification, models, skills"]
  FIX["Labelled cases<br/>core/test/fixture"] --> M2["scripts/retention.ts<br/>knowledge kept after 3 or 9 compactions"]
  FIX --> M3["scripts/skill-choice.ts<br/>right skill, or rightly none"]
  OWN["Tasks, some from the owner's own failures"] --> M4["scripts/acceptance-workloads.ts<br/>whole tasks, live, checks outside the project"]
  M1 & M2 & M3 & M4 --> D["A change stays only when a number gets better<br/>and none gets worse"]
  V["Verifier's findings"] --> L["learning/*"] --> USE
```

`measure.ts` reads and never writes. "Ended well" there means that a turn ended without an error, not that the work was right; that is what verification and the
live tasks are for.

## The earlier pictures against the code

| Drawn | In the code |
| --- | --- |
| Kernel gates "Verified completion" | It does since 2026-12-24, after the runner's checks and the verifier |
| Six named specialists | Worker, lead and verifier, with a role from the occupation registry |
| Startup context under 8,000 tokens | No such limit, by the owner's rule |
| ExcelJS, PptxGenJS, docx, Remotion | openpyxl and Pandoc; Remotion is only recognised in a project's files |
| Docker, E2B sandboxes | bubblewrap always; Podman or Docker for wide-scope workers when `risk_isolation` is on; no E2B |
| Graphiti knowledge graph | A preset for adding its MCP server, nothing built in |
| Playbooks and routing weights feed back into the executive | Advisory notes only (`advisory_learning`, on in local and dev builds); skill records affect skill choice |
| "Hardened 96/100" | No calculation behind the number was found |
