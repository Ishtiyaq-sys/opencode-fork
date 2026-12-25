---
description: watch for repeated failures and for new extensions, quietly, on a schedule
---

Set up the two scout ticks as automations. Both are read-only: they record and report, they install nothing and approve nothing. Show me the two commands and the interval before you create anything, and wait for my answer.

1. Failure scout. Create an automation with an `every` trigger (once a day), a seven-day-renewable expiry and a `shell` action running `bun <ROOT>/scripts/scout-tick.ts`. It groups failures that repeat and wakes the read-only `explore` agent once per new group.
2. Extension scout. Ask me for the candidate list (a JSON file or an https URL) and the names of the extensions I already use. Then create an `every` automation (once a day) with a `shell` action running `bun <ROOT>/scripts/ext-scout.ts --candidates <list> --known <names>`. A tick with nothing new prints one line and ends. Vetted candidates are only listed; I review each with `bun <ROOT>/scripts/harness-admit.ts <kind> <name> --scan <path>`.

Use a shell action, not a code action: the shell call signature inside Code Mode is not confirmed (spike S4).

When a tick lists something, tell me what it found and the single next command I would run. Do not run `harness-admit.ts --yes`, `skill-hub.ts install --yes` or any install yourself.

## ROOT

!`git rev-parse --show-toplevel`
