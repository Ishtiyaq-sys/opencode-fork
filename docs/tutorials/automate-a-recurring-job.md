# Automate a recurring job

**You will:** save a repeatable task as your own slash command, and run work on a schedule.

## Recipes: your own slash commands

1. Do the task once in a session, step by step.
2. Save it: `/recipe save release-notes`. This writes `.opencode/commands/release-notes.md` from the session's steps.
3. Run it later: `/recipe run release-notes v2.1`. `$1`, `$2`, … or `$ARGUMENTS` in the file are replaced by what you pass.
4. `/recipe list` shows every saved command in the project. A saved command also works as `/release-notes`.

You can write `.opencode/commands/<name>.md` by hand too; it is a Markdown prompt.

## Automations

> **Experimental.** Automations have automated tests but have not been seen running in the built program yet
> (see the [truth matrix](../audit/TRUTH_MATRIX.md)).

1. Open `/automations` and choose **New automation**. Say what to do and how often.
2. Pick a time: every hour, every day at 9:00, weekdays at 9:00, every Monday at 9:00, or your own schedule.
3. The list shows each automation. Open one to **Run now**, **Turn off** (it stays and does not run) or **Turn on** again, or delete it.

The agent can also manage automations for you ("check the nightly build every morning and tell me if it failed"). Schedules use
`timezone` from your settings (default: the server's local zone), and `"automations": false` turns the feature off.
