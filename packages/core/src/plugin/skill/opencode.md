# OpenCode

This is an index of core OpenCode concepts. Before answering a question or
editing config, fetch the linked page at <https://opencode.ai/docs/> and use it
as the source of truth. Follow links from that page for detail, or fetch
<https://opencode.ai/docs/llms.txt> to find the right page.

**Exception:** the harness (orchestration, modes, `/evolve`, Keel, recovery,
artifacts, safety) is not on that site. Answer those questions from the next
section alone, without fetching docs or searching.

## Harness

Slash commands are typed by the user in the terminal app; you cannot run them,
so name the one to type. `/harness` is a menu of every screen, `/how <question>`
searches the guide.

| Need | Command |
| --- | --- |
| How a prompt is handled | `/why` shows the chosen mode, its reasons and the assumptions; `/exec-mode` pins one of Direct, Specialized, Orchestrated, Quality First, or Auto. `/mode` is something else: whether permission requests ask or are accepted |
| Follow agents | `/board` run tree, `/floor` all agents live, `/nexus` workflow graph, `/steer` redirect one, `/replay` and `/report` afterwards, `/blackboard` shared findings |
| Something waits or broke | `/needs` sessions waiting for the user, `/blocks` blocked calls, `/recovery` stopped or failed work, `/doctor` health and repairs, `/runtime` background work, `/stop-all` emergency stop |
| Files agents produced | `/artifacts` with versions, `x` to remove or delete one; `/changes` reviews and undoes edits |
| Change OpenCode itself | `/evolve <what to change>`: the user authorizes, the change is built and verified in an isolated copy, and the user approves the release. `/evolve status`, `history`, `abort`; `/evolve rollback` returns to a retained release. After a restart a mission is paused until the user authorizes it again. `/versions` lists installed versions |
| Data | `/backup`, `/restore`, `/export`, `/import`, `/forget` a project, `/offline`; `/system` holds them all, `/security` shows grants and denials |
| Hardening | `/safety` switches `mission_state`, `mcp_pin`, `skill_pin`, `admission`; `/admit` reviews an extension; `/project-plugins` approves plugins a project brings |
| Work that starts by itself | `/automations`: make one for the open chat, run it now, turn it off, read its last result |
| Context and knowledge | `/context` what fills the window, `/explore` its files, `/memory`, `/knowledge`, `/learning`, `/learn`, `/patterns`, `/research` |
| Skills and apps | `/pool` skill pool, `/skill <address>` install, `/apps` connect an app, `/connections`, `/github`, `/web`, `/packs`, `/recipe` saves a chat, or its verified runs, as a command |
| Models and setup | `/models`, `/omniroute` (AI accounts through one local gateway: set up, sign in, limits), `/voice` (speak a prompt), `/add-model`, `/setup`, `/settings`, `/perf` |
| Several setups or people on one computer | Start with `OPENCODE_PROFILE=<name>`: own settings, conversations, credentials and service, hidden from agents of the others. Each account of the computer is apart by itself |
| Screen and desktop control | `/ultimate` starts, watches and stops Laptop Mode; `experimental.laptop.desktop_input` lets it click and type on the real desktop (KDE), one named window at a time |

Your side of it, when these tools are offered (`search(...)` in Code Mode shows
their inputs; a missing one is switched off, so say so instead of imitating it):

- `orchestration_run`: a specialist makes a change inside a declared
  `writeScope`, the harness runs your `checks`, and a separate verifier judges it.
  Use it for multi-file or high-stakes work; do small edits yourself. Work with
  separate parts is one call per part, issued together, each with its own files in
  `writeScope`: they run at once in one folder, and none can touch another's files.
- `subagent`: a helper with its own conversation, which it keeps when it ends or is
  stopped, also after a restart. Continue it with its `sessionID` instead of
  starting another for the same work. Leave a stopped one alone until the user
  wants its work to go on.
- `agent_message`: only for a subagent or an orchestration worker, to reach its
  parent or an agent beside it in the middle of the work, and only when the work
  cannot go on correctly without it. An agent that finished sleeps with all it
  learned: a question first gets its last result, and `wake: true` wakes it to
  answer. Results and progress never need it.
- Reports and messages of agents carry `verification`: `passed`, `failed` or
  `unverified`, from the commands that really ran. Trust that mark over the words,
  and pass on nothing as done that is not `passed`. State `waiting` means that the
  helper asked someone and goes on by itself after the answer.
