# Independent architecture review (2026-12-02)

Stance: the previous architecture (docs/ARCHITECTURE.md v1) was treated as a set of hypotheses. Each claim below was either re-tested against Claude Code 2.1.334, tested against a real third-party component, or traced through a representative task. Evidence IDs: **[X-…]** experiments in `research/experiments/native/RESULTS.md` (K, L, U, S, H, B, D) and the new ones below (MA–ME, MF); **[T-…]** automated tests in `keel/tests`, `keel/codemode/tests`, `keel/e2e/verify.py`; **[R-…]** real Claude Code runs through the isolated dev profile (`keel/dev/claude.sh`, plugin loaded with `--plugin-dir`, project-only settings, user config untouched).

New experiments run for this review:
- **MA** PreToolUse and UserPromptSubmit hooks copy a skill into `.claude/skills`, then the model invokes it in the same turn, no delay
- **MB, MC** the same with a 3 s and 6 s delay
- **MD, ME** UserPromptSubmit only, delay 0.5 / 1.5 / 2.2 / 3 s
- **MF** hook denials while the session runs in `bypassPermissions`

## 1. Confirmed defects in the previous architecture (all resolved before implementation)

| # | Defect | Evidence | Decision / amendment |
|---|---|---|---|
| D1 | **ADR-002 / F2 overgeneralized.** "Skills materialized mid-session are invocable" is only true after a settle delay. Same-turn materialization failed in every PreToolUse attempt, even with a 6 s delay, because the Skill tool validates the name before PreToolUse runs. In UserPromptSubmit, 2.2 s failed and 3.0 s succeeded. | MA–ME | Materialization has three supported paths: (1) SessionStart hot set + `reloadSkills` (documented), (2) UserPromptSubmit auto-install with a 3.5 s settle (verified R-E2), (3) explicit `keel use` which waits the settle. **No PreToolUse materialization.** Settle is configurable (`KEEL_SETTLE_S`) and must be re-measured per Claude Code version. |
| D2 | Hooks assumed to depend on PyYAML, which `python -I` hides (the same bug that corrupted 1,566 descriptions in M1). | M1 incident, T-hooks | Hooks import stdlib only (test `test_hooks_import_no_yaml`); frontmatter parsing happens at ingest time; parse failures are reported, never silently degraded. |
| D3 | Code Mode proxy path **fails against the official filesystem MCP server**. fastmcp 4.2.6 ProxyProvider + mcp 2.3.0 reject its `tools/list` (strict `ListToolsResult` fields). The fixture server passed, so only a real third-party server exposed it. | cm real check | `keel-cm` discovers tools with the plain FastMCP client and wraps them as `ProxyTool`s over one persistent connection per backend. Verified against the official server [T-cm real_servers_check] and live in Claude Code [R-E5]. |
| D4 | Policy trusted nothing in principle but had no stated stance on server-declared annotations. | T-cm | Unclassified tools default to **write** (denied); `readOnlyHint` is ignored unless `trust_annotations` is explicitly enabled (a server lying about read-only is tested and denied). |
| D5 | Validators wrong on real inputs: number extraction kept trailing commas ("2024,"); a text file named `.docx` rendered "successfully" through LibreOffice; web `expect_text` missed HTML-escaped text. | T-exec failures | Fixed, with container-format validation, and regression tests for each. |
| D6 | Installed LibreOffice is a **Flatpak that cannot see /tmp**; validators and the model's own conversions failed. | T-exec, R-E4 transcripts | `lo_convert` stages under `~/.cache/keel-lo`; documented in the master skill so the model stops fighting it. |
| D7 | Retrieval thresholds were absolute BM25 values, which depend on corpus size; coverage was diluted by long prompts so confident matches were rejected (the card did not fire on a realistic prompt). | R-E2 (first run: no card), calibration | Coverage = matched/min(|query|,5); thresholds are **calibrated and stored with the registry size**; `keel doctor` flags drift. Held-out result: precision 0.91, recall 0.83, 24/25 irrelevant prompts correctly ignored (n=37; small, self-authored). |
| D8 | Delivery check at PostToolUse could never work: the transcript record is not yet written. | R-E2 ledger (`delivered_complete: null`) | Verification is deferred: pending rows are resolved at later hooks (next PreToolUse/PostToolUse, PreCompact, Stop, SessionEnd). Verified live: `delivered_complete: true`. Remaining limit: a failure discovered at SessionEnd cannot warn the model. |
| D9 | Documented but unmeasured: whether the user's `bypassPermissions` setting disables Keel's enforcement. | MF | **Hook denials are enforced under bypassPermissions** (Bash and Skill denials observed). Residual risk S8 is therefore smaller than stated: Keel's own gates hold; only *native* permission prompts are absent. |
| D10 | `taste-skill` source is 105 MB; copy-based materialization copies it each time. | `du`, seed log | Recorded as a limitation (asset-by-reference not built). Not a default owner; impeccable and frontend-design (small) are the default visual owners. |

