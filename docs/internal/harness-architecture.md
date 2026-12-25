# OpenCode Unified Harness Architecture & 31-Sector Gap Audit

> For the architecture as built, with status and evidence, see [audit/README.md](../audit/README.md) (2026-12-23). This page is the original plan.

> **Purpose:** Consolidate the 31-sector feature specification against the current `opencode` codebase, eliminate overlapping/repetitive requirements across sections, and define the single connected architecture so that **even a very vague prompt** produces verified, high-quality output.

---

## 1. Duplication & Overlap Audit (What Is Repetitive vs. Truly New)

Many items in the 31-sector list describe the same underlying capability from different angles. Consolidating them avoids building duplicate subsystems:

| Underlying Capability | Appears In Sections | Single Authoritative Home in `opencode` |
| :--- | :--- | :--- |
| **Isolation & Sandboxing** | §1 (Fault containment), §4 (Agent/Skill/FS/Cred isolation), §14 (Subprocess/Docker), §26 (Permissions/Security) | `packages/core/src/orchestration/skill-isolation.ts`, `role-sandbox.ts`, `isolation.ts`, `packages/core/src/permission.ts`, `packages/core/src/policy/` |
| **Context & Compaction** | §7 (Context compiler, compaction, `context_fetch`), §29 (Context/tool-schema overhead) | `packages/core/src/session/prompt-assembler.ts`, `compaction.ts`, `compaction-background.ts`, `compaction-subagents.ts` |
| **Durable Execution & State** | §1 (Transactional events), §16 (Checkpoints, idempotency, recovery, scheduler), §22 (Persistence, ledger) | `packages/core/src/session/execution.ts`, `run-coordinator.ts`, `job/recovery.ts`, `orchestration/ledger.ts`, `packages/effect-drizzle-sqlite` |
| **Verification & Testing** | §17 (Independent verification, evidence), §18 (Re-verification), §31 (System-wide & benchmark tests) | `packages/core/src/orchestration/eval.ts`, `preflight.ts`, `laptop/verify.ts`, `citation.ts` |
| **Skill Management** | §3 (Keel, compatibility, conflict detection), §5 (Capability registry, dynamic loading) | `packages/core/src/orchestration/keel.ts`, `skill-isolation.ts`, `packages/core/src/skill/`, `skill-pool/`, `skill-runtime/` |
| **Memory & Knowledge** | §8 (Short/long/episodic/project memory), §9 (FTS5, RAG, KG, NotebookLM), §10 (Research-to-memory) | `packages/core/src/memory/store.ts`, `session/search.ts`, `session/search-index.ts`, `vectordb/`, `orchestration/index.ts`, `lessons.ts` |

---

## 2. Unified Connected Architecture

```mermaid
flowchart TD
  UI["1. User Interaction Layer<br/>Terminal · Natural Language · Ethereal V5 · Nexus V2"] --> EXEC

  EXEC["2. Executive Intelligence (Front-Door Gate)<br/>Intent Understanding · Ambiguity Check · Complexity Estimation<br/>Adaptive Mode Picker (1 Direct .. 6 Evolutionary) · Contract Compiler"] --> SPINE

  SPINE["3. Authoritative Orchestration Spine<br/>OrchestrationRun · OrchestrationRouter · Dependency Graph · Autopilot"]

  SPINE <--> CAP["4. Capability Intelligence<br/>Keel · SkillIsolation · Capability Registry · Workload Packs"]
  SPINE <--> KNOW["5. Knowledge Intelligence<br/>PromptAssembler · MemoryStore · FTS5/RAG · Knowledge Graph · Shared Blackboard"]

  SPINE --> SCHED["6. Model Router + Agent Manager + Resource Scheduler<br/>Model Profiles · Escalation · Cost/Usage Accounting · Bounded Concurrency"]

  SCHED --> SPEC["7. Isolated Specialist Execution<br/>Engineering · Research · Finance · Documents · Creative · Computer Use<br/>(Private Context · Scoped Tools · Sandbox · Worktree)"]

  SPEC --> RT["8. OpenCode Execution Runtime<br/>Code · Tools · MCP Servers · Laptop/Browser · Docker/Bun/Python"]

  RT --> VER["9. Independent Verification & Failure Recovery<br/>Deterministic Checks · Output Rubrics · Citation Check · Diagnose · Revive/Escalate"]

  VER -->|Verified| OUT["Verified Artifacts & Completed Work"]
  VER -->|Feedback| LEARN["10. Controlled Learning & Evolution<br/>EvolutionScout · Evolve · Playbooks · Capability Compiler"]

  FOUND["Shared Foundation: SQLite + Drizzle · Typed Events · SessionExecution · Security/Permissions · Usage · OTel"]
  SPINE --- FOUND
  SPEC --- FOUND
  VER --- FOUND
```