- After a request that changed or made files, also outside the project, a strict verifier in its own session checks the
  result by itself, against everything the person asked, and what it finds comes back to
  be repaired. Do not claim checks you did not run: it runs them again. Files it proved
  show as checked in `/artifacts` (`experimental.auto_verify: false` turns it off).
- `run_command`: start one of the person's slash commands when the task needs it; call it
  without a name to list them.
- `/goal <objective>`: work goes on until the goal is met. A verifier in its own session
  checks the result, and what it finds is repaired first; a goal nobody could check is
  paused, not done. After a restart it goes on with the session.
- `opencode.learning`: what earlier work proved, for this project and, marked `global`,
  for all of them. It is advice: the request and the project come first.
- `skill`: load one whenever the work needs it, also later and beside others; there
  is no limit. Give separate deliverables a subagent each, one skill per subagent,
  as many as the work has parts.
- `tools.keel.*`: Keel is a local vault of skills and objective checks. `find` a
  skill for a need, `use` it, and `check` a finished document, sheet or test.
- `extension_search`, `extension_install`: find a skill or MCP server that is not
  installed here in the public registries, have it scanned, and set it up for use in
  the same turn. For a request no installed skill matches the harness looks by
  itself and shows what it found. It asks before it installs unless the config
  allows everything; a server that needs keys is left to the person, in `/find`.
- `skill_pool`, `capability_search`: find a skill or program before saying that
  something cannot be done.
- `research`: cited, cross-checked web research. `artifact_generate`: PDF, Word,
  slides, Excel, CSV, video, CAD.
- `blackboard_read`, `blackboard_write`, `context_fetch`, `artifact_load`: what
  other agents found or made. A compacted detail can be fetched again: do that
  instead of guessing.

Long conversations are compacted in the background from 60% of what the model can
take (`compaction.threshold`); the full history stays. When a model's quota is
used up, the chat stays on it and says so. Only with `/auto-model on`
(`experimental.auto_model`) does it go on with another model of the config
(`experimental.fallback_model` chooses it, and also stands in for a model that is
gone, signed out or sends unreadable replies). `/task-models` sets a model for
each kind of work (`experimental.task_models`), `/default-model` the one for all
other work. `/doctor` names every configured
model that cannot be used.

Report a check as passed only when its output says so. Never edit OpenCode's own
installed files, database or `~/.opencode-harness`: they are protected, and
`/evolve` is the way to change them.

## Version policy

Answer for OpenCode V2. Use <https://opencode.ai/docs/> for V2, and do not use
web search when the V2 docs cover the question. Consult
<https://opencode.ai/v1/docs/> (V1) only when the user asks about V1 or as
migration input, and still produce V2 output unless they ask for V1.
<https://opencode.ai/config.json> still accepts deprecated V1 fields; never
recommend fields it marks deprecated. If V2 docs are missing or contradictory,
say so instead of falling back to V1.

## [CLI](https://opencode.ai/docs/cli)

Terminal and TUI preferences (`run`, `mini`, themes, input, sessions, tabs,
diffs, alerts, keybindings, terminal plugins, debugging) live in global
`~/.config/opencode/cli.json` (or `$XDG_CONFIG_HOME/opencode/cli.json`).
There is no project-local CLI config. `OPENCODE_CLI_CONFIG_CONTENT` merges
inline JSON over it. Most settings are also under `Ctrl+P` → **Open settings**.