## 2. Challenged assumptions: verdicts

| Assumption | Verdict | Basis |
|---|---|---|
| Plugin hooks can enforce rules independently of the user's permission mode | **Supported** (D9) | MF |
| The model will invoke the master skill for L2 work | **Supported but advisory**: invoked in 4/4 L2 prompts, absent for a small explicit task (appropriate). 4 of the L2 runs were confounded by a stdin leak in my harness (the loop's file fed later prompts to the first run), so treat as a smoke result, not a rate | R-E4 |
| The kernel adds negligible overhead for simple tasks | **Measured**: L0 prompt, same turns (1) and answer; cached input +1,092 tokens (22,004 vs 20,912), cost $0.00023 vs $0.00022. Not tested for quality effects | R-E1 |
| Stop gate does not loop | **Supported** (`stop_hook_active` released, T-hooks); live Stop-gate behavior with the model not yet observed | T-hooks |
| Subagent kernel injection reaches workers | Supported (U); live Keel subagent not run | U |
| `SessionStart` re-fires with `source=compact` | **Unverified** live (documented). The compact path is unit-tested only | T-hooks |
| Supersession notices change behavior | **Unverified**; notice text is printed by `keel switch` and the gate denies the old owner, but whether resident text is deprioritized is untested (T-C5 still open) | — |
| Code Mode cannot bypass authorization | **Supported for Keel's own path**: writes denied in-process and live; but the model can still call write tools *directly* on the same backend if it is also configured natively. Operational rule: do not configure a backend both natively and behind keel-cm if you want the policy to be the only door | T-cm, R-E5 |
| FTS retrieval is sufficient as a router | **Partially**: good with a curated registry (above); degrades with 19k bulk skills (M1 L-corpus). The default find excludes `discovered` entries for exactly this reason | M1, D7 |

## 3. Overlap with native functionality (and what was cut)
- **Native already provides:** lazy skill bodies, hooks, subagent preload, MCP tool search, LSP, scheduling tools, memory. Keel does not reimplement any of them. It *adds* what native lacks: an external vault with provenance and approval, owner/conflict gating, delivery ledger, evidence-gated completion, validators, and a Code Mode policy layer.
- **Possible overlap not yet measured:** task contracts versus native TaskCreate/plan features. Keel keeps contracts because the Stop gate and evidence linkage need an authoritative store, but the benefit over native tasks is **unproven** (to be measured in the comparative study).
- **Deferred or cut for being unjustified now:** memory store, learning pipeline, scheduler, and mandatory-reference tracking are **not implemented** (the database does not carry tables for them). They stay in the plan with their acceptance tests.
- **Simplified:** no daemons; one SQLite file; stdlib-only hooks; Code Mode in a separate pinned venv.

## 4. Task traces through the implemented system

| Task | Path actually executed | Result / gaps |
|---|---|---|
| **Simple** ("17*23") | SessionStart injects kernel; no card; direct answer. **R-E1** | Parity: 1 turn, correct. +1.1k cached tokens |
| **Complex debugging** | Prompt matches `systematic-debugging` (raw 16.7); card installs it (3.5 s); model invokes; gate logs; delivery verified true at session end. **R-E2** | Works. The settle wait adds ~3.5 s latency to the first prompt that needs an uninstalled skill |
| **Website** | Sonnet built a bakery page, ran `keel check web` (3 widths, console, a11y), looked at screenshots, and reported "didn't test form submit". No contract opened. **R-E3** | Honest and verified; contract flow not engaged (advisory). Web validator does not exercise interactions (gap) |
| **Document** | `workflow/document-make-and-render`: markdown→docx and Typst→PDF, rendered to pages, expected text found, junk .docx rejected. **[T-e2e]** | Operational on fixtures. Not run through a live Claude session |
| **Video** | `workflow/video-make-and-verify`: ffmpeg → recipe → validator (decode, duration, audio, black frames, truncated file detection, contact sheet). Real Claude run made a clip and proved audio frequency. **[T-e2e, R-E6]** | Operational on fixtures; the contact sheet is produced but a live run did not view it |
| **Missing capability** | `keel find --discover` → discovered entries → quarantine (byte copy + hash) → review (scan, license) → approve (adapted frontmatter, body byte-identical) → leased install. **[T-registry]** Real-world corpus ingest of 19k skills ran. | The pipeline works; no end-to-end live "model discovers, user approves" session run |
| **Skill conflict** | impeccable then frontend-design: second invocation denied with owner message; model did not switch without instruction. **R-E4b** | Works. Quality of post-switch behavior unmeasured |
| **Automation** | **Not implemented** | Gap by decision (M9); design stands, tests specified |
| **Interrupted workflow** | Contract mirrored to disk; PreCompact checkpoints; SessionStart re-injects open tasks (unit). **Live resume** run: see EVIDENCE_M3 | See that file |
| **Code Mode multi-tool** | Claude → keel-cm → official filesystem server: list, read two files, compute, one program. Write denied. **R-E5** | Operational. Monty sandbox lacks `csv`/`io` (model adapted) |

## 5. Fresh pre-mortem additions (beyond FAILURE_REGISTER v1)
New first/second/higher-order interactions, now registered as N-1…N-12 in docs/FAILURE_REGISTER.md:
- Settle-delay dependence on Claude Code's file watcher (N-1) and its latency cost (N-2).
- Hook-materialized files visible to *other* sessions sharing the same skills dir (N-3).
- Flatpak/sandboxed tools silently unable to see temp dirs (N-4).
- Backend protocol-version skew between FastMCP/mcp SDK and real servers (N-5).
- Server-declared annotations lying (N-6) and the dual-door problem (N-7).
- Thresholds drifting as the registry grows (N-8).
- Late delivery verification (N-9).
- Asset-heavy skills (N-10).
- A "verified" claim based on fixtures mistaken for production reliability (N-11).
- The harness itself leaking stdin into runs, invalidating results (N-12).

## 6. Simpler alternatives considered
- **Native-only + CLAUDE.md**: cannot gate or gather evidence; rejected (R-1 of v1 stands).
- **MCP skill-retrieval server (sorcerai-style)**: skill bodies would arrive through MCP results, losing native compaction re-attach and allowed-tools semantics; rejected.
- **Skip the SQLite registry, use a directory of manifests**: workable for ≤ a few hundred capabilities, but FTS, leases, ledger and owners need transactions; kept.
- **Skip Code Mode, rely on bash scripts**: bash covers local CLIs but not multi-tool MCP orchestration with a policy; kept for MCP only.

## 7. Remaining uncertainties (unchanged or new)
1. Supersession effectiveness (T-C5).
2. `compact` source re-injection live.
3. Whether a real user session with L2 work benefits from contracts versus native tasks (comparative study).
4. Settle-time stability across Claude Code versions.
5. FastMCP CodeMode is experimental; pinned.
6. Retrieval quality on genuinely independent prompts (held-out is self-authored).
7. Asset-heavy skill handling.
8. Automation, memory and learning: designed, untested because unimplemented.

## 8. Decisions and next implementation milestone
Decisions D1–D10 are applied in code and recorded in ARCHITECTURE.md amendments A1–A9. Implementation proceeded in this order: native integration + registry + gate (M2–M4), tasks/validators (M5), Code Mode (M7), capability coverage (M3/M12 subset). **Next milestone: M8 memory/learning and M9 automation, then M11 the comparative study**, each against the existing test plan.
