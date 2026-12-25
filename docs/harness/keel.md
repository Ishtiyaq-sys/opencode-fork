# Keel

Keel is a skill registry and checker that comes with this fork in [`MasterSkill/keel`](../../MasterSkill/keel). It is written in
Python and needs Python 3.11 or later; `./setup.sh` installs it unless you pass `--no-keel`, and leaves it out (with a warning) when
Python is too old. Everything else works without it.

## What it does

- **Vault.** Skills are ingested, quarantined, reviewed and approved before they can be used. Approved copies live in the vault under
  `~/.local/share/keel`, with a hash of every file; a changed copy is refused.
- **Objective checks.** Validators for documents, spreadsheets, prose, web output, video, audio and tests. A check that cannot run
  here (for example no LibreOffice for a spreadsheet) reports `blocked`, never a pass.
- **Skill isolation.** Skills are installed per session with leases, so parallel sessions do not overwrite each other.

![How Keel is built](../assets/keel-architecture.svg)

## How the harness uses it

The built-in `opencode.keel` plugin connects them:

- Agents discover and verify work through Keel's API tools rather than raw commands.
- Documents, prose, spreadsheets, web output and tests can be checked objectively before a run finishes.
- OpenCode sets `KEEL_HOST=opencode`, so Keel follows OpenCode's orchestration contract.

`OPENCODE_KEEL=0` turns the integration off. The skill collections Keel installs keep their own licences, listed in Keel's
[NOTICE](../../MasterSkill/keel/NOTICE.md).
