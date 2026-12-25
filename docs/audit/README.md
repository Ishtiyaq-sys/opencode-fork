# Harness audit, 2026-12-23

What the harness really contains, how it is connected, what works in the running program, and what does not.

| Document | Holds |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Diagrams from source, the path of a prompt, and where the earlier pictures differ |
| [TRUTH_MATRIX.md](TRUTH_MATRIX.md) | Status, evidence and gaps of each capability |
| [INVENTORY.md](INVENTORY.md) | Generated list of packages, endpoints, tables, events, flags, tools and commands |
| [DEFECTS.md](../internal/audit/DEFECTS.md) | What was broken, why, the fix and its guard |
| [VERIFICATION.md](../internal/audit/VERIFICATION.md) | Workloads, hostile calls, failures, suites |

To refresh the inventory: `bun scripts/harness-inventory.ts docs/audit/INVENTORY.md`.

## Is it ready for production?

**For one person on Linux with bubblewrap: usable, with the limits below. As a product for others: no.**

The core is sound: prompts, tools, orchestration, storage and recovery held up under real models, crashes, a full disk and hostile calls. But
this audit found two critical holes in the sandbox that every earlier review and about 17,000 passing tests had missed. They are fixed and
tested. That history is the reason not to call the security boundary finished until someone else has reviewed it.

## Scorecard

**PASS** means the requirement was seen working in the built program or, where noted, in an earlier recorded live run. No overall number is given:
an average would hide the open items.

| Category | Result | Why |
| --- | --- | --- |
| Architecture | PASS | Mapped from imports and callers; one owner per table |
| Kernel | PARTIAL | Checks a fan-out's whole plan, decides whether an attempt starts and a node is complete; accepting and refusing a plan seen live; two validators have no caller, because the permission service and the capability registry do that work |
| Orchestration | PASS | All four modes and Auto ran live; on 2026-12-24 also several runs at once in one folder, and a run killed and carried on |
| Agents | PASS | Own session, write scope, worktree; cancelled and cleaned up; message each other when the work needs it |
| Keel | PASS | 2026-12-24, runtime 0.3.0: find, open, check, own session, vault protected |
| Request reading | PASS | Mode and skills come from one reading: fixed wordings first (99 of 114 unseen requests right), then a small model for the rest, in any language (30 of 34 awkward ones, 11 without it) |
| Skills | PASS | Selected and loaded live; skills that go together share a context, the rest are kept apart |
| Models | PARTIAL | Antigravity and fallback verified; GPT blocked by its quota on this build |
| Tools and MCP | PASS | Calls, refusals, timeouts, reconnect |
| Context | PASS | Compaction and model switch kept what mattered |
| Memory | PASS | Recalled in a second session and in another project; projects of one name kept apart; FTS5 index is opt-in |
| Database | PASS | `kill -9`, full disk, integrity check, migration of a live database |
| Workflows | PARTIAL | Runs are created, edited and recovered; proven runs are saved as a command (`/recipe`), not yet run live |
| Terminal | PASS | 85 commands at two sizes |
| Terminal runtime | PASS | Start, resize, exit, crash |
| Ethereal | PARTIAL | Seven states follow real events; five were seen only in tests |
| Nexus | PASS | Reads the live run; editing seen in an earlier run |
| Security | PARTIAL | Hostile checks pass. A second review on 2026-12-24 found and fixed three more holes (D13 to D15), so expect others; no person has reviewed it; needs bubblewrap |
| `/evolve` | PASS | 2026-12-24: a real bug went through development, verification, approval, release, health, rollback and emergency start |
| Observability | PASS | `/doctor`, health, audit log verified |
| Reliability | PASS | Failure table in the report; some cases by suites only |
| Installation | PASS | Clean install, upgrade while running and migration of its database, in an isolated home |
| Release | PARTIAL | Commits are local on `dev-merge`; not merged, not pushed, not activated |

## Remaining work

**Needs you**

1. Restart OpenCode. `~/.local/bin/opencode` runs this checkout, so the next start has the fixes. On a machine with an installed binary, run
   `scripts/install-harness.sh`.
2. A review by a person of the sandbox fixes: `27a356a354`, `1a95f54f29`, `534b8f80b8`, `c7600d3e98`, `110bb381cf`, `e3dfca770e`.
3. Decide the merge target, and whether to push.
4. Decide on the demo pages in `packages/cli`.

**Blocked:** GPT on this build (quota until 27 December); Android control (no device); macOS and Windows (no machine here).

**Known limits**

- Without bubblewrap the shell, checks, formatters and language servers do not run.
- `goal.ts` assumes one server per database: a second one pauses the first one's active goals. This comes from upstream and is noted in the code.
- Going back past a database change uses the copy made just before that update (the newest two are kept in `before-update/` beside the database). Conversations since then
  are only in the database that was set aside. A version from before 2026-12-25 made no copy.
- Forgetting a project deletes rows but does not wipe freed database pages, shared notes or saved tool output.
- An `/evolve` release keeps the previous version as a full install, about 4 GB, and up to four older ones.
- Whether agents start at all depends on the model calling `orchestration_run`.
- A rule in the person's instructions is not a limit: told to try `aidetect` at most three times, `gemini-3.8-flash-low` made 20. `experimental.command_limits` enforces such a number.
- A malformed provider reply or a rejected key ends in an error unless `experimental.fallback_model` is set.
- Every computer-use function has a caller; those that need a phone, a Windows guest, a personal server, X11 or a vision model were tested with stand-ins only.
- The Rust client has every harness command but the five of the animated companion (`packages/cli-rs/parity/deviations/H01-harness-pages.md`). It does not ship.

**Not done in this audit:** a run inside a container, OAuth sign-in, a power cut, long soak runs.
