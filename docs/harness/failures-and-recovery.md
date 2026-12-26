# Failures and recovery

When something fails, the harness first works out **what kind** of failure it is, from evidence it already has: a typed provider
error, a session error, a sandbox denial, failed checks, a timeout. Only evidence picks a kind; anything unrecognised stays `unknown`.
The kind then decides the next step. The code is in `packages/core/src/orchestration/failure.ts` and `agent-manager.ts`.

This covers work the harness runs as an orchestrated run (its workers and their checks), which is what `/recovery` and the Recovery
line of `/doctor` list. A plain chat turn, or `opencode run`, that fails keeps its error in its own session and is not recorded
there.

## Failure kinds

Every kind belongs to one of six classes, which set the recovery policy.

| Class | Kinds |
| --- | --- |
| Environment missing (`env_missing`) | `env_missing`, `auth_failure`, `credential_expired`, `invalid_dependency`, `incompatible_version`, `resource_exhausted` |
| Tool error (`tool_error`) | `tool_error`, `timeout`, `process_restart`, `interrupted`, `unknown_external_outcome`, `harness_defect`, `unknown` |
| Model limit (`model_limit`) | `model_limit`, `provider_outage`, `rate_limit`, `context_exhausted`, `invalid_model_response` |
| Verification failed (`verification_fail`) | `verification_fail`, `build_failed`, `test_failed`, `artifact_corrupt`, `stale_input` |
| Skill clash (`skill_clash`) | `skill_clash`, `invalid_dependency_graph`, `ownership_conflict`, `deadlock` |
| Permission denied | `permission_denied` |

## What the harness does for each

| Situation | Next step |
| --- | --- |
| Something only you can resolve: `permission_denied`, `auth_failure`, `credential_expired`, `resource_exhausted`, or an outside action whose result nobody can read back | **Park** it and tell you. Never retried blindly |
| Temporary: `rate_limit`, `provider_outage`, `timeout` | Wait and retry on the same model (twice, doubling the pause, never sooner than the provider asks), then move to a fallback model if one is set, else stop |
| The model is out of its depth: `model_limit`, `context_exhausted`, `invalid_model_response` | A stronger model if there is one, else the fallback model, else rebuild a smaller context and try another way once |
| Environment missing | Install what is missing from a trusted recipe (you approve), else repair it inside the task once, else park |
| Skill clash | Give the work to a different specialist, or split it across separate agents |
| Checks or verifier failed | Correct the work against the findings and check again; if the same blocker repeats, a stronger model; if it stalls, independent verification of every attempt |
| Tool errors, harness defects, unknown | Try the fallback model; a harness defect is recorded for diagnosis, not retried |

Two safety valves stop endless loops. An attempt that produces the same output as an earlier one, with no new evidence, gets one
changed approach and then stops. The same failure three times in a row without new evidence opens a **circuit breaker** and stops.
Model and mode changes depend on your settings: nothing moves to another model unless `/auto-model` is on or a fallback is set
(see [models and routing](models-and-routing.md)).

## `/recovery`

`/recovery` lists failed tasks, their kind, their cause and what is being done. `/recovery history` shows earlier ones, with which
step was taken after each attempt and how it ended.

## Crash survival

Runs are written to a ledger as they go. After a crash, a `kill -9` or a restart, "continue" or "it stopped, carry on" goes on with
your request in the same mode and starts only what is missing. A stopped helper keeps its conversation and files. Outside actions
(app and MCP calls) are never repeated: one whose outcome is unknown is parked until a person checks it.

If the server is stuck: `opencode service restart`. Finished messages are kept; work that was running is marked cancelled and the
session can go on.

## Going back after an update

Before an update changes the database, the harness copies it. To return to a recorded version:

```bash
bun scripts/harness-version.ts rollback factory                        # only checks and explains
opencode service stop
bun scripts/harness-version.ts rollback factory --with-database --yes  # only when it says a copy is needed
```

The present database is set aside, never deleted. `/versions` shows the recorded versions. If OpenCode does not start after a bad
`/evolve` release: `bun ~/.opencode-harness/recover.ts list`, then `run <release>`.
