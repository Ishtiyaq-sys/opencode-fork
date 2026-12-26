<p align="center">
  <picture>
    <source srcset="docs/assets/opencode-fork-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="docs/assets/opencode-fork-light.svg" media="(prefers-color-scheme: light)">
    <img src="docs/assets/opencode-fork-light.svg" alt="Opencode fork logo: the word opencode with a fork growing from the letter d" width="420">
  </picture>
</p>

<h3 align="center">Opencode fork</h3>
<p align="center"><b>A coding agent that doesn't get to say "done" until a second agent checks the work.</b></p>

<p align="center">
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
  <a href="https://github.com/Ishtiyaq-sys/opencode-fork/actions/workflows/harness.yml"><img alt="CI" src="https://github.com/Ishtiyaq-sys/opencode-fork/actions/workflows/harness.yml/badge.svg"></a>
  <img alt="Platform: Linux" src="https://img.shields.io/badge/platform-Linux-informational">
  <a href="https://github.com/anomalyco/opencode"><img alt="Built on OpenCode" src="https://img.shields.io/badge/built%20on-OpenCode-22b57f"></a>
</p>

<p align="center">
  <a href="#try-it-in-two-minutes">Install</a> · <a href="#whats-different-from-opencode">What's different</a> · <a href="#using-it">Usage</a> · <a href="docs/README.md">Docs</a> · <a href="#project-status">Status</a>
</p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="Demo: Opencode fork plans a todo list, reads a small Python project, patches three bugs in store.py and orders.py, runs pytest (3 passed), and a separate Goal-Verifier agent confirms the goal is met in 1 minute 22 seconds" width="860">
</p>
<p align="center"><sub>A real run. Only the verifier step is sped up (8x). <a href="docs/assets/demo.mp4">Watch the MP4</a>.</sub></p>

---

## What you just watched

I gave it a tiny Python shop with three bugs and one sentence: *fix it and make the order tests pass.* Then I took my hands off
the keyboard.

1. **It made a plan.** A todo list shows up: reproduce the failures, fix the root causes, verify.
2. **It read the code before touching it.** `store.py`, `orders.py` and the tests.
3. **It fixed all three bugs**, including the sneaky one: an order with two lines for the same item could half go through. Now an
   order goes through completely or not at all.
4. **It ran `pytest` itself.** 3 passed.
5. **A second agent checked the work.** The Goal-Verifier starts in its own session, can't edit anything, reads the request and the
   diff, and runs the checks again. Only when it agrees does the status bar say **goal met**.

Total: 1 minute 22 seconds, on GPT-5.6 Terra Low (a cheap model) through a local OmniRoute gateway.

That last step is the whole point of this project.

## Why I built this

I'm a third-year CSE student and I use coding agents every day. What kept biting me wasn't bad code. It was confident reports:
"Done, all tests pass," when no test had run. "Fixed," when the fix was in the wrong file.

