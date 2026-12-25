<p align="center">
  <picture>
    <source srcset="docs/assets/opencode-fork-dark.svg" media="(prefers-color-scheme: dark)">
    <source srcset="docs/assets/opencode-fork-light.svg" media="(prefers-color-scheme: light)">
    <img src="docs/assets/opencode-fork-light.svg" alt="opencode, with a fork on the d" width="420">
  </picture>
</p>
<p align="center">The open source AI coding agent, forked: with a harness that proves its work.<br>A fork of <a href="https://opencode.ai">OpenCode</a>.</p>

---

### Installation

```bash
git clone <address of this repository> opencode-harness
cd opencode-harness
./setup.sh
```

That is all: it installs what is missing (it shows the command and asks before it uses `sudo`), builds the program, starts its background service, downloads the
recommended skills and Keel, and runs a private web search server ([SearXNG](https://docs.searxng.org), in podman or docker) that needs no key. Open a new terminal, run `opencode` in a project, then `/setup` for a provider and a model, and `/doctor` to check everything.

| Command | What it does |
| --- | --- |
| `./setup.sh --dry-run` | Shows every step and changes nothing |
| `./update.sh` | Gets the newest version and installs it. Your settings and conversations stay; `--check` only looks |
| `./setup.sh --no-skills --no-keel --no-search` | Only the program |
| `scripts/searxng.sh` | Sets up or updates the search server alone; `--remove` stops it |
| `bun scripts/get-skills.ts --list` | Shows the skill collections; `--all` or a name downloads more |
| `opencode uninstall` | Removes the program |

It works on distributions with `apt`, `dnf`, `pacman` or `zypper`; on others it names what to install. It needs about 6 GB of disk while it builds.

> [!NOTE]
> `opencode.ai/install`, npm, Homebrew and the other package managers install the original [OpenCode](https://github.com/anomalyco/opencode), without the harness.

| Platform | State |
| --- | --- |
| Linux x64 | Used daily on Arch; the setup is tested on Ubuntu 24.04 and Fedora |
| Linux arm64, WSL | Not tested |
| macOS, Windows | Agents run no shell commands there: the sandbox needs bubblewrap |

### The harness in this fork

This fork adds orchestration, verification, recovery, memory and backups to OpenCode, all in the terminal. `/harness` opens every screen.

- **Work is proven.** Changed files are checked by a verifier in a session of its own, which does not see the first agent's claims as evidence.
- **Helpers only when they help.** A plain request stays with one agent; separate parts go to agents with their own skill, files and context.
- **Your model stays your model.** Nothing switches it unless you turn on `/auto-model`. `/task-models` sets a model for each kind of work.
- **Your data stays apart.** Every account of a computer, and every [profile](docs/profiles.md), has its own settings, conversations, credentials and service.

To connect your AI accounts, run `/omniroute` and press Enter. It sets up [OmniRoute](https://github.com/cheaper-inference/OmniRoute) (MIT), a gateway that runs on your computer as a background service. Add any of its providers by sign-in or API key, and the models appear in `/models`. Which accounts you connect is your choice and your responsibility: some providers do not allow their plans in other tools.

| Read | About |
| --- | --- |
| [Skills](scripts/skills.json) | What setup downloads, from where, at which commit and under which licence |
| [User guide](docs/harness-guide.md) | Commands, models, memory, recovery, backup |
| [Profiles and shared computers](docs/profiles.md) | Several people or setups on one computer, and what is not kept apart |
| [OmniRoute](docs/omniroute.md) | Connecting accounts |
| [Architecture](docs/audit/ARCHITECTURE.md), [what works](docs/audit/TRUTH_MATRIX.md) | How it is built, with the evidence and the gaps |
| [Security](SECURITY.md) | What the sandbox stops and what it does not |

### Agents

OpenCode includes two built-in agents you can switch between with the `Tab` key.

- **build** - Default, full-access agent for development work
- **plan** - Read-only agent for analysis and code exploration
  - Denies file edits by default
  - Asks permission before running bash commands
  - Ideal for exploring unfamiliar codebases or planning changes

Also included is a **general** subagent for complex searches and multistep tasks.
This is used internally and can be invoked using `@general` in messages.

Learn more about [agents](https://opencode.ai/docs/agents).

### Documentation

The [OpenCode docs](https://opencode.ai/docs) cover configuration, providers and plugins. What this fork adds is in the [user guide](docs/harness-guide.md).

### Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) first. Report security problems as [SECURITY.md](./SECURITY.md) says, not in an issue.

### License

MIT, as OpenCode is. See [LICENSE](./LICENSE). This fork is not built by the OpenCode team and is not affiliated with it: please report its faults here, not there.
