# FAQ

**Is it free?**
Yes. The code is MIT, and it starts on a free OpenCode model, so you can try it without an account. Paid models cost
whatever their provider charges; `/usage` shows what a session used.

**Does it replace OpenCode?**
It is OpenCode with a harness around it, installed as the same `opencode` command. Do not install both on one account: the
fork's `install` and `./setup.sh` put it in `~/.opencode`, where OpenCode lives too. Update it with `./update.sh`, never with
`opencode upgrade`, which refuses on this fork so that upstream OpenCode cannot overwrite it.

**Which models work best?**
The harness runs on any model that can call tools, but bigger models follow plans and fix their own failures better. Start with
the free model to see how it works, then connect the model you already pay for with `/connect`. `/task-models` lets you use a
cheap model for small jobs and a strong one for planning and verification.

**Does it send my code anywhere?**
Only to the model provider you choose, as with OpenCode. Web search goes through the SearXNG server on your own computer that
setup installs. Nothing is sent to this project. Local models through Ollama keep everything on your machine.

**Can I use my subscription (Claude, ChatGPT, Gemini…)?**
Technically yes, through `/omniroute`. But many providers forbid using their plans outside their own apps, and have suspended
accounts for it. Do not connect an account you cannot afford to lose; an API key or a free plan is the safe choice.

**Does it work on macOS or Windows?**
The program starts there, and you can chat, read and edit files. But agents run no shell commands, because the sandbox they run
in needs bubblewrap, which only Linux has. Setup and CI target Linux; WSL is not tested.

**What does "experimental" mean here?**
Something that exists and has tests but has not been seen working in the built program, or only partly. The
[truth matrix](audit/TRUTH_MATRIX.md) lists every feature with its evidence.

**Where do I report a bug or a security problem?**
Bugs: GitHub issues. Security problems: privately, through the repository's Security tab (see [SECURITY.md](../SECURITY.md)).
