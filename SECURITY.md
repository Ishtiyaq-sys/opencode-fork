# Security

## Threat Model

### Overview

OpenCode is an AI-powered coding assistant that runs locally on your machine. It provides an agent system with access to powerful tools including shell execution, file operations, and web access.

### This fork

The harness in this fork adds a sandbox and rules that hold whatever a model decides:

| Threat | What stops it | What does not |
| --- | --- | --- |
| A task changes the harness, its policies, database or audit log | They are read-only in every shell and closed to the file tools | Programs you start yourself |
| A task acts as you: answers its own permission request, reads the server's password | The password is hidden from shells and tools; the server refuses calls without it | - |
| Text in a file, page or tool result gives orders | It is marked as data; the permission rules still decide each action | A model can still be misled about its work. Read what you approve |
| A project brings its own plugins | They load only after you approve them, and again after a change | Other commands in a project's config, such as local MCP servers |
| A skill or MCP server from the internet | Scanned and shown before it is installed | A scan finds known patterns, not every bad intent |
| Another person on this computer | Private folders (`0700`), own port and password for each account | An administrator of the computer |
| Another profile of the same account | Hidden from shells and file tools | Programs you start yourself: profiles share one account |

A task may read your home folder, and it may use the network. For work you do not trust at all, use a separate account, a container or a virtual machine.
Known advisories in dependencies are listed in [docs/internal/release.md](docs/internal/release.md). Shells need Linux with bubblewrap; elsewhere they are refused rather than run open.

### Limits of the sandbox

The sandbox protects the harness, its records and your approvals from a task. It does not isolate your files or the network from it, and no outside person has reviewed it yet.
Permission questions help you see what an agent does; they are not a security boundary. For true isolation, run OpenCode in a container or a virtual machine.

### Server Mode

Server mode is opt-in only. When enabled, set `OPENCODE_SERVER_PASSWORD` to require HTTP Basic Auth. Without this, the server runs unauthenticated (with a warning). It is the end user's responsibility to secure the server - any functionality it provides is not a vulnerability.

### Out of Scope

| Category                        | Rationale                                                               |
| ------------------------------- | ----------------------------------------------------------------------- |
| **Server access when opted-in** | If you enable server mode, API access is expected behavior              |
| **LLM provider data handling**  | Data sent to your configured LLM provider is governed by their policies |
| **MCP server behavior**         | External MCP servers you configure are outside our trust boundary       |
| **Malicious config files**      | Users control their own config; modifying it is not an attack vector    |

---

# Reporting security issues

Do not open a public issue. Use **Report a vulnerability** in the [Security tab](../../security/advisories/new) of this repository. A way past the sandbox or the permission rules counts.

Say which version you use (`opencode --version`), what you did, what happened, and what you expected. Check a report made with AI yourself before you send it.

A fault that is also in the original OpenCode, without the harness, belongs to [its team](https://github.com/anomalyco/opencode/security).
