# Companion

The companion is a small animated bot that shows what a session is doing: idle, thinking, working, waiting for approval, compacting,
succeeding. It never acts on its own.

- `/bot` turns it on or off.
- `/ethereal` sets its look; `/evolution` shows its stage; `/lab` opens the animation lab.
- Some states (research, delegating, repairing, recovering, evolving) are **Experimental**: no real event triggers them yet.

## The companion page

`/companion` opens a page with views of the current session. The views are computed from the session's own stored steps; nothing is
sampled or estimated, and a value the steps do not hold is not shown.

| Tab or button | What it tells you |
| --- | --- |
| Stats | The numbers the small bot has no room for: steps, tools, time |
| Graph | A knowledge graph: the tools used and the things the tool calls named, joined |
| Heatmap | Activity over time: the model, then each kind of tool work, by column |
| Timeline | Every model call and tool call as a bar from its start to its end |
| Monitor | Live performance of the session |
| Blackboard | The notes the agents of a run share ([orchestration](orchestration.md#blackboard-and-artifacts)) |
| Artifacts | The files the work produced, with versions |
| Dep Graph | How those artifacts depend on each other |

With no open session, the page says to open or start one first. `/stats` shows usage across all sessions, and `/replay` a heat map of
a finished run.

The companion's animation engine is in [`vendor/companion`](../../vendor/companion); its origin is recorded in its
[NOTICE](../../vendor/companion/NOTICE.md).
