<p align="center">
  <picture>
    <source srcset="docs/assets/opencode-fork-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="docs/assets/opencode-fork-light.svg" media="(prefers-color-scheme: light)">
    <img src="docs/assets/opencode-fork-light.svg" alt="opencode logo, with a fork growing from the letter d" width="420">
  </picture>
</p>

<h3 align="center">Opencode fork</h3>
<p align="center">The OpenCode coding agent, with a harness that checks its work before calling it done.</p>

<p align="center">
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
  <a href="https://github.com/Ishtiyaq-sys/opencode-fork/actions/workflows/harness.yml"><img alt="CI" src="https://github.com/Ishtiyaq-sys/opencode-fork/actions/workflows/harness.yml/badge.svg"></a>
  <img alt="Platform: Linux" src="https://img.shields.io/badge/platform-Linux-informational">
</p>

<p align="center">
  <a href="#quick-start">Install</a> · <a href="#usage">Usage</a> · <a href="docs/README.md">Docs</a> · <a href="#contributing">Contributing</a>
</p>

<!-- Demo placeholder: add docs/assets/demo.gif (a short terminal recording of one task) and show it here. -->

<p align="center"><img src="docs/assets/home-screen.png" alt="The Opencode fork start screen: the logo, the prompt, and the free OpenCode model selected" width="860"></p>

> [!CAUTION]
> **Premium accounts through OmniRoute can get banned.** `/omniroute` can route paid subscriptions (Claude, ChatGPT, Gemini,
> Copilot, Cursor and others) into this tool. Many providers forbid that and may suspend the account. Do not connect an account
> you cannot afford to lose; use an API key or a free plan instead.

> [!NOTE]
> **Agents run shell commands on Linux only.** The sandbox needs bubblewrap. On macOS and Windows you can chat and edit files,
> but agents run no commands.

## What it is

