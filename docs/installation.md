# Installing Opencode fork

The quick way is in the [README](../README.md#quick-start): `./setup.sh --everything`. This page is for doing each step
yourself, or understanding what setup does.

Run everything as yourself, not as root: it installs into your home folder. `opencode.ai/install`, npm, Homebrew and the other
package managers install the original [OpenCode](https://github.com/anomalyco/opencode), without the harness.


## Step by step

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
git clone https://github.com/Ishtiyaq-sys/opencode-fork.git
```

```bash
cd opencode-fork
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


## Build it yourself

```bash
bun install                                              # needs bun, the version named in package.json
bun run dev                                              # start from source
bun run check                                            # lint and types
(cd packages/core && bun run test)                       # tests of one package
scripts/install-harness.sh                               # build and install the program
```

