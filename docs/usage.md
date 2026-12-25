# Usage overview

A short map of daily use. Each part links to the page with the details.

| To | Do | Details |
| --- | --- | --- |
| Start | `opencode` in a project folder; `opencode --continue` for the last session | [Getting started](getting-started.md) |
| Run one task without the screen | `opencode run "fix the failing test"` | [Command line](reference/cli.md) |
| See every command | `ctrl+p`, or type `/` | [Commands](reference/commands.md) |
| Switch agent (Build, Plan) | `shift+tab` | [Orchestration](harness/orchestration.md) |
| Pick a model | `/models` or `ctrl+x m`; `/task-models` per kind of work | [Models and routing](harness/models-and-routing.md) |
| Connect a provider | `/connect`, `/setup`, `/add-model`, `/omniroute` | [Use local models](tutorials/use-local-models.md) |
| Check what was proven | `/report`, `/board`, `/recovery`, `/replay` | [Verification](harness/verification.md) |
| Keep going until done | `/goal <condition>` | [Run until a goal](tutorials/run-until-goal.md) |
| Skills, MCP, apps, GitHub | `/skills`, `/find`, `/mcps`, `/apps`, `/github` | [Skills](harness/skills.md), [GitHub and apps](tutorials/connect-github-and-apps.md) |
| Session views and the bot | `/companion`, `/bot` | [Companion](harness/companion.md) |
| Reuse or schedule work | `/recipe`, `/automations` | [Automate a recurring job](tutorials/automate-a-recurring-job.md) |
| Stay safe | `/safety`, `/stop-all`, `/backup`, `/restore` | [Safety](harness/safety.md) |
| Change settings | `/settings`, `/config-raw`, `/reload` | [Configuration](configuration.md) |

Key bindings: the leader key is `ctrl+x`. The most used are `ctrl+p` (commands), `shift+tab` (agent), `escape` (interrupt),
`ctrl+x m` (models) and `ctrl+x n` (new session). All of them are in [key bindings](reference/keybindings.md).

The full list of slash commands moved to [reference/commands.md](reference/commands.md).