### How Vague vs. Specific Prompts Flow
1. **Specific & Simple Prompt** (e.g., *"fix typo in `router.ts`"*): Executive Intelligence selects **Mode 1 (`Direct`)** → bypasses multi-agent fanout → single fast loop → deterministic check → done.
2. **Vague Prompt** (e.g., *"fix my finances"* or *"build a pitch deck for X"*): Executive Intelligence expands intent into a structured `OrchestrationContract` (goal, deliverable format, acceptance criteria, workload pack, verification checks), pulls relevant context from `MemoryStore` + `OrchestrationIndex`, asks **at most 1–2 nonblocking questions** only if high-stakes ambiguity remains, and routes to **Mode 2–4 (`Specialized` / `Orchestrated` / `Quality First`)**.

---

## 3. Section-by-Section Status & Implementation Plan (All 31 Sectors)

> The status column is the audit as it stood before the work began. For what is built now, see [what works](../audit/TRUTH_MATRIX.md).

| # | Sector | Status | Existing `opencode` Modules | Remaining Work to Complete |
| :- | :--- | :--- | :--- | :--- |
| **1** | **Core Architecture & System Integration** | **Partial (75%)** | `packages/schema` → `packages/core` / `packages/protocol` → `packages/server` | Consolidate any remaining legacy `session` v1 paths; enforce dependency graph checks in CI. |
| **2** | **Orchestration & Autopilot** | **Partial (65%)** | `orchestration/run.ts`, `router.ts`, `contract.ts`, `fanout.ts`, `layout.ts`, `depth.ts` | Add front-door **Executive Intent & Ambiguity Expander** for vague prompts, `/why` route explanation surface, and runtime conditional/nested workflow edits. |
| **3** | **Keel & Skill Management** | **Partial (70%)** | `orchestration/keel.ts`, `keel-plugin.ts`, `skill-isolation.ts`, `skill/`, `skill-pool/`, `skill-runtime/` | Unify native + Keel skill loaders into one pool; add GitHub/full-folder auto-install, dependency auto-install, and rollback. |
| **4** | **Dynamic Agents & Skill Isolation** | **Partial (75%)** | `skill-isolation.ts`, `isolation.ts`, `role-sandbox.ts`, `workspace.ts`, `worktree/` | Add explicit agent retirement/reuse pooling and unified agent-to-agent communication contracts. |
| **5** | **Capability Registry & Discovery** | **Partial (55%)** | `orchestration/registry.ts`, `packs.ts`, `fit.ts`, `tool/runtime.ts`, `tui/.../safety-switches.tsx` | Build one unified capability registry across tools, MCP, skills, and packs with progressive schema disclosure & fallback ladder. |
| **6** | **Model Management & Intelligence** | **Partial (65%)** | `model-resolver.ts`, `model-retry.ts`, `models-dev/`, `budget/`, `usage-limits.ts`, `tui/.../add-model.tsx` | Add model roles/profiles, adaptive reasoning depth selector, dynamic escalation on failure, and monthly usage persistence. |
| **7** | **Context Engineering** | **Partial (70%)** | `session/prompt-assembler.ts`, `compaction.ts`, `compaction-background.ts`, `compaction-subagents.ts`, `tool-output.ts` | Enforce `< 8,000` token startup budget, universal `context_fetch`, skill/model-switch context rebuilding, and context inspection UI. |
| **8** | **Memory & Persistent Intelligence** | **Partial (60%)** | `memory/store.ts`, `memory/sql.ts`, `orchestration/index.ts`, `lessons.ts` | Add episodic/verified-execution memory scopes, automatic memory relevance selection into `PromptAssembler`, and project-specific forgetting. |
| **9** | **RAG & Knowledge Infrastructure** | **Partial (50%)** | `session/search.ts`, `search-index.ts` (FTS5), `orchestration/laptop/recall.ts`, `vectordb/` (HNSW+WAL) | Build unified document ingestion/chunking/citation pipeline + **Knowledge Graph** (or integrate `Graphiti` via MCP) + NotebookLM-style workspace. *(Vector/embeddings kept gated/deferred per spec.)* |
| **10** | **Research Intelligence** | **Partial (45%)** | `schema/src/find-deep.ts`, `websearch.ts`, `orchestration/citation.ts` | Wire `FindDeep` / `SearXNG` + `Firecrawl` (or equivalent) as deep-research tools with multi-source contradiction detection & research-to-memory sync. |
| **11** | **Universal Professional Workloads** | **Partial (50%)** | `workload-packs.ts`, `orchestration/packs.ts`, `bridge.ts`, `tui/.../pack-picker.tsx` | Author/curate workload packs + verification rubrics for Finance, Accounting, Data Science, Design, CAD, Legal/Medical bridges, etc. |
| **12** | **Universal Artifact Generation** | **Partial (35%)** | `pdf.ts`, `video-generation.ts`, `image/`, `packages/latex/`, `laptop/adapters/` (`office.ts`, `pdf.ts`) | Plug in open-source generators as skills/MCPs: `Typst` (PDF), `ExcelJS` (XLSX), `PptxGenJS` (PPTX), `docx` (DOCX), `Remotion` (Video), `OpenSCAD`/`CadQuery` (CAD). |
| **13** | **Artifact Management & Collaboration** | **Partial (50%)** | `artifact/`, `blob-store/`, `chain/handoff.ts`, `orchestration/data.ts` | Add unified Artifact Registry (checksums, versioning, dependency graph) and SQLite **Shared Blackboard** for cross-agent verified findings. |
| **14** | **Universal Execution Environments** | **Partial (60%)** | `environment/`, `environments.ts`, `shell/`, `persistent-pty/`, `laptop/sandbox.ts`, `laptop/vm.ts` | Add automatic runtime dependency discovery/provisioning (`uv`, `bun`, `mise`), Docker/Podman isolation, and offline degraded-mode checks. |
| **15** | **Applications, MCP & Computer Use** | **Partial (75%)** | `mcp/`, `integration/`, `oauth/`, `credential/`, `orchestration/laptop/` (CDP, AT-SPI, uinput, eis, kwin, android) | Unify application registry + connection wizard, OAuth renewal, and post-action resulting-state verification (`laptop/verify.ts`). |
| **16** | **Durable Execution & Scheduling** | **Partial (80%)** | `session/execution.ts`, `run-coordinator.ts`, `job/recovery.ts`, `orchestration/ledger.ts`, `automation/` | Add explicit compensating-op/undo hooks and unified resource scheduler with bounded concurrency & backpressure. |
| **17** | **Independent Verification & QC** | **Partial (55%)** | `orchestration/eval.ts`, `preflight.ts`, `citation.ts`, `laptop/verify.ts`, `derived-checks.ts` | Add non-code verifiers (spreadsheet formula recalc, PDF/PPTX render check, CAD geometry check, numerical validation) + evidence registry. |
| **18** | **Failure Detection & Recovery** | **Partial (55%)** | `supervisor/revive.ts`, `steward.ts`, `steward-budget.ts`, `model-retry.ts` | Add structured failure classifier, root-cause diagnosis, automatic strategy switching, and circuit breakers. |
| **19** | **Self-Evolution & Capability Generation** | **Partial (45%)** | `orchestration/evolution/` (`evolve.ts`, `scout.ts`, `radar.ts`, `real-trial.ts`, `upgrade.ts`, `drift.ts`), `learn.ts` | Build **Universal Capability Compiler** (auto-generate, sandbox-test, version, and register missing tools/skills) and playbook extraction. |
| **20** | **Advanced Cognitive Intelligence** | **Missing / Early (20%)** | `orchestration/bridge.ts`, `eval.ts` | Implement explicit belief/assumption tracking, uncertainty detection, speculative/branching evaluation, and deterministic math/solver tool hooks. |
| **21** | **Experimental Agent Society** | **Missing / Early (15%)** | `orchestration/fanout.ts`, `tui/.../ultimate.tsx` | Implement agent reputation scoring, competing specialist evaluation, evidence-based consensus, and experimental feature gates. |
| **22** | **Database & Backend Infrastructure** | **Implemented / Partial (80%)** | `packages/effect-drizzle-sqlite`, `database/`, `harness/snapshot.ts`, `event/`, `server/` | Add missing persistence tables (blackboard, artifact registry, companion monthly growth, capability index) + migration & integrity tests. |
| **23** | **Terminal Frontend & UX** | **Partial (75%)** | `packages/tui/src/routes/`, `feature-plugins/system/` (`board.tsx`, `doctor.tsx`, `settings.tsx`, `setup-wizard.tsx`, `stats.tsx`, `perf.tsx`, `versions.tsx`, `view.tsx`, etc.) | Wire remaining workspaces (Knowledge library/Notebook, Context inspector, Evolution lab) and enforce Simple/Normal/Expert views + accessibility. |
| **24** | **Ethereal Companion System** | **Partial (75%)** | `vendor/companion/ethereal-v5`, `tui/src/companion/` (`activity.ts`, `insight.ts`, `snapshot.ts`), `feature-plugins/system/companion.tsx` | Verify all 6 characters, 10 evolution stages, 12 themes, 4,096-token Q&A budget, monthly rebirth, and Hall of Forms persistence. |
| **25** | **Ethereal Nexus Workflow System** | **Partial (70%)** | `vendor/companion/ethereal-nexus`, `tui/src/companion/nexus.ts`, `feature-plugins/system/nexus.tsx`, `graph-physics/` | Complete interactive Living Colony / Neural Universe editing (add/remove tasks, reassign agents, replay, nested worlds) & 8 FPS cap. |
| **26** | **Permissions, Security & Isolation** | **Partial (75%)** | `permission/`, `policy/`, `quarantine.ts`, `env-secret/`, `credential/`, `orchestration/guard.ts`, `pathguard.ts` | Add prompt-injection trust boundaries for external content, emergency stop-all control, and multi-user isolation boundaries. |
| **27** | **Notifications & User Decisions** | **Partial (70%)** | `tui/src/feature-plugins/system/needs-you.tsx`, `notifications.ts`, `attention.ts`, `attention-sounds.*` | Unify all pending approvals (permissions, capabilities, MCP elicitations, installs) into Needs-you with quiet hours & cross-terminal sync. |
| **28** | **Diagnostics & Observability** | **Partial (70%)** | `core/src/doctor.ts`, `log-analyzer/`, `server/src/request-tracing.ts`, `tui/.../doctor.tsx` | Add subsystem one-key repairs, unified execution trace viewer, and optional OpenTelemetry (OTLP) exporter. |
| **29** | **Performance & Resource Optimization** | **Partial (60%)** | `tui/.../perf.tsx`, `shared-cache.ts`, `cache-report.ts` | Fix `/clear` race conditions; benchmark & enforce `< 50ms` input latency, `< 300ms` Home first paint, `< 250ms` event-to-screen, `<= 8 FPS` companion. |
| **30** | **Data Ownership & Offline Operation** | **Partial (55%)** | `harness-backup.ts`, `archive-bundle.ts`, `file-retention.ts` | Add scheduled nightly backup + integrity verification, complete export/import, project forgetting, and offline local-model degraded mode. |
| **31** | **System-Wide Testing & Production** | **Partial (50%)** | `packages/core/test/`, `packages/tui/test/`, `orchestration/fit.ts`, `app/e2e/` | Run full failure-injection, concurrency, skill-conflict, Ethereal/Nexus visual, and live model E2E benchmarks; `bun run check` + build + install verification. |

