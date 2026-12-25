# Orchestration

## Execution modes

For each prompt, the executive picks how to run the work. `/exec-mode` sets it for the session; `/why` shows what was picked, the
assumptions, how the work was split and the evidence, and lets you steer it live.

| Mode | What it does |
| --- | --- |
| `auto` | The default. The executive picks per prompt from its size, domain and risk |
| `direct` | One agent answers directly. Fastest; for small, clear tasks |
| `specialized` | One agent with the domain's specialist skills and tools |
| `orchestrated` | A planned set of specialists with hand-offs and checks |
| `quality_first` | Orchestrated, with extra review and verification before done |

The mode advises the model; the model still decides to call the orchestration tool. Recovery can raise the mode (for example to
`quality_first` when corrections stall).

## Helper agents

```
main agent
   ├── helper A  (skill: tests,  may change: test/)
   ├── helper B  (skill: docs,   may change: docs/)
   └── verifier  (reads the repo, changes nothing)
```

- Separate parts of a request get a helper each, with the one skill for its part and the files it may change. A request with
  separate parts ("a feature, a page and a README") becomes one run per part, at the same time in one folder; no helper can change
  another's files.
- Up to 8 workers of a run and 16 subagents work at once (`experimental.subagent_breadth`). This protects your machine and quota.
- Helpers can message their parent or a neighbour when the work cannot go on correctly without it. Every message and report is
  marked passed, failed or unverified from the commands that really ran.
- Finished helpers sleep instead of dying: they keep their conversation, and the main agent can wake one with a question.

## Watching and steering

| Command | What it shows |
| --- | --- |
| `/board` | The orchestration board: runs, their agents and their state |
| `/floor` | The agent floor over a whole chain. `s` on an agent lets you type to it |
| `/steer` | Steer an agent, or watch agents side by side |
| `/stop-all` | Stop everything at once, and resume later |
| `/nexus` | The workflow view of a live run |

A helper you stop shows as `stopped`; its conversation and files stay, also after a restart. Ask for it ("carry on with the tea file")
or press `s` on `/floor` to continue it.

## Blackboard and artifacts

- **Blackboard** (`/blackboard`): a shared space where the agents of one run write notes for each other.
- **Artifacts** (`/artifacts`): the files the work produced, listed by folder, with versions. A click opens one laid out by its kind;
  `o` opens it in its own program and `b` shows the list in the browser. A file shows `Checked` once a verifier proved the work that
  made it. A changed file is caught as stale.

Saved workflow templates (the verified runs of a chat, replayed as a slash command) are **Experimental**.
