# Skills

A skill is a folder with a `SKILL.md` that teaches an agent a kind of work: testing, a document format, research, a framework.

## How skills are picked

You do not pick them by hand.

- A plain request to build, change or fix code gets **no** skill.
- A request that needs special work (tests, a cause, a document, a video, research) gets the skill for it.
- Separate parts of the work go to separate helpers, each starting with the one skill for its part. Any agent can load another
  skill later when the work needs it.
- A skill you denied stays denied for every helper.
- `/why` shows which skill was chosen and why.

## When nothing installed fits

The harness searches public registries, and the agent installs the best match and uses it at once. You are asked first unless your
settings allow everything. Downloads are scanned and shown before they are installed.

## Commands

| Command | Does |
| --- | --- |
| `/skills` | List installed skills |
| `/pool` | The skill pool |
| `/find [<need>]`, `/search [<need>]` | Search registries and the web for skills, MCP servers and plugins |
| `/skill <GitHub address or folder>` | Install a skill |
| `/packs` | Workload packs |
| `opencode find <query>` | The same search from the shell; `--install <n>` installs result `n` after a scan |
| `opencode installed`, `opencode find-remove <name>` | What was installed, and removing it |

`bun scripts/get-skills.ts --list` shows the collections setup downloads; [`scripts/skills.json`](../../scripts/skills.json) lists
their sources, commits and licences.

## Writing your own

Put a folder in your project:

```
.opencode/skills/release-notes/SKILL.md
```

```markdown
---
name: release-notes
description: Write release notes from the git log since the last tag, grouped into features and fixes.
---

1. Find the last tag with `git describe --tags --abbrev=0`.
2. Read `git log <tag>..HEAD --oneline`.
3. Group the commits into Features and Fixes; skip chores.
```

The `description` is what the harness matches requests against, so say plainly when the skill applies. Settings can add more skill
folders or URLs with `"skills": ["~/my-skills"]`. The opt-in flag `skill_pin` accepts skills from an index only when every file matches
a published SHA-256.
