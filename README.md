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
git clone https://github.com/Ishtiyaq-sys/opencode-harness.git
cd opencode-harness
./setup.sh --everything
```

That is all: it installs what is missing (it shows the command and asks before it uses `sudo`), builds the program, starts its background service, downloads the
recommended skills and Keel, and runs a private web search server ([SearXNG](https://docs.searxng.org), in podman or docker) that needs no key. Open a new terminal, run `opencode` in a project, then `/setup` for a provider and a model, and `/doctor` to check everything.

| Command | What it does |
| --- | --- |
| `./setup.sh --everything` | Asks nothing and gets all there is: every skill collection, and the programs that single features use (about 2 GB more) |
| `./setup.sh --dry-run` | Shows every step and changes nothing |
| `./update.sh` | Gets the newest version and installs it. Your settings and conversations stay; `--check` only looks |
| `./setup.sh --no-skills --no-keel --no-search --no-tools` | Only the program |
| `scripts/feature-tools.sh` | Installs the programs for documents, video, speech, CAD, the screen and `/omniroute` alone; `--dry-run` shows what is missing |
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

### Manual installation, step by step

These are the steps `./setup.sh` runs, one command at a time.

1. System packages. Arch:

```bash
sudo pacman -S --needed git curl unzip bubblewrap ripgrep python python-yaml podman
```

Ubuntu, Debian, Mint:

```bash
sudo apt-get update && sudo apt-get install -y git curl unzip bubblewrap ripgrep python3 python3-yaml podman
```

Fedora:

```bash
sudo dnf install -y git curl unzip bubblewrap ripgrep python3 python3-pyyaml podman
```

openSUSE:

```bash
sudo zypper --non-interactive install git curl unzip bubblewrap ripgrep python3 python3-PyYAML podman
```

2. Ubuntu 24.04 and later only: let bubblewrap make its sandbox.

```bash
echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-bubblewrap.conf && sudo sysctl --system
```

3. Bun, at the version in `package.json`:

```bash
curl -fsSL https://bun.sh/install | bash -s "bun-v1.4.4"
```

```bash
export PATH="$HOME/.bun/bin:$PATH"
```

4. Get the project, build the program and start its service:

```bash
git clone https://github.com/Ishtiyaq-sys/opencode-harness.git
```

```bash
cd opencode-harness
```

```bash
scripts/install-harness.sh
```

5. The recommended skills (`--all` gets every collection):

```bash
bun scripts/get-skills.ts
```

6. Keel, optional, needs Python 3.11 or later:

```bash
KEEL_APPROVE_YES=1 sh MasterSkill/keel/scripts/install.sh --yes
```

```bash
MasterSkill/keel/setup.sh --no-codemode
```

7. The search server, optional, needs podman or docker:

```bash
scripts/searxng.sh
```

8. The programs of single features: first see what is missing, then install it.

```bash
scripts/feature-tools.sh --dry-run
```

```bash
scripts/feature-tools.sh
```

9. Check:

```bash
~/.opencode/bin/opencode --version
```

```bash
~/.opencode/bin/opencode service restart
```

```bash
~/.opencode/bin/opencode service status
```

Then open a new terminal.

### First start

1. Open a new terminal, go to a project and run `opencode`. The database is made, and later updated, by itself.
2. Type `/setup` and choose a provider and a model, or `/connect` for a provider alone. Your key goes into OpenCode's own store on your computer, never into this folder.
3. Or type `/omniroute` to connect subscriptions and free accounts through a gateway on your own computer.
4. Type `/doctor`: it says what works and what is missing.

Keys can also come from variables such as `ANTHROPIC_API_KEY`; [`.env.example`](.env.example) lists them and says how to load them. Settings are in
`~/.config/opencode/opencode.json`, or in `opencode.json` in a project:

```json
{ "model": "anthropic/claude-sonnet-5-6", "permissions": [{ "action": "shell", "resource": "git push*", "effect": "ask" }] }
```

| To | Do |
| --- | --- |
| Work | Say what you want. Skills and helpers start by themselves when the work needs them |
| See every screen | `/harness` |
| Have work proven until it is done | `/goal <what must be true>` |
| Run several agents and watch them | Ask for the parts, then `/board` |
| Start work at set times | `/automations` |
| Let it use the desktop | `/ultimate`, off until you switch it on; read [Laptop Mode](docs/laptop.md) first |
| Run one task without the screen | `opencode run "fix the failing test"` |
| Use it in a browser | `opencode service status` prints the address, `opencode service get password` the password |

### Update, repair, remove

```bash
./update.sh                    # newest version; your settings and conversations stay
./update.sh --check            # only looks
opencode service restart       # start the background service again
opencode uninstall             # remove the program
```

| Trouble | Do |
| --- | --- |
| `opencode: command not found` | Open a new terminal, or run `~/.opencode/bin/opencode` |
| Agents run no commands on Ubuntu 24.04 or later | Setup prints the command that allows bubblewrap its sandbox |
| A model does not answer | `/doctor`, then `/connect` to check the key |
| A document, video or CAD feature says a program is missing | `scripts/feature-tools.sh` |
| The search finds nothing | `scripts/searxng.sh`, or choose another provider with `/connect` |
| An update went wrong | The database was copied first; see "recovery" in the [user guide](docs/harness-guide.md) |

### Build it yourself

```bash
bun install                                              # needs bun, the version named in package.json
bun run dev                                              # start from source
bun run check                                            # lint and types
(cd packages/core && bun run test)                       # tests of one package
scripts/install-harness.sh                               # build and install the program
```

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
