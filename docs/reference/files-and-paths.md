# Files and paths

`opencode where` prints every folder the harness owns on your computer, marked `present` or `absent`. The table below is what it
lists, plus the other places setup and the program use. `~` is your home folder.

## Your account

| Path | What | Written by |
| --- | --- | --- |
| `~/.opencode/bin/opencode` | The program | `./setup.sh`, `./install --binary` |
| `~/.config/opencode/opencode.json` | Your settings | `/setup`, `/connect`, `/safety`, you |
| `~/.config/opencode/cli.json` | Screen settings: theme, key bindings, view | `/settings`, `/themes`, `/view` |
| `~/.config/opencode/skills/` | Skill collections `bun scripts/get-skills.ts` downloads | setup |
| `~/.local/share/opencode/opencode-local.db` | The database: sessions, runs, verdicts, recovery records | the program |
| `~/.local/share/opencode/skills/pool` | The skill pool | the program |
| `~/.local/share/opencode/chains` | Folders of session chains | the program |
| `~/.local/share/opencode/omniroute/` | OmniRoute service state | `/omniroute` |
| `~/.opencode-harness` | Harness home: extension list, flags, backups (`OPENCODE_HARNESS_HOME` moves it) | the program |
| `~/.opencode-harness/versions` | Recorded versions to roll back to | `scripts/install-harness.sh`, updates |
| `~/.local/share/keel` | Keel's vault and evidence | `./setup.sh`, Keel |
| `~/.config/searxng`, `~/.local/share/searxng` | Search server settings and cache | `scripts/searxng.sh` |
| `~/.bun` | Bun, if it was missing | `./setup.sh` |

The database name follows the build channel; this fork builds the `local` channel, so it is `opencode-local.db`.

## In a project

| Path | What |
| --- | --- |
| `opencode.json` | The project's settings |
| `AGENTS.md` | Instructions for agents in this project (`/init` writes a first one) |
| `.opencode/skills/<name>/SKILL.md` | The project's own skills |
| `.opencode/commands/<name>.md` | The project's own slash commands, also written by `/recipe save` |
| `.opencode/cache`, `.opencode/checkpoints` | Caches and checkpoints for undo |
| `.opencode/learning`, `.opencode/ledger`, `.opencode/memory` | What the harness learned and remembers for this project |

`opencode where --plan` shows how the one-home layout would move these folders, and `--apply --yes` moves them, leaving a link at
each old path. It deletes nothing.
