# OpenCode Harness User Guide

This guide covers the harness commands and workflows built into this fork of OpenCode. `/harness` opens every screen from one menu.

## Quick command reference

| Command | What it does |
| --- | --- |
| `/board` | Inspect active and recent orchestration runs, worker progress, and verifier outcomes. |
| `/omniroute` | Sign in to AI accounts in one place and use their models: set up with one key press, see plan limits and usage (also `/providers`, `/accounts`, `/gateway`). |
| `/voice` | Speak a prompt: click `○ mic` in the prompt or type `/voice`, talk, and do it again to stop. The words land in the prompt for you to check. whisper.cpp turns them into text on your computer; nothing is sent away (also `/mic`; Linux and macOS). |
| `/project-plugins` | Approve the plugins that come with a project, or turn the question off and on. |
| `/safety` | Toggle opt-in hardening flags (`mission_state`, `mcp_pin`, `skill_pin`, `admission`) via `Config.Patch`. |
| `/settings` | Search and edit global settings with validation and a diff preview before patching config. |
| `/blocks` | Answer waiting approval blocks (Allow, Deny, or Cancel) and wake the blocked session. |
| `/recipe` | Save a finished session as a reusable parameterized markdown command, list saved recipes, or run one. |
| `/automations` | Work that starts by itself: say what to do and how often, run one now, turn it off, read its last result. |
| `/mcp` | Inspect connected MCP servers, sign in with OAuth, or troubleshoot failed connections. |
| `/harness` | Every harness screen in one menu. |
| `/evolve <what to change>` | Have OpenCode change itself, in an isolated copy, with your approval (section 7). |
| `/why`, `/exec-mode` | See why a prompt was handled the way it was; pin Direct, Specialized, Orchestrated, Quality First or Auto. |
| `/needs`, `/recovery`, `/doctor` | What waits for you, what stopped, and whether everything is healthy. |
| `/artifacts`, `/changes` | Files the agents produced; `x` takes one off the list or deletes the file; review and undo edits. |
| `/task-models`, `/default-model`, `/auto-model` | Which model does what, and whether models may switch by themselves. |
| `/backup`, `/system` | Back up and restore; every data and security page. |
| `/how <question>` | Search this guide using your current config state and jump directly to the matching command. |

## 1. Orchestration board (`/board`)

Open `/board` from any session or the command palette to see every orchestration run in the current workspace:

- Each run shows its status (`running`, `passed`, `failed`, `escalated`, `waiting`), worker nodes, and verifier result.
- Waiting blocks highlight which session needs your decision; press `/blocks` to resolve them.
- Enable **Disable animations** in Settings if you want static indicators and plain-sentence accessible status updates with zero motion.

## 2. Safety switches (`/safety`), permissions, and device rules

Hardening controls stay opt-in so nothing surprises you in release builds:

- **`/safety`** flips `experimental.mission_state`, `experimental.mcp_pin`, `experimental.skill_pin`, and `experimental.admission` cleanly through `Config.Patch`.
- **`/settings`** adds search across settings, configured MCP servers, and active permission rules, showing a `- / +` diff preview before applying any patch.
- **Device rules (`experimental.device_rules`)**: when enabled, physical actions (unlocking locks, opening covers/doors/gates, disarming alarms, turning on cameras/mics/heaters) and irreversible actions (factory reset, wipe, format, erase, delete all, purchase, payment) always prompt for confirmation — even if a saved "always allow" rule exists — across both `openLaptop` and MCP devices such as Home Assistant.
- When nobody is present (unattended automations or background runs), an `ask` decision automatically resolves as `deny`.

### Clicking and typing on your own desktop

Laptop Mode opens, finds and reads things on your desktop, and clicks and types only in a hidden one. To let it use your own mouse and keyboard (KDE Plasma 6), set
`"experimental": { "laptop": { "desktop_input": true } }`. Each action names one window, asks you first, and is sent only when it lands there. Terminals, OpenCode itself,
code editors, password dialogs and desktop-wide shortcuts stay refused, and nothing runs while you are away. The program it types into is not sandboxed.

### Longer work on the computer

The laptop agent can run a command in the background and is told when it ends, keep a copy of a folder and undo its changes (you see what is lost first), and keep notes.
When a site needs a password, it can show a small window where you type it. The agent gets a one-time handle for that one site, never the password.

