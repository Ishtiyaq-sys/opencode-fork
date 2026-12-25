# How the harness works

OpenCode is the agent: a model, tools and a loop that lets the model call them. The harness is the layer around it that decides how a
request is worked on, keeps the agent's commands in a sandbox, and refuses to call work done until it has proof.

<p align="center"><img src="../assets/final-harness-architecture.svg" alt="The layers of the harness around OpenCode" width="900"></p>

## The layers

| Layer | What it does | Read more |
| --- | --- | --- |
| Clients | The terminal UI, `opencode run`, the web app. All talk to one background service | [CLI](../reference/cli.md) |
| Executive | Reads each request and picks how to run it | [orchestration](orchestration.md) |
| Agents and helpers | The main agent, and helper agents for separate parts, each with its own skill | [orchestration](orchestration.md), [skills](skills.md) |
| Tools and sandbox | File edits, shell, search, MCP. Shells run inside bubblewrap | [safety](safety.md) |
| Verification | The harness's own run of the checks, and an independent verifier for risky work | [verification](verification.md) |
| Recovery | Classifies a failure and picks the next step | [failures and recovery](failures-and-recovery.md) |
| Memory and context | What carries over between turns, sessions and projects | [memory and context](memory-and-context.md) |
| Keel | Skill registry, vault and objective checks for documents and other output | [Keel](keel.md) |

## The life of one prompt

```
your prompt
   │
   ▼
executive ── picks one of: one agent · one agent + specialist skills · helpers · helpers + extra review
   │
   ▼
agents ── tools ──▶ sandbox (bubblewrap) ──▶ your project
   │
   ▼
checks: the harness runs the project's checks itself; risky work also goes to a verifier
   │
   ├── pass ──▶ accepted, and the answer is checked for claims no check backs
   │
   └── fail ──▶ classify the failure ──▶ retry · reframe · other model · other skill · park for you · stop
```

1. **Read.** The executive reads the request (fixed wordings first, then a small model when nothing matches) and picks a mode.
   `/why` shows what it picked and why.
2. **Work.** The agent, or its helpers, use tools. Each helper gets the part of the work and the files it may change.
3. **Check.** When the agent says it is done, the harness runs the checks itself. It does not take the agent's word.
4. **Decide.** A pass is accepted. A failure gets a kind, and the kind decides the next step. What only you can fix (a sign-in, a
   permission) is parked for you, never retried blindly.

## What is solid and what is not

Orchestration, the verifier, failure kinds and recovery, and crash survival have been seen working in the built program. Laptop
Mode, OmniRoute fallbacks, automations and `/evolve` are **Experimental**. The [truth matrix](../audit/TRUTH_MATRIX.md) lists every
feature with its evidence.
