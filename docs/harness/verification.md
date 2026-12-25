# Verification

The harness's rule: **work is done when a check proves it, not when the agent says so.**

## What counts as done

- A change counts as done only when the harness's own run of the project's checks passes. "Checks" are the commands the project
  already uses to prove itself: its tests, type check, build, lint.
- Work with more risk is also judged by an **independent verifier**: an agent in a session of its own that did not do the work and
  does not see the first agent's claims as evidence. Risky means, for example, several files that must agree, sensitive paths, or no
  checks to run.
- A verifier that times out or fails counts as a failure, never as a pass.
- After a request in the main chat that changed or made files, the same verifier runs by itself, and what it finds is repaired, up
  to five times. It costs one more agent per such request. `experimental.auto_verify: false` turns it off. Questions and small
  talk are never checked.

```
agent: "done"
   │
   ▼
harness runs the checks ──fail──▶ recovery
   │ pass
   ▼
risky? ──no──▶ accepted
   │ yes
   ▼
independent verifier ──fail──▶ findings repaired, checked again
   │ pass
   ▼
accepted
```

## Unbacked claims

Agents tend to write "all tests pass" whether or not they ran them. The harness reads the final answer and, when no check in that run
passed, lists the sentences that claim a result as **not backed by a run**. A check is also marked *unverified* when files changed
after the last passing run, or when it ran in a way that hides whether it passed. Messages between agents follow the same rule: one
that claims a pass without one is refused.

## Reading `/report`

`/report` shows the last turn: which checks ran, whether they passed, which files changed after the last passing check, and any
sentence that is not backed by a run. If it says "no check ran since its latest instruction", nothing proved the work.

## Where the evidence lives

| What | Where | How to see it |
| --- | --- | --- |
| Runs, verdicts, failure and recovery records | The database (`~/.local/share/opencode/opencode-local.db`) | `/board`, `/recovery`, `/replay` |
| Keel's objective checks (documents, spreadsheets, web output, tests) | `~/.local/share/keel` | [Keel](keel.md) |
| Artifacts the work made, with versions | The database and the artifact store | `/artifacts`; a file shows `Checked` once a verifier proved the work that made it |

`/replay` replays a finished run with a heat map of where the time went.

## `/goal`

`/goal <what must be true>` keeps the session working until a second agent, which did not do the work, finds the proof itself.
What it finds wrong is repaired and checked again. `/goal pause`, `resume` and `clear` control it. See
[run until goal](../tutorials/run-until-goal.md).