Optional, under `experimental.laptop`: `corner_stop` stops the agent when you push the pointer into the top-left corner (X11), and `models.grounder_endpoint` names a local vision
model that finds things on a screenshot; the screenshot is sent there.

### Web search on your own server

A SearXNG server needs no key and has no quota of its own; the search engines behind it can still refuse for a while. `setup.sh` offers to set one up, and `scripts/searxng.sh` does only that. For a server you already have, its `json` format must be on. Then:

```
opencode service set env SEARXNG_URL http://127.0.0.1:8888
```

and `"websearch": { "provider": "searxng" }` in the config. Restart the service once.

### What it remembers

Say "remember this for this project" or "for all my projects". The notes are plain files in `~/.local/share/opencode/files/memory`; you can read, change or delete them.
They are shown to the model at the start of each session, and its work is checked against them.

### How well it works for you

`bun scripts/measure.ts 14` reads the last 14 days of your own sessions: how turns ended, repeated and failed calls, tokens for each step, what the verifier passed. It changes nothing.

### Plugins that come with a project

A plugin runs with your rights, and a project can bring its own in `.opencode/plugins` or in its `opencode.json`. OpenCode asks before it loads one:

- **Asking is on by default.** The rest of OpenCode works while a plugin waits. `/project-plugins` shows what waits and has the switch, which holds for every project.
- **An approval is for the plugin as it is now:** its files, the project files it imports, and its options. When one changes, the new version waits and the approved one
  keeps running until you restart.
- **A project or a task cannot answer for you.** The switch and the approvals are in `~/.opencode-harness/project-plugins.json`, which the harness firewall protects.
- **Automation:** where nobody can answer, such as CI, set `OPENCODE_PROJECT_PLUGINS=allow`.
- **Your own plugins**, in your global config, load as before.
- **Limits:** changes inside `node_modules` are not noticed. Only the terminal can approve; the web and desktop apps list the plugin as waiting. Other commands in a
  project's config, such as local MCP servers, are not part of this question.

## 3. Running structured tasks (`orchestration_run`)

Use `orchestration_run` for multi-file or verified changes that benefit from contracts and isolated verification:

1. **Contract & write scope**: declare the files or directories a worker may change and the objective checks that prove completion.
2. **Isolation & verification**: workers execute within their declared scope and hand off to a verifier that checks tests, types, and acceptance criteria before marking the run `passed`.
   A request with separate parts ("a feature, a page and a README") becomes one run per part, at the same time in one folder; no worker can change another's files.
3. **Recovery**: failed or interrupted runs preserve checkpoints so you can inspect diffs or roll back without losing unrelated edits.
   After a crash or restart, "continue" or "it stopped, carry on" goes on with your request in the same mode and starts only what is missing.

### Subagents: stop and continue

- **Agents can talk to each other.** A subagent or worker can send its parent, or an agent beside it, a question or a warning while both work. It is
  told to do so only when the work cannot go on correctly without it; repeats, long exchanges and messages to finished agents are refused. A
  message shows in the receiver's chat as "Message from ...", and a verifier neither sends nor receives any.
- **What they say is checked.** Every message and every helper's report is marked passed, failed or unverified from the commands that really ran, not from the agent's words. A
  message that claims a pass without one is refused. A helper that waits for an answer is shown as waiting, not finished.
- **Finished agents sleep, they do not die.** Each keeps its conversation. The main agent goes on with one instead of starting a new one, and a
  subagent can wake a finished one with a question.
- **A goal is proven, not claimed.** `/goal` ends only when a second agent, which did not do the work, found the proof itself. What it finds wrong is
  repaired and checked again.
- **Ordinary work is checked too.** After a request in the main chat that changed or made files, in the project or outside it, the same strict verifier runs by itself and what it finds is repaired,
  up to five times. It costs one more agent for each such request; `experimental.auto_verify: false` turns it off. Questions and small talk are never checked.
- **Artifacts are documents.** `/artifacts` lists files by folder; a click opens one, laid out by its kind. Links work, `o` opens the file in its own program and
  `b` shows the list in the browser. A file is `Checked` once a verifier proved the work that made it.
- **The agent uses your commands.** When a task needs one of your slash commands, the agent starts it (`run_command`). It cannot start those that are yours to
  decide, such as `/evolve`, `/admit` or `/safety`.
- **Lessons travel.** What two projects have proven is used in all of them, without paths or names. In `/learning`, press `o` to teach something for every
  project. Decisions stay in their project.