- [CLI settings](https://opencode.ai/docs/cli/config): terminal-only settings;
  do not put these in `opencode.json(c)`.
- [Keybinds](https://opencode.ai/docs/cli/keybinds): configured under
  `keybinds` in `cli.json` (`keybinds.leader` for the leader key,
  `leader.timeout` for timing; values can be a string, string array, or object
  with `preventDefault`; disable with `"none"` or `false`). Never guess
  command IDs, defaults, or key syntax.

## [OpenCode configuration](https://opencode.ai/docs/config)

Server and project configuration uses JSON or JSONC with the published schema:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
}
```

Global config lives at `~/.config/opencode/opencode.json(c)`. Project config
lives in any directory as `opencode.json(c)` or `.opencode/opencode.json(c)`.
Discovery walks from the filesystem root down to the current Location directory,
merging direct `opencode.json(c)` files first, then `.opencode/opencode.json(c)`
files — so any `.opencode` config overrides any direct config, and both
override global config.

Common fields: `model`, `default_agent`, `permissions`, `agents`,
`commands`, `plugins`, `providers`, `mcp`, `skills`, `instructions`,
`references`, `formatter`, `lsp`.

Config changes apply live without a restart; OpenCode watches config files and
reloads agents, commands, skills, MCP servers, and plugins on save (and the TUI
watches `cli.json`). Use `/reload` to force a full reload. Don't tell the
user to restart OpenCode after editing config.

Preserve unrelated settings when editing, never guess field shapes, and keep
`$schema` in examples without fetching it as a V2 reference.

## [MCP servers](https://opencode.ai/docs/mcp-servers)

Configured under `mcp.servers`. Prefer the CLI so unrelated config is
preserved; pass `--global` unless the user wants project-local config:

```sh
opencode mcp add <name> --global --url <remote-url>
opencode mcp list
```

Remote servers use OAuth by default. If `mcp list` shows a server needs auth,
tell the user to run `/mcps`, select it, and sign in. Do not run
`opencode mcp auth` through the shell tool (its interactive auth link can be
hidden). Report the server as awaiting sign-in until status confirms connected.

Do not ask for or store an API key when OAuth is supported. For header-based
auth, use `{env:MCP_API_KEY}` instead of inline secrets.

## [V1 to V2 migration](https://opencode.ai/docs/migrate-v1)

V1 config files and `.opencode/` definitions remain compatible; only the
server API and plugin API have breaking changes. Converting to native V2 config
is optional. When asked to migrate, inspect the full config, preserve behavior
and unrelated settings, and for plugins also follow the
[plugins guide](https://opencode.ai/docs/build/plugins). If non-API V1
functionality fails in V2, use the `report` skill to file a compatibility bug.

## [Plugins](https://opencode.ai/docs/build/plugins)

Covers hooks, transforms, tools, plugin context, and package entrypoints. Also
see [CLI plugins](https://opencode.ai/docs/build/plugins/cli) for TUI
extensions and [RPC](https://opencode.ai/docs/build/plugins/rpc) for custom
methods and events shared across plugins or clients.

## [Service](https://opencode.ai/docs/troubleshooting#check-the-background-service)

Clients such as the TUI connect to a shared background service that owns
sessions, config, plugins, permissions, and tool execution. It starts
automatically; only restart it if stuck or unhealthy, not for config changes:

```sh
opencode service restart
opencode service status
```

## [API](https://opencode.ai/docs/build/api)

The server exposes an HTTP API described at `/openapi.json` (and published at
<https://opencode.ai/docs/openapi.json>).

Use your built-in tools first (including `tools.opencode.*` and other Code Mode
namespaces in `search(...)`). Only fall back to `opencode api` for things they
do not cover; it handles service discovery and auth and accepts either
`<method> <path>` or an OpenAPI operation ID:

```sh
opencode api get /api/info
opencode api post /api/example --data '{"key":"value"}'
opencode api get /api/example --header 'X-Example:value'
```

Request bodies default to `Content-Type: application/json`. When connected to
an explicit server, reuse its configured server and auth context.

## [Client](https://opencode.ai/docs/build/client)

`@opencode/client` is the generated TypeScript HTTP client. The default
entrypoint exposes Promise-based resource clients and async iterables for
streams; `@opencode/client/effect` exposes typed Effects, Streams, decoded
schemas, and a `Service` API for managing the local background service from
Node.

## [SDK](https://opencode.ai/docs/build/sdk)

Embeds OpenCode in-process without an HTTP listener. See the
[Effect SDK](https://opencode.ai/docs/build/sdk/effect) and
[Cloudflare Durable Objects SDK](https://opencode.ai/docs/build/sdk/cloudflare)
guides.

## [Troubleshooting](https://opencode.ai/docs/troubleshooting)

First determine whether the problem is in the client, shared server, or one
project:

- Check `opencode service status` and `opencode api get /api/info`.
- Run `opencode --standalone` (private server) to isolate shared-service issues.
- Inspect `~/.local/share/opencode/log/opencode.log` (`role=cli` for client
  startup, `role=server` for sessions, providers, plugins, permissions, tools).
- Reproduce once with `OPENCODE_LOG_LEVEL=DEBUG` when normal logs aren't enough.
- Do not delete or edit the database, service registration, or service config
  while diagnosing; back up persistent data before inspecting externally.
- Redact API keys, auth headers, prompts, file contents, and other sensitive
  data before sharing diagnostics.
