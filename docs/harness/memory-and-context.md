# Memory and context

## Context in one session

- `/context` shows how full the model's window is and what takes the room.
- `/explore` lists the session's context files: what is loaded and where it came from.
- **Compaction** starts in the background at 60% of what the model can take, and the work goes on meanwhile. The full history stays.
  Change the point with `"compaction": { "threshold": "75%" }`; `"99%"` waits for a nearly full window. `ctrl+x c` compacts now.
- Switching models keeps the context.

## Long sessions

Context files (flag `context_files`, on) keep a mission, requirements, plan, progress, decisions and findings for each session and
helper, rebuilt from the harness's own records after a model switch, a restart or a compaction. With the opt-in flag
`session_rollover`, a long session hands over to a fresh one at set limits.

## Used-up quotas

The harness stays on the model you chose. When its quota runs out, the chat stops and says so. Pick another with `/models`, or turn on
`/auto-model` to continue on another account by itself (see [models and routing](models-and-routing.md)).

## Memory between sessions

Say "remember this for this project" or "for all my projects". The notes are plain files in `~/.local/share/opencode/files/memory`;
you can read, change or delete them. They are shown to the model at the start of each session, and its work is checked against them.


| Command | What it holds |
| --- | --- |
| `/memory` | Preferences, project decisions and lessons. Search, edit, forget |
| `/knowledge` | Search the project's indexed knowledge |
| `/patterns` | Learned patterns: inspect, disable, correct or roll back |
| `/learning` | What the harness learned, procedures, evaluations, background learning |
| `/learn <text>` | Teach it something directly: an explanation, a procedure or an example |
| `/intelligence` | All of the above on one page |
| `/forget` | Forget a project and everything kept about it |

What two projects have proven is used in all of them, without paths or names; decisions stay in their project. Learned items are
advisory: they carry a trust level (confirmed by you, verified by evidence, observed, untrusted), and secrets and personal data are
removed before anything is stored.