- **Missing skills are fetched.** When no installed skill matches a request, the harness looks in the public registries, and the agent installs the
  best match and uses it at once. You are asked first, unless your config allows everything. `/find` does the same by hand: choose a result, ask a
  question about it, or download it. `opencode find-remove` takes it away again.
- **Stopping keeps the work.** A subagent you stop on `/board` or `/floor` shows as `stopped`. Its conversation and files stay, also after a restart.
- **To continue it**, ask for it ("carry on with the tea file") or press `s` on `/floor` and type. The same agent goes on from where it was.
- **Skills.** There is no fixed number of agents or skills. Separate parts of the work get an agent each, which starts with the one skill for its part. Any agent, the main
  one too, can load another skill later when the work needs it. `/why` shows the choice. A skill you denied stays denied for every helper. At one time up to 16
  subagents (`experimental.subagent_breadth`) and 8 workers of a run work in parallel; that protects your machine and your quota.

- **Helpers in one folder** cannot delete or revert each other's files from a shell. A helper that has to change another's file does it with the edit tool.
- **A limit on a program.** `"experimental": { "command_limits": { "aidetect": 3 } }` lets agents run it three times for one piece of work; then they go on with what they have.
- **How a request is read.** Fixed English wordings come first. When they recognise nothing, a small model of the same provider reads the request, in any language, before
  the mode and skills are chosen (flag `request_reader`; at most eight seconds a model). When one does not answer, the next is asked, last the chat's own. A helper's brief is read the same way.
- **No skill for ordinary coding.** A plain request to build, change or fix code gets none; one that asks for tests, for a cause, or for special work does. Separate things to make go to
  separate agents, each with its own skill.

### Long conversations and used-up quotas

- **Compaction** starts in the background at 60% of what the model can take, and the work goes on meanwhile. The full history stays. Change it with
  `"compaction": { "threshold": "75%" }`; `"99%"` waits for a nearly full window.
- **Quota.** The harness stays on the model you chose. When its quota is used up, the chat stops and says so; pick another with `/models`. With `/auto-model on` it
  goes on by itself with the first other model in your config that uses another account, and says so. `experimental.fallback_model` names the first stand-in.

### Which model does what

- `/task-models` shows every choice on one page: the default, a model for each kind of work (planning, coding, debugging, testing, reviewing, verifying, research,
  writing, chat), and whether models may switch by themselves. `/task-models debug haiku` sets one at once, `/task-models debug none` clears it, `/task-models reset` clears all.
- `/default-model` sets the model for everything without a rule. "One model for everything" on the page also clears the rules.
- `/auto-model on` and `off`: moving to another model, a stronger tier or a higher effort after a failure. Off unless you switch it on.
- A model you pick with `/models` inside a chat is kept for that chat, whatever the rules say. The choices are in `experimental.task_models` and `experimental.auto_model`.

## 4. Phone gateways and integrations

OpenCode supports allow-listed phone gateways over **Telegram**, **Signal**, **Slack**, **Discord**, and **WhatsApp**:

- **Chain binding**: each phone thread follows the active session chain automatically across session rollovers (`session.continued`) so replies always land in the newest part.
- **Failure visibility**: if an inbound prompt fails, the gateway replies once on the same channel (`Could not run that: <reason>` with tokens and outside paths redacted) and records the tick as failed without retrying in a loop.
- **Extra channels (`apprise-notify`)**: use the `apprise-notify` skill to send one-way alerts to email, SMS, Matrix, or `ntfy` via `caronc/apprise`.
- **Apps & Home/IoT MCP**: connect self-hosted **Activepieces** for hundreds of SaaS/email integrations, or **Home Assistant** (`/mcp_server/sse`) for lights, locks, Zigbee, and MQTT devices (pair with `experimental.device_rules`).

## 5. Keel integration

The built-in `opencode.keel` plugin connects OpenCode directly to Keel:

- **Tools**: discover and verify work with Keel API tools rather than typing raw CLI commands.
- **Objective checks**: documents, prose, spreadsheets, web output, and tests can be checked objectively before a run finishes.
- **Host rules**: OpenCode sets `KEEL_HOST=opencode` automatically so Keel follows OpenCode's native orchestration contract.

## 6. Reusable recipes (`/recipe`)

Turn any repeatable workflow into a parameterized slash command:

