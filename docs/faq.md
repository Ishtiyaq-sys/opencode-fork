# FAQ

## Cost

**Is it free?** Yes. The code is MIT, and it starts on a free OpenCode model, so you can try it without an account.

**What can cost money?** Only the models you connect, at their provider's prices. The harness can use more model calls than plain
OpenCode: a verifier after a change, helpers for separate parts, retries after failures. `/usage` shows what a session used and
`/stats` (or `opencode stats --cost`) the totals. To cap spending, turn on the opt-in `budget` flag with dollar or token limits
(see [settings](reference/configuration.md)). `experimental.auto_verify: false` turns off the automatic verifier.

## Privacy

**Does it send my code anywhere?** Only to the model provider you choose, as OpenCode does. Nothing is sent to this project.

**And web search?** It goes through the SearXNG server on your own computer that setup installs; that server asks the search engines.
With `opencode find --deep`, only the search terms leave the machine.

**Can everything stay local?** Yes: use local models through [Ollama](tutorials/use-local-models.md) and skip web search.

**Where is my data?** In your home folder; [files and paths](reference/files-and-paths.md) lists every place. Keys you enter with
`/connect` stay in OpenCode's own store.

## Models

**Which models work best?** Any model that can call tools works. Bigger models follow plans and fix their own failures better. Start
with the free model, then connect the model you already pay for. `/task-models` lets a cheap model do small jobs and a strong one plan
and verify.

**Will it switch my model behind my back?** No. Models change only if you turn on `/auto-model` or set a fallback model.

**Can I use my subscription (Claude, ChatGPT, Gemini…)?** Technically yes, through `/omniroute`. But many providers forbid using their
plans outside their own apps and have suspended accounts for it. Do not connect an account you cannot afford to lose; an API key or a
free plan is the safe choice.

## Platforms

**Does it work on macOS or Windows?** The program starts, and you can chat, read and edit files. But agents run no shell commands,
because the sandbox needs bubblewrap, which only Linux has. Setup targets Linux; WSL and Linux arm64 are not tested.

**Which Linux?** It is used daily on Arch, and every push installs and tests a fresh copy on Ubuntu 24.04 in CI. Setup also knows
Fedora, openSUSE and Debian, which are not tested in CI.

## Updates and removal

**How do I update?** `./update.sh` in the folder you installed from. Your settings and conversations stay. `./update.sh --check` only
looks. Do not use `opencode upgrade`: on this fork it refuses, so upstream OpenCode cannot overwrite it.

**Can I go back?** Yes. Recorded versions are kept; see [going back after an update](harness/failures-and-recovery.md#going-back-after-an-update).

**How do I uninstall?** `opencode uninstall` removes the program and keeps sessions and settings (`--dry-run` shows what it would do).
To remove everything, also delete the folders in [files and paths](reference/files-and-paths.md) and stop the search server with
`scripts/searxng.sh --remove`.

## Compared with OpenCode

**Does it replace OpenCode?** It is OpenCode with a harness around it, installed as the same `opencode` command. Use one or the other on
an account.

**What is different?** The harness: work is accepted only after its own run of the checks, risky work gets an independent verifier,
failures are classified and recovered, every shell runs in a sandbox, and skills are picked for you. It also adds memory, backups,
`/goal`, recipes and automations, the companion views, Keel and OmniRoute. Everything else is OpenCode's. See
[how the harness works](harness/overview.md).

**What does "Experimental" mean in these docs?** A feature that exists and has tests but has not been seen working in the built program,
or only partly. The [truth matrix](audit/TRUTH_MATRIX.md) lists every feature with its evidence.

## Help

**Where do I report a bug or a security problem?** Bugs: GitHub issues. Security problems: privately, through the repository's Security
tab ([SECURITY.md](../SECURITY.md)). Also see [troubleshooting](troubleshooting.md).