So I forked [OpenCode](https://github.com/anomalyco/opencode), which I already liked, and built a harness around it. The idea is
simple: **the agent doing the work doesn't get to grade its own work.** The harness runs the checks itself, a separate verifier
looks at the result, and any claim that no check backs up gets flagged.

Everything else in this repo grew out of that: splitting big jobs across helper agents, switching models when a quota runs out,
keeping runs alive through a crash, and a sandbox so I can leave it alone without worrying about my files.

## What's different from OpenCode

Everything below is code I added on top of OpenCode. Paths are under `packages/core/src` unless they start with a folder name.
**Seen working** means I watched it work in the built program; **tested** means automated tests only. The evidence for every row
is in the [truth matrix](docs/audit/TRUTH_MATRIX.md).

### It checks its own work

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Work counts as done only after the harness's own run of the checks passes | every task | `plugin/goal.ts` | Seen working |
| **Goal-Verifier**: a separate agent with read-only permissions that must agree the goal is met | `/goal <what must be true>` | `plugin/goal.ts`, `orchestration/verifier-permissions.ts` | Seen working (it's in the demo) |
| Claims no check backs are marked *not backed by a run* | `/report` | `session/run-report.ts` | Seen working |
| Files the work proved are marked as proven, with versions | `/artifacts` | `artifact/proof.ts`, `artifact/registry.ts` | Seen working |

### It decides how to run each task

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Four modes picked per prompt: **Direct**, **Specialized** (one agent plus the right skill), **Orchestrated** (helpers in parallel) and **Quality First** (adds an independent verifier) | automatic, or `/exec-mode` | `orchestration/executive.ts` | Seen working |
| Why it picked that mode, with live steering | `/why` | `orchestration/executive.ts` | Seen working |
| Parallel helpers, each with its own files; a plan that puts two helpers on one file is refused before it starts | `/board`, `/floor`, `/steer` | `orchestration/kernel.ts`, `orchestration/fanout.ts` | Seen working |
| Helpers message their parent and each other, and sleep until asked a question | automatic | `tool/plugin/agent-message.ts` | Seen working |
| A shared blackboard for one run's agents | `/blackboard` | `orchestration/blackboard.ts` | Seen working |
| Mission state in the sidebar: todos, goal, context, MCP servers and cost | sidebar | `packages/tui/src/feature-plugins/sidebar/` | Seen working |

### It recovers instead of giving up

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Failures of orchestrated runs are classified (quota used up, crash, failing check…) and retried, moved to another model or recovered. A failed plain chat turn keeps its error in its session | `/recovery` | `orchestration/failure.ts`, `orchestration/recovery.ts` | Seen working |
| Falls back to another model on a used-up quota, a 500 or a cut stream, once you allow it (off until then: models never change behind your back) | `/auto-model on`, or set a fallback model in `/task-models` | `orchestration/agent-manager.ts` | Seen working |
| A run survives `kill -9` and carries on where it stopped | automatic | `orchestration/ledger.ts`, `session/execution/restart.ts` | Seen working |
| Replay a finished run as a heat map | `/replay` | `orchestration/api.ts` | Seen working |

### It's safe to leave alone

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Every shell command runs in a bubblewrap sandbox | automatic | `shell.ts` | Seen working, also against hostile calls |
| **Harness firewall**: an agent can't read or change the harness's own files, the database or your stored keys | automatic | `harness/firewall.ts` | Seen working (20 hostile calls refused) |
| **Injection firewall**: web and MCP results are treated as untrusted text | `/safety` (opt-in) | `orchestration/guard.ts` | Tested |
| Emergency stop for every agent, backups with a restore rehearsal, export and import | `/stop-all`, `/backup`, `/restore`, `/system` | `control/` | Seen working |
| Forget a project and everything kept about it | `/forget` | `control/forget.ts` | Seen working |

### It finds what it needs

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Skills picked for the task by themselves (none for plain coding) | `/skills` | `orchestration/keel-service.ts` | Seen working |
| A missing skill or MCP server is searched for, scanned, installed and used in the same turn | `/find`, `/search` | `find/`, `tool/plugin/extension.ts` | Seen working |
| Keel: a skill vault with objective checks | automatic | `MasterSkill/keel` | Seen working |
| Private web search through your own SearXNG server | automatic | `plugin/websearch/` | Seen working |
| Apps, connected accounts, and GitHub issues, PRs and CI | `/apps`, `/connections`, `/github` | `orchestration/capability-registry.ts` | Seen working |

### It learns and remembers

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Notes that last between sessions | `/memory` | `plugin/home-memory.ts`, `memory/store.ts` | Seen working |
| A lesson proven in one project is used in others | `/learning`, `/learn` | `learning/share.ts` | Seen working |
| Intelligence Studio: knowledge search, sources and learned patterns | `/intelligence` | `knowledge/`, `learning/` | Pages seen; knowledge index is opt-in |
| Context meter, and background compaction from 60% | `/context`, `/explore` | `session/compaction.ts` | Seen working |

### Models your way

| What | Try it | Code | Status |
| --- | --- | --- | --- |
| Starts on a free OpenCode model, so it works before you connect anything | nothing to do | upstream | Seen working |
| A model per kind of work (debugging, planning…) | `/task-models` | `session/task-model.ts` | Tested |
| **OmniRoute gateway**: subscriptions and free accounts through one local gateway, with fallback (read the caution below) | `/omniroute` | `gateway/` | Seen working (GPT, Antigravity) |
| Ollama and other local servers | `/add-model` | upstream + harness | Works as in OpenCode |

### Bigger experiments

| What | Try it | Status |
| --- | --- | --- |
| `/evolve`: describe a change to the harness itself; it builds it in isolation, verifies it and waits for your approval | `/evolve` | Seen working; the approval flow is still experimental |
| Laptop Mode: the agent uses a nested desktop and browser, and every risky step comes to you as a card | `/ultimate` | Experimental, off by default |
| Automations and saved recipes | `/automations`, `/recipe` | Tested |
| Companion: an animated bot, plus Stats, Graph, Heatmap, Timeline and Monitor views of the session | `/companion`, `/bot` | Seen working for the main states |
| Every harness screen in one menu | `/harness` | Seen working |

All 113 commands are in [docs/reference/commands.md](docs/reference/commands.md).

## Try it in two minutes

On a Linux machine with `git` and a user that can use `sudo`:

```bash
git clone https://github.com/Ishtiyaq-sys/opencode-fork.git
cd opencode-fork
./setup.sh
```

`./setup.sh` sets up Bun, builds this source into `~/.opencode`, and adds the background service, skills, Keel and a private search
server. It asks before the `sudo` package command, Keel, the search server and the feature programs; Bun (when missing), the build,
the service and the recommended skills come without a question. Run it as yourself, not as root. `./setup.sh --dry-run` shows every
step first and changes nothing.
`./setup.sh --everything` installs everything without asking (about 2 GB more) and runs the `sudo` package command for you.
The build itself takes longer than two minutes; typing the commands doesn't.

Then open a **new terminal**:

```bash
cd ~/your-project && opencode
```

Type `/doctor` to see what works, then give it a task. "Explain what this project does" is a good first one.

> [!CAUTION]
> **Premium accounts through OmniRoute can get banned.** `/omniroute` can route paid subscriptions (Claude, ChatGPT, Gemini,
> Copilot, Cursor and others) into this tool. Many providers forbid that and may suspend the account. Don't connect an account
> you can't afford to lose; use an API key or a free plan instead.

> [!NOTE]
> **Agents run shell commands on Linux only.** The sandbox needs bubblewrap. On macOS and Windows you can chat and edit files,
> but agents run no commands.

Use `git clone`, not a ZIP file: setup needs the git history for updates and rollback.

## Using it

**First session**

1. Run `opencode` in a project folder.
2. Type a task in plain words and press Enter. `escape` interrupts.
3. Watch the plan, the edits and the checks as they happen.
4. When it says done, `/report` shows which checks ran and flags any claim that isn't backed.

**Connecting models**

- **Free OpenCode models**: nothing to do.
- **A provider key**: `/connect`, or set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` and
  similar before starting ([`.env.example`](.env.example)).
- **Ollama**: run it on `http://127.0.0.1:11434` and its models appear by themselves. Other local servers: `/add-model`.
- **Subscriptions and free accounts**: `/omniroute` (see the caution above).

Then `/models` picks the model and `/default-model` sets the default.

**Agents and modes.** `shift+tab` switches between **Build** (edits and runs commands) and **Plan** (read-only). The harness picks
the execution mode for each prompt; `/exec-mode` overrides it and `/why` explains it.

**Commands you'll use most**

| Keys or command | Does |
| --- | --- |
| `ctrl+p` | Command palette: every command and screen |
| `/harness` | Every harness screen in one menu |
| `/goal <condition>` | Keep working until the condition is true, then verify |
| `/report`, `/recovery`, `/board` | What the last turn proved, failed work, running agents |
| `/doctor` | Health check |
| `/models`, `/connect`, `/setup` | Pick a model, connect a provider, guided setup |
| `/find`, `/skills`, `/mcps` | Find and manage skills and MCP servers |
| `/backup`, `/restore`, `/stop-all` | Backups, restore, emergency stop |

Every key is in [docs/reference/keybindings.md](docs/reference/keybindings.md).

**Three things to try**

- `/goal all tests in packages/api pass`: it keeps going until the verifier agrees. ([tutorial](docs/tutorials/run-until-goal.md))
- `the checkout total test fails, find the cause and fix it`: accepted only after its own test run passes. ([tutorial](docs/tutorials/fix-a-failing-test.md))
- `compare three Rust HTTP clients for streaming uploads, with sources`: searches through your own SearXNG and answers with links. ([tutorial](docs/tutorials/research-with-search.md))

The full guide starts at [docs/README.md](docs/README.md).

## How it works

```
you ──▶ TUI / CLI ──▶ background service (OpenCode core)
                         │
                         ├─ executive: one agent, a skill, helpers, or helpers + verifier
                         ├─ agents ── tools ──▶ bubblewrap sandbox ──▶ your project
                         ├─ harness runs the checks + independent verifier ──▶ accept, or
                         └─ classify the failure ──▶ retry, fall back, or recover
```

For each prompt the executive decides how to run the work. Agents use tools inside the sandbox. Before a result is accepted, the
harness runs the checks itself and, for risky work, asks a verifier that doesn't see the first agent's claims. A failure is
classified, then retried, sent to another model, or recovered from the run's saved state.

Diagrams: [the whole harness](docs/assets/final-harness-architecture.svg) · [evolution loop](docs/assets/autonomous-evolution-loop.png) ·
[durable execution](docs/assets/durable-execution-fsm.png) · [Keel skill isolation](docs/assets/keel-architecture.svg).
Written explanation: [docs/harness/overview.md](docs/harness/overview.md).

## Project status

I'd rather tell you what I haven't proven than have you find out.

**Seen working in the built program**: the four execution modes, helpers and the verifier, `/goal`, failure kinds and recovery,
crash survival, compaction, memory, backups and restore, export and import, Stop-All, offline mode, and the demo above.

**Experimental**: Laptop Mode, the `/evolve` approval flow, automations left running for days, cost caps, the native Rust client,
and a few companion states that no real event triggers yet.

**Tests**: on every push, CI runs the tests of 19 TypeScript packages, Keel's Python suite and the Rust TUI, plus a clean install
on Ubuntu 24.04.

**Next**: macOS support without bubblewrap, and moving the experimental items to "seen working".

Found something broken? Please [open an issue](https://github.com/Ishtiyaq-sys/opencode-fork/issues). It really helps.

## Requirements

| System | Status |
| --- | --- |
| Arch (pacman) | Used daily |
| Ubuntu 24.04 (apt) | Clean install tested in CI on every push |
| Fedora, openSUSE, Debian | Setup knows their package managers; not tested in CI |
| macOS, Windows | Runs, but agents run no shell commands |

Setup installs Bun 1.4.4, bubblewrap, ripgrep, Python 3.11+ with PyYAML (for Keel) and podman (for search) when they're missing.
You need `git` and about 6 GB of free disk while it builds. Ollama is optional. Manual steps for each distribution are in
[docs/installation.md](docs/installation.md).

## Install details

| Path | What |
| --- | --- |
| `~/.opencode/bin/opencode` | The program |
| `~/.opencode-harness` | Harness data: versions to roll back to, backups, flags (`OPENCODE_HARNESS_HOME` moves it) |
| `~/.config/opencode` | Your settings |
| `~/.local/share/opencode` | Sessions and the database |
| `~/.local/share/keel` | Keel's skill vault and evidence |

- **One-line install**: `curl -fsSL https://raw.githubusercontent.com/Ishtiyaq-sys/opencode-fork/main/install | bash` clones the
  source into `~/opencode-fork` and runs setup. It never installs upstream OpenCode.
- **Update**: `./update.sh` keeps your settings and conversations. `opencode upgrade` refuses on purpose, so upstream can't
  overwrite the fork.
- **Uninstall**: `opencode uninstall` removes the program and keeps your data. To remove everything, also delete the folders above
  and run `scripts/searxng.sh --remove`.

## Configuration

Settings live in `~/.config/opencode/opencode.json`; `/config-raw` opens them and `/reload` applies a change.

```jsonc
{
  "model": "anthropic/claude-sonnet-5-6",                                           // default model for new sessions
  "permissions": [{ "action": "shell", "resource": "git push*", "effect": "ask" }],  // ask before git push
  "experimental": { "injection_firewall": true }                                    // an opt-in flag
}
```

Opt-in flags (the injection firewall, per-role sandboxes, budget caps, Laptop Mode and others) stay off until you name them in
`experimental` or switch them on with `/safety`. Everything is in [docs/configuration.md](docs/configuration.md).

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Agents run no commands on Ubuntu 24.04+ | `echo 'kernel.apparmor_restrict_unprivileged_userns=0' \| sudo tee /etc/sysctl.d/60-bubblewrap.conf && sudo sysctl --system` |
| `bwrap: command not found` | Install `bubblewrap`, or run `./setup.sh` again |
| `opencode: command not found` | Open a new terminal, or run `~/.opencode/bin/opencode` |
| A model doesn't answer, or says unauthorized | `/doctor`, then `/connect` to enter the key again |
| Search finds nothing | `scripts/searxng.sh` sets the server up again |
| `bun install` fails on `ghostty-web` behind a firewall | See [docs/troubleshooting.md](docs/troubleshooting.md) |

More answers: [docs/troubleshooting.md](docs/troubleshooting.md) and [docs/faq.md](docs/faq.md).

## FAQ

- **Is it free?** Yes. MIT, and it starts on a free model.
- **Does it replace OpenCode?** It installs as the same `opencode` command, so use one or the other on an account.
- **Which models work best?** Any model that calls tools. The demo uses a cheap one on purpose.
- **Does it send my code anywhere?** Only to the model provider you pick. Search runs on your own computer.
- **Can I use my subscription?** Through `/omniroute`, at the risk of a ban. See the caution above.

## For developers

TypeScript on Bun (core, server, and a TUI on OpenTUI and Solid), Effect for services, SQLite. Rust for a native TUI client and the
desktop app. Python for Keel.

| Folder | What |
| --- | --- |
| `packages/core` | The agent, tools, providers, orchestration, verification, recovery, sandbox |
| `packages/tui` | The terminal UI |
| `packages/cli` | The `opencode` command |
| `packages/server` | The background service's HTTP API |
| `packages/app`, `packages/ui` | Web app and shared UI |
| `MasterSkill/keel` | Keel: skill registry, vault and objective checks |
| `vendor/companion` | The companion animation engine |
| `agents` | Occupation data that roles are built from (O*NET) |

```bash
bun install
bun dev .                          # run from source
cd packages/core && bun run test   # one package's tests
bun run typecheck:tsc && bun run lint
```

Worth reading: [the truth matrix](docs/audit/TRUTH_MATRIX.md), [architecture as built](docs/audit/ARCHITECTURE.md),
[how the harness works](docs/harness/overview.md), [security model](SECURITY.md), [CI](.github/workflows/harness.yml).

## Contributing

Bug reports and fixes are very welcome. For a new feature, open an issue first so we can talk about whether it fits. Keep changes
small and run the package's tests before opening a pull request. A change that has nothing to do with the harness helps more
people [upstream](https://github.com/anomalyco/opencode). Details: [CONTRIBUTING.md](CONTRIBUTING.md).

Security issues: please use **Report a vulnerability** in the Security tab instead of a public issue. See [SECURITY.md](SECURITY.md).

## Credits and licence

This is a fork of [OpenCode](https://github.com/anomalyco/opencode) by the OpenCode team. Almost everything that isn't the harness
is their work, and this project wouldn't exist without it. [OmniRoute](https://github.com/cheaper-inference/OmniRoute) is MIT. The
skill collections setup downloads keep their own licences, listed in [`scripts/skills.json`](scripts/skills.json) and Keel's
[NOTICE](MasterSkill/keel/NOTICE.md). `agents/` is made from [O*NET](https://www.onetcenter.org/database.html) data under CC BY 4.0
([agents/README.md](agents/README.md)). The companion's origin is in [vendor/companion/NOTICE.md](vendor/companion/NOTICE.md).

MIT, like OpenCode: see [LICENSE](LICENSE), which keeps OpenCode's copyright notice.

<p align="center"><sub>Built by <a href="https://github.com/Ishtiyaq-sys">Ishtiyaq</a>. If it saved you from one "all tests pass" that wasn't true, a star helps.</sub></p>
