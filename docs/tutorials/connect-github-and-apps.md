# Connect GitHub and apps

**You will:** let the agent see your repository's issues, pull requests and CI, and connect other apps and MCP servers.

## GitHub

1. Install the GitHub CLI and sign in once: `gh auth login`. OpenCode uses your own `gh` login; it stores no GitHub token itself.
2. In OpenCode, type `/github`. It shows the repository, its issues, pull requests and CI.
3. Ask about them in plain words: `summarize the open issues labelled bug` or `why did CI fail on the last push?`.

## Apps and accounts

- `/apps` shows apps found on your computer, a catalog, and Activepieces connections (self-hosted, for many SaaS and email
  integrations).
- `/connections` lists connected accounts and checks that each still works.
- `/connect` connects an integration that needs a sign-in or a key.

## MCP servers

- `/mcps` lists MCP servers and turns them on or off.
- From the shell: `opencode mcp add`, `opencode mcp list`, `opencode mcp auth` for servers that need OAuth.
- `/find <need>` searches registries for an MCP server; anything downloaded is scanned and shown before it is installed.

MCP servers you add are outside the harness's trust boundary ([SECURITY.md](../../SECURITY.md)). The opt-in flags `injection_firewall`
and `mcp_pin` add protection; see [safety](../harness/safety.md).