[OpenCode](https://github.com/anomalyco/opencode) is an open source AI coding agent for the terminal. Like most agents, it can
say "done, all tests pass" when nothing was run. This fork adds a layer around it: the harness plans the work, hands separate
parts to helper agents, runs every command in a sandbox, and only accepts a result once its own run of the project's checks
passes. Risky changes also go to an independent verifier agent. It is for developers who want an agent they can leave alone
for a while and still trust what it reports.

## Features

**Models and providers**
- Starts on a free OpenCode model, so it works before you connect anything.
- Any provider by key or sign-in: `/connect`, or `/setup` for a guided start. OpenCode Go included.
- Ollama and other local servers: found by themselves, or added with `/add-model`.
- Existing subscriptions and free accounts through a local [OmniRoute](docs/omniroute.md) gateway: `/omniroute` (see the caution above).
- A model per kind of work: `/task-models`. Nothing switches models by itself unless you turn on `/auto-model`.

**Reliability**
- Work counts as done only when the harness's own run of the checks passes; risky work also gets an independent verifier.
- Unbacked claims: sentences that claim a result no check in the run backs are flagged. `/report`
- Failures are classified (quota, crash, failing check…) and retried or recovered; runs survive a crash. `/recovery`
- Keep working until a goal is true: `/goal <what must be true>`

**Safety**
- Every agent command runs in a bubblewrap sandbox that cannot read the harness's own files or your stored keys.
- Injection firewall: web and MCP results are treated as untrusted text (opt-in). `/safety`
- Emergency stop for everything: `/stop-all`. Backups and restore: `/backup`, `/restore`

**Tools and integrations**
- Skills are picked for the task by themselves, and missing ones are found in public registries. `/skills`, `/find`
- MCP servers: `/mcps`. Apps and accounts: `/apps`, `/connections`. GitHub issues, pull requests and CI: `/github`
- Private web search through your own SearXNG server, set up by `./setup.sh`.

**Workflow**
- Saved recipes: `/recipe`. Work that starts by itself: `/automations`
- Several agents at once, with a board to watch and steer them: `/board`, `/steer`, `/floor`
- Shared blackboard for one run's agents: `/blackboard`. Files the work produced, with versions: `/artifacts`
- Session views (stats, graph, heatmap, timeline, monitor): `/companion`. Usage across sessions: `/stats`

**Companion bot**: a small animated bot that shows what the session is doing. `/bot` turns it on or off.

**Terminal UI**: tabs, a command palette (`ctrl+p`), themes (`/themes`), views from simple to expert (`/view`), voice prompts (`/voice`).

## Quick start

On a fresh Linux machine with `git` and a user that can use `sudo`:

```bash
git clone https://github.com/Ishtiyaq-sys/opencode-fork.git
cd opencode-fork
./setup.sh --everything
```

`./setup.sh` installs missing system packages, Bun, the program (built from this source into `~/.opencode`), its background
service, skill collections, Keel and a private search server. **`--everything` turns on `--yes`: it runs the `sudo` package
command without asking first** (sudo may still ask for your password) and also gets every skill collection and the programs
single features use (about 2 GB more). Plain `./setup.sh` asks before each step that installs something.

Then open a **new terminal** and check it:

```bash
opencode --version
cd ~/your-project && opencode
```

`opencode --version` prints a version that ends in this checkout's commit, such as `local+4441078a1b`. In the program, type
`/doctor`; it lists what works and what is missing. Then give it a task, for example `explain what this project does`.

`./setup.sh --dry-run` shows every step without changing anything. Get the source with `git clone`, not a ZIP file: setup
refuses a folder without git history, because updates and rollback need it.

## Requirements

| System | Status |
| --- | --- |
| Arch (pacman) | Used daily |
| Ubuntu 24.04 (apt) | Every push installs a fresh clone into an empty home in CI and runs the tests there |
| Fedora (dnf), openSUSE (zypper), Debian | Setup knows their package managers; not tested in CI |
| Linux arm64, WSL | Not tested |
| macOS, Windows | Agents run no shell commands: the sandbox needs bubblewrap |

| Tool | Why | Who installs it |
| --- | --- | --- |
| git | Getting and updating the source | You |
| Bun 1.4.4 | Builds and runs the program | `./setup.sh` |
| bubblewrap, ripgrep | Sandbox and search | `./setup.sh` (system packages) |
| Python 3.11+ with PyYAML | Keel, the skill registry and checks | `./setup.sh` (system packages); Keel is skipped without it |
| podman or docker | The SearXNG search server | `./setup.sh` (podman); skip with `--no-search` |
| Ollama | Local models | Optional, you |

About 6 GB of free disk while it builds. Memory needs were not measured.

## Installation details

**Manual install.** Every step `setup.sh` runs can be run by hand; the commands for each distribution are in
[docs/installation.md](docs/installation.md).

**What goes where.**

| Path | What |
| --- | --- |
| `~/.opencode/bin/opencode` | The program |
| `~/.opencode-harness` | Harness data: versions to roll back to, backups, flags. Set `OPENCODE_HARNESS_HOME` to move it |
| `~/.config/opencode` | Your settings |
| `~/.local/share/opencode` | Sessions and the database |
| `~/.local/share/keel` | Keel's skill vault and evidence |
| `~/.bun` | Bun, if it was missing |

**Install script.** `./install` runs `./setup.sh` from a checkout. On its own,
`curl -fsSL https://raw.githubusercontent.com/Ishtiyaq-sys/opencode-fork/main/install | bash` clones the source into
`~/opencode-fork` first (`--dir` picks another folder). It never installs upstream OpenCode.

**Update.** `./update.sh` gets the newest version and installs it; your settings and conversations stay. `./update.sh --check`
only looks. Do not use `opencode upgrade`: on this fork it refuses and points to `./update.sh`, so upstream OpenCode cannot
overwrite it.

**Uninstall.** `opencode uninstall` removes the program and keeps your sessions and settings. To remove everything, also delete
the folders in the table above and stop the search server with `scripts/searxng.sh --remove`.

## Usage

The full documentation starts at [docs/README.md](docs/README.md): [getting started](docs/getting-started.md),
[tutorials](docs/README.md#tutorials), [how the harness works](docs/harness/overview.md) and the [reference](docs/README.md#reference).

### First session

1. Run `opencode` in a project folder. The prompt shows the agent and model, for example `Build · Big Pickle OpenCode`.
2. Type a task in plain words and press Enter.
3. Watch the tool calls and edits as they happen. `escape` interrupts.
4. When it says done, `/report` shows which checks ran and whether any claim is not backed by one.

### Connecting models

- **Free OpenCode models**: nothing to do.
- **A provider key**: `/connect`. Or set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` and
  similar before starting ([`.env.example`](.env.example) shows how).
- **Ollama**: run it on `http://127.0.0.1:11434`; its models appear by themselves.
- **Other local or OpenAI-compatible servers**: `/add-model`.
- **Subscriptions and free accounts**: `/omniroute` sets up the gateway and signs in; the gateway's key is made and stored for you.

Then `/models` picks the model and `/default-model` sets the default.

### Agents and modes

`shift+tab` switches between **Build** (edits and runs commands) and **Plan** (read-only: explores and plans). The harness also
decides per prompt whether one agent is enough or the work needs helpers and a verifier; `/exec-mode` sets that and `/why`
explains the choice. `/mode` switches between asking before each permission and accepting them.

### Key commands

| Keys or command | Does |
| --- | --- |
| `ctrl+p` | Command palette: every command and screen |
| `shift+tab` | Next agent |
| `escape` | Interrupt |
| `ctrl+x m`, `ctrl+x a` | Models, agents (`ctrl+x` is the leader key) |
| `ctrl+x n`, `ctrl+x l` | New session, list sessions |
| `/harness` | Every harness screen in one menu |
| `/doctor` | Health check |
| `/models`, `/connect`, `/setup` | Pick a model, connect a provider, guided setup |
| `/goal <condition>` | Keep working until the condition is true |
| `/report`, `/recovery`, `/board` | What the last turn proved, failed work, running agents |
| `/skills`, `/mcps`, `/apps`, `/github` | Skills, MCP servers, apps, GitHub |
| `/recipe`, `/automations` | Saved recipes, scheduled work |
| `/backup`, `/restore`, `/stop-all` | Backups, restore, emergency stop |
| `/keys`, `/help` | Key map, help |

All 113 commands are in [docs/reference/commands.md](docs/reference/commands.md), and every key in
[docs/reference/keybindings.md](docs/reference/keybindings.md).

### Skills

You do not pick skills. A plain coding request gets none; a request that needs special work (tests, a document, research) gets
the matching skill, and each helper agent gets one. To add your own, put a `SKILL.md` in `.opencode/skills/<name>/` in your
project, or run `/skill <GitHub address or folder>`.

### MCP servers and apps

`/mcps` turns MCP servers on and off (`opencode mcp` does it from the shell). `/apps` and `/connections` show connected apps and
accounts. `/github` uses your own `gh` login. `/worktrees` keeps separate work in separate git worktrees.

### Verification

A change counts as done only after the harness's own run of the project's checks passes. If the final answer claims a result
that no check in that run backs, the sentence is flagged as *not backed by a run*; `/report` shows it. Runs, verdicts and
recovery records are stored in OpenCode's database and shown by `/board`, `/recovery` and `/replay`.

### Views and companion

`/companion` opens the companion page with tabs for Stats, Graph, Heatmap, Timeline and Monitor, and buttons for Blackboard,
Artifacts and Dep Graph. `/bot` turns the companion bot on or off.

### Example workflows

- **Fix a failing test**: `the checkout total test fails, find the cause and fix it`. The answer is accepted only after the
  harness's own test run passes.
- **Add a feature**: switch to Plan (`shift+tab`), ask for a plan, read it, switch back to Build and say `do it`. Watch helpers on `/board`.
- **Research**: `compare three Rust HTTP clients for streaming uploads, with sources`. It searches through your own SearXNG
  server and answers with links; `/research` lists the sources.

## Configuration

Settings live in `~/.config/opencode/opencode.json`; `/config-raw` opens them and `/reload` applies a change.

```jsonc
{
  "model": "anthropic/claude-sonnet-5-6",                                           // default model for new sessions
  "permissions": [{ "action": "shell", "resource": "git push*", "effect": "ask" }],  // ask before git push
  "experimental": { "injection_firewall": true }                                    // an opt-in flag
}
```

Opt-in flags stay off until you name them in `experimental` or turn them on with `/safety`: among them the injection firewall,
per-role shell sandboxes, budget caps and Laptop Mode. The full list, the environment variables and every path are in
[docs/configuration.md](docs/configuration.md).

## Architecture

```
you ──▶ TUI / CLI ──▶ background service (OpenCode core)
                         │
                         ├─ executive: picks one agent, helpers, or helpers + verifier
                         ├─ agents ── tools ──▶ bubblewrap sandbox ──▶ your project
                         ├─ checks + independent verifier ──▶ accept, or
                         └─ classify the failure ──▶ retry, fall back, or recover
```

The TUI and CLI talk to one background service. For each prompt, the executive decides how to run the work. Agents use tools
inside the sandbox. Before a result is accepted, the harness runs the checks itself and, for risky work, asks a verifier that does
not see the first agent's claims. A failure is classified and then retried, sent to another model, or recovered from the run's
saved state. Diagrams: [the whole harness](docs/assets/final-harness-architecture.svg) ·
[evolution loop](docs/assets/autonomous-evolution-loop.png) · [durable execution](docs/assets/durable-execution-fsm.png) ·
[Keel skill isolation](docs/assets/keel-architecture.svg). The written explanation is [docs/harness/overview.md](docs/harness/overview.md).

## Project status

**Seen working in the built program**: orchestration with helper agents and the verifier, failure kinds and recovery, crash
survival, context compaction, memory, backups and restore, export and import, Stop-All, offline mode.

**Experimental** (tested, or only partly seen working; see the [truth matrix](docs/audit/TRUTH_MATRIX.md)):
- Laptop Mode (`/ultimate`), off by default
- OmniRoute fallback on used-up quotas and failed calls, and cost caps
- Automations, and saved workflow templates in `/nexus`
- Some companion states, which no real event triggers yet
- `/evolve` approval flow, profiles with two services at once, the native Rust client

**Tests**: CI runs more than 20,000 automated tests on every push, across 19 TypeScript packages, Keel's Python suite and the
Rust TUI, plus a clean install on Ubuntu 24.04.

**Next**: a demo recording, macOS support without bubblewrap, and making the experimental items above runtime-verified.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Agents run no commands on Ubuntu 24.04+ | Setup prints the command that allows bubblewrap its sandbox: `echo 'kernel.apparmor_restrict_unprivileged_userns=0' \| sudo tee /etc/sysctl.d/60-bubblewrap.conf && sudo sysctl --system` |
| `bwrap: command not found` | Install `bubblewrap` with your package manager, or run `./setup.sh` again |
| Search finds nothing | `scripts/searxng.sh` sets the server up again; `/doctor` shows whether it answers |
| `opencode: command not found` | Open a new terminal, or run `~/.opencode/bin/opencode` |
| A model does not answer, or says unauthorized | `/doctor`, then `/connect` to enter the key again |
| `opencode upgrade` refuses | Expected: update with `./update.sh` in your checkout |
| `bun install` fails on `ghostty-web` behind a firewall | See below |

`ghostty-web` comes from a commit on GitHub (`codeload.github.com`). Where only `git` over HTTPS is allowed, fetch the same commit:

```bash
git clone https://github.com/anomalyco/ghostty-web ~/ghostty-web
git -C ~/ghostty-web checkout e91e38a9ceb13c566ddfa15185a9393849f712a9
# then add  "overrides": { "ghostty-web": "file:/home/<you>/ghostty-web" }  to package.json and run bun install
```

Causes and fixes in detail: [docs/troubleshooting.md](docs/troubleshooting.md). More answers: [docs/faq.md](docs/faq.md).

## FAQ

- **Is it free?** Yes, MIT, and it starts on a free model.
- **Does it replace OpenCode?** It installs as the same `opencode` command; use one or the other on an account.
- **Which models work best?** Any model that calls tools; bigger ones plan and recover better.
- **Does it send my code anywhere?** Only to the model provider you pick. Search runs on your own computer.
- **Can I use my subscription?** Through `/omniroute`, at the risk of a ban; see the caution at the top.
- **Mac and Windows?** It runs, but agents run no shell commands there.

Longer answers are in [docs/faq.md](docs/faq.md).

## For developers

**Stack**: TypeScript on Bun (core, server, TUI on OpenTUI and Solid, web app), Effect for services, SQLite. Rust for a native
TUI client and the desktop app. Python for Keel, the skill registry and checks.

| Folder | What |
| --- | --- |
| `packages/core` | The agent, tools, providers, orchestration, verification, recovery, sandbox |
| `packages/server` | The background service's HTTP API |
| `packages/tui` | The terminal UI |
| `packages/cli` | The `opencode` command |
| `packages/app`, `packages/ui` | Web app and shared UI |
| `packages/ai` | Model provider clients |
| `packages/sdk`, `packages/client` | SDK and generated client |
| `packages/cli-rs` | Native Rust TUI client (experimental) |
| `MasterSkill/keel` | Keel: skill registry, vault and objective checks (Python) |
| `vendor/companion` | The companion animation engine |
| `agents` | Occupation data that roles are built from (O*NET) |
| `docs` | Guides, architecture and the audit |
| `scripts` | Setup helpers, search server, checks |

**Build and test**:

```bash
bun install
bun dev .                          # run from source
cd packages/core && bun run test   # one package's tests; every package has its own
bun run typecheck:tsc && bun run lint
```

**CI** ([harness.yml](.github/workflows/harness.yml)): lint and type-check, the tests of 19 packages, Keel's Python tests, the
Rust TUI, a secrets and licence check, and a clean install.

**Worth reading**: [the truth matrix](docs/audit/TRUTH_MATRIX.md) (every feature with its evidence),
[architecture as built](docs/audit/ARCHITECTURE.md), [how the harness works](docs/harness/overview.md), [security model](SECURITY.md).
Planning and audit notes are in [docs/internal](docs/internal/README.md).

## Documentation

| Start | Learn | Look up |
| --- | --- | --- |
| [Docs home](docs/README.md) | [How the harness works](docs/harness/overview.md) | [Commands](docs/reference/commands.md) |
| [Getting started](docs/getting-started.md) | [Verification](docs/harness/verification.md) | [Key bindings](docs/reference/keybindings.md) |
| [Installation](docs/installation.md) | [Failures and recovery](docs/harness/failures-and-recovery.md) | [Settings](docs/reference/configuration.md) |
| [Tutorials](docs/README.md#tutorials) | [Safety](docs/harness/safety.md) | [Feature flags](docs/reference/feature-flags.md) |
| [Troubleshooting](docs/troubleshooting.md) | [Models and routing](docs/harness/models-and-routing.md) | [Command line](docs/reference/cli.md) |
| [FAQ](docs/faq.md) | [Glossary](docs/glossary.md) | [Truth matrix](docs/audit/TRUTH_MATRIX.md) |

## Contributing

Bug reports and fixes are welcome. Open an issue first for a new feature, so nobody builds something that does not fit. Keep
changes small, follow the style of the code around them, and run the package's tests before opening a pull request. A change that
has nothing to do with the harness helps more people [upstream](https://github.com/anomalyco/opencode). Details:
[CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report vulnerabilities privately with **Report a vulnerability** in the repository's Security tab; do not open a public issue.
What the sandbox stops and what it does not is in [SECURITY.md](SECURITY.md).

## Credits and licence

This is a fork of [OpenCode](https://github.com/anomalyco/opencode) by the OpenCode team; almost everything that is not the
harness is theirs. [OmniRoute](https://github.com/cheaper-inference/OmniRoute) is MIT. The skill collections setup downloads
keep their own licences, listed in [`scripts/skills.json`](scripts/skills.json) and Keel's [NOTICE](MasterSkill/keel/NOTICE.md).
`agents/` is made from [O*NET](https://www.onetcenter.org/database.html) data under CC BY 4.0 (see [agents/README.md](agents/README.md)).
The companion's origin is recorded in [vendor/companion/NOTICE.md](vendor/companion/NOTICE.md).

MIT, as OpenCode: see [LICENSE](LICENSE), which keeps OpenCode's copyright notice.
