# Host notes: Claude Code (`claude`)

- Tested in this repository: **yes (live)**
- Skill directories (user): `~/.claude/skills`; project: `.claude/skills`
- Reads `.agents/skills`: no / not stated
- Hooks: True (plugin hooks/hooks.json)
- Context injection from hooks: True; can block a tool call: True; can block stopping: True
- Tool names the gates understand: `Bash`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Read`, `Skill`, `REPL`

Keel loads skills here with `keel use <id>` (installs into the managed skills directory; invoke the skill by name afterwards).
Run `keel host` to see what is enforced versus advisory in the current session.
