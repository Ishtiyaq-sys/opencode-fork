# Keel

Deterministic capability registry, skill gate, task contracts, validators and a Code Mode MCP server layered on native Claude Code. Design: `../docs/ARCHITECTURE.md`; review: `../docs/REVIEW.md`; evidence: `../docs/EVIDENCE_M3.md`; coverage: `../docs/COVERAGE.md`.

![How Keel is built](../../docs/assets/keel-architecture.svg)

## Layout
```
plugin/                 Claude Code plugin (load with --plugin-dir, or install via a marketplace)
  .claude-plugin/       manifest        hooks/hooks.json     hook wiring (SessionStart, SubagentStart, UserPromptSubmit, PreToolUse, PostToolUse, PreCompact, Stop, SessionEnd)
  skills/keel/          master protocol skill (L2/L3)       agents/verifier.md   fresh-context verifier
  kernel/kernel.md      always-injected kernel (2.5 KB; hard cap 6 KB)
  bin/keel, keel-hook, keel-cm      CLI, hook entry, Code Mode launcher       .mcp.json   registers keel-cm
  lib/keel/             stdlib-only Python (PyYAML only for ingest-time frontmatter parsing)
  codemode/             Code Mode server (runs in its own venv: `keel cm-setup`)
packs/                  curated pack (core.json), executable capability manifests, coverage domain list
scripts/                seed_vault, register_exec, verify_exec, ingest_corpus, vault_triage (metadata normalisation, near-duplicate clusters), coverage_report
e2e/                    real-execution verification, live Claude Code checks
tests/  codemode/tests/ unit/integration suites
dev/                    ISOLATED dev profile (KEEL_HOME, project-local skills dir, claude.sh / vanilla.sh wrappers)
```

## Run the isolated dev profile (does not touch ~/.claude or ~/.local/share/keel)
```
. keel/dev/env.sh                      # KEEL_HOME, KEEL_SKILLS_DIR, PATH
python3 keel/scripts/seed_vault.py     # curated skills: ingest -> quarantine -> review -> approve
python3 keel/scripts/register_exec.py && python3 keel/scripts/verify_exec.py   # executables, with real execution evidence
keel calibrate keel/bench/calibration.json
keel/dev/claude.sh "your prompt" --allowedTools Skill Bash      # Claude Code with the plugin   (vanilla.sh = same without it)
```
Tests: `python3 -m pytest keel/tests` and `keel/codemode/.venv/bin/python -m pytest keel/codemode/tests`.

## Installing into your normal Claude Code (NOT done; needs your decision)
1. `keel cm-setup` (creates `$KEEL_HOME/venv-cm`), 2. `claude plugin marketplace add <path-containing a marketplace.json for plugin/>` then `claude plugin install keel@<marketplace>` (or run `claude --plugin-dir keel/plugin` per session), 3. seed the vault and register executables against the default `KEEL_HOME` (`~/.local/share/keel`). Materialized skills then go to `~/.claude/skills`. Kill switch: `KEEL_DISABLE=1`. Admin edits of Keel's own files: `KEEL_ADMIN=1`.
