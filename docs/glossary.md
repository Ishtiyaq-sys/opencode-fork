# Glossary

| Term | Meaning |
| --- | --- |
| Harness | The layer this fork adds around the OpenCode agent: it decides how work runs, sandboxes commands and checks results. See [overview](harness/overview.md) |
| Executive | The part of the harness that reads each request and picks an execution mode: direct, specialized, orchestrated or quality first. `/why` shows its choice |
| Execution mode | How a request is worked on: one agent, one agent with specialist skills, a planned set of helpers, or helpers with extra review. `/exec-mode` |
| Agent | A model with tools and instructions. **Build** edits and runs commands; **Plan** only reads and plans |
| Helper | A subagent or worker that takes one part of the work, with its own skill and the files it may change |
| Verifier | An independent agent that judges work it did not do, without trusting the first agent's claims |
| Check | A command the project uses to prove itself: tests, type check, build, lint. The harness runs them itself |
| Evidence | What a check or verifier actually produced: exit codes, output, findings. Stored in the database and shown by `/report`, `/board`, `/recovery` |
| Unbacked claim | A sentence in an answer that claims a result no check in that run backs. Listed as *Not backed by a run* |
| Failure kind | The classified cause of a failure, such as `rate_limit`, `test_failed` or `auth_failure`. It decides what happens next. See [failures and recovery](harness/failures-and-recovery.md) |
| Recovery | What the harness does after a failure: wait and retry, change approach, use another model or skill, park it for you, or stop |
| Park | Hold a failed task for a person, because only a person can fix it (a sign-in, a permission) |
| Circuit breaker | Stops a task when the same failure repeats without new evidence |
| Blackboard | A shared space where the agents of one run leave notes for each other. `/blackboard` |
| Artifact | A file the work produced, kept with versions. `/artifacts` |
| Skill | A folder with a `SKILL.md` that teaches an agent a kind of work. See [skills](harness/skills.md) |
| Recipe | A saved, reusable slash command made from a session's steps. `/recipe` |
| Automation | Work that starts by itself on a schedule or an event. `/automations` (Experimental) |
| Goal | A condition the session keeps working towards until a second agent proves it. `/goal` |
| Keel | The skill registry, vault and objective checker that comes with this fork. See [Keel](harness/keel.md) |
| OmniRoute | A gateway on your computer that routes subscriptions and free accounts to models. `/omniroute`. See [the warning](harness/models-and-routing.md) |
| Sandbox | bubblewrap, which runs every agent shell so a task cannot change the harness or read its secrets. See [safety](harness/safety.md) |
| Feature flag | A switch that turns part of the harness on or off. See [feature flags](reference/feature-flags.md) |
| Companion | The animated bot and its page of session views. `/bot`, `/companion` |
