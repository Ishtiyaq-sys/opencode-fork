# Commands

Every slash command the program registers, grouped by area. Type `/` in the prompt to search them, or press `ctrl+p` for the
command palette. Commands with no argument column take none. A few commands come from the server (`/goal`, `/init`, `/review`,
`/automation`, `/prompt-improver`) or from the command center (`/center`, `/github`, `/web`, `/connections`, `/omniroute`,
`/exec-mode`); they work the same way.

Your own commands: `/recipe save <name>` or a Markdown file in `.opencode/commands/` adds one (see [automate a recurring job](../tutorials/automate-a-recurring-job.md)).

## Sessions and navigation

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/new` | New session |  |  |
| `/sessions` | Switch session |  |  |
| `/open` | Open session or project |  |  |
| `/fork` | Fork session |  |  |
| `/rename` | Rename session | `[<title>]` | `/rename Fix checkout total` |
| `/clear` | Clear session |  |  |
| `/undo` | Undo previous message |  |  |
| `/redo` | Redo |  |  |
| `/timeline` | Jump to message |  |  |
| `/export` | Export all harness data to a portable archive |  |  |
| `/import` | Import an exported archive: stage, review, apply |  |  |
| `/cd` | Change working directory | `[<folder>]` | `/cd ~/src/api` |
| `/exit` | Exit the app |  |  |
| `/needs` | Needs you: open the newest session waiting for a permission or an answer |  |  |
| `/btw` | Ask a side question | `<question>` | `/btw what does this regex match?` |
| `/terminal` | New terminal |  |  |
| `/editor` | Open editor |  |  |
| `/focus` | Focus right pane |  |  |
| `/diff` | Open diff viewer |  |  |
| `/changes` | Change drawer & undo |  |  |
| `/status` | View status |  |  |
| `/debug` | View debug info |  |  |
| `/help` | Help |  |  |
| `/highlights` | Show release highlights |  |  |
| `/keys` | Show the keyboard map |  |  |
| `/view` | Choose the view: simple, normal, expert or linear |  |  |
| `/themes` | Switch theme |  |  |
| `/settings` | Open settings |  |  |
| `/config-raw` | Open raw config |  |  |
| `/reload` | Reload configuration |  |  |
| `/restart` | Restart service |  |  |
| `/update` | Update OpenCode |  |  |
| `/voice` | Speak a prompt: start or stop the microphone |  |  |
| `/study` | Study mode (teach while you work) |  |  |

## Models and providers

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/models` | Switch model |  |  |
| `/default-model` | Set the default model | `[<provider/model>]` | `/default-model anthropic/claude-sonnet-5-6` |
| `/task-models` | Which model does what | `[<kind> <model> | <kind> none | reset]` | `/task-models debug haiku` |
| `/auto-model` | Switch models by itself: on or off | `on | off` | `/auto-model on` |
| `/variants` | Switch model variant |  |  |
| `/add-model` | Models: local servers, endpoints and keys |  |  |
| `/connect` | Connect an integration |  |  |
| `/setup` | Setup: machine scan and one-step apply |  |  |
| `/omniroute` | AI accounts through OmniRoute: set up, sign in, models, usage (also `/gateway`, `/providers`, `/accounts`) |  |  |
| `/usage` | View usage |  |  |
| `/stats` | Usage statistics |  |  |

