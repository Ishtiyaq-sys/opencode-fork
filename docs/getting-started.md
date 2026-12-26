# Getting started

From nothing to a first verified task. Allow about 15 minutes, most of it for the build.

## 1. Install

```bash
git clone https://github.com/Ishtiyaq-sys/opencode-fork.git
cd opencode-fork
./setup.sh
```

Plain `./setup.sh` asks before the `sudo` package command (and prints it first), Keel, the search server and the feature programs;
Bun (when missing), the build into `~/.opencode`, the background service and the recommended skills come without a question. Run it as
yourself, not as root; `./setup.sh --dry-run` shows every step and changes nothing.
`./setup.sh --everything` asks nothing and gets every skill collection and feature program. [Installation](installation.md) has every
step by hand.

When it finishes, **open a new terminal** so `~/.opencode/bin` is on your `PATH`, then check:

```bash
opencode --version
```

It prints a version ending in your checkout's commit, such as `local+4441078a1b`.

## 2. First launch

```bash
cd ~/your-project
opencode
```

You see the start screen:

<p align="center"><img src="assets/home-screen.png" alt="The start screen: logo, prompt, and the free OpenCode model" width="760"></p>

- The prompt box says `Ask anything…`.
- Under it: `Build · Big Pickle OpenCode`. That is the agent (Build) and the model (a free OpenCode model, the default until you pick one).
- At the bottom: `shift+tab agents` and `ctrl+p commands`.

## 3. Check everything with `/doctor`

Type `/doctor` and press Enter. It runs the harness health checks, part by part, and offers repairs for what is missing. A common one on Ubuntu 24.04 is bubblewrap's sandbox setting; [troubleshooting](troubleshooting.md) has the fix.

## 4. Connect a first model (optional)

The free model works without an account. To use your own:

- `/connect` and pick a provider, then paste its key. The key goes into OpenCode's own store on your computer.
- Or `/setup` for a guided start.
- Or run [Ollama](tutorials/use-local-models.md) locally; its models appear by themselves.

Then `/models` (or `ctrl+x m`) to pick one. The line under the prompt changes to the new model.

## 5. Give it a first task

Type a task in plain words, for example:

```
explain what this project does and how to run its tests
```

The answer streams in. Tool calls (reading files, running commands) appear as they happen. `escape` interrupts.

For a task that changes code, try:

```
the date parser test fails, find out why and fix it
```

## 6. Read `/report`

When the agent says it is done, type `/report`. It shows which checks ran and whether they passed. If a sentence of the answer claims a
result that no check backs, it is listed as *Not backed by a run*. "No check ran since its latest instruction" means nothing proved the
work. [Verification](harness/verification.md) explains the rules.

## Next

- [Tutorials](README.md#tutorials): real walkthroughs for common jobs.
- [Commands](reference/commands.md) and [key bindings](reference/keybindings.md).
- [How the harness works](harness/overview.md).
