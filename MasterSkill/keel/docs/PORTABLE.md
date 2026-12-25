# Keel portable skill: install, use, verify

One Agent Skills package (`keel/`, `SKILL.md` + `references/` + `scripts/`) carries the master protocol and the runtime. The Claude Code plugin is built from the same sources (`scripts/build_master.py`). State (registry, vault, memory, tools) lives in `~/.local/share/keel` and is shared by every host.

Harness integrators: `keel api` (`keel/1`, JSON in and out, session-scoped) is the stable interface; see `docs/API.md`.

## Who decides what
Keel asks a person, on the terminal, before it does any of these: `keel approve`, `keel learn promote`, `keel job approve`, `keel profile apply --yes`, `keel adapter install|remove|bootstrap --yes`, `keel skill install|uninstall --yes`, and `keel review --override-reason`. In an agent's tool shell there is no terminal, so these commands exit 3 with "needs a human"; the agent should give you the command to run yourself. Hook-capable hosts also refuse the commands outright. This stops accidental and injected one-liners. It is not a security boundary: anything that can run Python can import the library. For your own automation set `KEEL_APPROVE_YES=1` (agents must not).

## Sandboxed hosts (state directory not writable)
`keel host` shows `home_writable: false`. `host`, `find`, `playbook`, `slice` and `check` still work against a read-only registry; commands that record state exit 3 and name the fix. For a workspace-only sandbox use `KEEL_HOME=<workspace>/.keel` (starts with an empty registry).

## Build
```
python3 scripts/build_portable.py            # -> dist/portable/keel, dist/keel-skill-<ver>.zip, dist/keel-<ver>.tar.gz (+ .sha256)
```
`dist/keel-skill-<ver>.zip` is the standalone skill: unzip into any skills directory (`~/.agents/skills/`, `.claude/skills/`, `.opencode/skills/`, ...). With an empty registry it still runs (`keel host`, domain playbooks, checks) and says that retrieval has nothing to offer.

## Install (nothing is changed without `--yes`)
| Goal | Command |
|---|---|
| Preview | `scripts/install.sh` |
| Runtime + `~/.local/bin/keel` | `scripts/install.sh --yes` |
| Also expose to Codex, OpenCode, Cursor, Gemini/Antigravity | `scripts/install.sh --agents --yes` (links `~/.agents/skills/keel`) |
| Per project | copy `dist/portable/keel` to `<project>/.agents/skills/keel` (or `.claude/skills/`) |
| Manual | copy the `keel/` directory yourself; run `keel/scripts/keel host` |
| Registry and vault (needs network, git) | `./setup.sh` (fetches pinned, licence-checked sources and approves them through quarantine → scan → review) |
| Claude Code plugin | `./install_plugin.sh` (backs up `~/.claude` metadata first) |

`install.sh` asks you to type `yes` on the terminal (or set `KEEL_APPROVE_YES=1`). Adapters and job units call `~/.local/share/keel/runtime/current/scripts/keel`, so they follow upgrades and rollbacks; `keel doctor` flags any that do not. `keel skill uninstall --purge --yes` also removes the adapter entries it installed (listed in `~/.local/share/keel/adapters.json`).

Upgrade: run `install.sh --yes` again from the new build; the old version stays in `~/.local/share/keel/runtime/<ver>`. Roll back: `keel skill rollback --yes` (repeat to step further back through the install history). Remove: `keel skill uninstall --link <path> [--purge] --yes` (state in `keel.db`, memory and the vault is kept unless you delete the directory yourself) or `./uninstall.sh [--purge]` for the Claude plugin.

## Host adapters (optional, previewed, reversible)
`keel adapter install gemini|codex|opencode [--target FILE]` shows a dry-run; add `--yes` to write. Existing JSON is merged (only entries containing `host-hook` are replaced), backed up (`*.keel-backup-<ts>`), re-parsed, written atomically. `keel adapter remove NAME --yes` takes only Keel's entries out. `keel adapter bootstrap AGENTS.md --yes` adds a marker-delimited five-line block so hosts without hooks still get the core writing/honesty rules; `unbootstrap` removes it. Cursor and unknown hosts use the skill only.

## Use
Say what you want. For multi-step work or deliverables the agent loads the `keel` skill (explicit invocation: Claude `/keel`, Codex `$keel`, OpenCode `skill` tool, Gemini/Antigravity `activate_skill`). Direct commands: `keel host`, `keel doctor`, `keel find "convert video to gif"`, `keel capabilities`, `keel playbook video`.

## Diagnostics
`keel doctor` reports: host and profile, schema version (read-only mode if the registry is newer), FTS5, vault integrity, duplicate `keel` skill copies across hosts, launcher resolving into a source checkout, runtime version mismatch, hook errors, threshold drift, tool availability. `keel host` lists what is enforced and what is only advisory in the current host.

## What is verified where
See `research/portable/evidence/COMPATIBILITY.md`.

## Live checks you run yourself (the Claude sandbox cannot write other hosts' directories)
Test prompt for every host (after `install.sh --agents --yes`, in a fresh session):
> Use the keel skill. Run `keel host` and tell me the host, profile, live_tested and the limitations. Then run `keel find "turn this video into a gif"` and tell me the band.

Expected: correct host name, profile E1/E2, honest limitations, band `candidates`/`confident` with a recipe or validator, no errors. Claude Code plugin refresh (only if you want the new skill text): `cd keel && ./install_plugin.sh`, restart, `/keel`, same prompt. Code Mode native check: in Claude Code ask "use the REPL tool to read three files at once and sum their line counts".

## Known operational facts
- Claude Code reads skill text when a session starts: after reinstalling or rebuilding the plugin, restart Claude Code (or reload plugins) before expecting the new SKILL.md. A skill invoked in a long-running session can still show the old text.
- With a directory marketplace (`install_plugin.sh`) the running plugin is read from `dist/marketplace`, so `scripts/package.sh` changes it for new hook calls immediately. `keel doctor` reports this.
- Executable capabilities are promoted to `tested`/`operational` only by running them: `python3 scripts/verify_exec.py` (some need Chrome, LibreOffice or network; those stay `approved` where the tool is missing or blocked).
- A command that merely mentions an approval verb in its text (for example an echo of one) is also refused by the hook; the match is deliberately conservative.
