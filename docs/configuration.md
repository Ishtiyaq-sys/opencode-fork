# Configuration

This is a short introduction. The full lists are in the reference: [settings](reference/configuration.md),
[environment variables](reference/environment-variables.md), [feature flags](reference/feature-flags.md) and
[files and paths](reference/files-and-paths.md).

Most people never edit a file: `/setup`, `/connect`, `/models` and `/safety` write the settings for you. This page is for when
you want to see or change them by hand.

## Where settings live

| What | Where |
| --- | --- |
| Your settings | `~/.config/opencode/opencode.json` (or the folder in `OPENCODE_CONFIG_DIR`) |
| One project's settings | `opencode.json` in the project, or files under its `.opencode/` folder |
| Keys you entered with `/connect` | OpenCode's own credential store on your computer, never in a project |
| The program | `~/.opencode/bin/opencode` |
| Harness data: versions, backups, flags, extension list | `~/.opencode-harness` (or `OPENCODE_HARNESS_HOME`) |
| Sessions and the database | `~/.local/share/opencode` |
| Keel's vault and evidence | `~/.local/share/keel` |

`/config-raw` opens the raw settings, and `/reload` (or `opencode reload`) applies a change without restarting.

## A short example

```jsonc
{
  // The model new sessions start with: provider/model. Without it, a free OpenCode model is used.
  "model": "anthropic/claude-sonnet-5-6",
  // Ask before git push; everything else follows the normal permission rules.
  "permissions": [{ "action": "shell", "resource": "git push*", "effect": "ask" }],
  // Opt-in features (see the table below).
  "experimental": { "injection_firewall": true, "budget": { "session": 5 } }
}
```

## Environment variables

| Variable | What it does |
| --- | --- |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY` | Provider keys, as an alternative to `/connect`. [`.env.example`](../.env.example) shows how to load them |
| `SEARXNG_URL` | Your own search server; `./setup.sh` sets one up at `http://127.0.0.1:8888` |
| `OPENCODE_CONFIG_DIR` | Another folder for your settings |
| `OPENCODE_HARNESS_HOME` | Another folder for harness data (absolute path; default `~/.opencode-harness`) |
| `OPENCODE_PROFILE` | A second, separate setup on the same account; see [profiles](profiles.md) |
| `OPENCODE_FLAGS` | Turn flags on or off for one run, for example `OPENCODE_FLAGS=injection_firewall,budget` |
| `OPENCODE_DISABLE_AUTOUPDATE` | `1` stops update checks |
| `SEARXNG_PORT` | Port for `scripts/searxng.sh` (default 8888, or the next free one) |

The key of your OmniRoute gateway is made and stored by `/omniroute`; you do not set it yourself.

## Feature flags

Flags are switched with `/safety` or with `experimental.<flag>` in the settings. This fork is built from source, where ordinary
flags are on. These are **opt-in**: off until you name them.

| Flag | What it does |
| --- | --- |
| `injection_firewall` | Treats web and MCP tool results as untrusted text inside a marked boundary, so instructions in them are not followed |
| `shell_sandbox` | Runs the shells of orchestration workers, leads and verifiers under bubblewrap, one profile per role |
| `risk_isolation` | Runs a delegated worker in place, in its own git worktree, or sandboxed, by how wide its write scope is |
| `budget` | Counts the cost and tokens of every model step; an object sets caps in dollars (`session`, `chain`, `person_daily`) |
| `admission` | Denies every MCP server, skill and plugin not listed in the reviewed extension list |
| `mcp_pin` | Ties an MCP tool's saved permission to that exact version of the tool |
| `skill_pin` | Accepts a skill from an index only when every file matches a published SHA-256 |
| `mission_state` | Lets the model declare the parts of a multi-part request and mark each done with evidence |
| `change_record` | Records every file-changing tool call with before and after snapshots, so it can be listed and undone |
| `safe_undo` | Makes an orchestration step's undo also cover untracked files in its write scope |
| `device_rules` | Asks a person before physical device actions and irreversible ones, even when a rule would allow them |
| `edit_typecheck` | Runs the package's typecheck after a TypeScript edit and shows the result to the model |
| `skill_runtime` | Installs the packages a skill's scripts need, once per skill version |
| `session_rollover` | Lets a long session hand over to a fresh one at set limits |
| `model_speeds` | Shows a model's faster and slower service tiers as speeds of one entry |
| `laptop` | Laptop Mode: an agent that operates this computer, asking before every action (experimental, see [laptop](laptop.md)) |
| `todo` | The experimental todo-list tool |

`real_trial` and `harness_probe` are for `/evolve` and tests. The full list with every flag is in
[`packages/schema/src/config/flag.ts`](../packages/schema/src/config/flag.ts).

## Key bindings

`/keys` shows the current map. Bindings are changed with `keybinds` in `~/.config/opencode/cli.json`, the screen settings that
`/settings` edits. Every default is in [key bindings](reference/keybindings.md).
