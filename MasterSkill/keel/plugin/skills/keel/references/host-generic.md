# Host notes: Unknown / generic host (`generic`)

- Tested in this repository: **no: documentation-based**
- Skill directories (user): `~/.agents/skills`; project: `.agents/skills`
- Reads `.agents/skills`: yes
- Hooks: False
- Context injection from hooks: n/a; can block a tool call: n/a; can block stopping: n/a

Keel loads skills here with `keel use <id>` (read mode: it returns verified paths; read them fully, then `keel ack`).
Run `keel host` to see what is enforced versus advisory in the current session.
