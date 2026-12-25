# User guide

The detailed pages now live in the [docs home](README.md). This guide keeps the topics that have no page of their own, and points to the
rest. `/harness` opens every harness screen from one menu.

| Topic | Now in |
| --- | --- |
| Every command | [Commands](reference/commands.md) |
| The board, helpers, blackboard, artifacts | [Orchestration](harness/orchestration.md) |
| Checks, the verifier, `/report`, `/goal` | [Verification](harness/verification.md) |
| Long conversations, quotas, memory | [Memory and context](harness/memory-and-context.md) |
| Which model does what, `/auto-model` | [Models and routing](harness/models-and-routing.md) |
| Keel | [Keel](harness/keel.md) |
| Recipes and automations | [Automate a recurring job](tutorials/automate-a-recurring-job.md) |
| `/evolve` | [`/evolve`](harness/evolve.md) |
| Recovery, rollback after an update | [Failures and recovery](harness/failures-and-recovery.md) |
| Safety switches, the sandbox | [Safety](harness/safety.md) |

## Safety extras

**Device rules (`experimental.device_rules`)**: when enabled, physical actions (unlocking locks, opening covers/doors/gates, disarming alarms, turning on cameras/mics/heaters) and irreversible actions (factory reset, wipe, format, erase, delete all, purchase, payment) always prompt for confirmation — even if a saved "always allow" rule exists — across both `openLaptop` and MCP devices such as Home Assistant.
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

## Phone gateways and integrations

OpenCode supports allow-listed phone gateways over **Telegram**, **Signal**, **Slack**, **Discord**, and **WhatsApp**:

- **Chain binding**: each phone thread follows the active session chain automatically across session rollovers (`session.continued`) so replies always land in the newest part.
- **Failure visibility**: if an inbound prompt fails, the gateway replies once on the same channel (`Could not run that: <reason>` with tokens and outside paths redacted) and records the tick as failed without retrying in a loop.
- **Extra channels (`apprise-notify`)**: use the `apprise-notify` skill to send one-way alerts to email, SMS, Matrix, or `ntfy` via `caronc/apprise`.
- **Apps & Home/IoT MCP**: connect self-hosted **Activepieces** for hundreds of SaaS/email integrations, or **Home Assistant** (`/mcp_server/sse`) for lights, locks, Zigbee, and MQTT devices (pair with `experimental.device_rules`).

## Install and update (details)

- `./setup.sh` does everything on Linux: system packages (it asks first), Bun, the program, skills and Keel. `git pull && ./setup.sh` updates. The next lines are its parts.
- `bun scripts/get-skills.ts` downloads the recommended skills into your settings folder; `--list` shows the collections, `--all` takes every one. A skill you have is left as it is.
- `scripts/install-harness.sh --dry-run` prints every step and runs none. Without the flag it builds this checkout, installs it, sets up the supervisor, starts the background service and records the factory version. Then open a new terminal, run `opencode`, and type `/setup` and `/doctor`. Running it again upgrades: the binary is replaced while the service runs, and the service restarts on it. `--keel` also deploys the Keel side. It deletes nothing, and any step can be run again.
- A build picks up the local feature channel only with `OPENCODE_CHANNEL=local`; a build named after its branch keeps every `experimental` flag off.
- After changing the public API, run `bun run generate` in `packages/client`. In `packages/core`, `bun run migration --check` reports a schema change that has no migration.

### Several people or setups on one computer

Each account of the computer has its own settings, conversations, credentials and service, with nothing to set up. For two setups of your own, start OpenCode with
`OPENCODE_PROFILE=<name>`. [profiles.md](profiles.md) says what is kept apart and what is not.

## Speed, memory and disk

- `/perf` shows the live figures against their targets. `bun run script/perf-benchmark.tsx` in `packages/tui` measures the terminal, and `bun scripts/soak-bench.ts <binary> <label>` measures and stress-tests a built server with a scripted model, at no cost.
- An idle project folder is unloaded after 60 minutes (`experimental.location_idle_timeout`). A server that opens many folders in a short time can hold more than 1 GB until then.
- Every database commit is written through to the disk, so the last message survives a power cut. This costs about 1 to 2 ms per commit and is on purpose.
- Limits that hold by themselves: at most 8 language servers at once; 64 MB of saved MCP tool lists; log file about 50 MB, trimmed once an hour; command and tool output 7 days, and tool output 2 GB, except output that something cites.
- Without a limit: conversations and their event history, the record of permission decisions, and file snapshots (a warning is logged above 10 GB). They are your data, so nothing removes them on its own.
- The database file does not shrink when old entries go; the space is used again. To shrink it, stop OpenCode and run `sqlite3 <file> VACUUM` on `~/.local/share/opencode/opencode-*.db`.