## Agents and orchestration

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/agents` | Switch agent |  |  |
| `/mode` | Permission mode: ask for permission requests or auto accept them |  |  |
| `/exec-mode` | This session's execution mode: auto or one of four |  |  |
| `/why` | Executive inspector: inspect Mode 1–4 decision, assumptions & live steer |  |  |
| `/board` | Orchestration board |  |  |
| `/floor` | Agent floor over whole chain |  |  |
| `/steer` | Steer an agent or watch side-by-side panes | `[<text>]` |  |
| `/stop-all` | Emergency Stop-All and resume |  |  |
| `/goal` | Keep working until an objective is met; `/goal pause`, `resume`, `clear` | `<condition> | pause | resume | clear` | `/goal all tests in packages/api pass` |
| `/report` | Report on the last turn |  |  |
| `/recovery` | Recovery: failed tasks, their causes and what is being done | `[history]` | `/recovery history` |
| `/replay` | Replay finished run with heat map |  |  |
| `/blackboard` | Open Shared Blackboard |  |  |
| `/artifacts` | Open Artifact Explorer |  |  |
| `/nexus` | Open the Nexus workflow view |  |  |
| `/runtime` | Runtime: background operations, priority classes and progress |  |  |
| `/blocks` | Answer blocked calls |  |  |
| `/intelligence` | Intelligence Studio: knowledge search, sources, memory, learned patterns and skills |  |  |
| `/context` | Context intelligence: adaptive meter, L0–L5 allocation & reductions |  |  |
| `/explore` | Context Explorer: the session's context files, what is loaded, and their sources |  |  |

## Skills, tools and extensions

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/skills` | Skills |  |  |
| `/skill` | Install a skill | `<GitHub address or folder>` | `/skill github.com/owner/skills/tree/main/pdf` |
| `/find` | Find skills, MCP servers and plugins | `[<what you need>]` | `/find sqlite` |
| `/search` | Search registries and web for skills, MCP servers and plugins | `[<what you need>]` | `/search browser testing` |
| `/pool` | Skill pool |  |  |
| `/packs` | Workload packs |  |  |
| `/mcps` | MCP servers |  |  |
| `/apps` | Apps: detected, catalog, Activepieces and MCP | `[<text>]` |  |
| `/plugins` | Plugins |  |  |
| `/project-plugins` | Project plugins |  |  |
| `/admit` | Admit extensions |  |  |
| `/connections` | Connected accounts and their checks |  |  |
| `/github` | GitHub: repository, issues, pull requests, CI |  |  |
| `/web` | Websites the agent may use, in isolated profiles |  |  |
| `/center` | Command center: workspace, apps, GitHub, web, setup, models, modes, packs |  |  |
| `/worktrees` | Manage workspaces |  |  |
| `/pair` | Pair device |  |  |

## Knowledge and learning

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/memory` | Memory studio: search preferences, project decisions & lessons |  |  |
| `/knowledge` | Search project knowledge (Intelligence Studio, /knowledge) |  |  |
| `/patterns` | Learned patterns: inspect, disable, correct or roll back (Intelligence Studio, /patterns) |  |  |
| `/learn` | Teach the harness from an explanation, procedure or example |  |  |
| `/learning` | Learning studio: learned knowledge, procedures, evaluations and background learning |  |  |
| `/research` | Research findings and their sources (Intelligence Studio, /research) |  |  |
| `/how` | Ask the harness guide | `[<question>]` | `/how what does /board show?` |
| `/forget` | Forget a project and everything kept about it |  |  |

## Safety, health and backups

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/safety` | Safety switches |  |  |
| `/security` | Security policy, protected resources, grants and denials |  |  |
| `/doctor` | Run harness health checks |  |  |
| `/system` | System Center: health, security, backups, restore, export, forgetting, offline and Stop-All |  |  |
| `/backup` | Backups: history, back up now, verify and rehearse |  |  |
| `/restore` | Restore a verified backup |  |  |
| `/versions` | Harness versions & rollback |  |  |
| `/offline` | Offline capabilities and offline mode |  |  |
| `/perf` | Performance budgets & measurements |  |  |
| `/harness` | Harness: every screen in one menu |  |  |

## Workflow and automation

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/recipe` | Save, list or run recipes | `save <name> | list | run <name> [args...]` | `/recipe run release-notes v2.1` |
| `/automations` | Automations |  |  |
| `/automation` | Create, list, update, pause, resume or delete this project's automations |  |  |
| `/evolve` | Evolution Studio: describe, authorize and follow harness upgrades (`status`, `test`, `history`, `rollback`, `abort`) | `<what to change> | status | test | history | rollback | abort` | `/evolve In packages/locale, add Welsh` |
| `/ultimate` | Ultimate / Laptop Mode (start, watch, doctor, stop) |  |  |
| `/init` | Guided AGENTS.md setup for the project |  |  |
| `/review` | Review changes: uncommitted by default, or a commit, branch or pull request | `[commit | branch | pr]` | `/review branch` |
| `/prompt-improver` | Turn the automatic prompt improver on or off | `on | off | toggle | status` | `/prompt-improver off` |

## Companion

| Command | What it does | Arguments | Example |
| --- | --- | --- | --- |
| `/bot` | Companion on or off |  |  |
| `/companion` | Open the companion page |  |  |
| `/ethereal` | Companion settings |  |  |
| `/evolution` | Companion evolution stage |  |  |
| `/lab` | Open the animation lab |  |  |
