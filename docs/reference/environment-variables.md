# Environment variables

These are the variables a user may want to set. Each one was checked where the code reads it. Variables used only by tests,
build scripts or internal hand-offs between processes are left out.

## Provider keys

| Variable | What it does |
| --- | --- |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, … | A provider's key, as an alternative to `/connect`. Each provider's variable names come from its model catalog entry |
| `OPENCODE_API_KEY` | Key for paid OpenCode models; without one, only the free OpenCode models are enabled |

[`.env.example`](../../.env.example) shows how to load a `.env` file before starting. Never commit a real key.

## Settings and data

| Variable | What it does |
| --- | --- |
| `OPENCODE_CONFIG_DIR` | Another folder for your settings instead of `~/.config/opencode` |
| `OPENCODE_CONFIG` | One extra settings file to load |
| `OPENCODE_CONFIG_CONTENT` | Settings as inline JSON, loaded as their own source |
| `OPENCODE_DISABLE_PROJECT_CONFIG` | Ignore `opencode.json` and `.opencode/` in projects |
| `OPENCODE_HARNESS_HOME` | Another folder for harness data instead of `~/.opencode-harness` (must be an absolute path) |
| `OPENCODE_PROFILE` | A second, separate setup on the same account; see [profiles](../profiles.md) |
| `OPENCODE_PROTECTED_ROOTS` | Extra folders (separated by `:`) that agents may never read or change |

## Features

| Variable | What it does |
| --- | --- |
| `OPENCODE_FLAGS` | Turn [feature flags](feature-flags.md) on or off for this run, for example `injection_firewall,budget` or `all,-media_blob` |
| `OPENCODE_DISABLE_AUTOUPDATE` | `1` or `true` stops update checks |
| `OPENCODE_DISABLE_FREE_MODELS` | `1` or `true` hides the free OpenCode models |
| `OPENCODE_DISABLE_MODELS_FETCH` | Do not download the model catalog |
| `OPENCODE_DISABLE_CLAUDE_CODE` | Do not read Claude Code's skills and instructions (`OPENCODE_DISABLE_CLAUDE_CODE_SKILLS` and `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` turn off one part) |
| `OPENCODE_DISABLE_FILEWATCHER` | Do not watch project files for changes |
| `OPENCODE_PROJECT_PLUGINS` | `allow` loads a project's own plugins without asking |
| `OPENCODE_KEEL` | `0` turns the Keel integration off |
| `OPENCODE_WHISPER_MODEL` | The speech model file for `/voice` |
| `SEARXNG_URL` | Your own search server; `./setup.sh` sets one up at `http://127.0.0.1:8888` |
| `SEARXNG_PORT` | Port that `scripts/searxng.sh` uses (default 8888, or the next free one) |
| `KEEL_HOME` | Where Keel keeps its vault (default `~/.local/share/keel`) |

## Server

| Variable | What it does |
| --- | --- |
| `OPENCODE_PASSWORD` | The server password: sent by clients that connect with `--server`, and used by a server you start yourself (`OPENCODE_SERVER_PASSWORD` is the old name, still read). `opencode token` prints a token with limited rights |

The OmniRoute gateway's key is made and stored by `/omniroute`. `OMNIROUTE_API_KEY` in `.env.example` is read only by the live
test scripts in `scripts/`, not by the program.
