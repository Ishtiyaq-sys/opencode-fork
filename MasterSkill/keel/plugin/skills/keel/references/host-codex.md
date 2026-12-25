# Host notes: OpenAI Codex CLI (`codex`)

- Tested in this repository: **no: documentation-based**
- Skill directories (user): `~/.agents/skills`; project: `.agents/skills`
- Reads `.agents/skills`: yes
- Hooks: True (~/.codex/hooks.json or <repo>/.codex/hooks.json (trust via /hooks))
- Context injection from hooks: unconfirmed; can block a tool call: True; can block stopping: True
- Tool names the gates understand: `Bash`, `shell`, `local_shell`, `exec_command`, `apply_patch`, `Write`, `Edit`, `Read`

Keel loads skills here with `keel use <id>` (read mode: it returns verified paths; read them fully, then `keel ack`).
Run `keel host` to see what is enforced versus advisory in the current session.
