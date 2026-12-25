# Command line

The `opencode` command. Everything here comes from the command's own `--help`; run `opencode <subcommand> --help` for the
newest text.

## Starting the program

```bash
opencode [flags] [<directory>]
```

| Flag | What it does |
| --- | --- |
| `--continue`, `-c` | Continue the last session |
| `--session`, `-s <id>` | Continue a session, or create it if it does not exist |
| `--prompt`, `-p <text>` | Start with this prompt |
| `--auto` | Approve permissions that are not explicitly denied |
| `--standalone` | Run with a private server instead of the background service |
| `--server <url>` | Connect to a server URL instead of the background service |
| `--version`, `-v` | Print the version (ends in this checkout's commit, for example `local+4441078a1b`) |
| `--log-level <level>`, `--print-logs` | Logging |

## Subcommands

| Subcommand | What it does |
| --- | --- |
| `run [<message...>]` | Run one task without the screen (flags below) |
| `mini` | The minimal interactive interface |
| `session list \| delete \| export \| import` | Manage sessions |
| `service start \| stop \| restart \| status \| get \| set \| unset` | Manage the background server |
| `auth list \| login \| logout \| export \| import \| switch` | Integrations and credentials. `auth export` prints secrets, so keep its output private |
| `mcp list \| add \| auth \| logout` | MCP servers |
| `plugin list \| add \| check \| update \| remove` | Plugins |
| `models` | List every available model |
| `stats` | Usage statistics (flags below) |
| `find <query>` | Search public registries for skills, MCP servers and plugins; installs nothing unless you pick one with `--install` |
| `installed [--updates]` | What `/find` installed, and whether there are newer versions |
| `find-remove <name>` | Remove something `/find` installed; its files move to the archive |
| `where [--plan \| --apply --yes]` | Every folder the harness owns; see [files and paths](files-and-paths.md) |
| `export <file>`, `import <file>` | Move settings (secrets removed), active skills and memory to another machine |
| `reload` | Reload settings |
| `token [--read-only] [--ttl <seconds>]` | Print a token to use as the server password |
| `pair [--url <url>] [--remote] [--yes]` | One-time links to connect a browser or app. `--remote` exposes the server to the internet |
| `machine add \| list \| remove \| update` | Remote machines |
| `serve [--hostname] [--port] [--cors] [--service] [--stdio]` | Start the API and web server |
| `api <operation \| method path>` | Make a request to the running server (`--data`, `--header`, `--param`) |
| `acp [--login]` | Agent Client Protocol server |
| `debug` | Debugging tools (`opencode debug --help`) |
| `uninstall [--dry-run] [--force]` | Remove the program, keeping sessions, settings and state |
| `upgrade`, `update` | Refuses on this fork; use `./update.sh` |

### `opencode run`

| Flag | What it does |
| --- | --- |
| `--continue`, `-c` / `--session`, `-s <id>` | Continue a session |
| `--fork` | Fork the session before continuing |
| `--worktree`, `-w [=name]` | Start in a new git worktree |
| `--model`, `-m <provider/model#variant>` | Model to use |
| `--agent <name>` | Agent to use |
| `--format default \| json` | Output format |
| `--file`, `-f <path>` | Attach a file |
| `--title <text>` | Session title |
| `--archived` | Keep the session out of session lists (useful in scripts and CI) |
| `--thinking` | Show thinking blocks |
| `--auto` | Approve permissions that are not explicitly denied |

Example: `opencode run -m opencode/big-pickle "summarize the open TODOs in src/"`.

### `opencode stats`

`--days <n>` (0 is today), `--year <yyyy>`, `--all`, `--project <id or .>`, `--models`, `--tools`, `--cost`, `--full`,
`--limit <n>`, `--json`.

### `opencode find`

`--json`, `--deep` (also searches the web in a background session; only the search terms leave the machine), `--try <n>` (runs result
`n` once in a sandbox with an empty home), `--install <n>` (quarantines and scans result `n`, then installs it after you confirm).
