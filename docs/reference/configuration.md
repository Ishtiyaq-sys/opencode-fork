# Settings reference

Every key of the main settings file, taken from the config schema in
[`packages/schema/src/config.ts`](../../packages/schema/src/config.ts). Your settings are in `~/.config/opencode/opencode.json`;
a project can add `opencode.json` or files under `.opencode/`. JSONC (comments) is accepted. A default is given only where the
schema states one; otherwise leaving the key out keeps the program's built-in behaviour.

For a gentler introduction see [configuration](../configuration.md). Screen settings (theme, key bindings) are in a separate file,
described [below](#screen-settings-clijson).

## Main settings (`opencode.json`)

| Key | Type | What it does | Example |
| --- | --- | --- | --- |
| `shell` | string | Default shell to use for terminal and shell tool execution | `"/bin/bash"` |
| `model` | string or object | Default model to use when no session or agent model is selected | `"anthropic/claude-sonnet-5-6"` |
| `default_agent` | string | Default primary agent to use when no session agent is selected | `"plan"` |
| `update` | disable \| notify \| auto | Disable updates, notify when one is available, or install updates automatically | `"notify"` |
| `share` | manual \| auto \| disabled | Control whether sessions may be shared manually, automatically, or not at all |  |
| `enterprise` | object | Enterprise sharing service configuration |  |
| `username` | string | Username displayed in conversations and used for telemetry identity |  |
| `timezone` | string | IANA time zone for schedules, e.g. America/Los_Angeles. Defaults to the server's local zone | `"Europe/London"` |
| `automations` | boolean | Run prompts, shell commands or Code Mode actions on a timer, on a cron schedule, or on push events from connected MCP servers. Defaults to true; set false to disable. | `false` |
| `permissions` | list | Ordered tool permission rules applied to agent tool use | `[{ "action": "shell", "resource": "git push*", "effect": "ask" }]` |
| `policies` | list | Ordered policies controlling access to providers, tools, and integrations |  |
| `agents` | object (by name) | Named built-in agent overrides and custom agent definitions |  |
| `snapshots` | boolean | Enable snapshots used for undo and revert behavior | `true` |
| `watcher` | object | Filesystem watcher configuration |  |
| `formatter` | object | Enable built-in formatters or configure formatter overrides |  |
| `lsp` | object | Enable built-in language servers or configure server overrides |  |
| `media` | object | Media processing configuration |  |
| `tool_output` | object | Tool output truncation thresholds |  |
| `mcp` | object | MCP server configuration |  |
| `compaction` | object | Conversation compaction behavior | `{ "threshold": "75%" }` |
| `skills` | list | Additional paths or URLs to discover skills from | `["~/my-skills"]` |
| `commands` | object (by name) | Named slash command definitions |  |
| `instructions` | list | Additional paths or URLs supplying ambient instructions | `["CONTRIBUTING.md"]` |
| `references` | object | Named local directories or Git repositories available as external context |  |
| `websearch` | object | Web search provider selection |  |
| `plugins` | object | Ordered plugin enablement directives and external package declarations |  |
| `worktree` | object | Directory defaults for local worktree creation |  |
| `warming` | object | Keep recently active sessions warm with transient model requests (default: false) |  |
| `providers` | object (by name) | Provider settings and custom providers, by provider id (keys, base URLs, models, headers) |  |
| `identities` | object (by name) | Named ways to get a token from a company identity provider, which providers and remote MCP servers name in `identity`. |  |
| `experimental` | object | Feature flags and experimental settings; see the table below and [feature flags](feature-flags.md) |  |

## `experimental`

Settings under `experimental` may change without notice. Every [feature flag](feature-flags.md) is also a boolean key here
(for example `"experimental": { "injection_firewall": true }`). The other keys:

| Key | What it does |
| --- | --- |
| `all_flags` | Enable all flags except opt-in-only flags on any build channel, like OPENCODE_FLAGS=all. Per-flag config settings take precedence over all_flags; false leaves the build defaults in effect. |
| `video_generate` | Default model for the generate_video tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available. |
| `budget` | Turns on cost and token counting; an object sets caps: `session`, `chain`, `person_daily` in dollars, or a `tokens` object with the same keys. |
| `auto_model` | Let the harness move work to another model or a higher effort by itself: `fallback_model` or another listed model when a quota is used up or a provider keeps failing, orchestration failover and stronger tiers after a failure. Off by default: the model you chose is the only one used, and a step that cannot run on it says so. |
| `task_models` | The model for each kind of work, as provider/model or provider/model#variant: plan, code, debug, test, review, verify, research, write and chat. Work without a rule uses the conversation's model, and a model picked inside a conversation is kept for it. |
| `fallback_model` | Used only with `auto_model` on. A model, as provider/model or provider/model#variant, that a step switches to from its third attempt on, when the first two fail on a provider error, so an outage on one model does not end the session. It goes back to the selected model once a step completes. |
| `model_profiles` | Saved model choices by name; `model_profile` picks the one in use. |
| `model_profile` | Name of the model profile in use. What it sets wins over `model`, the orchestration tiers and failover, and `fallback_model`; a project's config can pick its own. |
| `default_skills` | Skills (by id or name) used by default in every conversation and orchestration worker. A short one is included whole; one over 6,000 characters is offered in a few lines and loaded when its work comes up. Helper agents such as title and compaction are skipped. Needs the skill_isolation flag. |
| `orchestration` | Limits for orchestrated runs, for example `max_depth` (deepest delegation, default 4), the most workers at once in a folder (default 4) and how long a node may go without progress (default 60 minutes). |
| `laptop` | Model choices for Laptop Mode (experimental); see [laptop](../laptop.md). |
| `part_rows` | Write each assistant part as its own session_part row instead of rewriting the whole message on every event. Defaults to true; set false to fall back to whole-message writes. |
| `image_generate` | Default model for the generate_image tool when the agent doesn't choose one, as providerID/modelID. Falls back to automatic selection when it isn't available. |
| `subagent_depth` | Maximum subagent nesting depth. Defaults to 2. |
| `subagent_breadth` | Maximum background subagents one session may have running at once, so a burst of children cannot flood its context or hit rate limits. Defaults to 16. |
| `command_limits` | How many times agents may run a named program for one piece of work, for example `{ "aidetect": 3 }`. |
| `location_idle_timeout` | How long an idle project folder stays loaded (default 60 minutes). |
| `machine_relays` | Iroh relay server URLs (`http://` or `https://`) for machine connections. Omit to use n0's public relays, set to `false` or `[]` to disable relays (direct UDP only), or provide one or more custom relay URLs. Changes take effect on server restart. |
| `capabilities` | Capability registry switches by capability id (for example `openscad`, `mcp:github`, `skill:xlsx`, `tool:webfetch`): auto (default; used when healthy), on (preferred), off (never offered, including through fallback, Code Mode or subagents). |
| `capability_fallbacks` | Fallback ladders by capability id (for example `\"mcp:docs\": [\"mcp:docs-mirror\"]`). An alternative stands by, unseen by the model, while its primary works, and takes over when the primary is off or unhealthy. One that is off, unhealthy or reaches further than the primary is never used. |
| `prompt_improver` | Turn automatic prompt evaluation on or off without removing the /improve command or skill unless also disabled. Defaults to true. |

Deprecated keys that are now ignored: `portable_shell_scanner`, `codemode_vm`, `verify_min`, `loop_guard`, `policy_point`, `quarantine`, `skill_pool`, `session_tools`, `policies`.

## Screen settings (`cli.json`)

The terminal UI reads `~/.config/opencode/cli.json` (schema in [`packages/tui/src/config/index.tsx`](../../packages/tui/src/config/index.tsx)). `/settings`, `/themes` and `/view` write it for you.

| Key | What it does |
| --- | --- |
| `theme` | Theme name |
| `keybinds` | Custom key bindings |
| `plugins` | Ordered plugin enablement directives and external package declarations |
| `leader` | Time in milliseconds to wait for a key after the leader key |
| `scroll` | Distance scrolled per input tick |
| `attention` | Show system notifications |
| `diffs` | Line wrapping behavior in diff output |
| `terminal` | Update the terminal window title |
| `prompt` | Include the active editor file or selection as prompt context |
| `session` | Session sidebar visibility; 'auto' shows it when space permits |
| `tabs` | Use session tabs always, never, or when the terminal environment supports them |
| `mini` | Show or hide model reasoning |
| `debug` | Show the DevTools debug bar |
| `experimental` | Experimental features that may change or be removed at any time |
| `animations` | Enable interface animations |
| `highlights` | Show the release highlights once after OpenCode updates |
| `mouse` | Enable terminal mouse capture |
| `cursor` | Cursor style and blinking in the prompt |

Example:

```json
{ "theme": "opencode", "animations": true, "keybinds": { "session.new": "ctrl+n" } }
```
