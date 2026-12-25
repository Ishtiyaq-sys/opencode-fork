# Profiles and shared computers

OpenCode runs on your computer, for you. It is not a hosted service for many users: whoever holds a server's password is its owner, and there are no roles.
Several people, or several setups of one person, can use it on one computer at the same time.

## Several people: one account each

Give each person their own account of the operating system. Nothing has to be set up. Each account has its own:

- settings, API keys, sign-ins, model choices and approvals
- conversations, project memory, lessons, artifacts, Keel registry, backups and audit log
- background service, with its own port and password; stopping one leaves the others running
- temporary folder, `/tmp/opencode-<number of the account>`, which OpenCode refuses to use when it belongs to someone else

The folders are closed to other accounts (`0700`). An administrator can read everything, as always.

When two people work in one project folder, the files are shared and so are their changes: use a clone each.

## One person, several setups: profiles

```bash
OPENCODE_PROFILE=work opencode
OPENCODE_PROFILE=home opencode     # at the same time, in another terminal
alias oc-work='OPENCODE_PROFILE=work opencode'
```

A name has up to 32 lower-case letters, digits, `-` or `_`. The first start creates the profile, empty, in `~/.opencode-profiles/<name>`. Without the variable you
get your usual setup, unchanged. `opencode where` shows the folders in use, and `opencode service stop` stops the service of the profile it is called with.

An agent of one profile cannot see the others or your usual setup, neither from a shell nor with its file tools.

**What profiles share**

| Shared | Why |
| --- | --- |
| Your account of the operating system | A program you start yourself can read every profile. For a real border, use a second account |
| OmniRoute's sign-ins (`~/.omniroute`) | One gateway for each account. Its key is saved in each profile, and one without it cannot use the gateway |
| `XDG_DATA_HOME` and `XDG_STATE_HOME` in shells of a profile | They point into the profile, so other programs an agent starts keep their data there |
| Skills in `~/.claude` and `~/.agents` | They belong to the account, like your shell's settings |

To copy your settings into a profile: `cp ~/.config/opencode/opencode.json ~/.opencode-profiles/work/config/opencode/`.
To remove one, stop its service, then delete its folder. Its conversations go with it.

## Limits

- On Windows, two accounts get the same port. Set another for one of them: `opencode service set port <number>`.
- The native Rust client does not know profiles.
- Skills that `setup.sh` downloads go to the usual setup. For a profile: `OPENCODE_CONFIG_DIR=~/.opencode-profiles/work/config/opencode bun scripts/get-skills.ts`.
- Nothing limits how much one person's agents use of the computer. `systemd-run --user --scope -p MemoryMax=4G opencode` does.
