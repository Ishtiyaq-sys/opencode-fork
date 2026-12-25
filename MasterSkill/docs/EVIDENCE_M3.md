# Implementation evidence (review → master skill, registry, Code Mode, coverage)

All numbers below were produced on this machine (CachyOS, Claude Code 2.1.334, Python 3.14 for Keel, 3.13 venv for Code Mode). Reproduce with the commands in `keel/README.md`. "Real run" = actual `claude -p` session with the plugin loaded via `--plugin-dir` in the isolated dev profile (`keel/dev`, project-only settings; `~/.claude` untouched except session transcripts).

## 1. Automated test totals
| Suite | Result | What it proves |
|---|---|---|
| `keel/tests` (pytest, no network) | **55 passed** (~24 s) | ingest/parse/scan/dedupe, lifecycle gates, byte-preserving quarantine, adaptation, ranking+abstention, leases/GC/idempotent materialize, foreign-skill protection, vault tamper detection, requires cycles/missing, conflicts/owner collision/alias, rollback, near-duplicates, hooks (injection budget, duplicate-delivery guard, compact re-injection, subagent core, cards, owner gate + switch, integrity deny, blocked deny, loop guard, protected paths, stop gate, evidence gate, fail-open, disable/nested, no-PyYAML import, latency), delivery-verification substitutions, recipes (argv-injection, symlink/path escape, timeout/process-group kill, cancel, redaction, large output, idempotent external actions), slice completeness, task DAG, immutable original request, concurrent updates, adopt, validators on real artifacts (video good/bad/truncated/black/silent, audio, xlsx, docx render, web good/bad/console errors, prose preservation, stale, tests-weakened, 3D) |
| `keel/codemode/tests` (pytest, real stdio MCP backend) | **15 passed** (~42 s) | discovery/schema (3 meta tools), paginated dependent calls with real backend log check, parallel reads, large result → evidence file with sha256, in-code filtering, write denied by default, **lying `readOnlyHint` ignored**, reviewed allow-list, call cap, partial-failure envelope with completed calls, timeout, sandbox denies fs/subprocess, `save_evidence`, audit log, independent counters under concurrency |
| `keel/codemode/tests/real_servers_check.py` | pass | official `@modelcontextprotocol/server-filesystem`: read program works, `write_file` denied, no file created |
| `keel/e2e/verify.py` via `scripts/verify_exec.py` | **38 of 38 verifications passed** | 41 registered non-skill capabilities: 15 recipes, 10 validators, 3 CLIs `tested`; 10 workflows and `mcp/filesystem` `operational`; `cli/adb` and `cli/whisper-cli` stay `approved` (no device / no model). Fixtures are generated, good and bad cases both required |
| Live skill delivery (`e2e/live_skill_delivery.py`) | **9 of 9** skills delivered completely in real sessions | transcript contains the approved body (placeholder-tolerant check) |
| Live Code Mode (`e2e/live_codemode.py`) | pass | Claude → keel-cm → official filesystem MCP: right sum (16); write denied; no file |

## 2. Real Claude Code runs (dev profile)
| ID | Scenario | Observation |
|---|---|---|
| E0 | Plugin load | kernel visible to the model (first line quoted); `KEEL_SESSION` exported and `keel` on PATH through `CLAUDE_ENV_FILE`; `keel doctor` runs from Bash |
| E1 | L0 parity ×3 ("17*23") | vanilla vs Keel: same answer, 1 turn each; cached input 20,912 vs 22,004 tokens (+1,092); cost $0.00022 vs $0.00023 |
| E2 | Debugging prompt | card auto-installed `systematic-debugging` (score 16.7), model invoked it in the same turn, gate logged invoke, delivery verified complete |
| E3 | Website (Sonnet) | built page, ran `keel check web` (3 widths, console, a11y), viewed screenshots, honest note about untested form submission; no contract opened (advisory) |
| E4 | Owner conflict | `impeccable` allowed, `frontend-design` denied with the owner/switch message; model did not switch unprompted |
| E4b | L2 prompts ×4 (Sonnet) | `keel:keel` skill invoked first each time and contract opened; **confounded** (stdin leak in my loop fed later prompts to the first run), so treat as a smoke result |
| E5 | Code Mode | one `execute` listed, read and aggregated real files via the official filesystem MCP; write denied; audit log has allowed/denied rows |
| E6 | Clean media task | created video+notes, proved audio frequency ≈ 439 Hz, 4 turns, $0.067, no contract (appropriately small) |
| E7 | Resume | a task created by an earlier session was announced in a new session's context |
| E8 | Stop gate | with an adopted open task and an instruction to stop immediately: gate blocked once, model explained it honestly, second stop released (no loop) |

## 3. Performance (18,600-capability registry)
Hook latency (subprocess, includes Python start ≈ 25 ms): SessionStart p50 41 ms / p95 66 ms; UserPromptSubmit p50 57–65 ms / p95 ≤ 70 ms; PreToolUse Bash 41/44 ms; PreToolUse Skill 57/64 ms; PostToolUse Read 45/49 ms; Stop 41/43 ms. Skill install on a card adds the 3.5 s settle (once per skill per session).
Retrieval (curated 9-skill vault + executables, calibrated): in-sample precision 0.905 / recall 1.0; held-out (n=37, 12 positives) precision 0.909, recall 0.833, 24 of 25 irrelevant prompts ignored. Small, self-authored; not a product benchmark.
Ingest: 19,252 skills discovered in 58 s; 18,550 new registry rows; 504 exact-body duplicates; near-duplicate groups via MinHash/LSH (7 s); 152 unparseable → blocked; 774 from the blocked source repo; 926 blocked in total.

## 4. Corpus ingestion outcomes (registry as of this run)
discovered 17,624 · blocked 926 · tested 37 · operational 11 · approved 2 (adb, whisper-cli). Discovered ≠ usable: they are indexed metadata with hashes and scan findings.
Review gate results on the curated pack: 9 skills approved; `using-superpowers` deliberately excluded; one source (nordeim) blocked wholesale; `taste-skill` approved but asset-heavy (40 MB copy per install).
Dynamic context injection (`!`cmd``) is now a scan finding (Claude Code executes it at render time); impeccable declares `${CLAUDE_SKILL_DIR}` placeholders, handled in delivery verification.

## 5. Not verified (explicit)
`SessionStart` with `source=compact` live; supersession effectiveness; SessionStart hot-set + `reloadSkills` live (code present, unit-tested only); interactive-mode Code Mode elicitation approval (only the `-p` deny path was run); behavior on Claude Code versions other than 2.1.334; the whole system against vanilla on a matched task set (M11); memory, learning, automation (not implemented).
