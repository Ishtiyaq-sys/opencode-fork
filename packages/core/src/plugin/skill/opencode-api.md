## [API](https://opencode.ai/docs/build/api)

OpenCode exposes an HTTP API from its server.

Use your built-in tools first (including `tools.opencode.*` and other Code Mode
namespaces in `search(...)`). Only fall back to `fetch("opencode:///api/...")`
for things they do not cover. It reaches this OpenCode server,
already signed in, and uses the session's directory. `current` in place of a
session ID names the calling session:

```js
const session = await (await fetch("opencode:///api/session/current")).json()
```

Calls that belong to the person are refused with 403: answering permission or
form requests, permission rules, config, credentials, extensions and terminals.

Read `skill://opencode/api.md` for the available endpoints, then the file it
points to for the group you need.