---

## 4. Recommended Implementation Order (4 Phases)

1. **Phase 1 — Connect the Spine for Vague Prompts (Highest ROI):**
   - Build the **Executive Pre-Flight** (intent + ambiguity + complexity → Adaptive Mode + `OrchestrationContract`).
   - Wire `MemoryStore` + `OrchestrationIndex` + `lessons.ts` into `PromptAssembler`.
   - Add the SQLite **Shared Blackboard** and **Artifact Registry**.
2. **Phase 2 — Leaf Capabilities & Verification:**
   - Plug in open-source Artifact Generators (`Typst`, `ExcelJS`, `PptxGenJS`, `docx`, `Remotion`) and Deep Research (`SearXNG`/`Firecrawl`/`FindDeep`) via MCP/Skills.
   - Add domain-specific verifiers + `supervisor/revive.ts` automatic strategy/model escalation.
3. **Phase 3 — Intelligence, Evolution & Security Hardening:**
   - Complete Knowledge Graph (`Graphiti` or local SQLite graph), Capability Compiler, Cognitive/Metacognition checks, and trust boundaries.
4. **Phase 4 — TUI Polish, Performance Budgets & Production Gate:**
   - Complete Ethereal V5 / Nexus V2 interactions, Needs-you inbox, `/doctor` repairs, performance benchmarks (`<50ms` input, `<300ms` first paint, `<=8 FPS` companion), and full `bun run check` + E2E release verification.
