# Safety

The harness keeps rules that hold whatever a model decides. The full threat model is in [SECURITY.md](../../SECURITY.md).

## The sandbox

Every shell an agent runs goes through **bubblewrap** on Linux. Elsewhere shells are refused rather than run open.

| A task cannot | A task can |
| --- | --- |
| Change the harness, its policies, database or audit log (read-only in every shell, closed to file tools) | Read your home folder |
| Read the server's password or answer its own permission request | Use the network |
| Reach another account's or another profile's folders | Run programs in the project |

The sandbox protects the harness, its records and your approvals from a task. It does not isolate your files or the network. For work
you do not trust at all, use a separate account, a container or a virtual machine.

On Ubuntu 24.04 and later, bubblewrap needs one setting first; setup prints it, and it is in
[troubleshooting](../troubleshooting.md#agents-run-no-commands-on-ubuntu-2404-or-later).

## Permissions

`permissions` in your settings is an ordered list of rules, for example asking before `git push`:

```json
{ "permissions": [{ "action": "shell", "resource": "git push*", "effect": "ask" }] }
```

`/mode` switches between asking before each permission request and accepting them. Permission questions help you see what an agent
does; they are not a security boundary.

## Opt-in hardening

`/safety` shows the safety switches. These flags are off until you turn them on (see [feature flags](../reference/feature-flags.md)):

| Flag | What it adds |
| --- | --- |
| `injection_firewall` | Web and MCP tool results reach the model inside a marked boundary as untrusted data |
| `shell_sandbox` | One bubblewrap profile per role: the verifier reads the repository and writes nothing |
| `risk_isolation` | A helper with a wide write scope runs in its own git worktree |
| `admission` | Only extensions listed in the reviewed extension list may load |
| `mcp_pin`, `skill_pin` | Permissions and downloads tied to the exact version you approved |
| `device_rules` | A person confirms physical and irreversible device actions |
| `budget` | Spending caps per session, chain and day |

## Stopping and going back

- `/stop-all` stops every agent at once; you can resume afterwards.
- `/backup` takes, verifies and rehearses backups; `/restore` restores a verified one. A backup that did not finish is never restored.
- `/security` shows the security policy, protected resources, grants and denials.
- `/offline` shows what works offline and turns offline mode on.
- `/undo` and `/redo` step back through messages; `/changes` lists file changes and undoes them.
