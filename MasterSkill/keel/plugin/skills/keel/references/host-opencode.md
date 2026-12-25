# Host notes: OpenCode (`opencode`)

- Tested in this repository: **no: documentation-based**
- Skill directories (user): `~/.config/opencode/skills`, `~/.agents/skills`, `~/.claude/skills`; project: `.opencode/skills`, `.agents/skills`, `.claude/skills`
- Reads `.agents/skills`: yes
- Hooks: plugin (JS plugin in .opencode/plugins or ~/.config/opencode/plugins). Known gap: tool.execute.before does not fire for subagent tool calls (upstream issue 5894)
- Context injection from hooks: adapter session.context hook adds the kernel to the system prompt (mock-tested, not live-tested); can block a tool call: True; can block stopping: False
- Tool names the gates understand: `bash`, `shell`, `apply_patch`, `write`, `edit`, `multiedit`, `patch`, `read`, `skill`, `execute`, `codemode`

Keel loads skills here with `keel use <id>` (read mode: it returns verified paths; read them fully, then `keel ack`).
Run `keel host` to see what is enforced versus advisory in the current session.
