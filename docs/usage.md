# Using Opencode fork

The short version is in the [README](../README.md#usage). This page has the details: every command, the key bindings,
and longer walkthroughs. For the harness internals (board, recovery, `/evolve`, Keel), read the [user guide](harness-guide.md).

## Contents

- [First session](#first-session)
- [Connecting models](#connecting-models)
- [Agents and modes](#agents-and-modes)
- [Key bindings](#key-bindings)
- [Skills](#skills)
- [MCP servers, apps and GitHub](#mcp-servers-apps-and-github)
- [Verification and evidence](#verification-and-evidence)
- [Views](#views)
- [Companion bot](#companion-bot)
- [Example workflows](#example-workflows)
- [Every slash command](#every-slash-command)

## First session

1. Open a terminal in a project folder and run `opencode`. The first start creates the database by itself.
2. The prompt shows the current agent and model, for example `Build · Big Pickle OpenCode`. Until you pick a model,
   the default is a free OpenCode model, so it works before you connect anything.
3. Type a task in plain words and press Enter: `the date parser test fails, find out why and fix it`.
4. Watch the work in the session. Tool calls, file edits and command output show up as they happen.
5. Read the result. When the agent says the work is done, the harness has run the project's checks for it;
   `/report` shows what ran and whether any sentence of the answer is not backed by a check.

`opencode run "fix the failing test"` runs one task without the screen. `opencode --continue` picks up the last session.

## Connecting models

| Source | How | Notes |
| --- | --- | --- |
| Free OpenCode models | Nothing to do | The default until you pick another model |
| OpenCode Go and other providers | `/connect`, or `/setup` for the guided flow | Keys go into OpenCode's own store on your computer |
| Environment variables | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, … | See [`.env.example`](../.env.example) for how to load them |
| Ollama | Run Ollama on its usual address, `http://127.0.0.1:11434` | Its models appear by themselves |
| Other local servers or endpoints | `/add-model` | LM Studio, LiteLLM and other OpenAI-compatible servers |
| Subscriptions and free accounts | `/omniroute` | Sets up the [OmniRoute](omniroute.md) gateway on your computer |

Pick a model with `/models` (or `ctrl+x m`), set the default with `/default-model`, and choose a model per kind of work with
`/task-models`. Nothing switches your model by itself unless you turn on `/auto-model`.

> [!CAUTION]
> Routing a paid subscription (Claude, ChatGPT, Gemini, Copilot, Cursor and others) through OmniRoute can break that
> provider's terms, and providers have suspended accounts for it. Do not connect an account you cannot afford to lose.

## Agents and modes

`shift+tab` cycles the primary agents; `/agents` (or `ctrl+x a`) lists them.

| Agent | What it does |
| --- | --- |
| Build | The default. Reads, edits files and runs commands (in the sandbox on Linux) |
| Plan | Read-only. Explores the code and plans the work before anything changes |

Separately, the harness decides per prompt how to run the work: one agent, one agent with specialist skills, a planned set of
helper agents, or that plus extra review. `/exec-mode` sets it for the session, and `/why` shows the choice and its reasons.
`/mode` switches between asking before each permission request and accepting them.

## Key bindings

The leader key is `ctrl+x`: `ctrl+x m` means press `ctrl+x`, then `m`. `/keys` shows the full map, and `/settings` lets you change
any binding (see [configuration](configuration.md#key-bindings)).

| Keys | Does |
| --- | --- |
| `ctrl+p` | Command palette: every command and screen |
| `shift+tab` | Next agent |
| `escape` | Interrupt the current session |
| `ctrl+x m` / `ctrl+x a` | List models / agents |
| `ctrl+t` | Cycle model variants (for example reasoning effort) |
| `ctrl+x n` / `ctrl+x l` | New session / list sessions |
| `ctrl+o` | Open recent sessions and projects |
| `ctrl+tab` / `ctrl+shift+tab` | Next / previous session tab |
| `ctrl+x g` | Session timeline |
| `ctrl+x f` | Find in session |
| `ctrl+x c` | Compact the session |
| `ctrl+x u` / `ctrl+x r` | Undo / redo the last message |
| `ctrl+x b` | Toggle the sidebar |
| `ctrl+x t` | Toggle the terminal pane |
| `ctrl+x e` | Open the external editor for the prompt |
| `ctrl+b` | Move blocking tool calls to the background |
| `shift+return` or `ctrl+j` | New line in the prompt |
| `ctrl+c` | Clear the prompt; on an empty prompt, exit |

## Skills

Skills are folders with a `SKILL.md` that teach the agent a task. You do not have to pick them:

- A plain request to build, change or fix code gets no skill. A request that needs special work (tests, a document, a video,
  research) gets the skill for it, and helper agents get one skill each.
- When nothing installed fits, the harness searches public registries; `/find` and `/search` do the same by hand.
- `/skills` lists what is installed, `/pool` shows the skill pool, and `/why` shows which skill was chosen and why.

To add your own: put `SKILL.md` in `.opencode/skills/<name>/` inside a project, or run `/skill <GitHub address or folder>`.
`bun scripts/get-skills.ts --list` shows the collections setup downloads; [`scripts/skills.json`](../scripts/skills.json)
lists their sources, commits and licences.

## MCP servers, apps and GitHub

- `/mcps` lists MCP servers and turns them on or off; `opencode mcp` manages them from the shell.
- `/apps` shows detected apps, the catalog and Activepieces connections; `/connections` shows connected accounts and their checks.
- `/github` shows the repository, issues, pull requests and CI. It uses your own `gh` login.
- `/web` lists the websites the agent may use, each in an isolated browser profile.
- `/worktrees` manages workspaces (git worktrees) so separate work does not collide.

## Verification and evidence

- **Checks.** A change counts as done only when the harness's own run of the project's checks passes. Riskier work (several
  files that must agree, sensitive paths, no checks to run) is also judged by an independent verifier agent.
- **Unbacked claims.** When the final answer says something passed or works and no check in that run backs it, the sentence is
  listed as *not backed by a run*. `/report` shows this for the last turn.
- **Failures.** Failed runs are classified (for example a used-up quota, a crash, a failing check) and retried or recovered.
  `/recovery` lists failed tasks, their causes and what is being done; `/recovery history` shows earlier ones.
- **Where it lives.** Runs, verdicts and recovery records are stored in OpenCode's database and shown by `/board`, `/recovery`
  and `/replay`. Keel's check results go to its evidence folder under `~/.local/share/keel`.

## Views

All of these are tabs or buttons on `/companion`, plus their own commands where they have one.

| View | Shows | Open with |
| --- | --- | --- |
| Stats | Numbers for the session: steps, tools, time | `/companion`, `/stats` for usage across sessions |
| Graph | Tools and the things they touched, as a graph | `/companion` |
| Heatmap | Model and tool activity over time | `/companion`, `/replay` for finished runs |
| Timeline | Every model and tool call from start to end | `/companion`, `/timeline` to jump to a message |
| Monitor | Live performance of the session | `/companion` |
| Blackboard | Notes the agents of one run share | `/blackboard` |
| Artifacts | Files the work produced, with versions | `/artifacts` |
| Dep Graph | How the artifacts depend on each other | `/companion` |

`/board` is the orchestration board of runs and agents, `/floor` the agent floor of a whole chain, and `/nexus` the workflow view of a live run.

## Companion bot

A small animated bot that shows what the session is doing: thinking, working, waiting for approval, compacting and so on.
`/bot` turns it on or off, `/companion` opens its page with the views above, `/ethereal` sets its look and `/evolution` shows
its stage. It never acts on its own. Some of its states are not triggered by real events yet (see the
[truth matrix](audit/TRUTH_MATRIX.md)).

## Example workflows

**Fix a failing test.** `the checkout total test fails since yesterday, find the cause and fix it`. The agent runs the test,
reads the code, edits, and runs the test again; the answer is accepted only after the harness's own run passes. `/report`
shows the run.

**Add a feature.** Press `shift+tab` to switch to Plan and ask `plan CSV export for the reports page`. Read the plan, switch back
to Build and say `do it`. Separate parts may go to helper agents; `/board` shows them, and the verifier checks the result.

**Research with search.** `compare three Rust HTTP clients for streaming uploads, with sources`. The agent searches through your
own SearXNG server (set up by `./setup.sh`), reads the pages and answers with links. `/research` lists the findings and their sources.

**Keep going until it is done.** `/goal all tests in packages/api pass` keeps the session working, checking the goal after each
round, until it is true or you `/goal pause`.

## Every slash command

The list below comes from the commands the code registers. `ctrl+p` shows the same list with search.

| Command | What it does |
| --- | --- |
| `/add-model` | Models: local servers, endpoints and keys |
| `/admit` | Admit extensions |
| `/agents` | Switch agent |
| `/apps` | Apps: detected, catalog, Activepieces and MCP |
| `/artifacts` | Open Artifact Explorer |
| `/auto-model` | Switch models by itself: on or off |
| `/automation` | Create, list, update, pause, resume or delete this project's automations |
| `/automations` | Automations |
| `/backup` | Backups: history, back up now, verify and rehearse |
| `/blackboard` | Open Shared Blackboard |
| `/blocks` | Answer blocked calls |
| `/board` | Orchestration board |
| `/bot` | Companion on or off |
| `/btw` | Ask a side question |
| `/cd` | Change working directory |
| `/center` | Command center: workspace, apps, GitHub, web, setup, models, modes, packs |
| `/changes` | Change drawer & undo |
| `/clear` | Clear session |
| `/companion` | Open the companion page |
| `/config-raw` | Open raw config |
| `/connect` | Connect an integration |
| `/connections` | Connected accounts and their checks |
| `/context` | Context intelligence: adaptive meter, L0–L5 allocation & reductions |
| `/debug` | View debug info |
| `/default-model` | Set the default model |
| `/diff` | Open diff viewer |
| `/doctor` | Run harness health checks |
| `/editor` | Open editor |
| `/ethereal` | Companion settings |
| `/evolution` | Companion evolution stage |
| `/evolve` | Evolution Studio: describe, authorize and follow harness upgrades (`status`, `test`, `history`, `rollback`, `abort`) |
| `/exec-mode` | This session's execution mode: auto or one of four |
| `/exit` | Exit the app |
| `/explore` | Context Explorer: the session's context files, what is loaded, and their sources |
| `/export` | Export all harness data to a portable archive |
| `/find` | Find skills, MCP servers and plugins |
| `/floor` | Agent floor over whole chain |
| `/focus` | Focus right pane |
| `/forget` | Forget a project and everything kept about it |
| `/fork` | Fork session |
| `/github` | GitHub: repository, issues, pull requests, CI |
| `/goal` | Keep working until an objective is met; `/goal pause`, `resume`, `clear` |
| `/harness` | Harness: every screen in one menu |
| `/help` | Help |
| `/highlights` | Show release highlights |
| `/how` | Ask the harness guide |
| `/import` | Import an exported archive: stage, review, apply |
| `/init` | Guided AGENTS.md setup for the project |
| `/intelligence` | Intelligence Studio: knowledge search, sources, memory, learned patterns and skills |
| `/keys` | Show the keyboard map |
| `/knowledge` | Search project knowledge (Intelligence Studio, /knowledge) |
| `/lab` | Open the animation lab |
| `/learn` | Teach the harness from an explanation, procedure or example |
| `/learning` | Learning studio: learned knowledge, procedures, evaluations and background learning |
| `/mcps` | MCP servers |
| `/memory` | Memory studio: search preferences, project decisions & lessons |
| `/mode` | Permission mode: ask for permission requests or auto accept them |
| `/models` | Switch model |
| `/needs` | Needs you: open the newest session waiting for a permission or an answer |
| `/new` | New session |
| `/nexus` | Open the Nexus workflow view |
| `/offline` | Offline capabilities and offline mode |
| `/omniroute` | AI accounts through OmniRoute: set up, sign in, models, usage (also `/gateway`, `/providers`, `/accounts`) |
| `/open` | Open session or project |
| `/packs` | Workload packs |
| `/pair` | Pair device |
| `/patterns` | Learned patterns: inspect, disable, correct or roll back (Intelligence Studio, /patterns) |
| `/perf` | Performance budgets & measurements |
| `/plugins` | Plugins |
| `/pool` | Skill pool |
| `/project-plugins` | Project plugins |
| `/prompt-improver` | Turn the automatic prompt improver on or off |
| `/recipe` | Save, list or run recipes |
| `/recovery` | Recovery: failed tasks, their causes and what is being done |
| `/redo` | Redo |
| `/reload` | Reload configuration |
| `/rename` | Rename session |
| `/replay` | Replay finished run with heat map |
| `/report` | Report on the last turn |
| `/research` | Research findings and their sources (Intelligence Studio, /research) |
| `/restart` | Restart service |
| `/restore` | Restore a verified backup |
| `/review` | Review changes: uncommitted by default, or a commit, branch or pull request |
| `/runtime` | Runtime: background operations, priority classes and progress |
| `/safety` | Safety switches |
| `/search` | Search registries and web for skills, MCP servers and plugins |
| `/security` | Security policy, protected resources, grants and denials |
| `/sessions` | Switch session |
| `/settings` | Open settings |
| `/setup` | Setup: machine scan and one-step apply |
| `/skill` | Install a skill |
| `/skills` | Skills |
| `/stats` | Usage statistics |
| `/status` | View status |
| `/steer` | Steer an agent or watch side-by-side panes |
| `/stop-all` | Emergency Stop-All and resume |
| `/study` | Study mode (teach while you work) |
| `/system` | System Center: health, security, backups, restore, export, forgetting, offline and Stop-All |
| `/task-models` | Which model does what |
| `/terminal` | New terminal |
| `/themes` | Switch theme |
| `/timeline` | Jump to message |
| `/ultimate` | Ultimate / Laptop Mode (start, watch, doctor, stop) |
| `/undo` | Undo previous message |
| `/update` | Update OpenCode |
| `/usage` | View usage |
| `/variants` | Switch model variant |
| `/versions` | Harness versions & rollback |
| `/view` | Choose the view: simple, normal, expert or linear |
| `/voice` | Speak a prompt: start or stop the microphone |
| `/web` | Websites the agent may use, in isolated profiles |
| `/why` | Executive inspector: inspect Mode 1–4 decision, assumptions & live steer |
| `/worktrees` | Manage workspaces |
