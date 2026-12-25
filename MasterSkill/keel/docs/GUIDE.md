# Keel user guide

## What you get
A Claude Code plugin that (1) injects a small kernel (precedence rules, honesty/verification rules, prose rules), (2) keeps a vault of reviewed skills and installs the right one on demand, (3) blocks conflicting or tampered skills, (4) tracks task contracts and refuses to finish silently with unverified criteria, (5) ships validators (video, audio, docs, spreadsheets, web, 3D, prose, research), (6) optional Code Mode, memory, learning and jobs. It does **not** change Claude Code's tools or permissions.

## Install (one command, safe by default)
```
git clone <this folder>; cd keel
./setup.sh --verify          # fetches pinned skill sources, reviews/approves them, registers tools, calibrates, runs every verification, runs doctor (~1 min)
claude --plugin-dir "$PWD/plugin"        # try it for one session; nothing in ~/.claude changes
./install_plugin.sh          # permanent: backs up ~/.claude/settings.json + plugin metadata, adds local marketplace "keel-local", installs keel
```
Options: `--home DIR` `--skills-dir DIR` (isolated setup), `--no-codemode`, `--catalogs` (index extra catalogs as *discovered* only). Needs python ≥3.11 + PyYAML, git, claude. Optional tools (uv, ffmpeg, pandoc, typst, libreoffice, poppler, ImageMagick, chrome, blender, tesseract) only enable the matching capabilities; `setup.sh` lists what is missing. Nothing uses sudo.

## Daily use (you do nothing special)
- Ask normally. Simple requests are answered directly.
- When a request matches an approved specialist (debugging, TDD, planning, design, humanizer…), Keel installs it and Claude can invoke it. Prose requests get a one-line reminder to use the humanizer for the final draft.
- Larger work: Claude opens a contract (`keel task new`), verifies with `keel check …`, and closes it as succeeded/partial/failed/blocked. Stopping early is blocked once if criteria lack evidence.
- Useful commands: `keel find "need"`, `keel use ID`, `keel task show`, `keel check video|audio|doc|xlsx|web|prose|research|json|three-d FILE`, `keel doctor`, `keel stats`.

## Add skills
`keel ingest /path/to/skills` (indexes as *discovered*, never active) → `keel quarantine ID` → `keel review ID` (scan, license) → `keel approve ID --domains ui.visual-system --reason "…"` → optionally `keel promote ID --to tested --evidence FILE`. Only one skill may own a decision domain per session; hand over with `keel switch DOMAIN ID`. Roll back: `keel rollback ID`; remove: `keel retire ID --reason …`.

## Code Mode (opt-in)
Create `$KEEL_HOME/codemode.json` (servers + policy; unclassified tools are denied), run `keel cm-setup` then `keel cm-enable`. Tools: `mcp__keel-cm__search|get_schema|execute`. Writes need `policy.allow_write` or interactive approval. Do not also configure the same backend natively if you want the policy to be the only door. Disable: `keel cm-disable`.

## Memory, learning, automation
- `keel mem add|search|correct|forget` (project-scoped; secrets and injection text refused; preferences belong in Claude's native memory). Closed tasks write episodes/failures automatically.
- Learning: `keel learn propose TASK` → `keel learn eval ID …` → `keel learn promote ID --approver NAME --reason …` (human required; rolls back like any skill).
- Jobs: `keel job add job.json`, `keel job tick`, `keel job approvals`; `keel job units` writes systemd user units (not enabled automatically). Detectors are deterministic; Claude runs only on a changed event within the daily budget; external actions wait for your approval.

## Safety switches
`KEEL_DISABLE=1` (all hooks off) · `KEEL_CARDS=0` (no auto-install hints) · `KEEL_MEMORY=0` · `KEEL_STOP_GATE=0` · `KEEL_ADMIN=1` (allow editing Keel's own files) · `./uninstall.sh [--purge] [--restore-settings]`.

## Limits you should know
Keel's gates guard against model mistakes; they are not a sandbox (use Claude Code's sandbox for that). Your global `bypassPermissions` setting means native prompts never appear: Keel's own denials still apply. Retrieval is keyword based. Tested on Claude Code 2.1.334 (`keel doctor` warns otherwise). See docs/AUDIT.md for the full open-issue list.
