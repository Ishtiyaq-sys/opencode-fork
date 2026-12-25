# Host notes: Gemini CLI / Antigravity CLI (agy) (`gemini`)

- Tested in this repository: **no: documentation-based**
- Skill directories (user): `~/.agents/skills`, `~/.gemini/skills`; project: `.agents/skills`, `.gemini/skills`
- Reads `.agents/skills`: yes
- Hooks: True (settings.json `hooks` (Gemini) / agy config (path unconfirmed))
- Context injection from hooks: True; can block a tool call: True; can block stopping: True
- Tool names the gates understand: `run_shell_command`, `write_file`, `replace`, `read_file`, `activate_skill`

Keel loads skills here with `keel use <id>` (read mode: it returns verified paths; read them fully, then `keel ack`).
Run `keel host` to see what is enforced versus advisory in the current session.
