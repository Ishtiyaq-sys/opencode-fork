# Troubleshooting

Start with `/doctor`: it runs the harness health checks and offers repairs. If the program does not start at all, the sections below
cover the common causes.

## `opencode: command not found`

**Cause:** the shell started before setup added `~/.opencode/bin` to your `PATH`.
**Fix:** open a new terminal, or run `~/.opencode/bin/opencode` directly. If it is still missing, run `./setup.sh` again from your checkout.

## Agents run no commands on Ubuntu 24.04 or later

**Cause:** Ubuntu restricts unprivileged user namespaces, which bubblewrap needs for the sandbox. Without it, shells are refused rather
than run open.
**Fix:** allow it once (setup prints this command too):

```bash
echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-bubblewrap.conf && sudo sysctl --system
```

Then `opencode service restart`.

## `bwrap: command not found`, or agents run no commands elsewhere

**Cause:** bubblewrap is not installed, or you are on macOS or Windows, where it does not exist.
**Fix:** on Linux install it (`sudo apt-get install bubblewrap`, `sudo pacman -S bubblewrap`, `sudo dnf install bubblewrap`) or run
`./setup.sh` again. On macOS and Windows agents cannot run shell commands; chat and file edits still work.

## Search finds nothing

**Cause:** the SearXNG server is not running, or podman/docker is missing.
**Fix:** `scripts/searxng.sh` sets it up again (podman or docker needed). It listens on `http://127.0.0.1:8888`, or the next free port;
`SEARXNG_PORT` picks another. `scripts/searxng.sh --remove` stops it. You can also choose another search provider with `/connect`.

## A model does not answer, or says unauthorized

**Cause:** a missing, wrong or expired key, or a used-up quota.
**Fix:** `/doctor`, then `/connect` to enter the key again. A key set as an environment variable (for example `ANTHROPIC_API_KEY`) is
read when the service starts, so run `opencode service restart` after changing it. If the quota is used up, the chat says so: pick another
model with `/models`, or turn on `/auto-model`. For OmniRoute accounts, open `/omniroute` and check the account's state; an expired
sign-in shows there.

## `opencode upgrade` refuses

**Cause:** this is expected. A package manager would install upstream OpenCode over the fork.
**Fix:** update with `./update.sh` in the folder you installed from. `./update.sh --check` only looks. If it says the branch has no
address to update from, run `git branch --set-upstream-to=origin/main`.

## Upstream OpenCode on the same account

**Cause:** upstream OpenCode (from `opencode.ai/install`, npm or Homebrew) and this fork both install a command called `opencode`, and
use the same settings folder. Whichever comes first on your `PATH` runs.
**Fix:** use one per account. `which -a opencode` lists every copy. To go back to the fork, run `./setup.sh` again; to keep both, use a
separate user account for one of them.

## `bun install` fails on `ghostty-web` behind a firewall

**Cause:** `ghostty-web` is fetched from a commit on GitHub (`codeload.github.com`), which strict firewalls block.
**Fix:** where only `git` over HTTPS is allowed, fetch the same commit and point bun at it:

```bash
git clone https://github.com/anomalyco/ghostty-web ~/ghostty-web
git -C ~/ghostty-web checkout e91e38a9ceb13c566ddfa15185a9393849f712a9
# then add  "overrides": { "ghostty-web": "file:/home/<you>/ghostty-web" }  to package.json and run bun install
```

## The service is stuck

**Fix:** `opencode service restart`. Finished messages are kept; running work is marked cancelled and the session can go on.
`opencode service status` shows the address and state.

## An update went wrong

**Fix:** the database was copied before the update. See [going back after an update](harness/failures-and-recovery.md#going-back-after-an-update).

## Setup refuses the folder

**Cause:** the project was downloaded as a ZIP file, without git history.
**Fix:** get it with `git clone`. Updates and rollback need the history.