- `/recipe save <name>` writes `.opencode/commands/<name>.md` from your session's user steps.
- **Save the proven work of this session as a workflow**, in the `/recipe` list, keeps the runs a verifier passed, with their write scopes and checks. `/<name> <what it is for now>` does them again.
- `/recipe list` shows every saved markdown command in the project.
- `/recipe run <name> [args...]` expands `$1`, `$2`, ..., or `$ARGUMENTS` and submits the prompt to your active session.

## 7. Change OpenCode with `/evolve`

1. Type `/evolve <what to change>`. Name the package or file if you know it (`In packages/locale, ...`): that path becomes the scope, and only its tests run at each step.
2. Read the contract and type the branch name to authorize it. A script or a model cannot do this for you.
3. The change is made in its own copy: a failing test first, then the fix, checks, a live check and an independent review. You can pause, steer or abort it.
4. Verification runs on the built candidate. Only when it passes can you approve the release.
5. `/evolve rollback` returns to a retained release. It is refused when the newer version has changed the database. Each retained release takes about 4 GB on disk.

If the service restarts, the mission is kept but paused: authorize it again, then start it.

## 8. Install and update

- `./setup.sh` does everything on Linux: system packages (it asks first), Bun, the program, skills and Keel. `git pull && ./setup.sh` updates. The next lines are its parts.
- `bun scripts/get-skills.ts` downloads the recommended skills into your settings folder; `--list` shows the collections, `--all` takes every one. A skill you have is left as it is.
- `scripts/install-harness.sh --dry-run` prints every step and runs none. Without the flag it builds this checkout, installs it, sets up the supervisor, starts the background service and records the factory version. Then open a new terminal, run `opencode`, and type `/setup` and `/doctor`. Running it again upgrades: the binary is replaced while the service runs, and the service restarts on it. `--keel` also deploys the Keel side. It deletes nothing, and any step can be run again.
- A build picks up the local feature channel only with `OPENCODE_CHANNEL=local`; a build named after its branch keeps every `experimental` flag off.
- After changing the public API, run `bun run generate` in `packages/client`. In `packages/core`, `bun run migration --check` reports a schema change that has no migration.

### Several people or setups on one computer

Each account of the computer has its own settings, conversations, credentials and service, with nothing to set up. For two setups of your own, start OpenCode with
`OPENCODE_PROFILE=<name>`. [profiles.md](profiles.md) says what is kept apart and what is not.

## 9. Recovery

| Problem | What to do |
| --- | --- |
| Something looks wrong | `/doctor` checks each subsystem and offers repairs; `/recovery` lists work that stopped and is waiting for you. |
| The server is stuck or was killed | `opencode service restart`. Finished messages are kept. Work that was running is marked as cancelled, and the session can go on. |
| A bad `/evolve` release | Roll it back in `/evolve`. If OpenCode does not start: `bun ~/.opencode-harness/recover.ts list`, then `run <release>`. |
| Harness state is lost or damaged | `bun scripts/harness-backup.ts backup <folder>` and `restore <folder>`. A backup that did not finish is never restored. |

### Going back after an update

Before an update changes the database, OpenCode copies it (about 7 seconds for 2 GB). To return to a recorded version:

```bash
bun scripts/harness-version.ts rollback factory                       # only checks and explains
opencode service stop
bun scripts/harness-version.ts rollback factory --with-database --yes # only when it says that a copy is needed
```

The present database is set aside, never deleted. Conversations since the update are only in that one.

## 10. Speed, memory and disk

- `/perf` shows the live figures against their targets. `bun run script/perf-benchmark.tsx` in `packages/tui` measures the terminal, and `bun scripts/soak-bench.ts <binary> <label>` measures and stress-tests a built server with a scripted model, at no cost.
- An idle project folder is unloaded after 60 minutes (`experimental.location_idle_timeout`). A server that opens many folders in a short time can hold more than 1 GB until then.
- Every database commit is written through to the disk, so the last message survives a power cut. This costs about 1 to 2 ms per commit and is on purpose.
- Limits that hold by themselves: at most 8 language servers at once; 64 MB of saved MCP tool lists; log file about 50 MB, trimmed once an hour; command and tool output 7 days, and tool output 2 GB, except output that something cites.
- Without a limit: conversations and their event history, the record of permission decisions, and file snapshots (a warning is logged above 10 GB). They are your data, so nothing removes them on its own.
- The database file does not shrink when old entries go; the space is used again. To shrink it, stop OpenCode and run `sqlite3 <file> VACUUM` on `~/.local/share/opencode/opencode-*.db`.
